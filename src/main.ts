/**
 * 插件入口：事件订阅、命令注册、设置页。
 *
 * 写入行为完全由 Processor / actions 承担；这里只负责接线与生命周期，
 * 尤其保证 onunload 之后不留任何定时器或事件订阅。
 */
import { Notice, Plugin, TFile } from "obsidian";
import { PathDebouncer } from "./watcher/debounce.ts";
import { FrontmatterWriter } from "./frontmatter/writer.ts";
import { Processor, type ProcessOutcome } from "./processor.ts";
import { PluginApi } from "./plugin-api.ts";
import { DEFAULT_SETTINGS, normalizeData, type PluginData } from "./settings.ts";
import { generateUuid } from "./lib/uuid.ts";
import { SettingsTab } from "./ui/settings-tab.ts";
import { cleanupManagedFields, commitCurrentNote } from "./actions/commit.ts";
import { seedTypeField } from "./actions/seed.ts";
import { shouldManagePath } from "./watcher/scope.ts";
import type { ChangeSource } from "./types.ts";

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
  private layoutReady = false;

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

    // 加载期会为已有文件发出 create 事件；只在布局就绪后处理新建事件。
    this.app.workspace.onLayoutReady(() => {
      this.layoutReady = true;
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
        this.debounce(file.path, "file-modified");
      }),
    );

    // 新建文件：布局就绪后、且文件确实是刚创建的，才种下空的 type 键。
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (!this.layoutReady) return;
        if (!(file instanceof TFile)) return;
        if (!this.data.settings.seedTypeOnCreate) return;
        if (!shouldManagePath(file.path)) return;
        if (Date.now() - file.stat.ctime > FRESH_CREATE_MS) return;
        void this.runSeed(file);
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!(file instanceof TFile)) return;
        this.writer.forget(oldPath);
        this.eventDebouncer.cancel(oldPath);
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.writer.forget(file.path);
        this.eventDebouncer.cancel(file.path);
        this.queues.delete(file.path);
      }),
    );
  }

  private async runSeed(file: TFile): Promise<void> {
    try {
      await seedTypeField({ app: this.app, writer: this.writer }, file);
    } catch (error) {
      console.warn(
        `[note-frontmatter-manager] 写入类型种子 ${file.path} 失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 防抖后按路径重新取一次文件对象（可能已被重命名或删除）。 */
  private debounce(path: string, source: ChangeSource): void {
    this.eventDebouncer.push(path, () => {
      const current = this.app.vault.getAbstractFileByPath(path);
      if (current instanceof TFile) void this.enqueue(current, source);
    });
  }

  /** 同一路径的评估串行化：避免两个事件并发读改写同一个文件。 */
  private enqueue(file: TFile, source: ChangeSource): Promise<void> {
    const previous = this.queues.get(file.path) ?? Promise.resolve();
    const run = async () => {
      const outcome = await this.runProcess(file, source);
      if (source === "explicit" && outcome && !outcome.acted) {
        if (outcome.reason === "not-note") {
          new Notice("当前笔记的 type 为空或不是 note，本插件不处理");
        }
      }
    };
    const next = previous.then(run, run);
    this.queues.set(file.path, next);
    void next.finally(() => {
      if (this.queues.get(file.path) === next) this.queues.delete(file.path);
    });
    return next;
  }

  private async runProcess(
    file: TFile,
    source: ChangeSource,
  ): Promise<ProcessOutcome | undefined> {
    try {
      return await this.processor.process(file, source);
    } catch (error) {
      console.warn(
        `[note-frontmatter-manager] 处理 ${file.path} 失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  // ---------------------------------------------------------------- 命令

  private registerCommands(): void {
    this.addCommand({
      id: "init-current-note",
      name: "初始化当前笔记的前置属性",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) void this.enqueue(file, "explicit");
        return true;
      },
    });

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
      id: "cleanup-current-note",
      name: "清理当前笔记的业务属性（保留 type 与 id）",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) void this.runCleanup(file);
        return true;
      },
    });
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

  private async runCleanup(file: TFile): Promise<void> {
    const result = await cleanupManagedFields(
      {
        app: this.app,
        writer: this.writer,
        hooks: () => [],
        now: () => Date.now(),
        generateId: () => generateUuid().value,
      },
      file,
    );
    if (result.cleaned) {
      new Notice(`已移除字段：${result.removed.join("、")}`);
      return;
    }
    new Notice("没有可移除的字段");
  }
}
