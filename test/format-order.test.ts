import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatAllFieldOrder } from "../src/actions/format-order.ts";
import type { TFile } from "obsidian";

function file(path: string): TFile {
  return { path } as TFile;
}

describe("formatAllFieldOrder", () => {
  it("只重排顺序不合规的文件，且无 frontmatter 的不计入扫描", async () => {
    const files = [file("a.md"), file("b.md"), file("c.md")];
    const frontmatters: Record<string, Record<string, unknown> | null> = {
      "a.md": { type: "note", id: "a", sort: "name" },
      "b.md": { aliases: [], type: "note", sort: "name", id: "b" },
      "c.md": null,
    };
    const reordered: string[] = [];
    const result = await formatAllFieldOrder({
      files,
      readFrontmatter: (f) => frontmatters[f.path] ?? null,
      reorderFile: async (f) => {
        reordered.push(f.path);
        return { wrote: true };
      },
    });

    assert.deepEqual(result, { scanned: 2, reordered: 1, failed: 0 });
    assert.deepEqual(reordered, ["a.md"]);
  });

  it("写入失败计入 failed，不中断后续文件", async () => {
    const files = [file("a.md"), file("b.md")];
    const fm = { type: "note", id: "x", sort: "name" };
    const attempts: string[] = [];
    const result = await formatAllFieldOrder({
      files,
      readFrontmatter: () => fm,
      reorderFile: async (f) => {
        attempts.push(f.path);
        return { wrote: f.path === "b.md" };
      },
    });

    assert.deepEqual(result, { scanned: 2, reordered: 1, failed: 1 });
    assert.deepEqual(attempts, ["a.md", "b.md"]);
  });
});
