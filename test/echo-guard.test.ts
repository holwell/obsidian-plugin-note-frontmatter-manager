import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EchoGuard } from "../src/watcher/echo-guard.ts";

describe("EchoGuard", () => {
  it("登记后消费一次回显，第二次不再是回显", () => {
    const guard = new EchoGuard(1000);
    guard.arm("a.md", 100);
    assert.equal(guard.consume("a.md", 110), true);
    assert.equal(guard.consume("a.md", 120), false);
  });

  it("未登记路径的 modify 是真实变更", () => {
    const guard = new EchoGuard(1000);
    assert.equal(guard.consume("a.md", 100), false);
  });

  it("令牌过期后不再吞事件", () => {
    const guard = new EchoGuard(1000);
    guard.arm("a.md", 100);
    assert.equal(guard.consume("a.md", 1101), false);
    // 过期令牌已被删除，不会影响后续事件
    assert.equal(guard.consume("a.md", 1102), false);
  });

  it("写入失败可撤销令牌，不吞用户下一次编辑", () => {
    const guard = new EchoGuard(1000);
    guard.arm("a.md", 100);
    guard.cancel("a.md");
    assert.equal(guard.consume("a.md", 110), false);
  });

  it("按路径隔离：A 文件的回显不影响 B 文件", () => {
    const guard = new EchoGuard(1000);
    guard.arm("a.md", 100);
    assert.equal(guard.consume("b.md", 110), false);
    assert.equal(guard.consume("a.md", 120), true);
  });

  it("删除/改名后清理令牌", () => {
    const guard = new EchoGuard(1000);
    guard.arm("a.md", 100);
    guard.forget("a.md");
    assert.equal(guard.consume("a.md", 110), false);
  });
});
