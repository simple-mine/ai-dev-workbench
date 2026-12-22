# 设计说明

## 当前设计

### 职责分层

| 角色 | 职责 | 形态 |
|---|---|---|
| 项目仓库 | 全部知识资产：kb / AGENTS.md / docs / 保鲜门禁 | 随 git 走，clone 即得 |
| aidp 工具 | 初始化（init / analyze 生成 kb 骨架）、巡检（scan / check） | 单份 CLI + 管理台，不在日常开发链路上 |
| AI 开发会话 | 按 AGENTS.md 路由开发，按回写协议维护 kb 与 docs | 提示词驱动，零工具依赖 |
| 管理台 | 初始化操作、舰队巡检、知识浏览、归档巡检 | server + web，管理员用 |
| AI 会话 skill | 接入（kb-onboard）、回写（kb-writeback）、归档销档（kb-archive） | 协议驱动，按工作单执行 |

### 解析管线（三层）

**探测层**（确定性，任何栈）：多生态包清单（npm/maven/gradle/go/cargo/pip/composer/rubygem/dotnet 纯文本解析）、目录画像与候选目录启发（components/pages/common|utils|shared/services|clients|api 跨语言命名惯例）、接线线索（env 键名、环境变量读取模式、出站 URL、签名/鉴权头）、git 基线。

**解析层**（AI，结构化）：按探测结果规划分析单元（components / common / wiring / standards / pages / survey × 区域），每单元一份任务书（取证文件清单 + 输出 schema + 证据纪律），产出经 zod 校验，每条事实必须带 file/lines 证据。双引擎：agent（默认，任务书工作单交 AI 会话执行）、sdk（直连 OpenAI 兼容端点）。

**生成层**（模板）：事实包渲染为 kb 文档树 + AGENTS.md（优先级链 / kb 路由 / 文档体系 / 交付门禁（按项目实情探测）/ Git 协议 / 代码底线 / 人工维护区）+ docs 三件套种子（requirements / design+index / decisions）。manifest 仅为 id→path 登记索引。

**写保护**：无生成标记的人工文件默认保护（`--force` 可覆盖）；`curated: true` 永不覆盖；内容相同不重写；AGENTS.md 人工维护区（`aidp:manual-start/end`）再生成时原样保留。

### LLM Wiki 知识库模式（sage-wiki）

aidp 的 LLM Wiki = 仓库内 `kb/`（权威源，随代码 git 入库）+ sage-wiki（检索 / 问答 / 知识沉淀外部通道，经 MCP 暴露给 AI 会话）：

- **同步**：`aidp wiki-sync` 逐篇 `PUT ${SAGE_WIKI_URL}/v1/articles/{concept}`（upsert 幂等）；映射：`kb/standards.md → standards`、`kb/<area>/tech/common.md → common-<area>`、`kb/<area>/tech/apis/<service>/README.md → <service>`、`kb/<area>/biz/domains|flows/*.md → 文件名`。本地缓存 `.aidp/sage-wiki-sync.json` 记 concept→内容 sha1（按服务地址隔离），未变化不重复 PUT（`--force` 强制全量）。`analyze --merge` / `refresh` / `writeback --merge` 在配置 `SAGE_WIKI_URL`（可选 `SAGE_WIKI_TOKEN`）时自动同步，单篇失败只报告、不阻断本次写盘。
- **AGENTS 路由**：生成模板含「LLM Wiki 模式（sage-wiki 知识库）」节：读走 `wiki_search` / `wiki_read` / `wiki_query` / `wiki_graph_query`，写走 `wiki_capture` / `wiki_learn` / `wiki_write_article`，MCP 不可用回退本地 `kb/`；`kb/` 仍是权威源、回写协议不变（回写 kb 后同步 sage-wiki）。
- **配置**：环境变量 `SAGE_WIKI_URL`、`SAGE_WIKI_TOKEN`（loopback 免鉴权可省略 token）；不配置则退化为纯本地 kb 模式。

### 多仓库工作区

同一业务系统拆成多个独立 git 仓库（典型：前端仓库 + 后端仓库并排挂在业务目录下）时，知识资产仍按仓库各自独立（门禁锚定各自 git 历史），工作区根只放一份**路由 AGENTS.md**（含生成标记 `aidp:workspace-agents`，幂等更新，人工文件默认保护）：声明仓库结构、跨端开发顺序、分仓库提交纪律。会话打开工作区大目录时以它为总入口。工作区判定：目录自身非项目非仓库且一级子目录 ≥2 个项目；管理台自动分组时对"扫描根直接子项目"额外要求项目名共享业务前缀（按 `-` 分段，如 monitor-dtjk-server/web），避免项目存放区被误聚。

**集中式整体接入（管理台）**：扫描根本身是集中式工作区根时（`isCentralWorkspaceRoot`：`detectWorkspace` 成立，且根 AGENTS.md 带工作区标记 / 根 `kb/.manifest.json` 已存在 / `kb/` 下有预置 git 知识桶仓，三者居一），待接入列表收编为**唯一工作区组**——子仓不拆独立项目、`kb/` 下知识桶仓不进待接入；组内「整体接入（工作区根）」走常规三步（init 时先 `ensureWorkspaceAgents` 整备路由与工作区文档仓，merge 时 `repoHeads=collectRepoHeads` 写 manifest.repos 逐仓基线并回写 bundle/changelog），子仓 init/analyze/merge 被 400 拦截（父级 AGENTS.md 带工作区标记）。已整体接入后扫描根以「已接入」进舰队（`scanFleet` 检查扫描根本身），直接子仓不再重复挂待接入。根级 `kb/` 写入工作区 .gitignore（本地模式不入库）。

