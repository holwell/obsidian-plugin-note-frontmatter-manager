/**
 * note 类型的字段判定与写入计划。
 *
 * 纯逻辑，不引用 Obsidian。契约见 ObsidianVault/Meta/前置属性准则.md。
 */
import {
  NOTE_FIELDS,
  NOTE_TYPE,
  TYPE_FIELD,
  type ChangeSet,
  type Observation,
  type WritePlan,
} from "../types.ts";
import {
  conservativeCreationTime,
  formatTimestamp,
  newerTimestamp,
} from "./timestamp.ts";

/** 读取 type 原值（trim 后）。非字符串视为空。 */
export function readTypeValue(frontmatter: Record<string, unknown>): string {
  const raw = frontmatter[TYPE_FIELD];
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * 该笔记是否由本插件管理。
 *
 * 准则：type 缺失或空串视为默认类型 note；type 等于 note（大小写不敏感）
 * 也归本插件。其他类型（card、post…）由各自的插件负责，本插件完全不碰。
 */
export function isNoteType(frontmatter: Record<string, unknown>): boolean {
  const type = readTypeValue(frontmatter).toLowerCase();
  return type === "" || type === NOTE_TYPE;
}

function hasKey(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 单个字段在"缺失需要初始化"时的取值。无法取值时返回 undefined（保持缺失）。 */
function valueForField(
  field: string,
  obs: Observation,
  fm: Record<string, unknown>,
  timestamp: string,
  generateId: () => string,
): unknown {
  switch (field) {
    case "type":
      // 缺失或空串的笔记按 note 处理，补齐时显式写成 note。
      return NOTE_TYPE;
    case "id":
      return generateId();
    case "ctime": {
      // 内容创建时间的初值来源：文件系统创建时间。
      // 用"创建 ≤ 修改"兜底；两者都不可解析时保持缺失，不编造值。
      const created = conservativeCreationTime(obs.stat.ctime, obs.stat.mtime);
      return created === null ? undefined : formatTimestamp(created);
    }
    case "mtime":
      // 内容修改时间的初值：文件系统修改时间与当前时刻取较新者，绝不倒退。
      return newerTimestamp(
        newerTimestamp(fm.mtime, timestamp),
        formatTimestamp(obs.stat.mtime),
      );
    case "committed":
      // 新纳入管理的笔记内容尚未被确认，初始化即 false。
      return false;
    case "aliases":
      return [];
    case "tags":
      return [];
    default:
      return undefined;
  }
}

export interface WritePlanInput {
  obs: Observation;
  change: ChangeSet;
  /** 已格式化的当前时间（`formatTimestamp(now)`）。 */
  timestamp: string;
  /** 新 id 的生成函数（注入以便测试确定性）。 */
  generateId: () => string;
}

/**
 * 判定链：
 * ① 非 note 类型 → 无操作；
 * ② 允许补全时（编辑器输入 / 显式命令），补齐缺失的 note 字段（只补不改）；
 * ③ 真实变更（编辑器输入 / 文件改写）且 committed 已存在且不为 false → 翻成 false；
 * ④ 没有任何要写的键 → 无操作（幂等）。
 */
export function buildWritePlan(input: WritePlanInput): WritePlan | null {
  const { obs, change, timestamp, generateId } = input;
  const fm = obs.frontmatter;

  if (!isNoteType(fm)) return null;

  const set: Record<string, unknown> = {};

  if (change.mayInitialize) {
    for (const field of NOTE_FIELDS) {
      if (hasKey(fm, field)) continue; // 只补缺失的键，已有值一律不动
      const value = valueForField(field, obs, fm, timestamp, generateId);
      if (value === undefined) continue;
      set[field] = value;
    }
  }

  const hasCommitted = hasKey(fm, "committed");
  if (change.shouldMarkDirty && hasCommitted && fm.committed !== false) {
    set.committed = false;
  }

  const touched = Object.keys(set);
  if (touched.length === 0) return null;
  return { path: obs.path, set, touched };
}

/** 供调试使用：本插件会管理的全部字段名。 */
export function managedFieldNames(): string[] {
  return [...NOTE_FIELDS];
}
