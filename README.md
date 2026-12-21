# Note Frontmatter Manager

管理 ObsidianVault 中 **`note` 类型笔记**的前置属性（frontmatter）：`type`、`id`、`aliases`、`tags`、`ctime`、`mtime`、`committed`。

- 规范依据：`ObsidianVault/Meta/前置属性准则.md`（全库最小契约：`type` 可空表示未定型；定型后必须有 `id`；业务数据进 `data.<pluginId>`）
- 设计依据：[架构设计.md](架构设计.md)

## 范围

- 只处理 `type` 为 `note`（大小写不敏感）的笔记；`type` 为空（未定型）或为 `card`、`post` 等其他值时**完全不碰**。
- 新建 `.md` 文件且没有 `type` 键时，写入 `type: ""` 作为种子（可关闭）。
- 不写任何业务字段；`data` 与未知顶级字段原样保留（字段顺序重排时未知字段排在 `data` 之后）。
- 自动排除以 `.` 开头的路径段（`.obsidian`、`.trash`、`.history` 等）与非 `.md` 文件。

## 字段契约

| 字段 | 语义 | 归属 | 写入时机 |
|---|---|---|---|
| `type` | 形态标识；空串表示未定型 | 用户 | 本插件只在新建文件时种 `""`；之后永不改写 |
| `id` | 笔记唯一身份（UUID） | 插件 | 首次定型（`type=note` 且缺 `id`）时生成；此后永不改写 |
| `aliases` | 完整语义标题（本库约定只写一个元素） | 用户 | 首次定型补齐 `[]`，此后不自动写 |
| `tags` | 话题（多值） | 用户 | 首次定型补齐 `[]`，此后不自动写 |
| `ctime` | **内容创建时间**（不是文件创建时间；迁移旧笔记可手工写历史值） | 插件初始化，用户可修正 | 首次定型补齐；已有值不动 |
| `mtime` | **内容最近一次被确认的修改时间**（不是文件 mtime） | 插件 | 首次定型与确认动作；绝不倒退 |
| `committed` | 自上次确认以来文件是否变过 | 插件置 `false`，只有确认动作置 `true` | 文件变化 → `false`（每周期一次）；确认 → `true` |

字段顺序：`aliases → tags → type → sort → addReverseCard → priority → ctime → mtime → committed → id → data → 其他字段`。每次写入（含确认命令）都会按此契约重排。

