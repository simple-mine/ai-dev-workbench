# AIDP 设计说明

## 1. 职责分层

| 角色 | 职责 | 形态 |
|---|---|---|
| 项目仓库 | 全部知识资产：kb / AGENTS.md / docs / 保鲜门禁 | 随 git 走，clone 即得 |
| aidp 工具 | 初始化（init / analyze 生成 kb 骨架）、巡检（scan / check） | 单份 CLI + 管理台，不在日常开发链路上 |
| AI 开发会话 | 按 AGENTS.md 路由开发，按回写协议维护 kb 与 docs | 提示词驱动，零工具依赖 |
| 管理台 | 初始化操作、舰队巡检、知识浏览 | server + web，管理员用 |

## 2. 解析管线（三层）

**探测层**（确定性，任何栈）：多生态包清单（npm/maven/gradle/go/cargo/pip/composer/rubygem/dotnet 纯文本解析）、目录画像与候选目录启发（components/pages/common|utils|shared/services|clients|api 跨语言命名惯例）、接线线索（env 键名、环境变量读取模式、出站 URL、签名/鉴权头）、git 基线。

**解析层**（AI，结构化）：按探测结果规划分析单元（components / common / wiring / standards / pages / survey × 区域），每单元一份任务书（取证文件清单 + 输出 schema + 证据纪律）。产出经 `FactsBundleSchema`（zod）校验，每条事实必须带 file/lines 证据。双引擎：
- agent（默认）：任务书工作单交 AI 会话执行，产出写入项目 `.aidp/units/`，`--merge` 合并；
- sdk：直连 OpenAI 兼容端点逐单元解析（`.env`：AI_BASE_URL / AI_API_KEY / AI_MODEL）。

**生成层**（模板）：事实包渲染为 kb 文档树 + AGENTS.md（优先级链 / kb 路由 / 文档体系 / 交付门禁（按项目实情探测：maven wrapper、npm scripts+lockfile、go/cargo/dotnet、pytest、Playwright、Makefile）/ Git 协议 / 代码底线 / 人工维护区）+ docs 三件套种子（requirements / design+index / decisions）。manifest 仅为 id→path 登记索引，供 scan 计数与映射加速。

**写保护**：无生成标记的人工文件默认保护（`--force` 可覆盖）；`curated: true` 永不覆盖；内容相同不重写（幂等）；AGENTS.md 人工维护区（`aidp:manual-start/end` 标记）再生成时原样保留。

## 3. 保鲜门禁（无状态）

双实现同步维护：`packages/core/src/writeback/check.ts` 与 `scaffold/check-script.ts`（单文件 `.githooks/check.mjs`，随项目走，node+git 即可）。

```
锚点 anchor = kb/docs/AGENTS 侧最后一次提交（git log 推导）
变更 = git diff <anchor>（对比工作区）中排除知识侧路径（kb/docs/AGENTS/.githooks/.gitignore）
知识相关 ⇔ 被 kb/docs 引用（git grep -F <路径>）∨ 命中启发式知识目录
fresh ⇔ 无知识相关变更 ∨ kb 侧最后参照（'worktree' ＞ 提交号）不早于源码侧最后参照
stale → exit 1（hook 拦截；AIDP_CHECK=warn 显式放行）
```

要点：比较「新旧」而非「是否动过」——知识侧的某次提交不豁免其后的源码变更；知识无关变更（纯内部实现）直接豁免；人工手改 kb 与协议回写同等放行。防线分层：pre-commit hook → CI（模板随 scaffold 写入）→ 会话 skill → `aidp scan` 巡检。

## 4. 设计决策

1. **栈无关**：确定性代码只做任何栈都成立的采集，语义理解全部交 AI（zod 约束产出）。不写 AST 解析器——维护成本随栈线性增长且新栈永远慢一步；高频栈精度增强走预留的 Enhancer 插件位（未实现）。
2. **项目自持**：知识资产与门禁随项目 git 走，消费零门槛（未装工具的同事 pull 后照常开发，hook 找不到 node 时降级放行）；`.aidp/` 缓存 gitignore、可再生。
3. **保鲜零状态**：无指纹、无基线、无常驻服务——kb 文档本体即登记簿（文档写明源码/证据路径，`git grep -F` 即得变更→文档映射），kb/docs 侧最后一次提交即天然锚点。无冗余状态即无同步负担。
4. **回写协议化**：回写的语义判断归 AI 会话（读 diff → 定位受影响文档 → 语义更新 → changelog → 与代码同 commit），确定性部分（门禁）已内嵌仓库，无需 CLI 参与日常回写。
5. **引擎取舍**：agent 引擎复用会话算力、质量高，为默认；sdk 引擎用于无人值守批量场景。AI 未配置时全流程仍可走 agent 引擎。
6. **技术选型**：pnpm monorepo / TypeScript strict / zod / Hono + React(antd) / vitest；AI 访问用 Vercel AI SDK（OpenAI 兼容）。

## 5. 数据流

```
probeProject ──► ProbeReport
planUnitsWithFiles ──► AnalysisUnit[]
   ├── agent 引擎：renderWorklist → 会话执行 → .aidp/units/*.json
   └── sdk 引擎：任务书+文件内容 → 模型 → JSON → zod 校验
mergeUnitOutput ──► FactsBundle（.aidp/bundle.json，按 id upsert，全删源清理）
generateKb ──► kb 文档树 + AGENTS.md + manifest（登记索引）+ scaffold（门禁/docs）
开发 ──► 门禁拦截未同步变更 ──► 回写协议（更新 kb/docs + changelog）──► 代码+知识同 commit
```

## 6. 约束与未实现

- npm 分发未做：当前经 `scripts/install-global.sh` 安装转发 shim（`npx aidp` 为后续项）；
- CI 模板为 GitHub Actions 格式，GitLab 环境需按 `.gitlab-ci.yml` 改写（逻辑等价：检出 → `node .githooks/check.mjs`）；
- Enhancer 插件（Java/React 精确解析）、sdk 批量并行解析：预留位，未实现。
