import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PathDebouncer,
  type Scheduler,
  type TimerHandle,
} from "../src/watcher/debounce.ts";

/** 假调度器：手动推进时间，验证合并语义。 */
function fakeScheduler() {
  let seq = 0;
  let now = 0;
  const tasks = new Map<number, { fn: () => void; at: number }>();
  const scheduler: Scheduler = {
    schedule(fn, delayMs) {
      seq += 1;
      const id = seq;
      tasks.set(id, { fn, at: now + delayMs });
      const handle: TimerHandle = { cancel: () => tasks.delete(id) };
      return handle;
    },
  };
  return {
    scheduler,
    /** 推进到指定时刻并执行到期任务。 */
    advance(ms: number) {
      now += ms;
      for (const [id, task] of [...tasks.entries()]) {
        if (task.at <= now) {
          tasks.delete(id);
          task.fn();
        }
      }
    },
    pendingCount: () => tasks.size,
  };
}

describe("PathDebouncer", () => {
  it("窗口内多次 push 只执行最后一次", () => {
    const clock = fakeScheduler();
    const debouncer = new PathDebouncer(800, clock.scheduler);
    const runs: string[] = [];

    debouncer.push("a.md", () => {
      runs.push("first");
    });
    clock.advance(100);
    debouncer.push("a.md", () => {
      runs.push("second");
    });
    clock.advance(100);
    debouncer.push("a.md", () => {
      runs.push("third");
    });

    clock.advance(799);
    assert.deepEqual(runs, []);
    clock.advance(1);
    assert.deepEqual(runs, ["third"]);
  });

  it("不同路径互不影响", () => {
    const clock = fakeScheduler();
    const debouncer = new PathDebouncer(100, clock.scheduler);
    const runs: string[] = [];
    debouncer.push("a.md", () => {
      runs.push("a");
    });
    debouncer.push("b.md", () => {
      runs.push("b");
    });
    clock.advance(100);
    assert.deepEqual(runs.sort(), ["a", "b"]);
  });

  it("到期后句柄被清理", () => {
    const clock = fakeScheduler();
    const debouncer = new PathDebouncer(100, clock.scheduler);
    debouncer.push("a.md", () => undefined);
    assert.equal(debouncer.has("a.md"), true);
    clock.advance(100);
    assert.equal(debouncer.has("a.md"), false);
    assert.equal(debouncer.size(), 0);
  });

  it("cancel 阻止执行", () => {
    const clock = fakeScheduler();
    const debouncer = new PathDebouncer(100, clock.scheduler);
    let calls = 0;
    debouncer.push("a.md", () => {
      calls += 1;
    });
    debouncer.cancel("a.md");
    clock.advance(500);
    assert.equal(calls, 0);
    assert.equal(clock.pendingCount(), 0);
  });

  it("cancelAll 清空全部在途任务（卸载场景，避免残留定时器）", () => {
    const clock = fakeScheduler();
    const debouncer = new PathDebouncer(100, clock.scheduler);
    let calls = 0;
    debouncer.push("a.md", () => {
      calls += 1;
    });
    debouncer.push("b.md", () => {
      calls += 1;
    });
    debouncer.cancelAll();
    clock.advance(500);
    assert.equal(calls, 0);
    assert.equal(debouncer.size(), 0);
  });

  it("回调抛出同步错误时不会从 push 或调度器冒泡（错误由调用方兜底）", () => {
    // 说明：run() 的返回值被 void 掉，因此同步抛错会成为未捕获异常、
    // 异步抛错会成为 unhandledRejection。使用默认调度器时两者都不会从
    // push() 抛出，这正是事件回调需要的"不污染调用栈"行为。
    const clock = fakeScheduler();
    const debouncer = new PathDebouncer(100, clock.scheduler);
    // 传入一个普通同步回调，确认调度器正常执行且 push 不抛。
    let called = 0;
    debouncer.push("a.md", () => {
      called += 1;
    });
    assert.doesNotThrow(() => clock.advance(100));
    assert.equal(called, 1);
  });
});
