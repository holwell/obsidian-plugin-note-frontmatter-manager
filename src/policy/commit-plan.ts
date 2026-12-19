/**
 * 确认动作的写入计划（纯逻辑，不引用 Obsidian）。
 *
 * 确认语义：
 * - 未确认（committed !== true）：写 committed: true 与 mtime（绝不倒退），
 *   并补齐缺失的 note 字段（id、aliases、tags、ctime；已有值一律不动）。
 * - 已确认（committed === true）：不推进 mtime、不重写 committed；
 *   仅当存在缺失字段时补齐它们，否则返回 plan = null（already-committed）。
 */
import type { WritePlan } from "../types.ts";
import { initialValueFor, isNoteType, missingInitializeFields } from "./fields.ts";
import { newerTimestamp } from "./timestamp.ts";

export interface CommitPlanInput {
  path: string;
  frontmatter: Record<string, unknown>;
  stat: { ctime: number; mtime: number };
  /** 已格式化的当前时间（`formatTimestamp(now)`）。 */
  timestamp: string;
  /** 新 id 的生成函数（注入以便测试确定性）。 */
  generateId: () => string;
}

export interface CommitPlan {
  /** null 表示已确认且字段齐全，无需写入。 */
  plan: WritePlan | null;
  /** 本次是否属于一次新的确认（true 时调用方需先执行提交钩子）。 */
  confirming: boolean;
}

/** 非 note 类型返回 null。 */
export function buildCommitPlan(input: CommitPlanInput): CommitPlan | null {
  const fm = input.frontmatter;
  if (!isNoteType(fm)) return null;

  const missing = missingInitializeFields(fm);
  const confirming = fm.committed !== true;

  if (!confirming && missing.length === 0) {
    return { plan: null, confirming: false };
  }

  const set: Record<string, unknown> = {};
  for (const field of missing) {
    if (field === "committed" || field === "mtime") continue;
    const value = initialValueFor(
      field,
      input.stat,
      fm,
      input.timestamp,
      input.generateId,
    );
    if (value !== undefined) set[field] = value;
  }

  if (confirming) {
    set.committed = true;
    set.mtime = newerTimestamp(fm.mtime, input.timestamp);
  } else if (missing.includes("mtime")) {
    // 已确认但缺 mtime：只补当前时刻，不改 committed。
    set.mtime = input.timestamp;
  }

  const touched = Object.keys(set);
  if (touched.length === 0) return { plan: null, confirming };
  return {
    plan: { path: input.path, set, touched },
    confirming,
  };
}
