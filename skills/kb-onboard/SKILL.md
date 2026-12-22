---
name: kb-onboard
description: 接入项目到 aidp（kb 知识库初始化）。当用户要求「接入项目 / 初始化 kb / 给这个项目建知识库 / 把 xx 项目接进来」时使用。agent 全程执行（含 git 建分支、提交、合并回主干），人只做质量验收；push 留人审。
---

# kb-onboard：项目接入（kb 初始化，agent 全程执行）

`aidp` 已是全局命令（无需 --dir 前缀）。本 skill 在**目标项目**上操作。

## 流程（逐步执行，出错停在某步并向用户说明）

1. **预检**：`cd <项目根>`；`git rev-parse --show-toplevel` 确认是 git 仓库；`git status --porcelain` 确认工作区干净（不干净则停，让用户先处理）；记录主干名 `git branch --show-current`。
2. **建分支**：`git checkout -b feat/kb-init`。
3. **初始化**：`aidp init`——输出项目画像与脚手架落位，向用户复述关键信息（区域/语言/清单）。
4. **解析规划**：`aidp analyze`——输出单元清单与工作单路径 `<项目>/.aidp/worklists/<ts>-analyze.md`。
5. **执行工作单（本会话干活）**：逐单元：
   - 读该单元全部取证文件；
   - 按任务书 JSON 格式写 `.aidp/units/<unitId>.json`（覆盖写）；
   - 证据纪律：**每条事实带 file/lines 证据；只依据取证文件；宁少报不错报**；
   - 无事实可提取的单元写 `{}`。
6. **合并生成**：`aidp analyze --merge`——kb/ 与 AGENTS.md 长出，报告写入/保护数量；若配置了 `SAGE_WIKI_URL`（可选 `SAGE_WIKI_TOKEN`），自动同步 sage-wiki（LLM Wiki 知识库 MCP 通道）并输出同步篇数；未配置则跳过，需要时显式 `aidp wiki-sync` 或 `--dry-run` 预览。
7. **验收提示**：向用户列出建议抽查的 3 篇（一篇接线契约、一篇公共方法、standards.md），等用户确认或授权跳过。用户发现问题：人工修正后把该文件 `curated` 置 true。
8. **提交与门禁**：`git add -A && git commit -m "feat: kb 初始化（aidp）"`；`git config core.hooksPath .githooks`。
9. **回主干**：`git checkout <主干> && git merge --no-ff feat/kb-init && git branch -d feat/kb-init`。**push 留人审**，不执行。

## 硬规则

- 工作区不干净 / 非法项目路径 → 停在第 1 步，不猜。
- 已有 kb（kb/.manifest.json 存在）→ 不要重复初始化，提示用户这是重跑（可直接 `aidp analyze --merge` 增量）或走 kb-writeback。
- 人工写保护的文件任何情况不覆盖；CLI 报错原样转述。
- CI 模板是 GitHub Actions 格式：内网 GitLab 项目要提醒用户改写为 .gitlab-ci.yml。
