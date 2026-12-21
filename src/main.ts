/**
 * 插件入口：事件订阅、命令注册、设置页。
 *
 * 写入行为完全由 Processor / actions 承担；这里只负责接线与生命周期，
 * 尤其保证 onunload 之后不留任何定时器或事件订阅。
 */
import { Notice, Plugin, TFile } from "obsidian";
import { isOrdered } from "obsidian-frontmatter-order";
import { PathDebouncer } from "./watcher/debounce.ts";
import { FrontmatterWriter } from "./frontmatter/writer.ts";
import { Processor } from "./processor.ts";
import { PluginApi } from "./plugin-api.ts";
import { DEFAULT_SETTINGS, normalizeData, type PluginData } from "./settings.ts";
import { generateUuid } from "./lib/uuid.ts";
import { SettingsTab } from "./ui/settings-tab.ts";
import { commitCurrentNote } from "./actions/commit.ts";
import { seedTypeField } from "./actions/seed.ts";
import { formatAllFieldOrder } from "./actions/format-order.ts";
import { shouldManagePath } from "./watcher/scope.ts";

/** 新建文件的有效期：只有刚创建的文件才种 type（防止加载/同步时误写旧文件）。 */
const FRESH_CREATE_MS = 10_000;

export default class NoteFrontmatterManager extends Plugin {
  /** 对外接口：其他插件通过 `app.plugins.plugins[<id>].api` 获取。 */
  api!: PluginApi;

  private data!: PluginData;
  private writer!: FrontmatterWriter;
  private processor!: Processor;
  private eventDebouncer!: PathDebouncer;
  private readonly queues = new Map<string, Promise<void>>();
  /** 已成功种下 type 的路径，避免同一次新建的多个事件重复写入。 */
  private readonly seeded = new Set<string>();
  /** 刚收到 create 事件的路径：ctime 可能尚未就绪，用集合兜底并定时清理。 */
  private readonly justCreated = new Set<string>();
  private readonly seedTimers = new Set<number>();

  async onload(): Promise<void> {
    this.writer = new FrontmatterWriter(this.app);
    this.eventDebouncer = new PathDebouncer(DEFAULT_SETTINGS.debounceMs);

    await this.loadDataSafe();

    this.eventDebouncer.cancelAll();
    this.eventDebouncer = new PathDebouncer(this.debounceMs());

    this.api = new PluginApi();

    this.processor = new Processor({
      app: this.app,
      writer: this.writer,
      data: () => this.data,
      generateId: () => generateUuid().value,
      now: () => Date.now(),
    });

    this.registerEvents();
    this.registerCommands();
    this.addSettingTab(new SettingsTab(this.app, this));

    console.info(
      `[note-frontmatter-manager] 已加载：manifest.dir=${this.manifest.dir ?? "(空)"}`,
    );
  }

  onunload(): void {
    // 取消所有在途定时器并清空订阅，避免重载插件时出现幽灵回调。
    this.eventDebouncer?.cancelAll();
    for (const id of this.seedTimers) window.clearTimeout(id);
    this.seedTimers.clear();
    this.justCreated.clear();
    this.api?.clear();
    // onunload 不会被 await，这里尽力而为地落一次配置。
    void this.savePluginData();
  }

  // ---------------------------------------------------------------- 数据

  private async loadDataSafe(): Promise<void> {
    const raw: unknown = await this.loadData();
    const { data, warnings } = normalizeData(raw);
    this.data = data;
    for (const warning of warnings) {
      console.warn(`[note-frontmatter-manager] 配置：${warning}`);
    }
  }

