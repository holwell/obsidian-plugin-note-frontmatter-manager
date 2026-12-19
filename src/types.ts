/**
 * 领域类型与字段常量（note 类型）。
 *
 * 契约见 ObsidianVault/Meta/前置属性准则.md：
 * 每个已定型的笔记必须有 type 与 id；type 为空表示未定型，不归任何类型插件。
 */

/** 本插件拥有的类型。 */
export const NOTE_TYPE = "note";

export const TYPE_FIELD = "type";
export const ID_FIELD = "id";
export const DATA_FIELD = "data";

/**
 * note 类型拥有的字段，也是字段顺序契约：
 * aliases → tags → type → ctime → mtime → committed → id → data → 其他字段
 */
export const NOTE_FIELDS = [
  "aliases",
  "tags",
  "type",
  "ctime",
  "mtime",
  "committed",
  "id",
] as const;

/** 初始化时要补齐的字段；type 由用户声明，不在补齐之列。 */
export const INITIALIZE_FIELDS = [
  "id",
  "aliases",
  "tags",
  "ctime",
  "mtime",
  "committed",
] as const;

export const FIELD_ORDER = [...NOTE_FIELDS, DATA_FIELD] as const;

/** 由插件自动写入/维护的字段（type、aliases、tags 归用户声明）。 */
export const PLUGIN_OWNED: ReadonlySet<string> = new Set([
  "id",
  "ctime",
  "mtime",
  "committed",
]);

export type NoteField = (typeof NOTE_FIELDS)[number];

/** 一次评估的触发来源：文件变化事件，或显式命令。 */
export type ChangeSource = "file-modified" | "explicit";

/** 写入计划：只包含真正需要写的键。 */
export interface WritePlan {
  path: string;
  /** 要设置的键值。 */
  set: Record<string, unknown>;
  /** 本次计划触碰的键。 */
  touched: string[];
}
