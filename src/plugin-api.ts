/**
 * 对外接口：只保留提交钩子登记。
 *
 * 类型注册与类型变更事件已移除——每个类型由自己的插件拥有，
 * 不需要跨插件登记"启用哪些字段"。业务插件若要写自己的字段，
 * 请自己调用 processFrontMatter；本插件不写任何其他类型的字段。
 */

export type CommitHook = () => Promise<boolean>;

export interface NoteFrontmatterApi {
  /** 接口版本，订阅者应做存在性与版本判断后再使用。 */
  readonly version: string;
  /** 注册提交钩子：确认动作会先依次执行钩子，全部成功后写 committed/mtime。 */
  registerCommitHook(hook: CommitHook): () => void;
}

export const API_VERSION = "0.1.0";

export class PluginApi implements NoteFrontmatterApi {
  readonly version = API_VERSION;
  private readonly commitHooks = new Set<CommitHook>();

  registerCommitHook(hook: CommitHook): () => void {
    this.commitHooks.add(hook);
    return () => {
      this.commitHooks.delete(hook);
    };
  }

  /** 当前登记的提交钩子（确认流程使用）。 */
  commitHookList(): CommitHook[] {
    return [...this.commitHooks];
  }

  clear(): void {
    this.commitHooks.clear();
  }
}
