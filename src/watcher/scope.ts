/**
 * 作用域过滤与来源标签。
 *
 * 纯逻辑，不引用 Obsidian。
 */
import type { ChangeSource } from "../types.ts";

/** 判据：该路径是否属于本插件的管理作用域。 */
export function shouldManagePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized.toLowerCase().endsWith(".md")) return false;
  const segments = normalized.split("/");
  // 排除点目录（.obsidian、.trash、.history 等）与点文件。
  for (const segment of segments) {
    if (segment === "") continue;
    if (segment.startsWith(".")) return false;
  }
  return true;
}

/** 把一次评估的来源映射为可读标签（用于诊断输出）。 */
export function sourceLabel(source: ChangeSource): string {
  switch (source) {
    case "file-modified":
      return "文件变化";
    case "explicit":
      return "命令";
    default:
      return String(source);
  }
}
