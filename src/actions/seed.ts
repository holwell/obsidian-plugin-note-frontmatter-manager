/**
 * 新建文件的类型种子：只写 `type: ""`，不写 id、不写其他字段。
 *
 * 空 type 表示「未定型」：不属于任何类型，等用户填成 note / card 后
 * 再由对应类型插件初始化。已有 type 键的文件（如模板自带）不碰。
 */
import { type App, type TFile } from "obsidian";
import { needsTypeSeed } from "../policy/fields.ts";
import { readForPlanning } from "../frontmatter/reader.ts";
import { FrontmatterWriter, type WriteOutcome } from "../frontmatter/writer.ts";

export interface SeedDeps {
  app: App;
  writer: FrontmatterWriter;
}

export async function seedTypeField(
  deps: SeedDeps,
  file: TFile,
): Promise<WriteOutcome | null> {
  const read = await readForPlanning(deps.app, file);
  if (!read.ok) return null;
  if (!needsTypeSeed(read.frontmatter)) return null;

  return deps.writer.apply(file, {
    path: file.path,
    set: { type: "" },
    touched: ["type"],
  });
}
