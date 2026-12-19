/**
 * 作用域过滤。
 *
 * 纯逻辑，不引用 Obsidian。
 */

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
