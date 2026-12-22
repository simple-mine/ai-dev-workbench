---
name: kb-writeback
description: 开发完成后回写项目知识库。当用户要求「回写知识库 / kb 回写 / 登记到 kb / 更新知识库 / 更新设计文档」，或 agent 在带 kb 的项目上完成一次功能开发/缺陷修复准备提交时使用。协议驱动、零工具依赖：agent 用自己的文件与 git 能力定位受影响文档、语义更新、与代码同 commit；.githooks/check.mjs 门禁兜底。
---

# kb-writeback：开发变更回写（协议驱动，无工具依赖）

kb、设计文档、决策日志全部随项目 git 走；保鲜由仓库内 `.githooks/check.mjs`（无状态单文件）兜底。本 skill 不依赖任何 CLI。

## 回写协议（按序执行）

1. **定位变更**：`git status --porcelain` + `git diff [--cached] --name-only`（对比工作区/暂存区与本分支起点 `git merge-base <主干> HEAD`）拿到本次涉及的源码文件。
2. **定位受影响文档**：对每个变更文件，在知识侧检索引用它的文档：
   `git grep -l -F -- "<文件路径>" -- kb docs AGENTS.md`
   命中的即受影响文档。没有命中的变更文件 → 候选新知识（评估是否值得新建条目：新公共方法→kb/&lt;区域&gt;/common.md 登记；新接线→kb/&lt;区域&gt;/apis/&lt;服务&gt;/ 新契约；新组件→组件文档+区域总账）。
3. **语义更新**（逐篇）：
   - kb 条目：更新 API 面/方法签名/接口表等事实，保持文档原有结构与 frontmatter；
   - 设计文档：结构/接口/数据模型有变的，原地重写所属主题目录内 `design.md`（设计只留当前有效版，被取代旧版删除，历史在 git）；新主题目录才需在 `docs/README.md` 登记表补行；
   - 有决策（含被否方案）→ 追加 `docs/process/decisions.md`（append-only）。
4. **变更日志与 sage-wiki 同步**：追加 `kb/.changelog.md`（`## 日期 · 主题` + 变更要点）；若项目配置了 sage-wiki（`SAGE_WIKI_URL`），跑 `aidp wiki-sync` 把 kb 更新同步进 sage-wiki（LLM Wiki MCP 通道），再提交。
5. **同 commit 提交**：`git add -A && git commit`（`type(scope): subject`，按 AGENTS.md Git 协议）。pre-commit 门禁会校验；确属无需沉淀的用户可 `AIDP_CHECK=warn` 放行。
6. **汇报**：更新的文档清单、候选新知识的处置、门禁结果。

## 证据与写保护纪律

- 事实更新必须依据代码现状（读过再写），不臆造；
- `curated: true` 或无生成标记的文档是人工沉淀：内容过时**只提示**，不擅自重写其结构；可在其中追加事实性行，不动人工表述；
- 新建条目遵循既有文档的结构与 frontmatter 约定（tags/description/status/version/date）。

## 硬规则

- kb/docs 变更与代码**同一个 commit**，不留"提醒用户自己提交"的尾巴；push 留人审。
- 门禁拦截即协议没走完（步骤 2-5），照提示补齐后重试，不要用 warn 绕过（除非用户明示）。
- 项目没有 kb：提示走 kb-onboard（初始化），不要手工模拟 kb 结构。
