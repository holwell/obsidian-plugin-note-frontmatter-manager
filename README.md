# Note Frontmatter Manager

管理 ObsidianVault 中 **`note` 类型笔记**的前置属性（frontmatter）：`type`、`id`、`aliases`、`tags`、`ctime`、`mtime`、`committed`。

- 规范依据：`ObsidianVault/Meta/前置属性准则.md`（全库最小契约：每个笔记必须有 `type` 与 `id`；业务数据进 `data.<pluginId>`）
- 设计依据：[架构设计.md](架构设计.md)

> 本项目由 `base-frontmatter-manager` 重构而来（新名称、新契约、新 git 历史）。旧版的类型注册表、`skip` 白名单、类型变更事件与 `category` 字段已全部移除。

## 范围

- 只处理 `type` 缺失 / 空串 / `note`（大小写不敏感）的笔记；`type` 为 `card`、`post` 等其他值时**完全不碰**。
- 不写任何业务字段；`data` 与未知顶级字段原样保留（字段顺序重排时未知字段排在 `data` 之后）。
- 自动排除以 `.` 开头的路径段（`.obsidian`、`.trash`、`.history` 等）与非 `.md` 文件。

## 字段契约

| 字段 | 语义 | 归属 | 写入时机 |
|---|---|---|---|
| `type` | 形态标识；缺失或空串视为 `note`，补齐时写成 `note` | 用户 | 本插件只在缺失时补 `note`，永不改写已有值 |
| `id` | 笔记唯一身份（UUID） | 插件 | 缺失时生成；此后永不改写 |
| `aliases` | 完整语义标题（本库约定只写一个元素） | 用户 | 首次补齐为 `[]`，此后不自动写 |
| `tags` | 话题（多值） | 用户 | 首次补齐为 `[]`，此后不自动写 |
| `ctime` | **内容创建时间**（不是文件创建时间；迁移旧笔记可手工写历史值） | 插件初始化，用户可修正 | 首次补齐；已有值不动 |
| `mtime` | **内容最近一次被确认的修改时间**（不是文件 mtime） | 插件 | 首次补齐与确认动作；绝不倒退 |
| `committed` | 自上次确认以来内容是否变过 | 插件置 `false`，只有确认动作置 `true` | 真实变更 → `false`（每周期一次）；确认 → `true` |

字段顺序：`aliases → tags → type → ctime → mtime → committed → id → data → 其他字段`。

`category` 不再管理（归属由目录承担、话题由 `tags` 承担）；已有笔记里的空 `category` 可一次性清理。

## 写入规则

- **只补不改**：已存在的字段一律不动（含迁移时手工写入的历史 `ctime`/`mtime`）；永不自动删除。
- **惰性补齐**：只在编辑器输入（`editor-change`）或显式命令时补字段；不订阅 `create`、不监听打开、不做后台全库扫描。
- **真实变更**：编辑器输入与文件改写（`vault.modify`）把 `committed` 从 `true` 翻成 `false`（每个未确认周期只写一次）；`file-modified` 不补字段。
- **确认动作**：先依次执行已登记的提交钩子，全部成功后写 `committed: true` 与 `mtime = 当前时刻`；任一钩子失败即中止。
- 写入决策只看当前可观察状态与目标态（幂等），不维护正文 hash 或内容基线，因此不存在写入循环。

## 命令

| 命令 | 说明 |
|---|---|
| 初始化当前笔记的前置属性 | 以显式来源补齐当前 note 缺失的字段（不补其他类型） |
| 确认当前笔记（标记为已确认） | 执行提交钩子后写 `committed: true` 与 `mtime` |
| 清理当前笔记的业务属性（保留 type 与 id） | 移除 `aliases`/`tags`/`ctime`/`mtime`/`committed`，保留 `type`/`id` |

## 设置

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
  processor.ts           编排：读取 → 归类 → 判定 → 写入
  settings.ts            设置结构与容错规范化
  plugin-api.ts          对外接口：提交钩子登记
  types.ts               字段常量、顺序契约、领域类型
  watcher/
    classify.ts          作用域过滤 + 来源归类（纯逻辑）
    debounce.ts          按路径防抖（纯逻辑）
  policy/
    fields.ts            note 字段判定与写入计划（纯逻辑）
    order.ts             字段顺序契约（纯逻辑）
    timestamp.ts         时间格式读写与比较（纯逻辑）
  frontmatter/
    reader.ts            受管字段读取、编辑器缓冲区优先、坏 YAML 降级
    patch.ts             WritePlan → 目标对象（纯逻辑）
    writer.ts            串行队列 + 自写标记 + 原子写 + 收敛校验
  actions/
    commit.ts            确认动作与清理动作
  lib/uuid.ts            UUID 生成与降级链路
  ui/settings-tab.ts     设置页
test/                    纯逻辑单测
```

`policy/**`、`watcher/classify.ts`、`watcher/debounce.ts`、`frontmatter/patch.ts` 不 import `"obsidian"`，可离线单测。

## 已知取舍

- 在属性面板里新填 `type` 属于 `file-modified`，不会触发补字段；需要补时用命令「初始化当前笔记的前置属性」。
- 未确认的编辑不推进 `mtime`（它表示"已确认内容的时间"）；要判断是否有改动看 `committed`。
- 外部工具改写文件（同步、Git）也会把 `committed` 翻成 `false`；误判方向安全（宁可多标，不可漏标）。
- 不填 `type` 的笔记按 `note` 处理，第一次编辑/初始化时会被补上 `type: note` 与 `id`。
