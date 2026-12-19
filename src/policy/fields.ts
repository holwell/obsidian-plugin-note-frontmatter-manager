/**
 * note 类型的字段判定与写入计划。
 *
 * 纯逻辑，不引用 Obsidian。契约见 ObsidianVault/Meta/前置属性准则.md。
 */
import {
  ID_FIELD,
  INITIALIZE_FIELDS,
  NOTE_FIELDS,
  NOTE_TYPE,
  TYPE_FIELD,
  type ChangeSource,
  type WritePlan,
} from "../types.ts";
import {
  conservativeCreationTime,
  formatTimestamp,
  newerTimestamp,
} from "./timestamp.ts";

/** 读取 type 原值（trim 后）。非字符串视为空（未定型）。 */
export function readTypeValue(frontmatter: Record<string, unknown>): string {
  const raw = frontmatter[TYPE_FIELD];
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * 该笔记是否由本插件管理。
 *
 * 只有 type 等于 note（大小写不敏感）才归本插件；type 缺失或为空表示未定型，
 * 不属于任何类型插件，本插件不碰。其他类型（card、post…）由各自的插件负责。
 */
export function isNoteType(frontmatter: Record<string, unknown>): boolean {
  return readTypeValue(frontmatter).toLowerCase() === NOTE_TYPE;
}

function hasKey(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 新建文件是否需要种下空的 type 键：没有 type 键才种。 */
export function needsTypeSeed(frontmatter: Record<string, unknown>): boolean {
  return !hasKey(frontmatter, TYPE_FIELD);
}

/** 缺失的初始化字段（不含 type，type 由用户声明）。 */
export function missingInitializeFields(
  frontmatter: Record<string, unknown>,
): string[] {
  return INITIALIZE_FIELDS.filter((field) => !hasKey(frontmatter, field));
}

/** 单个字段在"缺失需要初始化"时的取值。无法取值时返回 undefined（保持缺失）。 */
export function initialValueFor(
  field: string,
  stat: { ctime: number; mtime: number },
  fm: Record<string, unknown>,
  timestamp: string,
  generateId: () => string,
): unknown {
  switch (field) {
    case "id":
      return generateId();
    case "ctime": {
      // 内容创建时间的初值来源：文件系统创建时间。
      // 用"创建 ≤ 修改"兜底；两者都不可解析时保持缺失，不编造值。
      const created = conservativeCreationTime(stat.ctime, stat.mtime);
      return created === null ? undefined : formatTimestamp(created);
    }
    case "mtime":
      // 内容修改时间的初值：文件系统修改时间与当前时刻取较新者，绝不倒退。
      return newerTimestamp(
        newerTimestamp(fm.mtime, timestamp),
        formatTimestamp(stat.mtime),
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
  path: string;
  frontmatter: Record<string, unknown>;
  stat: { ctime: number; mtime: number };
  /** 已格式化的当前时间（`formatTimestamp(now)`）。 */
  timestamp: string;
  /** 新 id 的生成函数（注入以便测试确定性）。 */
  generateId: () => string;
  /** 触发来源：file-modified 为文件变化事件，explicit 为显式命令。 */
  trigger: ChangeSource;
  /** 是否允许自动把 committed 翻成 false（调试开关）。 */
  autoMarkDirty: boolean;
}

/**
 * 判定链：
 * ① 非 note 类型（未定型或其他类型）→ 无操作；
 * ② 补齐：显式命令补齐全部缺失字段；文件变化事件只在「首次定型」（缺 id）
 *    时补齐缺失字段，已初始化过的笔记不再自动补；
 * ③ 文件变化且 committed 已存在且不为 false → 翻成 false（命令不翻）；
 * ④ 没有任何要写的键 → 无操作（幂等）。
 */
export function buildWritePlan(input: WritePlanInput): WritePlan | null {
  const { frontmatter: fm, trigger, autoMarkDirty } = input;

  if (!isNoteType(fm)) return null;

  const set: Record<string, unknown> = {};

  const firstTime = !hasKey(fm, ID_FIELD);
  if (trigger === "explicit" || firstTime) {
    for (const field of INITIALIZE_FIELDS) {
      if (hasKey(fm, field)) continue; // 只补缺失的键，已有值一律不动
      const value = initialValueFor(
        field,
        input.stat,
        fm,
        input.timestamp,
        input.generateId,
      );
      if (value === undefined) continue;
      set[field] = value;
    }
  }

  if (trigger !== "explicit" && autoMarkDirty && fm.committed === true) {
    set.committed = false;
  }

  const touched = Object.keys(set);
  if (touched.length === 0) return null;
  return { path: input.path, set, touched };
}

/** 供调试使用：本插件会管理的全部字段名。 */
export function managedFieldNames(): string[] {
  return [...NOTE_FIELDS];
}
