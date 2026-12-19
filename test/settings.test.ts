import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  defaultData,
  normalizeData,
} from "../src/settings.ts";

describe("defaultData", () => {
  it("默认行为开关", () => {
    const data = defaultData();
    assert.equal(data.schemaVersion, SCHEMA_VERSION);
    assert.deepEqual(data.settings, DEFAULT_SETTINGS);
    assert.equal(DEFAULT_SETTINGS.seedTypeOnCreate, true);
  });
});

describe("normalizeData", () => {
  it("空值与非法输入退回默认值", () => {
    for (const raw of [null, undefined, 1, "x", []]) {
      const { data } = normalizeData(raw);
      assert.deepEqual(data.settings, DEFAULT_SETTINGS);
    }
  });

  it("读取合法设置", () => {
    const { data, warnings } = normalizeData({
      schemaVersion: SCHEMA_VERSION,
      settings: { autoMarkDirty: false, seedTypeOnCreate: false, debounceMs: 1200 },
    });
    assert.equal(data.settings.autoMarkDirty, false);
    assert.equal(data.settings.seedTypeOnCreate, false);
    assert.equal(data.settings.debounceMs, 1200);
    assert.deepEqual(warnings, []);
  });

  it("非布尔的 seedTypeOnCreate 退回默认值", () => {
    const { data } = normalizeData({
      settings: { seedTypeOnCreate: "yes" },
    });
    assert.equal(data.settings.seedTypeOnCreate, DEFAULT_SETTINGS.seedTypeOnCreate);
  });

  it("非法 debounceMs 退回默认并给出警告", () => {
    const { data, warnings } = normalizeData({
      settings: { debounceMs: -1 },
    });
    assert.equal(data.settings.debounceMs, DEFAULT_SETTINGS.debounceMs);
    assert.equal(warnings.length, 1);
  });

  it("旧版本遗留字段（types 等）直接忽略", () => {
    const { data } = normalizeData({
      schemaVersion: 1,
      types: { types: { note: { skip: [] } } },
      knownTypes: ["note"],
      settings: { autoMarkDirty: true, debounceMs: 500 },
    });
    assert.equal(data.settings.debounceMs, 500);
    assert.equal("types" in data, false);
    assert.equal("knownTypes" in data, false);
  });
});
