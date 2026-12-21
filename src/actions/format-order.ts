/**
 * 全局字段顺序格式化。
 *
 * 只重排已有键，不增删改任何字段值；扫描阶段只读 metadataCache，
 * 仅对顺序不合规的文件发起写入，避免大规模写盘。
 */
import { isOrdered } from "obsidian-frontmatter-order";
import type { TFile } from "obsidian";

export interface FormatOrderDeps {
  /** 待扫描的文件（已由调用方过滤作用域）。 */
  files: TFile[];
  /** 读取当前 frontmatter；无 frontmatter 返回 null。 */
  readFrontmatter: (file: TFile) => Record<string, unknown> | null;
  /** 就地重排一个文件的 frontmatter。 */
  reorderFile: (file: TFile) => Promise<{ wrote: boolean }>;
}

export interface FormatOrderResult {
  scanned: number;
  reordered: number;
  failed: number;
}

export async function formatAllFieldOrder(
  deps: FormatOrderDeps,
): Promise<FormatOrderResult> {
  const result: FormatOrderResult = { scanned: 0, reordered: 0, failed: 0 };
  for (const file of deps.files) {
    const frontmatter = deps.readFrontmatter(file);
    if (!frontmatter) continue;
    result.scanned += 1;
    if (isOrdered(frontmatter)) continue;
    const outcome = await deps.reorderFile(file);
    if (outcome.wrote) result.reordered += 1;
    else result.failed += 1;
  }
  return result;
}
