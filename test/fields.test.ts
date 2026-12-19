import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildWritePlan,
  isNoteType,
  managedFieldNames,
  readTypeValue,
} from "../src/policy/fields.ts";
import { classify } from "../src/watcher/classify.ts";
import type { Observation, WritePlan } from "../src/types.ts";

const NOW = "2026-12-19T21:00:00";
const ID = "11111111-2222-4333-8444-555555555555";

/** 字段齐全的 note 笔记（用于只测 committed 行为的场景）。 */
const FULL = {
  type: "note",
  id: "x",
  aliases: [],
  tags: [],
  ctime: "2026-01-01T00:00:00",
  mtime: "2026-01-02T00:00:00",
  committed: true,
};

function obs(
  frontmatter: Record<string, unknown>,
  overrides: Partial<Observation> = {},
): Observation {
  return {
    path: "note.md",
    source: "editor-changed",
    hasFrontmatter: true,
    frontmatter,
    stat: { ctime: Date.UTC(2026, 0, 2, 3, 4, 5), mtime: Date.UTC(2026, 0, 3, 3, 4, 5) },
    selfWrite: false,
    autoMarkDirty: true,
    ...overrides,
  };
}

function planFor(
  frontmatter: Record<string, unknown>,
  overrides: Partial<Observation> = {},
): WritePlan | null {
  const o = obs(frontmatter, overrides);
  return buildWritePlan({
    obs: o,
    change: classify(o),
    timestamp: NOW,
    generateId: () => ID,
  });
}

describe("readTypeValue / isNoteType", () => {
  it("缺失、空串、note、大小写与空白都算 note 类型", () => {
    assert.equal(readTypeValue({}), "");
    assert.equal(isNoteType({}), true);
    assert.equal(isNoteType({ type: "" }), true);
    assert.equal(isNoteType({ type: "   " }), true);
    assert.equal(isNoteType({ type: "note" }), true);
    assert.equal(isNoteType({ type: "Note" }), true);
    assert.equal(isNoteType({ type: " note " }), true);
  });

  it("其他类型不由本插件管理", () => {
    assert.equal(isNoteType({ type: "card" }), false);
    assert.equal(isNoteType({ type: "post" }), false);
  });

  it("非字符串 type 视为未声明", () => {
    assert.equal(readTypeValue({ type: 123 }), "");
    assert.equal(isNoteType({ type: null }), true);
  });
});

describe("buildWritePlan 补齐", () => {
  it("非 note 类型完全无操作", () => {
    assert.equal(planFor({ type: "card" }), null);
    assert.equal(
      planFor({ type: "card" }, { source: "explicit" }),
      null,
    );
  });

  it("首次编辑：补齐 type、id、aliases、tags、ctime、mtime、committed", () => {
    const plan = planFor({});
    assert.ok(plan);
    assert.equal(plan.set.type, "note");
    assert.equal(plan.set.id, ID);
    assert.deepEqual(plan.set.aliases, []);
    assert.deepEqual(plan.set.tags, []);
    assert.equal(plan.set.committed, false);
    assert.equal(typeof plan.set.ctime, "string");
    assert.equal(typeof plan.set.mtime, "string");
  });

  it("已存在的字段一律不覆盖（迁移的历史时间、已有别名）", () => {
    const plan = planFor(
      {
        type: "note",
        id: "old-id",
        aliases: ["完整标题"],
        tags: ["x"],
        ctime: "2016-01-01T00:00:00",
        mtime: "2016-02-01T00:00:00",
        committed: false,
      },
      { source: "explicit" },
    );
    assert.equal(plan, null);
  });

  it("只补缺失字段，已有值保留", () => {
    const plan = planFor(
      { type: "note", aliases: ["完整标题"], ctime: "2016-01-01T00:00:00" },
      { source: "explicit" },
    );
    assert.ok(plan);
    assert.equal(plan.set.aliases, undefined);
    assert.equal(plan.set.ctime, undefined);
    assert.equal(plan.set.id, ID);
    assert.equal(plan.set.committed, false);
  });

  it("缺失 type 的笔记在允许补全时写成 note", () => {
    const plan = planFor({ aliases: [] }, { source: "explicit" });
    assert.ok(plan);
    assert.equal(plan.set.type, "note");
  });

  it("file-modified 不允许补字段", () => {
    assert.equal(planFor({}, { source: "file-modified" }), null);
    assert.equal(
      planFor({ type: "note" }, { source: "file-modified" }),
      null,
    );
  });

  it("mtime 初值取文件系统 mtime 与当前时刻的较新者", () => {
    const future = new Date(2027, 0, 1, 0, 0, 0).getTime();
    const plan = planFor(
      {},
      {
        source: "explicit",
        stat: { ctime: new Date(2026, 0, 1).getTime(), mtime: future },
      },
    );
    assert.ok(plan);
    assert.equal(plan.set.mtime, "2027-01-01T00:00:00");
  });

  it("文件时间不可解析时 ctime 保持缺失", () => {
    const plan = planFor(
      {},
      { source: "explicit", stat: { ctime: 0, mtime: 0 } },
    );
    assert.ok(plan);
    assert.equal(plan.set.ctime, undefined);
  });
});

describe("buildWritePlan committed 翻转", () => {
  it("编辑器输入：true → false", () => {
    const plan = planFor({ type: "note", id: "x", committed: true });
    assert.ok(plan);
    assert.equal(plan.set.committed, false);
  });

  it("文件改写：true → false（只翻 committed，不补字段）", () => {
    const plan = planFor(
      { type: "note", id: "x", committed: true },
      { source: "file-modified" },
    );
    assert.ok(plan);
    assert.deepEqual(plan.set, { committed: false });
  });

  it("已是 false 时不重复写", () => {
    assert.equal(
      planFor({ ...FULL, committed: false }, { source: "file-modified" }),
      null,
    );
  });

  it("committed 缺失时不会凭空写入", () => {
    const plan = planFor(
      { type: "note", id: "x" },
      { source: "file-modified" },
    );
    assert.equal(plan, null);
  });

  it("自写回显不算变更", () => {
    assert.equal(planFor(FULL, { selfWrite: true }), null);
  });

  it("关闭自动标记开关后不翻 committed", () => {
    assert.equal(planFor(FULL, { autoMarkDirty: false }), null);
  });

  it("显式命令不算内容变更", () => {
    assert.equal(planFor(FULL, { source: "explicit" }), null);
  });
});

describe("managedFieldNames", () => {
  it("只包含 note 的七个字段，不含 category", () => {
    const names = managedFieldNames();
    assert.deepEqual(names, [
      "aliases",
      "tags",
      "type",
      "ctime",
      "mtime",
      "committed",
      "id",
    ]);
    assert.equal(names.includes("category"), false);
  });
});
