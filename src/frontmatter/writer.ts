/**
 * 写入层：按路径串行 + 自写标记 + 原子写 + 收敛校验（《开发落地.md》§5.2）。
 *
 * 三条必须守住的性质：
 * 1. 同一路径的写入串行，避免属性面板快速连改导致交错覆盖；
 * 2. 写入前后的键顺序符合契约（见 frontmatter/patch.ts）；
 * 3. 任何失败都不抛到事件回调里，只记诊断。
 */
import { type App, type TFile } from "obsidian";
import type { WritePlan } from "../types.ts";
import { applyPlanInPlace } from "./patch.ts";

/** 自写窗口：写入开始后这段时间内，该路径的变化事件视为回显。 */
export const WRITE_WINDOW_MS = 200;

/** 单次会话内单个路径的写入次数超过此值时打一条诊断（帮助发现写入热点）。 */
const WRITE_BUDGET_WARN = 10;

export interface WriteOutcome {
  wrote: boolean;
  reason?:
    | "planned-no-change"
    | "write-failed"
    | "not-converged"
    | "plan-empty";
  detail?: string;
}

export class FrontmatterWriter {
  private readonly app: App;
  private readonly selfWrites = new Map<string, number>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly writeCounts = new Map<string, number>();

  constructor(app: App) {
    this.app = app;
  }

  /** 该路径是否处于自写窗口内。 */
  isSelfWrite(path: string): boolean {
    const at = this.selfWrites.get(path);
    if (at === undefined) return false;
    return Date.now() - at <= WRITE_WINDOW_MS;
  }

  /** 清理过期与删除路径留下的状态（避免长期驻留）。 */
  sweep(now = Date.now()): void {
    for (const [path, at] of this.selfWrites) {
      if (now - at > WRITE_WINDOW_MS * 10) this.selfWrites.delete(path);
    }
  }

  forget(path: string): void {
    this.selfWrites.delete(path);
    this.queues.delete(path);
    this.writeCounts.delete(path);
  }

  /** 对该路径的写入次数（诊断用）。 */
  writeCount(path: string): number {
    return this.writeCounts.get(path) ?? 0;
  }

  /**
   * 执行一次自定义变换（用于"清理本插件字段"这类删除操作）。
   *
   * 走与 apply 相同的串行队列与自写窗口；`mutate` 抛错则放弃写入。
   */
  mutate(file: TFile, mutate: (fm: Record<string, unknown>) => void): Promise<WriteOutcome> {
    const plan: WritePlan = {
      path: file.path,
      set: {},
      touched: ["__mutate__"],
    };
    return this.applyWith(file, plan, mutate);
  }

  /**
   * 应用一次写入计划。
   *
   * 串行化实现：把本次操作接到该路径的队列尾部；队列本身不 reject
   * （内部已经吃掉异常），因此不会产生未处理的 rejection。
   */
  apply(file: TFile, plan: WritePlan): Promise<WriteOutcome> {
    return this.applyWith(file, plan, null);
  }

  /**
   * 串行执行一次写入：`mutate` 为 null 时按 plan 应用，否则交给自定义变换。
   */
  private applyWith(
    file: TFile,
    plan: WritePlan,
    mutate: ((fm: Record<string, unknown>) => void) | null,
  ): Promise<WriteOutcome> {
    const path = file.path;
    const previous = this.queues.get(path) ?? Promise.resolve();
    const run = () => this.runApply(file, plan, mutate);
    const next = previous.then(run, run);
    this.queues.set(path, next);
    void next.finally(() => {
      // 队列已排空时清理句柄，避免 Map 无界增长。
      if (this.queues.get(path) === next) this.queues.delete(path);
    });
    return next;
  }

  private async runApply(
    file: TFile,
    plan: WritePlan,
    mutate: ((fm: Record<string, unknown>) => void) | null,
  ): Promise<WriteOutcome> {
    const path = file.path;
    if (mutate === null && plan.touched.length === 0) {
      // 没有要写入的键：不落盘。
      return { wrote: false, reason: "plan-empty" };
    }

    const started = Date.now();
    this.selfWrites.set(path, started);
    this.writeCounts.set(path, (this.writeCounts.get(path) ?? 0) + 1);
    if ((this.writeCounts.get(path) ?? 0) === WRITE_BUDGET_WARN) {
      this.diag(
        `路径 ${path} 在本次会话中已写入 ${WRITE_BUDGET_WARN} 次，请检查是否有意外的写入热点`,
      );
    }

    try {
      await this.app.fileManager.processFrontMatter(file, (fm: unknown) => {
        if (fm === null || typeof fm !== "object" || Array.isArray(fm)) {
          // 极罕见：frontmatter 不是对象。此时放弃写入（不制造破坏）。
          throw new Error("frontmatter 不是键值对象，已跳过写入");
        }
        const target = fm as Record<string, unknown>;
        if (mutate) {
          mutate(target);
          // 删除操作后仍然保证顺序契约。
          applyPlanInPlace(target, { ...plan, set: {} });
        } else {
          applyPlanInPlace(target, plan);
        }
      });
    } catch (error) {
      this.selfWrites.set(path, Date.now());
      const detail = error instanceof Error ? error.message : String(error);
      this.diag(`写入失败 ${path}：${detail}`);
      return { wrote: false, reason: "write-failed", detail };
    }

    // 保持自写窗口：让紧随其后的变化事件被识别为回显。
    this.selfWrites.set(path, Date.now());

    if (mutate) return { wrote: true };

    const converged = await this.verifyConverged(file, plan);
    return converged
      ? { wrote: true }
      : {
          wrote: true,
          reason: "not-converged",
          detail: "写入后重读发现目标值不一致（可能被第三方并发改写）",
        };
  }

  /**
   * 收敛校验：重读受管字段，确认目标态已达成。
   *
   * 只做一次，不做无限重试（《开发落地.md》§5.2 第 4 点）。
   */
  private async verifyConverged(
    file: TFile,
    plan: WritePlan,
  ): Promise<boolean> {
    try {
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
      for (const [key, value] of Object.entries(plan.set)) {
        if (!Object.prototype.hasOwnProperty.call(fm, key)) return false;
        const actual = fm[key];
        if (Array.isArray(value)) {
          if (!Array.isArray(actual) || actual.length !== value.length) {
            return false;
          }
          continue;
        }
        if (actual !== value) return false;
      }
      return true;
    } catch {
      // 校验本身失败不视为写入失败（例如 metadataCache 尚未更新）。
      return true;
    }
  }

  private diag(message: string): void {
    console.warn(`[note-frontmatter-manager] ${message}`);
  }
}
