# AIDP · ai-dev-workbench

AI 代码开发工作台：任意项目接入后自动生成项目自管的知识资产（kb / AGENTS.md / docs），使用 LLM Wiki 模式（kb 为权威源 + sage-wiki MCP 检索/沉淀），开发由 AI 按协议维护，门禁保证知识不腐化。

## 功能

| 能力 | 说明 |
|---|---|
| 项目初始化 | 探测任意技术栈，生成 kb 知识库、AGENTS.md、docs 文档体系、保鲜门禁 |
| sage-wiki 知识库 | LLM Wiki 模式：kb 生成物同步 sage-wiki（`aidp wiki-sync` / merge 自动），AGENTS.md 路由 MCP 工具 wiki_search/wiki_read/wiki_query/wiki_capture |
| 管理台 | 项目巡检、知识库/设计文档浏览、初始化与解析操作（管理员用，不在开发链路上） |
| 归档巡检 | 扫描 docs/bug 的完成未销档/状态漂移，生成归档工作单交 AI 会话执行，回工作台验收墓碑与教训回链 |
| 开发协议 | AI 按 AGENTS.md 路由开发，变更后按协议回写，代码与知识同一个 commit |
| 保鲜门禁 | pre-commit / CI 校验「知识相关变更未同步」，随项目仓库走，零依赖 |
| 栈无关 | Java / Go / Python / Node / Vue… 同一条管线，无预设技术栈 |

## 快速开始

前置：node ≥ 20、pnpm、git。

```bash
pnpm install
sh scripts/install-global.sh    # 全局 aidp 命令 + AI 会话 skills
aidp doctor                     # 环境自检
```

接入项目（在项目根，或由管理台操作）：

```bash
aidp init                       # 探测 + 门禁 + docs 脚手架
aidp analyze                    # 生成分析工作单 → 交给 AI 编码会话（ZCode 等）执行
aidp analyze --merge            # 合并产出，生成 kb + AGENTS.md（配置 sage-wiki env 时自动同步）
aidp wiki-sync                  # 手动同步 kb → sage-wiki（LLM Wiki 知识库；--dry-run 预览）
git config core.hooksPath .githooks   # 启用提交门禁（一次性）
```

日常开发无需 aidp：AI 直接读项目内 kb 开发；提交时门禁校验，未回写则按提示执行回写协议。

## 命令

| 命令 | 用途 |
|---|---|
| `aidp init` | 初始化项目（探测、门禁、docs 脚手架） |
| `aidp analyze [--engine sdk\|agent] [--merge]` | 解析生成 kb |
| `aidp writeback [--since <ref>] [--merge] [--advance-to <ref>] [--json]` | 变更回写：--json 出三档清单（引用命中/启发式目录/候选新知识）+ 提交归因，定时收拢轮消费面；--merge --advance-to 分组序贯收拢（基线只推进到本轮实际覆盖的 ref，漏项留在下一轮） |
| `aidp archive [--worklist\|--verify]` | 缺陷文档归档巡检：扫描完成未销档/漂移，生成工作单或验收 |
| `aidp workspace [--path <dir>]` | 多仓库工作区：识别独立仓库并生成工作区路由 AGENTS.md |
| `aidp check` | 保鲜门禁（hook / CI 调用）；输出漂移的提交归因（"来自哪个主题"自答）+ 回溯漏判警告 |
| `aidp refresh --force` | 治理文件同步；逐仓基线有未回写漂移时默认拒绝，--force 越过并留痕 changelog |
| `aidp wiki-sync [--dry-run] [--force] [--json]` | 同步 kb 到 sage-wiki 知识库（LLM Wiki 模式），逐篇 upsert 为 sage-wiki 文章；sha1 增量跳过未变化，--force 全量 |
| `aidp scan <dir>` | 多项目巡检 |
| `aidp doctor` | 环境自检 |
| `pnpm workbench` | 启动管理台（server :8791 + web :5174） |

## 目录结构

```
packages/core     核心库：探测 probe / 解析编排 analyze / kb 生成 kbgen / sage-wiki 同步 sagewiki / 回写与门禁 writeback / 归档巡检 archive / 脚手架 scaffold / 巡检 scan / 工作区 workspace / 门禁命令探测 gates
packages/cli      aidp 命令行
packages/server   管理台 API（Hono）
packages/web      管理台 UI（React + antd）
skills            AI 会话 skills：kb-onboard（接入）、kb-writeback（回写协议）、kb-writeback-scheduled（定时收拢轮）、kb-archive（归档销档）
scripts           install-global.sh（全局命令安装）
examples          异构测试夹具（Go 纯后端、Vue+FastAPI 前后端）
docs              design.md（设计）、team-rollout.md（团队推广）
```

## 文档

- [docs/design.md](docs/design.md) —— 架构与设计决策
- [docs/team-rollout.md](docs/team-rollout.md) —— 团队推广手册

## 开发本仓库

```bash
pnpm test        # vitest（122 例）
pnpm typecheck   # 四包类型检查
```