顺序表来自共享纯包 [`obsidian-frontmatter-order`](https://github.com/holwell/obsidian-frontmatter-order)（`FIELD_ORDER`、`reorder`、`isOrdered`），本插件以依赖引入并由 esbuild 打进 `main.js`。其中 `addReverseCard` 是卡片类型的业务字段，`priority` 是排序插件的跨类型字段：本插件都不写，但重排时保留它们并放在 `type` 之后。

本插件不管理 `category`（归属由目录承担、话题由 `tags` 承担）；已有笔记里的空 `category` 可一次性清理。

## 写入规则

- **只补不改**：已存在的字段一律不动（含迁移时手工写入的历史 `ctime`/`mtime`）；永不自动删除。
- **首次定型**：`type === note` 且缺 `id` 时，自动补齐缺失字段（`id`、`aliases`、`tags`、`ctime`、`mtime`、`committed: false`）。已有 `id` 的笔记不再自动补缺失字段（避免把手动删掉的字段又加回来）；需要补时用确认命令（提交时补齐）。
- **未定型**：`type` 为空或缺失时任何逻辑都不碰，直到用户填成 `note` 或 `card`。
- **真实变更**：任何非自写的 `vault.modify` 事件（含前置属性改动）都会把 `committed` 从 `true` 翻成 `false`（每个未确认周期只写一次）；已是 `false` 时不再写。
- **自写回显**：本插件自己的写入也会触发 `modify`，在事件入口用按路径的一次性令牌消费掉（`watcher/echo-guard.ts`），不会把自己的写入误判为变更。
- **确认动作**：先依次执行已登记的提交钩子，全部成功后写 `committed: true` 与 `mtime = 当前时刻`，同时补齐缺失的 note 字段（`id`、`aliases`、`tags`、`ctime`；已有值不动）；已确认状态下只补缺失字段，不执行钩子、不推进 `mtime`。任一钩子失败即中止。
- **类型分发**：按 `type` 值决定归谁管（空 → 忽略；`note` → 本插件；其他 → 不碰），目前暂住本插件。

## 命令

| 命令 | 说明 |
|---|---|
| 确认当前笔记（标记为已确认） | 执行提交钩子后写 `committed: true` 与 `mtime`，并补齐缺失的 note 字段；同时按契约重排字段顺序 |
| 格式化当前文件字段顺序 | 只重排当前文件的已有键，不增删改值；已合规时不写盘，适合绑快捷键 |
| 格式化全库字段顺序 | 扫描全库 `.md`（排除点目录），只重排顺序不合规的文件；扫描只读 metadataCache，结束时提示扫描/重排/失败数 |

## 设置

- **新建笔记时写入空的 type 属性**（`seedTypeOnCreate`，默认开）：新建 `.md` 且没有 `type` 键时写 `type: ""`。
- **自动标记未确认变更**（`autoMarkDirty`，默认开）：关闭后不再自动写 `committed`。
- **事件防抖（毫秒）**（`debounceMs`，默认 800）。

## 开发

```bash
pnpm install
pnpm test              # 纯逻辑单测（node:test）
pnpm check             # tsc --noEmit
pnpm build             # 产出项目目录里的 main.js
pnpm build-to-workdir  # 构建并交付到 Obsidian 工作目录（日常用这个）
```

`build-to-workdir` 的目标目录解析优先级：

1. 环境变量 `NFM_PLUGIN_DIR`
2. 项目根目录 `workdir.json` → `{ "pluginDir": "..." }`
3. 内置默认：`/mnt/e/ObsidianVault/.obsidian/plugins/note-frontmatter-manager`

Obsidian 加载的是工作目录里的 `main.js`，只跑 `pnpm build` 不会让运行中的插件更新——用 `pnpm build-to-workdir` 并在 Obsidian 里重载插件。

## 目录结构

```text
src/
  main.ts                入口：事件订阅、命令、设置页
  processor.ts           编排：读取 → 类型分发 → 判定 → 写入
  settings.ts            设置结构与容错规范化
  plugin-api.ts          对外接口：提交钩子登记
  types.ts               字段常量、领域类型
  watcher/
    scope.ts             作用域过滤（纯逻辑）
    debounce.ts          按路径防抖（纯逻辑）
    echo-guard.ts        自写回显守卫（纯逻辑）
  policy/
    fields.ts            note 字段判定与写入计划（纯逻辑）
    commit-plan.ts       确认动作的写入计划（纯逻辑）
    timestamp.ts         时间格式读写与比较（纯逻辑）
  frontmatter/
    reader.ts            受管字段读取、编辑器缓冲区优先、坏 YAML 降级
    patch.ts             WritePlan → 目标对象（纯逻辑）
    writer.ts            串行队列 + 回显守卫 + 原子写 + 收敛校验
  actions/
    seed.ts              新建文件的类型种子（写 type: ""）
    commit.ts            确认动作
  lib/uuid.ts            UUID 生成与降级链路
  ui/settings-tab.ts     设置页
test/                    纯逻辑单测
```

`policy/**`、`watcher/scope.ts`、`watcher/debounce.ts`、`watcher/echo-guard.ts`、`frontmatter/patch.ts` 不 import `"obsidian"`，可离线单测。

字段顺序契约不在本仓库内：由外部依赖 [`obsidian-frontmatter-order`](https://github.com/holwell/obsidian-frontmatter-order) 提供（`github:holwell/obsidian-frontmatter-order#v0.3.0`，已随仓库提交编译产物 `dist/`，安装时无需构建）。升级该包版本用 `pnpm update obsidian-frontmatter-order`。

## 已知取舍

- 属性面板里填 `type` 走 `vault.modify`，会触发首次定型补齐，不需要手动命令。
- 编辑在 Obsidian 保存时（发 `modify`）才评估；保存前不会写。
- 敲个空格再撤销也会把 `committed` 翻成 `false`——有意为之：宁可多标一次未确认，也不能漏标。
- 外部工具/同步改写文件（含其他插件写 `data`）同样会把 `committed` 翻成 `false`。
- 清空 `type` 不会清除已有字段；重新填回同一类型时字段仍在。
- 不校验「类型被改成另一种类型」（准则规定禁止，但插件不做守卫）。
