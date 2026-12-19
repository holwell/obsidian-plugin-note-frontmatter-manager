import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildWritePlan,
  isNoteType,
  managedFieldNames,
  needsTypeSeed,
  readTypeValue,
} from "../src/policy/fields.ts";
import type { ChangeSource, WritePlan } from "../src/types.ts";

const NOW = "2026-12-19T21:00:00";
const ID = "11111111-2222-4333-8444-555555555555";

/** 字段齐全、已确认的 note 笔记（用于只测 committed 行为的场景）。 */
const FULL = {
  aliases: [],
  tags: [],
  type: "note",
  ctime: "2026-01-01T00:00:00",
  mtime: "2026-01-02T00:00:00",
  committed: true,
  id: "x",
};

interface PlanOptions {
  trigger?: ChangeSource;
  stat?: { ctime: number; mtime: number };
  autoMarkDirty?: boolean;
}

function planFor(
  frontmatter: Record<string, unknown>,
  options: PlanOptions = {},
): WritePlan | null {
  return buildWritePlan({
    path: "note.md",
    frontmatter,
    stat: options.stat ?? {
      ctime: Date.UTC(2026, 0, 2, 3, 4, 5),
      mtime: Date.UTC(2026, 0, 3, 3, 4, 5),
    },
    timestamp: NOW,
    generateId: () => ID,
    trigger: options.trigger ?? "file-modified",
    autoMarkDirty: options.autoMarkDirty ?? true,
  });
}

describe("readTypeValue / isNoteType", () => {
  it("只有 type 为 note（大小写与空白不敏感）才归本插件", () => {
    assert.equal(readTypeValue({ type: "note" }), "note");
    assert.equal(isNoteType({ type: "note" }), true);
    assert.equal(isNoteType({ type: "Note" }), true);
    assert.equal(isNoteType({ type: " note " }), true);
  });

  it("缺失或空 type 是未定型，不归本插件", () => {
    assert.equal(readTypeValue({}), "");
    assert.equal(isNoteType({}), false);
    assert.equal(isNoteType({ type: "" }), false);
    assert.equal(isNoteType({ type: "   " }), false);
    assert.equal(isNoteType({ type: null }), false);
    assert.equal(isNoteType({ type: 123 }), false);
  });

  it("其他类型不由本插件管理", () => {
    assert.equal(isNoteType({ type: "card" }), false);
    assert.equal(isNoteType({ type: "post" }), false);
  });
});

describe("needsTypeSeed", () => {
  it("没有 type 键才需要种下空 type", () => {
    assert.equal(needsTypeSeed({}), true);
    assert.equal(needsTypeSeed({ aliases: [] }), true);
    assert.equal(needsTypeSeed({ type: "" }), false);
    assert.equal(needsTypeSeed({ type: "note" }), false);
    assert.equal(needsTypeSeed({ type: "card" }), false);
  });
});

describe("buildWritePlan 补齐", () => {
  it("未定型（空 type）完全无操作，即使显式命令也不碰", () => {
    assert.equal(planFor({ type: "" }), null);
    assert.equal(planFor({ type: "" }, { trigger: "explicit" }), null);
    assert.equal(planFor({}, { trigger: "explicit" }), null);
  });

  it("非 note 类型完全无操作", () => {
    assert.equal(planFor({ type: "card" }), null);
    assert.equal(planFor({ type: "card" }, { trigger: "explicit" }), null);
  });

  it("首次定型（type=note 且缺 id）：补齐 id、aliases、tags、ctime、mtime、committed，不写 type", () => {
    const plan = planFor({ type: "note" });
    assert.ok(plan);
    assert.equal(plan.set.type, undefined);
    assert.equal(plan.set.id, ID);
    assert.deepEqual(plan.set.aliases, []);
    assert.deepEqual(plan.set.tags, []);
    assert.equal(plan.set.committed, false);
    assert.equal(typeof plan.set.ctime, "string");
    assert.equal(typeof plan.set.mtime, "string");
  });

  it("首次定型时已有字段不覆盖（迁移的历史时间、已有别名）", () => {
    const plan = planFor({
      type: "note",
      aliases: ["完整标题"],
      tags: ["x"],
      ctime: "2016-01-01T00:00:00",
      mtime: "2016-02-01T00:00:00",
      committed: false,
    });
    assert.ok(plan);
    assert.equal(plan.set.aliases, undefined);
    assert.equal(plan.set.tags, undefined);
    assert.equal(plan.set.ctime, undefined);
    assert.equal(plan.set.mtime, undefined);
    assert.equal(plan.set.id, ID);
  });

  it("已初始化（有 id）的笔记：文件变化不再自动补缺失字段", () => {
    assert.equal(
      planFor({ type: "note", id: "x", committed: false }),
      null,
    );
    assert.equal(
      planFor(
        { type: "note", id: "x", aliases: [], committed: false },
        { trigger: "file-modified" },
      ),
      null,
    );
  });

  it("已初始化（有 id）的笔记：显式命令仍补齐缺失字段", () => {
    const plan = planFor(
      { type: "note", id: "x", aliases: ["完整标题"], ctime: "2016-01-01T00:00:00" },
      { trigger: "explicit" },
    );
    assert.ok(plan);
    assert.equal(plan.set.id, undefined);
    assert.equal(plan.set.aliases, undefined);
    assert.equal(plan.set.ctime, undefined);
    assert.deepEqual(plan.set.tags, []);
    assert.equal(plan.set.committed, false);
  });

  it("字段齐全的笔记显式命令无操作", () => {
    assert.equal(planFor(FULL, { trigger: "explicit" }), null);
  });

  it("mtime 初值取文件系统 mtime 与当前时刻的较新者", () => {
    const future = new Date(2027, 0, 1, 0, 0, 0).getTime();
    const plan = planFor(
      { type: "note" },
      {
        stat: { ctime: new Date(2026, 0, 1).getTime(), mtime: future },
      },
    );
    assert.ok(plan);
    assert.equal(plan.set.mtime, "2027-01-01T00:00:00");
  });

  it("文件时间不可解析时 ctime 保持缺失", () => {
    const plan = planFor(
      { type: "note" },
      { stat: { ctime: 0, mtime: 0 } },
    );
    assert.ok(plan);
    assert.equal(plan.set.ctime, undefined);
  });
});

describe("buildWritePlan committed 翻转", () => {
  it("文件变化：true → false", () => {
    const plan = planFor(FULL);
    assert.ok(plan);
    assert.deepEqual(plan.set, { committed: false });
    assert.deepEqual(plan.touched, ["committed"]);
  });

  it("已是 false 时不重复写", () => {
    assert.equal(planFor({ ...FULL, committed: false }), null);
  });

  it("committed 缺失时不会凭空写入", () => {
    assert.equal(
      planFor({ type: "note", id: "x", aliases: [], tags: [], ctime: "2026-01-01T00:00:00", mtime: "2026-01-01T00:00:00" }),
      null,
    );
  });

  it("显式命令不算内容变更，不翻 committed", () => {
    assert.equal(planFor(FULL, { trigger: "explicit" }), null);
  });

  it("关闭自动标记开关后不翻 committed", () => {
    assert.equal(planFor(FULL, { autoMarkDirty: false }), null);
  });

  it("首次定型时即使已有 committed: true 也置为 false", () => {
    const plan = planFor({ type: "note", committed: true });
    assert.ok(plan);
    assert.equal(plan.set.committed, false);
    assert.equal(plan.set.id, ID);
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
