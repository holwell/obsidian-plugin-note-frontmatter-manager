import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCommitPlan } from "../src/policy/commit-plan.ts";

const NOW = "2026-12-19T23:50:00";
const ID = "11111111-2222-4333-8444-555555555555";

const FULL = {
  aliases: [],
  tags: [],
  type: "note",
  ctime: "2026-01-01T00:00:00",
  mtime: "2026-01-02T00:00:00",
  committed: false,
  id: "x",
};

function planFor(
  frontmatter: Record<string, unknown>,
  options: {
    stat?: { ctime: number; mtime: number };
    timestamp?: string;
  } = {},
) {
  return buildCommitPlan({
    path: "note.md",
    frontmatter,
    stat: options.stat ?? {
      ctime: Date.UTC(2026, 0, 2, 3, 4, 5),
      mtime: Date.UTC(2026, 0, 3, 3, 4, 5),
    },
    timestamp: options.timestamp ?? NOW,
    generateId: () => ID,
  });
}

describe("buildCommitPlan", () => {
  it("非 note 类型返回 null", () => {
    assert.equal(planFor({ type: "card", committed: false }), null);
    assert.equal(planFor({ type: "" }), null);
  });

  it("字段齐全且未确认：写 committed: true 与 mtime", () => {
    const result = planFor(FULL);
    assert.ok(result);
    assert.equal(result.confirming, true);
    assert.ok(result.plan);
    assert.deepEqual(result.plan.set, {
      committed: true,
      mtime: NOW,
    });
    assert.deepEqual(result.plan.touched.sort(), ["committed", "mtime"]);
  });

  it("字段齐全且已确认：无需写入（already-committed）", () => {
    const result = planFor({ ...FULL, committed: true });
    assert.deepEqual(result, { plan: null, confirming: false });
  });

  it("未确认且缺字段：确认的同时补齐 id、aliases、tags、ctime", () => {
    const result = planFor({ type: "note" });
    assert.ok(result);
    assert.equal(result.confirming, true);
    assert.ok(result.plan);
    assert.equal(result.plan.set.id, ID);
    assert.deepEqual(result.plan.set.aliases, []);
    assert.deepEqual(result.plan.set.tags, []);
    assert.equal(typeof result.plan.set.ctime, "string");
    assert.equal(result.plan.set.committed, true);
    assert.equal(result.plan.set.mtime, NOW);
  });

  it("已确认但缺字段：只补缺失字段，不重写 committed、不推进 mtime", () => {
    const { mtime: _omit, ...withoutMtime } = { ...FULL, committed: true };
    const result = planFor(withoutMtime);
    assert.ok(result);
    assert.equal(result.confirming, false);
    assert.ok(result.plan);
    assert.deepEqual(result.plan.set, { mtime: NOW });
    assert.equal("committed" in result.plan.set, false);
  });

  it("已确认但缺 ctime：只补 ctime，不碰 mtime 与 committed", () => {
    const { ctime: _omit, ...withoutCtime } = { ...FULL, committed: true };
    const result = planFor(withoutCtime);
    assert.ok(result);
    assert.equal(result.confirming, false);
    assert.ok(result.plan);
    assert.deepEqual(result.plan.touched, ["ctime"]);
    assert.equal("mtime" in result.plan.set, false);
    assert.equal("committed" in result.plan.set, false);
  });

  it("已有值一律不覆盖（历史 ctime、已有 aliases）", () => {
    const result = planFor({
      type: "note",
      aliases: ["完整标题"],
      ctime: "2016-01-01T00:00:00",
    });
    assert.ok(result?.plan);
    assert.equal(result.plan.set.aliases, undefined);
    assert.equal(result.plan.set.ctime, undefined);
    assert.equal(result.plan.set.id, ID);
    assert.equal(result.plan.set.committed, true);
  });

  it("mtime 绝不倒退：已有更晚的 mtime 时保留较新者", () => {
    const result = planFor(
      { ...FULL, mtime: "2027-01-01T00:00:00" },
      { timestamp: NOW },
    );
    assert.ok(result?.plan);
    assert.equal(result.plan.set.mtime, "2027-01-01T00:00:00");
  });
});
