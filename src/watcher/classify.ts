/**
 * 归一化层：作用域过滤 + 变化归类。
 *
 * 只回答"这次事件允许做什么"，不碰文件、不做决策。
 * 纯逻辑，不引用 Obsidian。
 */
import type { ChangeSet, ChangeSource, Observation } from "../types.ts";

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

/**
 * 变化归类：
 * - `explicit`（命令）：不算内容变更，但允许补字段；
 * - `editor-changed`（编辑器输入）：算内容变更，也允许补字段；
 * - `file-modified`（外部改写 / 属性面板 / 同步）：算内容变更，但不允许补字段——
 *   外部改动不该让笔记凭空长出字段。
 * - 自写窗口内的回显：不算变更。
 */
export function classify(obs: Observation): ChangeSet {
  let shouldMarkDirty: boolean;
  let mayInitialize: boolean;
  switch (obs.source) {
    case "explicit":
      shouldMarkDirty = false;
      mayInitialize = true;
      break;
    case "editor-changed":
      shouldMarkDirty = obs.autoMarkDirty && !obs.selfWrite;
      mayInitialize = true;
      break;
    default:
      shouldMarkDirty = obs.autoMarkDirty && !obs.selfWrite;
      mayInitialize = false;
      break;
  }
  return { path: obs.path, shouldMarkDirty, mayInitialize };
}

/** 把一次事件的来源映射为可读标签（用于诊断输出）。 */
export function sourceLabel(source: ChangeSource): string {
  switch (source) {
    case "file-modified":
      return "文件变化";
    case "editor-changed":
      return "编辑";
    case "explicit":
      return "命令";
    default:
      return String(source);
  }
}
