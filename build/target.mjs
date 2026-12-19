/**
 * 部署目标解析（构建脚本、部署脚本、陈旧校验共用同一套规则）。
 *
 * 优先级：
 *   1. 环境变量 `NFM_PLUGIN_DIR`（临时覆盖 / 换机器时用）
 *   2. 项目根目录下的 `workdir.json` 的 `pluginDir`（本机配置，可 gitignore）
 *   3. 内置默认路径
 *
 * 解析规则只此一处，避免"构建写一边、部署读另一边"这类不一致。
 *
 * 注意：这里**刻意不用 path.resolve()**——它依赖进程 cwd，
 * 而脚本可能从任意目录被调用。我们只做分隔符归一化。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(here, "..");

/** 内置默认目标（开发机上的 vault 插件目录）。 */
export const DEFAULT_PLUGIN_DIR =
  "/mnt/e/ObsidianVault/.obsidian/plugins/note-frontmatter-manager";

/** 本机配置文件（可选）。 */
export const CONFIG_FILE = join(projectRoot, "workdir.json");

/**
 * 解析部署目标目录。
 * @returns {{ dir: string, source: "env" | "config" | "default" }}
 */
export function resolvePluginDir() {
  const fromEnv = process.env.NFM_PLUGIN_DIR;
  if (typeof fromEnv === "string" && fromEnv.trim() !== "") {
    return { dir: normalize(fromEnv), source: "env" };
  }

  if (existsSync(CONFIG_FILE)) {
    try {
      const cfg = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
      if (typeof cfg.pluginDir === "string" && cfg.pluginDir.trim() !== "") {
        return { dir: normalize(cfg.pluginDir), source: "config" };
      }
    } catch (error) {
      console.warn(
        `[build] workdir.json 读取失败，回退到默认路径：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { dir: normalize(DEFAULT_PLUGIN_DIR), source: "default" };
}

/** 分隔符归一化 + 去掉结尾斜杠（不解析相对路径，避免 cwd 依赖）。 */
function normalize(p) {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}
