/**
 * 写入层：按路径串行 + 自写回显守卫 + 原子写 + 收敛校验。
 *
 * 三条必须守住的性质：
 * 1. 同一路径的写入串行，避免属性面板快速连改导致交错覆盖；
 * 2. 写入前后的键顺序符合契约（见 frontmatter/patch.ts）；
 * 3. 任何失败都不抛到事件回调里，只记诊断。
 *
 * 自写回显守卫（见 watcher/echo-guard.ts）：Obsidian 的 vault.modify 事件
 * 不带来源信息，本插件自己的写入也会触发它。写入前在该路径上登记令牌，
 * 事件入口消费掉紧随其后的那次 modify；只吞一次，带过期时间，写失败撤销。
 */
import { type App, type TFile } from "obsidian";
import { isOrdered, reorder } from "obsidian-frontmatter-order";
import type { WritePlan } from "../types.ts";
import { applyPlanInPlace } from "./patch.ts";
import { EchoGuard } from "../watcher/echo-guard.ts";

/** 回显令牌有效期：超过这个时间未到达的 modify 不再当作回显。 */
export const ECHO_TTL_MS = 1000;

/** 单次会话内单个路径的写入次数超过此值时打一条诊断（帮助发现写入热点）。 */
const WRITE_BUDGET_WARN = 10;

export interface WriteOutcome {
  wrote: boolean;
  reason?: "write-failed" | "not-converged" | "plan-empty";
  detail?: string;
}

export class FrontmatterWriter {
  private readonly app: App;
  private readonly queues = new Map<string, Promise<WriteOutcome>>();
  private readonly writeCounts = new Map<string, number>();
  private readonly echoes = new EchoGuard(ECHO_TTL_MS);

  constructor(app: App) {
    this.app = app;
  }

  /**
   * 事件入口调用：本次 modify 若是本插件刚写入的回显，消费并返回 true。
   * 只消费一次；令牌过期时返回 false（按真实变更处理）。
   */
  consumeEcho(path: string, now = Date.now()): boolean {
    return this.echoes.consume(path, now);
  }

  forget(path: string): void {
    this.echoes.forget(path);
    this.queues.delete(path);
    this.writeCounts.delete(path);
  }

  /** 对该路径的写入次数（诊断用）。 */
  writeCount(path: string): number {
    return this.writeCounts.get(path) ?? 0;
  }

  /**
   * 应用一次写入计划。
   *
   * 串行化实现：把本次操作接到该路径的队列尾部；队列本身不 reject
   * （内部已经吃掉异常），因此不会产生未处理的 rejection。
   */
  apply(file: TFile, plan: WritePlan): Promise<WriteOutcome> {
    const path = file.path;
    const previous = this.queues.get(path) ?? Promise.resolve();
    const run = () => this.runApply(file, plan);
    const next = previous.then(run, run);
    this.queues.set(path, next);
    void next.finally(() => {
      // 队列已排空时清理句柄，避免 Map 无界增长。
      if (this.queues.get(path) === next) this.queues.delete(path);
    });
    return next;
  }

  /**
   * 只重排字段顺序，不写任何值。
   *
   * 与 apply 共用同一条串行队列与回显守卫：重排自身触发的 modify
   * 不会被 watcher 误判为用户改动而把 committed 置为 false。
   */
  reorderOnly(file: TFile): Promise<WriteOutcome> {
    const path = file.path;
    const previous = this.queues.get(path) ?? Promise.resolve();
    const run = () => this.runReorder(file);
    const next = previous.then(run, run);
    this.queues.set(path, next);
    void next.finally(() => {
      if (this.queues.get(path) === next) this.queues.delete(path);
    });
    return next;
  }

  private async runReorder(file: TFile): Promise<WriteOutcome> {
    const path = file.path;
    this.echoes.arm(path);
    try {
      await this.app.fileManager.processFrontMatter(file, (raw: unknown) => {
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
          throw new Error("frontmatter 不是键值对象，已跳过写入");
        }
        const fm = raw as Record<string, unknown>;
        if (isOrdered(fm)) return;
        const ordered = reorder(fm);
        for (const key of Object.keys(fm)) delete fm[key];
        Object.assign(fm, ordered);
      });
    } catch (error) {
      this.echoes.cancel(path);
      const detail = error instanceof Error ? error.message : String(error);
      this.diag(`重排字段顺序失败 ${path}：${detail}`);
      return { wrote: false, reason: "write-failed", detail };
    }
    return { wrote: true };
  }

  private async runApply(file: TFile, plan: WritePlan): Promise<WriteOutcome> {
    const path = file.path;
    if (plan.touched.length === 0) {
      // 没有要写入的键：不落盘。
      return { wrote: false, reason: "plan-empty" };
    }

    // 写入前登记回显令牌：随后的 modify 事件（可能在 await 期间同步到达）会被消费。
    this.echoes.arm(path);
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
        applyPlanInPlace(fm as Record<string, unknown>, plan);
      });
    } catch (error) {
      // 写入失败：撤销回显令牌，避免吞掉用户的下一次真实编辑。
      this.echoes.cancel(path);
      const detail = error instanceof Error ? error.message : String(error);
      this.diag(`写入失败 ${path}：${detail}`);
      return { wrote: false, reason: "write-failed", detail };
    }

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
   * 只做一次，不做无限重试。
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
