/**
 * 编排层：一次文件评估的完整流程。
 *
 * 流程：作用域过滤 → 读取 → 类型分发 → 判定 → 写入。
 * type 为空（未定型）或其他类型直接跳过；只有 note 由本插件处理。
 * 类型分发（按 type 值决定归谁管）目前暂住本插件，将来可抽为独立的调度层。
 */
import { type App, type TFile } from "obsidian";
import { type ChangeSource } from "./types.ts";
import { shouldManagePath, sourceLabel } from "./watcher/scope.ts";
import { buildWritePlan, isNoteType } from "./policy/fields.ts";
import { formatTimestamp } from "./policy/timestamp.ts";
import { readForPlanning } from "./frontmatter/reader.ts";
import { FrontmatterWriter } from "./frontmatter/writer.ts";
import type { PluginData } from "./settings.ts";

export interface ProcessOutcome {
  acted: boolean;
  wrote: boolean;
  reason?: string;
}

const SKIPPED: ProcessOutcome = { acted: false, wrote: false };

export interface ProcessorDeps {
  app: App;
  writer: FrontmatterWriter;
  data: () => PluginData;
  generateId: () => string;
  now: () => number;
}

export class Processor {
  private readonly deps: ProcessorDeps;

  constructor(deps: ProcessorDeps) {
    this.deps = deps;
  }

  async process(file: TFile, trigger: ChangeSource): Promise<ProcessOutcome> {
    const { app, writer, data } = this.deps;

    if (!shouldManagePath(file.path)) return SKIPPED;

    const read = await readForPlanning(app, file);
    if (!read.ok) {
      if (read.reason === "bad-frontmatter") {
        console.warn(
          `[note-frontmatter-manager] 跳过 ${file.path}：frontmatter 无法解析（${read.detail ?? "未知原因"}）`,
        );
      }
      return { ...SKIPPED, reason: read.reason };
    }

    // 类型分发：未定型（空 type）与其他类型（card、post…）都不归本插件。
    if (!isNoteType(read.frontmatter)) {
      return { ...SKIPPED, reason: "not-note" };
    }

    const plan = buildWritePlan({
      path: file.path,
      frontmatter: read.frontmatter,
      stat: { ctime: file.stat.ctime, mtime: file.stat.mtime },
      timestamp: formatTimestamp(this.deps.now()),
      generateId: this.deps.generateId,
      trigger,
      autoMarkDirty: data().settings.autoMarkDirty,
    });

    if (plan === null) return SKIPPED;

    console.info(
      `[note-frontmatter-manager] 写入：${file.path}` +
        `\n  触发来源：${sourceLabel(trigger)}（${trigger}）` +
        `\n  将写入：${Object.keys(plan.set).join(", ") || "（无）"}`,
    );

    const result = await writer.apply(file, plan);
    return { acted: true, wrote: result.wrote, reason: result.reason };
  }
}
