/**
 * 插件设置与 data.json 结构。
 *
 * 只有行为开关；类型与字段策略归各类型插件自己，不在配置里。
 */
export const SCHEMA_VERSION = 1;

export interface PluginSettings {
  /** 是否允许自动把 committed 翻成 false（调试开关）。 */
  autoMarkDirty: boolean;
  /** 新建 .md 文件且没有 type 键时，是否写入空的 type 属性。 */
  seedTypeOnCreate: boolean;
  /** 事件防抖时长（毫秒）。 */
  debounceMs: number;
}

export interface PluginData {
  schemaVersion: number;
  settings: PluginSettings;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  autoMarkDirty: true,
  seedTypeOnCreate: true,
  debounceMs: 800,
};

export function defaultData(): PluginData {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { ...DEFAULT_SETTINGS },
  };
}

/**
 * 把任意外部读入的数据规范化为 PluginData。
 * 容错原则：任何一项不合法都退回默认值；旧版本遗留字段（types 等）直接忽略。
 */
export function normalizeData(raw: unknown): {
  data: PluginData;
  warnings: string[];
} {
  const warnings: string[] = [];
  const base = defaultData();
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { data: base, warnings };
  }
  const obj = raw as Record<string, unknown>;

  if (obj.schemaVersion !== undefined && obj.schemaVersion !== SCHEMA_VERSION) {
    warnings.push(
      `配置版本 ${String(obj.schemaVersion)} 与当前版本 ${SCHEMA_VERSION} 不同，已尽力兼容`,
    );
  }

  const settings = obj.settings;
  if (settings !== null && typeof settings === "object" && !Array.isArray(settings)) {
    const s = settings as Record<string, unknown>;
    if (typeof s.autoMarkDirty === "boolean") {
      base.settings.autoMarkDirty = s.autoMarkDirty;
    }
    if (typeof s.seedTypeOnCreate === "boolean") {
      base.settings.seedTypeOnCreate = s.seedTypeOnCreate;
    }
    if (
      typeof s.debounceMs === "number" &&
      Number.isFinite(s.debounceMs) &&
      s.debounceMs >= 0 &&
      s.debounceMs <= 60_000
    ) {
      base.settings.debounceMs = s.debounceMs;
    } else if (s.debounceMs !== undefined) {
      warnings.push("debounceMs 非法，已使用默认值 800");
    }
  }

  return { data: base, warnings };
}
