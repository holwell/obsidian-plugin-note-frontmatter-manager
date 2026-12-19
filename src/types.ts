/**
 * 领域类型与字段常量（note 类型）。
 *
 * 契约见 ObsidianVault/Meta/前置属性准则.md：
 * 每个笔记必须有 type 与 id；note 类型的业务字段由本插件拥有。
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

export const FIELD_ORDER = [...NOTE_FIELDS, DATA_FIELD] as const;

/** 由插件自动写入/维护的字段（type、aliases、tags 归用户声明）。 */
export const PLUGIN_OWNED: ReadonlySet<string> = new Set([
  "id",
  "ctime",
  "mtime",
  "committed",
]);

export type NoteField = (typeof NOTE_FIELDS)[number];

/** 变化的来源。 */
export type ChangeSource =
  | "file-modified"
  | "editor-changed"
  | "explicit";

/** 归一化层的输入：一次可观察事实。 */
export interface Observation {
  path: string;
  source: ChangeSource;
  /** frontmatter 是否存在（无 frontmatter 与空 frontmatter 需要区分）。 */
  hasFrontmatter: boolean;
  /** 已解析的顶层 frontmatter；无则为空对象。 */
  frontmatter: Record<string, unknown>;
  /** 仅在字段缺失时才真正需要。 */
  stat: { ctime: number; mtime: number };
  /** 该路径当前是否处于本插件的写入窗口内（运行时自写标记）。 */
  selfWrite: boolean;
  /** 是否允许自动把 committed 翻成 false（调试开关）。 */
  autoMarkDirty: boolean;
}

/** 归一化层的输出：只回答"这次事件允许做什么"。 */
export interface ChangeSet {
  path: string;
  /** 是否需要把 committed 置为 false。 */
  shouldMarkDirty: boolean;
  /**
   * 本次事件是否允许补全缺失字段。
   *
   * 只有"用户主动动作"（编辑器输入、显式命令）为 true；
   * 单纯的"文件被改写"（`file-modified`，可能来自同步/外部工具/属性面板）为 false。
   */
  mayInitialize: boolean;
}

/** 写入计划：只包含真正需要写的键。 */
export interface WritePlan {
  path: string;
  /** 要设置的键值。 */
  set: Record<string, unknown>;
  /** 本次计划触碰的键（用于"新补键不算已存在"的判断）。 */
  touched: string[];
}
