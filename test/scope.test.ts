import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { shouldManagePath, sourceLabel } from "../src/watcher/scope.ts";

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

describe("sourceLabel", () => {
  it("来源映射为中文标签", () => {
    assert.equal(sourceLabel("file-modified"), "文件变化");
    assert.equal(sourceLabel("explicit"), "命令");
  });
});
