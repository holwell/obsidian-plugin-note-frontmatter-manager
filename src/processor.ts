/**
 * 编排层：一次文件评估的完整流程。
 *
 * 流程：作用域过滤 → 读取 → 归一化 → 判定 → 写入。
 * 只处理 note 类型（type 缺失/空/note）；其他类型直接跳过。
 */
import { type App, type TFile } from "obsidian";
import { type ChangeSource, type Observation } from "./types.ts";
import { classify, shouldManagePath, sourceLabel } from "./watcher/classify.ts";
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

  async process(file: TFile, source: ChangeSource): Promise<ProcessOutcome> {
    const { app, writer, data } = this.deps;

    if (!shouldManagePath(file.path)) return SKIPPED;

    // 自写判断必须在读取之前取样：写入窗口内的变化是我们的回显。
    const selfWrite = writer.isSelfWrite(file.path);

    const read = await readForPlanning(app, file);
    if (!read.ok) {
      if (read.reason === "bad-frontmatter") {
        console.warn(
          `[note-frontmatter-manager] 跳过 ${file.path}：frontmatter 无法解析（${read.detail ?? "未知原因"}）`,
        );
      }
      return { ...SKIPPED, reason: read.reason };
    }

    // 非 note 类型（card、post…）由各自的插件负责，本插件完全不碰。
    if (!isNoteType(read.frontmatter)) return SKIPPED;

    const obs: Observation = {
      path: file.path,
      source,
      hasFrontmatter: read.hasFrontmatter,
      frontmatter: read.frontmatter,
      stat: { ctime: file.stat.ctime, mtime: file.stat.mtime },
      selfWrite,
      autoMarkDirty: data().settings.autoMarkDirty,
    };

    const change = classify(obs);
    const plan = buildWritePlan({
      obs,
      change,
      timestamp: formatTimestamp(this.deps.now()),
      generateId: this.deps.generateId,
    });

    if (plan === null) return SKIPPED;

    console.info(
      `[note-frontmatter-manager] 写入：${file.path}` +
        `\n  触发来源：${sourceLabel(source)}（${source}）` +
        `\n  自写窗口内：${selfWrite ? "是" : "否"}` +
        `\n  将写入：${Object.keys(plan.set).join(", ") || "（无）"}`,
    );

    const result = await writer.apply(file, plan);
    return { acted: true, wrote: result.wrote, reason: result.reason };
  }
}