### 保鲜门禁（无状态）

双实现同步维护：`packages/core/src/writeback/check.ts` 与 `scaffold/check-script.ts`（单文件 `.githooks/check.mjs`，随项目走，仅需 node + git）。

模式按 `kb/` 是否已被 git 跟踪自动判定（2026-10-29 决策 B：知识资产可不入库，纯本地保鲜）：

```
git 模式（kb 已入库）——无状态，一切从 git 历史推导：
  锚点 anchor = kb/docs/AGENTS 侧最后一次提交（git log 推导）
  变更 = git diff <anchor>（对比工作区）中排除知识侧路径（kb/docs/AGENTS/.githooks/.gitignore）
  知识相关 ⇔ 被 kb/docs 引用（git grep --untracked -F <路径>）∨ 命中启发式知识目录
  fresh ⇔ 无知识相关变更 ∨ kb 侧最后参照（'worktree' ＞ 提交号）不早于源码侧最后参照

本地模式（kb 不入库）——有状态，知识基线 = kb/.manifest.json 的 head（生成/回写时推进）：
  锚点 anchor = manifest.head（缺失时回落 git 锚点；两者皆无 → no-anchor）
  知识相关判定同上（grep 含未跟踪文件，未跟踪 kb 也能被引用命中）
  fresh ⇔ 无知识相关变更 ∨ 相关源码无未提交变更且最后提交不晚于 manifest.head
  相关源码有未提交变更（pre-commit 时机）→ stale

stale → exit 1（hook 拦截；AIDP_CHECK=warn 显式放行）
```

防线分层：pre-commit hook → CI（模板随 scaffold 写入，GitHub Actions 格式）→ 会话内协议 → `aidp scan` 巡检。

### 归档巡检（docs/bug 销档）

缺陷文档按 `docs/bug/<YYYY-MM>/<DD>-<主题>/` 滚动增长，归档 = **教训转正 + 移出活跃表 + 墓碑 + 删除目录**。语义部分（根因是否模式级、提炼哪条教训）需要 LLM，由 AI 会话执行；工作台保持零 LLM。

- 确定性扫描（core `archive`）：读 `bug.md` frontmatter（status/belongs-to）、`docs/README.md` 活跃表与已办结注记、`kb/**/tech/lessons.md` 的 `→ 教训来源` 回链，分类 `ready`（done + 有转正证据）/ `needs-analysis`（done 无证据）/ `drift`（状态与活跃表不一致）/ `active` / `archived`
- 工作台（`/#/` 归档 Tab 或 `aidp archive`）：展示积压与漂移，生成 `.aidp/worklists/<ts>-archive.md` + 可复制提示词（与 analyze 同构）
- AI 会话（kb-archive skill）：按工作单读 bug.md 全文提炼教训、写 `kb/<区域>/tech/lessons.md` 并同步 `lessons-index.md`、更新 README 活跃行与墓碑、`status` 置 done；**删除目录前必须把拟删清单交用户确认**（docs 未入库时不可逆）
- 验收（`aidp archive --verify`）：目录已删、墓碑在、活跃表无行、lessons 回链在

归档巡检独立于保鲜门禁：不拦截提交，只做知识资产的结构性漂移发现。

### 仓库模块

```
packages/core     probe 探测 / analyze 解析编排 / kbgen 生成 / writeback 回写与门禁 / scaffold 脚手架 / scan 巡检 / workspace 多仓库工作区 / gates 门禁命令探测
packages/cli      aidp 命令行：init | analyze | writeback | check | scan | doctor
packages/server   管理台 API（Hono）
packages/web      管理台 UI（React + antd）
examples          异构测试夹具（Go 纯后端、Vue+FastAPI 前后端）
```

### 数据流

```
probeProject ──► ProbeReport
planUnitsWithFiles ──► AnalysisUnit[]
   ├── agent 引擎：renderWorklist → 会话执行 → .aidp/units/*.json
   └── sdk 引擎：任务书+文件内容 → 模型 → JSON → zod 校验
mergeUnitOutput ──► FactsBundle（.aidp/bundle.json，按 id upsert，全删源清理）
generateKb ──► kb 文档树 + AGENTS.md + manifest + scaffold（门禁/docs）
开发 ──► 门禁拦截未同步变更 ──► 回写协议（更新 kb/docs + changelog）──► 代码+知识同 commit
```

### 技术栈

pnpm monorepo · TypeScript strict · zod · Hono · React + antd · Vercel AI SDK（OpenAI 兼容）· vitest

## 未来展望

- **npm 分发**：发布后 `npx aidp` 即用，替代当前的 install-global.sh 转发 shim；
- **GitLab CI 模板**：scaffold 内置 `.gitlab-ci.yml` 生成（与现有 GitHub Actions 模板逻辑等价）；
- **Enhancer 插件**：高频栈（Java/React 等）的精确解析增强，可插拔、非必经；
- **sdk 引擎批量并行**：多项目无人值守批量接入的吞吐优化。
