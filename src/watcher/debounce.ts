/**
 * 通用按路径防抖（《开发落地.md》§6.1、§6.2）。
 *
 * 职责单一：把密集事件合并为"最后一次"。不承担变更检测职责
 * （检测已由幂等写入消除，见《架构设计.md》§2.2）。
 *
 * 纯逻辑：计时器通过依赖注入，便于单测用假时钟驱动。
 *
 * 注意：这里刻意不使用 TS 的"构造函数参数属性"（`constructor(private x)`），
 * 因为 Node 的类型擦除模式不支持该语法，而纯逻辑层要能直接被 `node` 运行。
 */

export interface TimerHandle {
  cancel: () => void;
}

export interface Scheduler {
  /** 延迟 delayMs 后执行 fn，返回可取消的句柄。 */
  schedule: (fn: () => void, delayMs: number) => TimerHandle;
}

/** 基于 setTimeout 的默认调度器。 */
export const realScheduler: Scheduler = {
  schedule(fn, delayMs) {
    const id = setTimeout(fn, delayMs);
    return { cancel: () => clearTimeout(id) };
  },
};

export class PathDebouncer {
  private readonly delayMs: number;
  private readonly scheduler: Scheduler;
  private readonly pending = new Map<string, TimerHandle>();

  constructor(delayMs: number, scheduler: Scheduler = realScheduler) {
    this.delayMs = delayMs;
    this.scheduler = scheduler;
  }

  /**
   * 把一次事件合并进该路径的待执行集合。
   *
   * - 已有在途任务 → 取消并用最新一次回调重建（取最后一次参数语义）；
   * - 到期后自动清理该路径的句柄。
   */
  push(path: string, run: () => void | Promise<void>): void {
    const existing = this.pending.get(path);
    if (existing) existing.cancel();

    const handle = this.scheduler.schedule(() => {
      this.pending.delete(path);
      void run();
    }, this.delayMs);

    this.pending.set(path, handle);
  }

  /** 该路径是否有在途任务。 */
  has(path: string): boolean {
    return this.pending.has(path);
  }

  /** 取消某路径的在途任务。 */
  cancel(path: string): void {
    const handle = this.pending.get(path);
    if (!handle) return;
    handle.cancel();
    this.pending.delete(path);
  }

  /** 取消全部在途任务（插件卸载时调用，避免残留定时器）。 */
  cancelAll(): void {
    for (const handle of this.pending.values()) handle.cancel();
    this.pending.clear();
  }

  /** 在途路径数量（诊断用）。 */
  size(): number {
    return this.pending.size;
  }
}
