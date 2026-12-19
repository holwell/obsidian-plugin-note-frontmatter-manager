/**
 * 时间字段的读写与比较。
 *
 * 格式：`YYYY-MM-DDTHH:mm:ss` —— 本地墙钟时间，不带时区偏移。
 * 理由见《架构设计.md》的「为什么 ctime/mtime 不是文件时间戳」：
 * 该字段有手工编辑与展示需求，不参与任何自动化判定，
 * 而 Obsidian 原生日期属性 UI 的读写格式即为无偏移。
 */

const DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** 将毫秒时间戳格式化为本地墙钟 `YYYY-MM-DDTHH:mm:ss`。 */
export function formatTimestamp(epochMs: number): string {
  const d = new Date(epochMs);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

/**
 * 解析本插件写入的时间字符串。
 *
 * 宽松策略（不抛异常，返回 null 表示解析失败）：
 * - 允许缺失秒位（`YYYY-MM-DDTHH:mm`），视为 `:00`；
 * - 允许用空格代替 `T`（手工输入常见）；
 * - 其他任何形态（含带时区偏移、非法月日）一律判为不可解析。
 *
 * 注意：日期分量越界（2026-02-31）会被 JS 自动滚动到下个月，
 * 因此这里显式做一次回读校验，避免把非法日期当成合法值。
 */
export function parseTimestamp(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = DATE_TIME_RE.exec(value.trim());
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] === undefined ? 0 : Number(m[6]);

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const d = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }
  return d.getTime();
}

/**
 * `mtime` 绝不倒退：取两者中的较新者。
 *
 * 无法解析的一方视为"不存在"（0），因此非法值不会阻挡新值写入。
 */
export function newerTimestamp(
  current: unknown,
  candidate: string,
): string {
  const currentMs = parseTimestamp(current);
  const candidateMs = parseTimestamp(candidate);
  if (currentMs === null) return candidate;
  if (candidateMs === null) return candidate;
  return currentMs > candidateMs ? String(current).trim() : candidate;
}

/**
 * 选取保守的创建时间（《架构设计.md》决策 #38）。
 *
 * `ctime` 的唯一来源是文件系统的创建时间（Obsidian: `TFile.stat.ctime`，
 * 单位毫秒）。但创建时间并不总是可信：复制、部分云同步、某些文件系统
 * （以及 POSIX 语义下的 ctime 是"元数据变更时间"而非创建时间）都会让它
 * 退化成"文件被搬进来的那一刻"。
 *
 * 为此引入一条**单调且可自证**的约束：
 *
 *   创建时间 ≤ 最后修改时间
 *
 * 因此当系统给出的创建时间**晚于**修改时间时，说明创建时间不可信，
 * 此时退回修改时间（更保守：宁可把创建时间算早，也不要算成未来）。
 *
 * 输入为毫秒时间戳或可解析的时间字符串；无法解析的一方不参与比较。
 * 两者都无法解析时返回 `null`（调用方应保持字段缺失，不编造值）。
 */
export function conservativeCreationTime(
  statCtime: unknown,
  statMtime: unknown,
): number | null {
  const ctime = toEpochMs(statCtime);
  const mtime = toEpochMs(statMtime);
  if (ctime === null && mtime === null) return null;
  if (ctime === null) return mtime;
  if (mtime === null) return ctime;
  return Math.min(ctime, mtime);
}

/** 毫秒时间戳或时间字符串 → 毫秒时间戳。 */
function toEpochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 0 ? value : null;
  }
  return parseTimestamp(value);
}
