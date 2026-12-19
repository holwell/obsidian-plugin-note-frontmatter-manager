import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { shouldManagePath } from "../src/watcher/scope.ts";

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
