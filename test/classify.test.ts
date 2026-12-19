import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classify, shouldManagePath, sourceLabel } from "../src/watcher/classify.ts";
import type { Observation } from "../src/types.ts";

function obs(overrides: Partial<Observation> = {}): Observation {
  return {
    path: "note.md",
    source: "editor-changed",
    hasFrontmatter: true,
    frontmatter: {},
    stat: { ctime: 0, mtime: 0 },
    selfWrite: false,
    autoMarkDirty: true,
    ...overrides,
  };
}

describe("shouldManagePath", () => {
  it("只管理 .md 文件", () => {
    assert.equal(shouldManagePath("a/b/note.md"), true);
    assert.equal(shouldManagePath("a/b/image.png"), false);
    assert.equal(shouldManagePath("a/b/note.MD"), true);
  });

  it("排除任何以点开头的路径段", () => {
    assert.equal(shouldManagePath(".obsidian/x.md"), false);
    assert.equal(shouldManagePath("a/.history/x.md"), false);
    assert.equal(shouldManagePath(".secret.md"), false);
    assert.equal(shouldManagePath("a/.trash/x.md"), false);
  });
});

describe("classify", () => {
  it("编辑器输入：允许补字段，也算变更", () => {
    const c = classify(obs({ source: "editor-changed" }));
    assert.equal(c.mayInitialize, true);
    assert.equal(c.shouldMarkDirty, true);
  });

  it("文件改写：允许翻转 committed，但不允许补字段", () => {
    const c = classify(obs({ source: "file-modified" }));
    assert.equal(c.mayInitialize, false);
    assert.equal(c.shouldMarkDirty, true);
  });

  it("显式命令：允许补字段，但不算内容变更", () => {
    const c = classify(obs({ source: "explicit" }));
    assert.equal(c.mayInitialize, true);
    assert.equal(c.shouldMarkDirty, false);
  });

  it("自写窗口内不算变更", () => {
    const c = classify(obs({ selfWrite: true }));
    assert.equal(c.shouldMarkDirty, false);
  });

  it("关闭自动标记开关后不算变更", () => {
    const c = classify(obs({ autoMarkDirty: false }));
    assert.equal(c.shouldMarkDirty, false);
  });
});

describe("sourceLabel", () => {
  it("来源映射为中文标签", () => {
    assert.equal(sourceLabel("file-modified"), "文件变化");
    assert.equal(sourceLabel("editor-changed"), "编辑");
    assert.equal(sourceLabel("explicit"), "命令");
  });
});
