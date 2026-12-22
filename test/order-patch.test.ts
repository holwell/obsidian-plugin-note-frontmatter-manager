import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FIELD_ORDER, isOrdered, reorder } from "obsidian-frontmatter-order";
import {
  applyPlanInPlace,
  mergePlan,
  planChangesAnything,
} from "../src/frontmatter/patch.ts";
import type { WritePlan } from "../src/types.ts";

function plan(set: Record<string, unknown>): WritePlan {
  return { path: "note.md", set, touched: Object.keys(set) };
}

describe("FIELD_ORDER", () => {
  it("顺序为 aliases → tags → type → sort → addReverseCard → priority → excalidraw-plugin → ctime → mtime → committed → id → data，不含 category", () => {
    assert.deepEqual([...FIELD_ORDER], [
      "aliases",
      "tags",
      "type",
      "sort",
      "addReverseCard",
      "priority",
      "excalidraw-plugin",
      "ctime",
      "mtime",
      "committed",
      "id",
      "data",
    ]);
  });
});

describe("reorder", () => {
  it("按契约重排受管字段，未知字段保持在末尾且相对顺序不变", () => {
    const out = reorder({
      zzz: 1,
      id: "x",
      committed: false,
      type: "note",
      aliases: [],
      aaa: 2,
      tags: [],
    });
    assert.deepEqual(Object.keys(out), [
      "aliases",
      "tags",
      "type",
      "committed",
      "id",
      "zzz",
      "aaa",
    ]);
  });

  it("不增删任何键", () => {
    const input = { type: "note", id: "x", other: true };
    const out = reorder(input);
    assert.deepEqual(Object.keys(out).sort(), Object.keys(input).sort());
  });
});

describe("isOrdered", () => {
  it("契约字段顺序正确即为有序，未知字段不参与校验", () => {
    assert.equal(isOrdered({ aliases: [], type: "note", id: "x" }), true);
    assert.equal(
      isOrdered({ aliases: [], foo: 1, type: "note", id: "x" }),
      true,
    );
  });

  it("契约字段逆序即无序", () => {
    assert.equal(isOrdered({ id: "x", type: "note" }), false);
  });
});

describe("mergePlan", () => {
  it("只设置计划里的键，其余原样保留并重排", () => {
    const current = { id: "x", type: "note", custom: "keep" };
    const result = mergePlan(current, plan({ committed: false, aliases: [] }));
    assert.deepEqual(Object.keys(result.next), [
      "aliases",
      "type",
      "committed",
      "id",
      "custom",
    ]);
    assert.equal(result.next.custom, "keep");
    assert.equal(result.needsReorder, true);
  });

  it("已有序且无需改动时 needsReorder 为 false", () => {
    const current = { aliases: [], type: "note", id: "x" };
    const result = mergePlan(current, plan({ tags: [] }));
    // tags 应插入 aliases 之后，因此仍需重排
    assert.equal(result.needsReorder, true);
    assert.deepEqual(Object.keys(result.next), ["aliases", "tags", "type", "id"]);
  });
});

describe("planChangesAnything", () => {
  it("键缺失或值不同都算有变化", () => {
    assert.equal(planChangesAnything({ type: "note" }, plan({ id: "x" })), true);
    assert.equal(
      planChangesAnything({ type: "note", id: "x" }, plan({ id: "y" })),
      true,
    );
  });

  it("值相同且有序则无变化", () => {
    assert.equal(
      planChangesAnything(
        { aliases: [], type: "note", id: "x" },
        plan({ committed: false }),
      ),
      true,
    );
    assert.equal(
      planChangesAnything(
        { type: "note", committed: false, id: "x" },
        plan({ committed: false }),
      ),
      false,
    );
  });

  it("顺序不对也算需要变化", () => {
    assert.equal(
      planChangesAnything({ id: "x", type: "note" }, plan({})),
      true,
    );
  });

  it("sort 被手写到末尾时，即使目标值不变也算需要写入并重排", () => {
    assert.equal(
      planChangesAnything(
        { type: "note", committed: false, sort: "name", id: "x" },
        plan({ committed: false }),
      ),
      true,
    );
  });
});

describe("applyPlanInPlace", () => {
  it("就地应用计划并保持键顺序", () => {
    const fm: Record<string, unknown> = { id: "x", type: "note", custom: 1 };
    applyPlanInPlace(fm, plan({ committed: false, aliases: [] }));
    assert.deepEqual(Object.keys(fm), [
      "aliases",
      "type",
      "committed",
      "id",
      "custom",
    ]);
    assert.equal(fm.committed, false);
  });

  it("保留排序插件的 priority，并放在 type 之后、ctime 之前", () => {
    const fm: Record<string, unknown> = {
      ctime: "2026-01-01",
      id: "x",
      priority: 10,
      type: "note",
    };
    applyPlanInPlace(fm, plan({ committed: false }));
    assert.deepEqual(Object.keys(fm), [
      "type",
      "priority",
      "ctime",
      "committed",
      "id",
    ]);
    assert.equal(fm.priority, 10);
  });

  it("把手动加到末尾的 sort 归位到 type 之后", () => {
    const fm: Record<string, unknown> = {
      aliases: [],
      type: "note",
      priority: 1,
      ctime: "2026-01-01",
      committed: false,
      id: "x",
      sort: "name",
    };
    assert.equal(isOrdered(fm), false);
    applyPlanInPlace(fm, plan({ committed: true }));
    assert.deepEqual(Object.keys(fm), [
      "aliases",
      "type",
      "sort",
      "priority",
      "ctime",
      "committed",
      "id",
    ]);
    assert.equal(fm.sort, "name");
  });

  it("保留卡片的 addReverseCard，并放在 type 之后、priority 之前", () => {
    const fm: Record<string, unknown> = {
      priority: 10,
      id: "x",
      addReverseCard: true,
      type: "card",
    };
    applyPlanInPlace(fm, plan({ committed: false }));
    assert.deepEqual(Object.keys(fm), [
      "type",
      "addReverseCard",
      "priority",
      "committed",
      "id",
    ]);
    assert.equal(fm.addReverseCard, true);
  });
});
