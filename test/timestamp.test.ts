import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  conservativeCreationTime,
  formatTimestamp,
  newerTimestamp,
  parseTimestamp,
} from "../src/policy/timestamp.ts";

/** 构造某个本地时刻的 Date（避免测试在不同时区下结果漂移）。 */
function local(
  y: number,
  mo: number,
  d: number,
  h = 0,
  mi = 0,
  s = 0,
): Date {
  return new Date(y, mo - 1, d, h, mi, s, 0);
}

describe("formatTimestamp", () => {
  it("输出本地墙钟 YYYY-MM-DDTHH:mm:ss，无时区偏移", () => {
    const value = formatTimestamp(local(2026, 1, 2, 3, 4, 5).getTime());
    assert.equal(value, "2026-01-02T03:04:05");
    assert.ok(!value.includes("+"));
    assert.ok(!value.includes("Z"));
  });

  it("补零到固定宽度", () => {
    assert.equal(
      formatTimestamp(local(2026, 9, 9, 9, 9, 9).getTime()),
      "2026-09-09T09:09:09",
    );
  });

  it("与 parseTimestamp 往返一致", () => {
    const ms = local(2025, 12, 31, 23, 59, 58).getTime();
    assert.equal(parseTimestamp(formatTimestamp(ms)), ms);
  });
});

describe("parseTimestamp", () => {
  it("接受标准格式", () => {
    assert.equal(
      parseTimestamp("2025-10-31T00:24:55"),
      local(2025, 10, 31, 0, 24, 55).getTime(),
    );
  });

  it("允许缺失秒位", () => {
    assert.equal(
      parseTimestamp("2025-10-31T00:24"),
      local(2025, 10, 31, 0, 24, 0).getTime(),
    );
  });

  it("允许空格替代 T（手工输入常见）", () => {
    assert.equal(
      parseTimestamp("2025-10-31 00:24:55"),
      local(2025, 10, 31, 0, 24, 55).getTime(),
    );
  });

  it("忽略首尾空白", () => {
    assert.notEqual(parseTimestamp("  2025-10-31T00:24:55  "), null);
  });

  it("拒绝带时区偏移的字符串（本插件不写这种格式）", () => {
    assert.equal(parseTimestamp("2025-10-31T00:24:55+08:00"), null);
    assert.equal(parseTimestamp("2025-10-31T00:24:55Z"), null);
  });

  it("拒绝非法日期（不做月份滚动）", () => {
    assert.equal(parseTimestamp("2026-02-31T00:00:00"), null);
    assert.equal(parseTimestamp("2026-13-01T00:00:00"), null);
    assert.equal(parseTimestamp("2026-00-10T00:00:00"), null);
    assert.equal(parseTimestamp("2026-01-00T00:00:00"), null);
  });

  it("拒绝越界时间", () => {
    assert.equal(parseTimestamp("2026-01-01T24:00:00"), null);
    assert.equal(parseTimestamp("2026-01-01T00:60:00"), null);
    assert.equal(parseTimestamp("2026-01-01T00:00:60"), null);
  });

  it("拒绝非字符串与其它形态", () => {
    assert.equal(parseTimestamp(undefined), null);
    assert.equal(parseTimestamp(null), null);
    assert.equal(parseTimestamp(1767225600000), null);
    assert.equal(parseTimestamp("2026/01/01"), null);
    assert.equal(parseTimestamp(""), null);
  });

  it("闰年 2 月 29 日可解析", () => {
    assert.notEqual(parseTimestamp("2024-02-29T12:00:00"), null);
    assert.equal(parseTimestamp("2023-02-29T12:00:00"), null);
  });
});

describe("conservativeCreationTime（创建时间兜底，决策 #38）", () => {
  it("创建早于修改时取创建时间", () => {
    const created = new Date(2020, 0, 1).getTime();
    const mod = new Date(2021, 0, 1).getTime();
    assert.equal(conservativeCreationTime(created, mod), created);
  });

  it("创建晚于修改时退回修改时间（创建时间失真）", () => {
    const created = new Date(2021, 0, 1).getTime();
    const mod = new Date(2020, 0, 1).getTime();
    assert.equal(conservativeCreationTime(created, mod), mod);
  });

  it("两者相等时取该值", () => {
    const t = new Date(2026, 4, 5).getTime();
    assert.equal(conservativeCreationTime(t, t), t);
  });

  it("缺一方时用另一方", () => {
    const t = new Date(2026, 4, 5).getTime();
    assert.equal(conservativeCreationTime(0, t), t);
    assert.equal(conservativeCreationTime(t, 0), t);
    assert.equal(conservativeCreationTime(undefined, t), t);
    assert.equal(conservativeCreationTime(t, undefined), t);
  });

  it("两者都不可用时返回 null（不编造值）", () => {
    assert.equal(conservativeCreationTime(0, 0), null);
    assert.equal(conservativeCreationTime(undefined, undefined), null);
    assert.equal(conservativeCreationTime(null, "坏值"), null);
    assert.equal(conservativeCreationTime(-1, Number.NaN), null);
  });

  it("接受时间字符串作为输入", () => {
    const created = new Date(2020, 0, 1).getTime();
    const mod = new Date(2021, 0, 1).getTime();
    assert.equal(
      conservativeCreationTime("2020-01-01T00:00:00", mod),
      created,
    );
  });
});

describe("newerTimestamp（mtime 绝不倒退）", () => {
  it("候选值更新时取候选值", () => {
    assert.equal(
      newerTimestamp("2026-01-01T00:00:00", "2026-03-01T00:00:00"),
      "2026-03-01T00:00:00",
    );
  });

  it("当前值更新时保留当前值", () => {
    assert.equal(
      newerTimestamp("2026-05-01T00:00:00", "2026-03-01T00:00:00"),
      "2026-05-01T00:00:00",
    );
  });

  it("当前值无法解析时采用候选值", () => {
    assert.equal(newerTimestamp("坏值", "2026-03-01T00:00:00"), "2026-03-01T00:00:00");
    assert.equal(newerTimestamp(undefined, "2026-03-01T00:00:00"), "2026-03-01T00:00:00");
  });

  it("两者相同不产生变化", () => {
    assert.equal(
      newerTimestamp("2026-03-01T00:00:00", "2026-03-01T00:00:00"),
      "2026-03-01T00:00:00",
    );
  });
});
