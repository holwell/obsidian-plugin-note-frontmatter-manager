/**
 * 受管字段的读取与防御式降级（《开发落地.md》§5.1）。
 *
 * 这一层是少数允许 import "obsidian" 的地方。
 */
import { type App, type TFile, getFrontMatterInfo, parseYaml } from "obsidian";
import { shouldManagePath } from "../watcher/classify.ts";

export type ReadFailure =
  | "not-markdown"
  | "excluded"
  | "read-failed"
  | "bad-frontmatter";

export interface ReadResult {
  ok: boolean;
  /** frontmatter 是否存在（与"空 frontmatter"需要区分）。 */
  hasFrontmatter: boolean;
  /** 已解析的顶层 frontmatter；失败或无则为空对象。 */
  frontmatter: Record<string, unknown>;
  reason?: ReadFailure;
  /** 诊断信息（不面向用户，写入 console）。 */
  detail?: string;
}

const EMPTY: ReadResult = { ok: false, hasFrontmatter: false, frontmatter: {} };

/** 取当前编辑器中该文件的文本（优先于磁盘，避免 metadataCache 的时效问题）。 */
function getOpenEditorText(app: App, path: string): string | null {
  const leaves = app.workspace.getLeavesOfType("markdown");
  for (const leaf of leaves) {
    const view = leaf.view as unknown as {
      file?: TFile | null;
      editor?: { getValue?: () => string } | null;
    };
    if (!view?.file || view.file.path !== path) continue;
    const value = view.editor?.getValue?.();
    if (typeof value === "string") return value;
  }
  return null;
}

/**
 * 读取一个文件的受管字段。
 *
 * 策略：
 * 1. 文件在编辑器里打开 → 用缓冲区文本（未落盘的编辑也能看到）；
 * 2. 否则 `vault.cachedRead`（比 `vault.read` 便宜，且我们只需要 frontmatter）。
 *
 * 坏 YAML 一律返回 `bad-frontmatter`，由调用方转为"只读模式"——
 * 宁可不写，也不能把用户的 frontmatter 弄坏。
 */
export async function readForPlanning(
  app: App,
  file: TFile,
): Promise<ReadResult> {
  if (!shouldManagePath(file.path)) {
    return { ...EMPTY, reason: file.extension === "md" ? "excluded" : "not-markdown" };
  }

  let text: string;
  const buffered = getOpenEditorText(app, file.path);
  if (buffered !== null) {
    text = buffered;
  } else {
    try {
      text = await app.vault.cachedRead(file);
    } catch (error) {
      return {
        ...EMPTY,
        reason: "read-failed",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const info = getFrontMatterInfo(text);
  if (!info.exists) {
    return { ok: true, hasFrontmatter: false, frontmatter: {} };
  }

  // 优先用 API 直接给出的 frontmatter 文本（不含 --- 分隔符）；
  // 旧版本没有该字段时退回按偏移切分（偏移同样不含分隔符）。
  const rawYaml =
    typeof info.frontmatter === "string"
      ? info.frontmatter
      : text.slice(info.from, info.to);

  try {
    const parsed = parseYaml(rawYaml);
    if (parsed === null || parsed === undefined) {
      // 空的 frontmatter 块（只有 --- ---）是合法状态，视为无键值。
      return { ok: true, hasFrontmatter: true, frontmatter: {} };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ...EMPTY,
        reason: "bad-frontmatter",
        detail: "frontmatter 不是键值对象",
      };
    }
    return {
      ok: true,
      hasFrontmatter: true,
      frontmatter: parsed as Record<string, unknown>,
    };
  } catch (error) {
    return {
      ...EMPTY,
      reason: "bad-frontmatter",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