  async savePluginData(): Promise<boolean> {
    try {
      await this.saveData(this.data);
      return true;
    } catch (error) {
      console.error(
        `[note-frontmatter-manager] 配置保存失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  private debounceMs(): number {
    const value = this.data?.settings?.debounceMs;
    return typeof value === "number" && value >= 0
      ? value
      : DEFAULT_SETTINGS.debounceMs;
  }

  // ---------------------------------------------------------------- 对外

  getPluginData(): PluginData {
    return this.data;
  }

  /** 配置变更后的重建（防抖时长等）。 */
  onConfigChanged(): void {
    this.eventDebouncer.cancelAll();
    this.eventDebouncer = new PathDebouncer(this.debounceMs());
  }

  // ---------------------------------------------------------------- 事件

  private registerEvents(): void {
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile)) return;
        // 自写回显必须在事件入口消费，不能放到防抖之后用时间窗判断。
        if (this.writer.consumeEcho(file.path)) return;
        // create 事件可能早于布局就绪，或被编辑器首轮保存抢占；
        // 对刚创建且还没有 type 的文件，modify 时再补种一次。
        this.seedIfFresh(file);
        this.debounce(file.path);
      }),
    );

    // 新建文件：只靠 ctime 新鲜度判断（不再依赖布局就绪回调，
    // 否则启动期间创建的第一篇笔记会被漏掉）。
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (!(file instanceof TFile)) return;
        if (!this.data.settings.seedTypeOnCreate) return;
        if (!shouldManagePath(file.path)) return;
        this.scheduleSeed(file);
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!(file instanceof TFile)) return;
        this.writer.forget(oldPath);
        this.eventDebouncer.cancel(oldPath);
        if (this.seeded.delete(oldPath)) this.seeded.add(file.path);
        if (this.justCreated.delete(oldPath)) this.justCreated.add(file.path);
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.writer.forget(file.path);
        this.eventDebouncer.cancel(file.path);
        this.queues.delete(file.path);
        this.seeded.delete(file.path);
      }),
    );
  }

  /**
   * create 事件本身不可靠：ctime 可能尚未就绪，编辑器也可能抢先持有空缓冲区。
   * 这里登记路径并做两次定时重试（150ms / 700ms），10 秒后清理。
   */
  private scheduleSeed(file: TFile): void {
    const path = file.path;
    this.justCreated.add(path);
    void this.runSeed(file);
    for (const delay of [150, 700]) {
      const id = window.setTimeout(() => {
        this.seedTimers.delete(id);
        const current = this.app.vault.getFileByPath(path);
        if (current && this.justCreated.has(path)) void this.runSeed(current);
      }, delay);
      this.seedTimers.add(id);
    }
    const cleanup = window.setTimeout(() => {
      this.seedTimers.delete(cleanup);
      this.justCreated.delete(path);
    }, FRESH_CREATE_MS);
    this.seedTimers.add(cleanup);
  }

  /** modify 入口：刚 create 过（集合命中）或 ctime 新鲜且没有 type 键时补种。 */
  private seedIfFresh(file: TFile): void {
    if (!this.data.settings.seedTypeOnCreate) return;
    if (!shouldManagePath(file.path)) return;
    if (
      !this.justCreated.has(file.path) &&
      Date.now() - file.stat.ctime > FRESH_CREATE_MS
    ) {
      return;
    }
    void this.runSeed(file);
  }

  private async runSeed(file: TFile): Promise<void> {
    if (this.seeded.has(file.path)) return;
    try {
      const outcome = await seedTypeField(
        { app: this.app, writer: this.writer },
        file,
      );
      if (outcome?.wrote) this.seeded.add(file.path);
    } catch (error) {
      console.warn(
        `[note-frontmatter-manager] 写入类型种子 ${file.path} 失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 防抖后按路径重新取一次文件对象（可能已被重命名或删除）。 */
  private debounce(path: string): void {
    this.eventDebouncer.push(path, () => {
      const current = this.app.vault.getAbstractFileByPath(path);
      if (current instanceof TFile) void this.enqueue(current);
    });
  }

  /** 同一路径的评估串行化：避免两个事件并发读改写同一个文件。 */
  private enqueue(file: TFile): Promise<void> {
    const previous = this.queues.get(file.path) ?? Promise.resolve();
    const run = () => this.runProcess(file);
    const next = previous.then(run, run);
    this.queues.set(file.path, next);
    void next.finally(() => {
      if (this.queues.get(file.path) === next) this.queues.delete(file.path);
    });
    return next;
  }

  private async runProcess(file: TFile): Promise<void> {
    try {
      await this.processor.process(file);
    } catch (error) {
      console.warn(
        `[note-frontmatter-manager] 处理 ${file.path} 失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // ---------------------------------------------------------------- 命令

  private registerCommands(): void {
    this.addCommand({
      id: "commit-current-note",
      name: "确认当前笔记（标记为已确认）",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) void this.runCommit(file);
        return true;
      },
    });

    this.addCommand({
      id: "format-field-order",
      name: "格式化全库字段顺序",
      callback: () => void this.runFormatFieldOrder(),
    });

    this.addCommand({
      id: "format-current-field-order",
      name: "格式化当前文件字段顺序",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !shouldManagePath(file.path)) return false;
        if (!checking) void this.runFormatCurrentFieldOrder(file);
        return true;
      },
    });
  }

  /** 单文件版：已符合顺序时不写盘，方便绑快捷键反复按。 */
  private async runFormatCurrentFieldOrder(file: TFile): Promise<void> {
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter as
      | Record<string, unknown>
      | undefined;
    if (!frontmatter) {
      new Notice("当前文件没有前置属性，无需格式化");
      return;
    }
    if (isOrdered(frontmatter)) {
      new Notice("当前文件字段顺序已符合契约");
      return;
    }
    const outcome = await this.writer.reorderOnly(file);
    new Notice(
      outcome.wrote
        ? "已格式化当前文件字段顺序"
        : `格式化失败：${outcome.detail ?? "未知原因"}`,
    );
  }

  /** 只重排顺序不合规的文件；只读扫描，避免全库写盘。 */
  private async runFormatFieldOrder(): Promise<void> {
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((file) => shouldManagePath(file.path));
    const result = await formatAllFieldOrder({
      files,
      readFrontmatter: (file) =>
        (this.app.metadataCache.getFileCache(file)?.frontmatter as
          | Record<string, unknown>
          | undefined) ?? null,
      reorderFile: (file) => this.writer.reorderOnly(file),
    });
    const failed = result.failed > 0 ? `，失败 ${result.failed} 篇` : "";
    new Notice(
      `字段顺序：扫描 ${result.scanned} 篇，重排 ${result.reordered} 篇${failed}`,
    );
  }

  private async runCommit(file: TFile): Promise<void> {
    const result = await commitCurrentNote(
      {
        app: this.app,
        writer: this.writer,
        hooks: () => this.api.commitHookList(),
        now: () => Date.now(),
        generateId: () => generateUuid().value,
      },
      file,
    );

    if (result.committed) {
      new Notice("已确认：committed = true");
      return;
    }
    switch (result.reason) {
      case "already-committed":
        new Notice("该笔记已是已确认状态，无需重复确认");
        break;
      case "not-note":
        new Notice("当前笔记的 type 为空或不是 note，本插件不处理");
        break;
      case "hook-failed":
        new Notice(`确认失败（提交钩子未通过）：${result.detail ?? ""}`);
        break;
      case "write-failed":
        new Notice(`确认失败（写入未成功）：${result.detail ?? ""}`);
        break;
      default:
        new Notice(`确认失败：${result.reason ?? "未知原因"}`);
        break;
    }
  }
}
