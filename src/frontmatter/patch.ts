/**
 * WritePlan → 目标 frontmatter 对象（《开发落地.md》§5.2 第 3 点）。
 *
 * 纯逻辑：不接触 Obsidian，也不负责真正写入。
 * 顺序契约在这里统一保证（先合并、再重排）。
 */
import type { WritePlan } from "../types.ts";
import { isOrdered, reorder } from "../policy/order.ts";

export interface MergeResult {
  next: Record<string, unknown>;
  /** 是否需要重排（用于避免无谓的重写）。 */
  needsReorder: boolean;
}

/**
 * 把计划合并进当前 frontmatter。
 *
 * 保证：
 * - 只设置 `plan.set` 里的键，其余键（含顺序）原样保留；
 * - 永不删除任何键；
 * - 输出对象符合字段顺序契约；
 * - 契约键缺席时跳过（不会因为重排而引入新键）。
 */
export function mergePlan(
  current: Record<string, unknown>,
  plan: WritePlan,
): MergeResult {
  const merged: Record<string, unknown> = {};
  for (const key of Object.keys(current)) merged[key] = current[key];
  for (const [key, value] of Object.entries(plan.set)) merged[key] = value;

  const needsReorder = !isOrdered(merged);
  return {
    next: needsReorder ? reorder(merged) : merged,
    needsReorder,
  };
}

/** 计划是否会真正改变内容（键或值）—— 写入前的最后一道短路。 */
export function planChangesAnything(
  current: Record<string, unknown>,
  plan: WritePlan,
): boolean {
  for (const [key, value] of Object.entries(plan.set)) {
    if (!Object.prototype.hasOwnProperty.call(current, key)) return true;
    if (!shallowEqual(current[key], value)) return true;
  }
  return !isOrdered(current);
}

/** 浅比较：数组按元素比较；其余按值比较。 */
function shallowEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, i) => item === b[i]);
  }
  return false;
}

/**
 * 就地应用计划到 `processFrontMatter` 回调传入的对象上。
 *
 * 这是把 key 顺序真正落到磁盘的唯一可靠方式：先把目标键值写上去，
 * 再删除全部键并按目标顺序回填（因为 processFrontMatter 只允许就地修改，
 * 不能替换对象引用）。
 */
export function applyPlanInPlace(
  fm: Record<string, unknown>,
  plan: WritePlan,
): void {
  for (const [key, value] of Object.entries(plan.set)) fm[key] = value;
  const ordered = reorder(fm);
  for (const key of Object.keys(fm)) delete fm[key];
  for (const [key, value] of Object.entries(ordered)) fm[key] = value;
}
