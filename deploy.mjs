/**
 * 把已构建的产物复制到 Obsidian 的工作目录。
 *
 * 与 `pnpm build-to-workdir` 的区别：
 *   - `build-to-workdir` 让 esbuild **直接**输出到工作目录（推荐，只有一份产物）；
 *   - 本脚本用于"已经 build 过、只想补一次复制"的场景，以及被其它脚本复用。
 *
 * 目标解析规则与构建脚本共用 build/target.mjs：
 *   环境变量 NFM_PLUGIN_DIR > workdir.json 的 pluginDir > 内置默认路径。
 *
 * 只复制 Obsidian 运行需要的文件，**不会碰**目标目录里的 data.json（用户配置）。
 */
import { copyFileSync, existsSync, mkdirSync, statSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { resolvePluginDir } from "./build/target.mjs";

/** 本文件就在项目根目录下。 */
const projectRoot = dirname(fileURLToPath(import.meta.url));
const { dir: target, source } = resolvePluginDir();

const files = ["main.js", "manifest.json", "styles.css"];

if (!existsSync(join(projectRoot, "main.js"))) {
  console.error(
    "未找到 main.js，请先执行 pnpm build（或直接用 pnpm build-to-workdir）。",
  );
  process.exit(1);
}

mkdirSync(target, { recursive: true });

const copied = [];
for (const file of files) {
  const src = join(projectRoot, file);
  if (!existsSync(src)) continue;
  const dest = join(target, file);
  copyFileSync(src, dest);
  // 对齐 mtime，让"文件时间"与内容一致（判断仍以内容哈希为准）。
  const srcStat = statSync(src);
  utimesSync(dest, srcStat.atime, srcStat.mtime);
  copied.push(file);
}

console.log(`已部署到：${target}（目标来源：${source}）`);
console.log(`复制文件：${copied.join(", ")}`);
console.log("提示：Obsidian 需要重载插件才能生效（hot-reload 插件通常会自动重载）。");
