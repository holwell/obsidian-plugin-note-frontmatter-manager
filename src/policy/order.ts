/**
 * 字段顺序契约。
 *
 * 顺序：aliases → tags → type → ctime → mtime → committed → id → data → 其他字段
 * 顺序表外的键保持原有相对顺序，排在 `data` 之后。
 */
import { FIELD_ORDER } from "../types.ts";

export { FIELD_ORDER };

/**
 * 按 FIELD_ORDER 重排对象的键。
 *
 * - 顺序表内的键：按表顺序输出（不存在的跳过）。
 * - 顺序表外的键：按传入对象的原始插入顺序输出，排在最后。
 * - 不改动任何值，不增删任何键；返回新对象（不修改入参）。
 */
export function reorder(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of FIELD_ORDER) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      out[key] = obj[key];
    }
  }
  for (const key of Object.keys(obj)) {
    if (!Object.prototype.hasOwnProperty.call(out, key)) {
      out[key] = obj[key];
    }
  }
  return out;
}

/**
 * 判断键顺序是否已符合契约（用于避免无谓的写入）。
 *
 * 只校验**契约内字段之间的相对顺序**：出现在契约中的键，必须按 FIELD_ORDER
 * 的先后排列。契约外的键（业务字段、用户自定义字段）不参与校验——它们的
 * 相对顺序由 reorder 原样保留，不构成"需要重排"的理由。
 *
 * 这一点很重要：若把契约外的键也纳入校验，就会因为第三方字段的位置
 * 而反复触发重排写盘。
 */
export function isOrdered(obj: Record<string, unknown>): boolean {
  const orderIndex = new Map<string, number>();
  FIELD_ORDER.forEach((key, index) => orderIndex.set(key, index));

  let lastIndex = -1;
  for (const key of Object.keys(obj)) {
    const index = orderIndex.get(key);
    if (index === undefined) continue;
    if (index < lastIndex) return false;
    lastIndex = index;
  }
  return true;
}
