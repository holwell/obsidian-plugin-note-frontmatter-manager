/**
 * 确认动作与清理动作。
 *
 * 确认语义：`committed` 表示"自上次确认以来文件是否变过"。
 * 任何非自写的文件变化事件都会由 Processor 把它翻成 false；
 * 确认动作先让下游完成处置（提交钩子），再写 true 与 mtime，
 * 并补齐缺失的 note 字段（已有值不动；已确认时只补缺失、不推进 mtime）。
 * 这次写入产生的 modify 回显由 writer 的自写回显守卫消费。
 * 顺序不可颠倒：先钩子，后宣称"已确认"。
 * 只处理 note 类型；其他类型返回 `not-note`。
 */
import { type App, type TFile } from "obsidian";
import { formatTimestamp } from "../policy/timestamp.ts";
import { isNoteType } from "../policy/fields.ts";
import { buildCommitPlan } from "../policy/commit-plan.ts";
import { readForPlanning } from "../frontmatter/reader.ts";
import { FrontmatterWriter } from "../frontmatter/writer.ts";
import type { CommitHook } from "../plugin-api.ts";

export interface CommitResult {
  committed: boolean;
  reason?:
    | "not-markdown"
    | "excluded"
    | "read-failed"
    | "bad-frontmatter"
    | "not-note"
    | "already-committed"
    | "hook-failed"
    | "write-failed";
  detail?: string;
}

export interface CommitDeps {
  app: App;
  writer: FrontmatterWriter;
  hooks: () => CommitHook[];
  now: () => number;
  generateId: () => string;
}

/** 执行确认动作。 */
export async function commitCurrentNote(
  deps: CommitDeps,
  file: TFile,
): Promise<CommitResult> {
  const { app, writer, hooks } = deps;

  const read = await readForPlanning(app, file);
  if (!read.ok) {
    return { committed: false, reason: read.reason ?? "read-failed" };
  }
  if (!isNoteType(read.frontmatter)) {
    return { committed: false, reason: "not-note" };
  }

  const fm = read.frontmatter;
  const stat = { ctime: file.stat.ctime, mtime: file.stat.mtime };

  // 已确认：不执行钩子、不推进 mtime；只补缺失字段（若都齐则无需重复确认）。
  if (fm.committed === true) {
    const repair = buildCommitPlan({
      path: file.path,
      frontmatter: fm,
      stat,
      timestamp: formatTimestamp(deps.now()),
      generateId: deps.generateId,
    });
    if (repair === null) {
      return { committed: false, reason: "not-note" };
    }
    if (repair.plan === null) {
      return { committed: false, reason: "already-committed" };
    }
    const outcome = await writer.apply(file, repair.plan);
    return outcome.wrote
      ? { committed: true }
      : { committed: false, reason: "write-failed", detail: outcome.detail };
  }

  // ① 先让下游处置（当前无业务钩子时直接通过）。
  for (const hook of hooks()) {
    let ok = false;
    try {
      ok = await hook();
    } catch (error) {
      return {
        committed: false,
        reason: "hook-failed",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
    if (!ok) {
      return { committed: false, reason: "hook-failed", detail: "提交钩子返回失败" };
    }
  }

  // ② 全部成功后，一次性写 committed: true、mtime，并补齐缺失字段。
  const built = buildCommitPlan({
    path: file.path,
    frontmatter: fm,
    stat,
    timestamp: formatTimestamp(deps.now()),
    generateId: deps.generateId,
  });
  if (built === null || built.plan === null) {
    return { committed: false, reason: "write-failed", detail: "无法生成写入计划" };
  }
  const outcome = await writer.apply(file, built.plan);
  return outcome.wrote
    ? { committed: true }
    : { committed: false, reason: "write-failed", detail: outcome.detail };
}

/**
 * 清理本插件为 note 类型写入的业务字段（回退用途）。
 *
 * 按准则保留 `type` 与 `id`（身份），只移除 `aliases` / `tags` / `ctime` /
 * `mtime` / `committed`；不碰 `data` 与其他字段。
 */
export async function cleanupManagedFields(
  deps: CommitDeps,
  file: TFile,
): Promise<{ cleaned: boolean; removed: string[] }> {
  const read = await readForPlanning(deps.app, file);
  if (!read.ok) return { cleaned: false, removed: [] };
  if (!isNoteType(read.frontmatter)) return { cleaned: false, removed: [] };

  const removable = ["aliases", "tags", "ctime", "mtime", "committed"];
  const present = removable.filter((key) =>
    Object.prototype.hasOwnProperty.call(read.frontmatter, key),
  );
  if (present.length === 0) return { cleaned: false, removed: [] };

  const outcome = await deps.writer.mutate(file, (fm) => {
    for (const key of present) delete fm[key];
  });

  return outcome.wrote
    ? { cleaned: true, removed: present }
    : { cleaned: false, removed: [] };
}
