/**
 * 自写回显守卫。
 *
 * Obsidian 的 `vault.modify` 事件不带来源信息：本插件自己的写入也会触发它。
 * 约定：写入前在路径上登记「接下来的一次 modify 是本插件写入的回显」，
 * 事件入口调用 `consume` 消费掉它。
 *
 * 三条性质：
 * - 只消费一次：一次写入对应一次 modify；
 * - 带过期时间：回显未在 TTL 内到达时令牌失效，该事件按真实变更处理
 *   （失败方向是多标一次未确认，而不是漏标）；
 * - 可撤销：写入失败时调用 `cancel`，不吞掉用户的下一次真实编辑。
 *
 * 纯逻辑，不引用 Obsidian；时间通过参数注入，便于单测。
 */
export class EchoGuard {
  private readonly ttlMs: number;
  private readonly pending = new Map<string, number>();

  constructor(ttlMs = 1000) {
    this.ttlMs = ttlMs;
  }

  /** 写入前登记回显令牌。 */
  arm(path: string, now = Date.now()): void {
    this.pending.set(path, now + this.ttlMs);
  }

  /** 写入失败时撤销令牌。 */
  cancel(path: string): void {
    this.pending.delete(path);
  }

  /**
   * 事件入口调用：本次 modify 若是回显则消费并返回 true。
   * 令牌过期时删除并返回 false（按真实变更处理）。
   */
  consume(path: string, now = Date.now()): boolean {
    const expiresAt = this.pending.get(path);
    if (expiresAt === undefined) return false;
    this.pending.delete(path);
    return now <= expiresAt;
  }

  /** 路径被删除或改名时清理状态。 */
  forget(path: string): void {
    this.pending.delete(path);
  }
}
