/**
 * 构建脚本：直接调用 esbuild 命令行二进制。
 *
 * 为什么不用 esbuild 的 JS API：它通过管道 stdio 与子进程通信，
 * 在受限沙箱下会 EPERM。命令行二进制直接读写文件，不需要管道。
 *
 * 产物去向（决策 #51/#52）：
 *   - 默认写到项目根目录的 main.js（本地开发产物）；
 *   - 追加 `--target` 时**直接写进 Obsidian 的工作目录**（不经过复制），
 *     这样 main.js 不会同时存在两份，也就不会出现"改了没生效"。
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { resolvePluginDir } from "./build/target.mjs";

/** 本文件就在项目根目录下。 */
const projectRoot = dirname(fileURLToPath(import.meta.url));
const outFile = join(projectRoot, "main.js");

/** 解析命令行：`--target[=dir]` 把产物直接写入工作目录。 */
const argv = process.argv.slice(2);
const prod = argv.includes("production") || argv.includes("--production");
const wantsTarget = argv.some(
  (a) => a === "--target" || a.startsWith("--target="),
);
const explicitTarget = argv
  .find((a) => a.startsWith("--target="))
  ?.slice("--target=".length);

const { dir: pluginDir, source: dirSource } = resolvePluginDir();
const targetDir = wantsTarget
  ? explicitTarget && explicitTarget.trim() !== ""
    ? explicitTarget.replace(/\\/g, "/").replace(/\/+$/, "")
    : pluginDir
  : null;

function findEsbuild() {
  const platform = `${process.platform}-${process.arch}`;
  const bin = process.platform === "win32" ? "esbuild.exe" : "esbuild";
  const hoisted = join(projectRoot, "node_modules/@esbuild", platform, "bin", bin);
  if (existsSync(hoisted)) return hoisted;
  const pnpmRoot = join(projectRoot, "node_modules/.pnpm");
  if (!existsSync(pnpmRoot)) return null;
  for (const entry of readdirSync(pnpmRoot)) {
    if (!entry.startsWith(`@esbuild+${platform}@`)) continue;
    const candidate = join(
      pnpmRoot,
      entry,
      "node_modules/@esbuild",
      platform,
      "bin",
      bin,
    );
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const exe = findEsbuild();
if (!exe) {
  console.error("未找到 esbuild 二进制，请先执行 pnpm install。");
  process.exit(1);
}

if (targetDir && !existsSync(targetDir)) {
  console.warn(`[build] 工作目录不存在，将创建：${targetDir}`);
  mkdirSync(targetDir, { recursive: true });
}

const banner = `/*
Note Frontmatter Manager — 自动生成的构建产物，请勿手改。
源码见 src/，契约见 ObsidianVault/Meta/前置属性准则.md，设计见 架构设计.md；字段顺序契约来自依赖包 obsidian-frontmatter-order。
*/
`;

// 说明：esbuild 以**子进程**运行，在某些受限环境下子进程不继承父进程的
// 文件系统权限（实测：父进程可写目标目录，而 esbuild 写同一个目录报
// "Access is denied"）。因此这里**始终先构建到项目目录**，
// 需要交付时再由本进程（Node）复制过去 —— Node 的文件操作才是被授权的那个。
const args = [
  join(projectRoot, "src/main.ts"),
  "--bundle",
  "--external:obsidian",
  "--format=cjs",
  "--target=es2021",
  "--log-level=info",
  "--tree-shaking=true",
  "--banner:js=" + banner,
  "--outfile=" + outFile,
];

// 生产构建不带 sourcemap：写进工作目录的产物就是"唯一一份"，便于校验。
if (!prod) args.push("--sourcemap=inline");

if (targetDir) {
  console.log(`[build] 先构建到项目目录，随后复制到工作目录（来源：${dirSource}）`);
  console.log(`        工作目录：${targetDir}`);
} else {
  console.log("[build] 目标：项目目录（本地开发产物）");
}

const result = spawnSync(exe, args, { stdio: "inherit" });
const status = result.status ?? 1;
if (status !== 0) process.exit(status);

// 交付：把 main.js 与 Obsidian 需要的伴随文件复制到工作目录。
if (targetDir) {
  try {
    mkdirSync(targetDir, { recursive: true });
    copyFileSync(outFile, join(targetDir, "main.js"));
    // manifest.json 必须一起交付；styles.css 如存在也一并复制。
    for (const extra of ["manifest.json", "styles.css"]) {
      const src = join(projectRoot, extra);
      if (existsSync(src)) copyFileSync(src, join(targetDir, extra));
    }
    console.log(`[build] 已写入工作目录：${targetDir}`);
  } catch (error) {
    console.error(
      `[build] 写入工作目录失败：${error instanceof Error ? error.message : String(error)}` +
        `\n        目标：${targetDir}` +
        `\n        提示：可设置 NFM_PLUGIN_DIR 指向有写权限的目录。`,
    );
    process.exit(1);
  }
}

reportDeployState(targetDir, outFile, targetDir ?? pluginDir);
process.exit(0);

/**
 * 校验"工作目录里的产物是否就是刚构建的这一份"。
 * 用内容哈希比较，不用时间戳（copyFileSync 不保留 mtime、utimesSync 不可靠）。
 */
function reportDeployState(builtInto, builtPath, deployDir) {
  const deployedPath = join(deployDir, "main.js");

  if (!existsSync(deployedPath)) {
    console.warn(
      `\n⚠️  工作目录里没有 main.js：${deployedPath}\n    请执行：pnpm build-to-workdir`,
    );
    return;
  }

  if (!existsSync(builtPath)) return;

  const same =
    readFileSync(builtPath, "utf8") === readFileSync(deployedPath, "utf8");
  if (same) {
    console.log(
      builtInto
        ? `\n✅ 已交付到工作目录且内容一致：${deployedPath}`
        : `\n✅ 工作目录已是最新：${deployedPath}`,
    );
    return;
  }

  const built = statSync(builtPath);
  const deployed = statSync(deployedPath);
  console.warn(
    `\n⚠️  工作目录里的 main.js 与刚构建的不是同一份内容！` +
      `\n    已构建：${built.size} 字节` +
      `\n    运行中：${deployed.size} 字节` +
      `\n    Obsidian 仍在运行旧代码 —— 请执行：pnpm build-to-workdir` +
      `\n    工作目录：${deployDir}`,
  );
}
