import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CHECK_MJS, PRE_COMMIT } from './check-script.js'
import { WORKSPACE_AGENTS_MARK } from '../workspace/index.js'

export interface ScaffoldReport {
  gitignore: 'added' | 'present'
  hook: 'written' | 'unchanged'
  checkScript: 'written' | 'unchanged'
  memory: 'created' | 'present'
  docsSeeds: string[]
}

const CI_WORKFLOW = `name: kb-freshness
# aidp kb 保鲜门禁：知识相关变更未同步 kb/docs 即红。只需 node + git。
on:
  push:
  schedule:
    - cron: '0 3 * * *'
  workflow_dispatch:
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: kb freshness
        run: node .githooks/check.mjs
`

/** 托管文件：内容不同则同步到最新（aidp 维护） */
function writeIfChanged(file: string, content: string): 'written' | 'unchanged' {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return 'unchanged'
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
  return 'written'
}

/** 种子文件：只在缺失时创建，永不覆盖人工内容 */
function writeIfMissing(file: string, content: string): boolean {
  if (existsSync(file)) return false
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
  return true
}

const DOCS_SEEDS: { file: string; content: string }[] = [
  {
    file: 'docs/requirements/README.md',
    content: `# 需求文档（项目自管）

每个需求（用户提出/缺陷转化/会议结论，来源不限）先落成本目录下的一篇文档再开发：

- 命名：kebab-case，如 \`2026-10-28-notify-recall.md\`（日期-主题）
- 内容：任务书全文（目标/背景/验收条款）+ 状态（open/done/blocked）
- 铁律：验收条款以可执行命令表述；单子状态变化原地更新本文

需求内容归本项目自管，不依赖任何外部平台。
`,
  },
  {
    file: 'docs/design/index.md',
    content: `# 设计文档登记（index）

| 文档 | 业务域/特性 | 状态 | 日期 |
|---|---|---|---|
| （示例）notify-recall.md | 通知撤回 | draft | 2026-10-28 |

铁律：每业务域/大特性一篇设计文档，新建必须在此登记；被取代的文档 24h 内标 deprecated。
`,
  },
  {
    file: 'docs/process/decisions.md',
    content: `# 决策日志（append-only）

格式：\`[日期][主题] 决策 → 理由（+被否方案）\`。只追加不修改。

- 2026-10-28 [初始化] 项目接入 aidp，文档体系按 AGENTS.md 约定建立 → 需求/设计/过程文档项目自管
`,
  },
]

/** 项目记忆骨架（根目录 MEMORY.md，与 README.md 同级）：agent 会话经验的入库落点 */
export function projectMemorySeed(project: string): string {
  return `# MEMORY.md · ${project} 项目记忆

> **入库的 agent 记忆**：会话中沉淀的项目经验记这里，随本仓库 git 提交，任何 agent 工具/任何人可读。
> 宿主私有记忆（如 ZCode memory）只存本机环境与纯个人偏好——项目知识只落本文件与 kb/，换工具零损失。

条目铁律：一行一条（\`- [YYYY-MM-DD] 事实\`）；超过三行的详文毕业进 \`kb/\` 或 \`docs/\`，此处只留指针；失效条目删行（历史在 git）。

## 术语与事实（业务名词 / 领域知识）

## 风格裁决（用户拍板的编码与交互口味）

## 调用方式（接线 / 公共方法 / 工具链手法）

## 踩坑（排障结论与陷阱）

## 协作偏好（与本项目团队协作的方式）
`
}

/** 种子根目录 MEMORY.md：只在缺失时创建，永不覆盖（agent 随手追加，内容归项目自管） */
export function seedProjectMemory(projectRoot: string): 'created' | 'present' {
  const file = path.join(projectRoot, 'MEMORY.md')
  if (existsSync(file)) return 'present'
  writeFileSync(file, projectMemorySeed(path.basename(projectRoot)), 'utf8')
  return 'created'
}

/**
 * 项目脚手架：把「保鲜门禁 + 文档体系 + 项目记忆」写进项目本身（随 git 走，零外部依赖）。
 * - .gitignore 追加 .aidp/（缓存目录不入库）
 * - .githooks/pre-commit + check.mjs：保鲜门禁（双模式：kb 入库走 git 历史，不入库走 manifest.head）
 * - .github/workflows/kb-freshness.yml：CI 兜底
 * - MEMORY.md：项目记忆骨架（agent 经验入库，含工作区子仓库——经验随代码仓库走，不共享）
 * - docs/ 体系种子：requirements/design(+index)/process(decisions)，只建不覆盖
 */
export function ensureScaffold(projectRoot: string, opts: { dryRun?: boolean } = {}): ScaffoldReport {
  const gitignoreFile = path.join(projectRoot, '.gitignore')
  let gitignore: ScaffoldReport['gitignore'] = 'present'
  if (existsSync(gitignoreFile)) {
    const text = readFileSync(gitignoreFile, 'utf8')
    if (!/(^|\n)\.aidp\/?(\r?\n|$)/.test(text)) {
      if (!opts.dryRun) writeFileSync(gitignoreFile, text.replace(/\s*$/, '') + '\n\n# aidp 解析缓存（可再生）\n.aidp/\n', 'utf8')
      gitignore = 'added'
    }
  } else {
    if (!opts.dryRun) writeFileSync(gitignoreFile, '# aidp 解析缓存（可再生）\n.aidp/\n', 'utf8')
    gitignore = 'added'
  }
  if (opts.dryRun) {
    return { gitignore, hook: 'unchanged', checkScript: 'unchanged', memory: 'present', docsSeeds: [] }
  }

  const hook = writeIfChanged(path.join(projectRoot, '.githooks', 'pre-commit'), PRE_COMMIT)
  const checkScript = writeIfChanged(path.join(projectRoot, '.githooks', 'check.mjs'), CHECK_MJS)
  writeIfChanged(path.join(projectRoot, '.github', 'workflows', 'kb-freshness.yml'), CI_WORKFLOW)
  // 项目记忆随代码仓库走：工作区子仓库也种（docs 才走工作区共享）
  const memory = seedProjectMemory(projectRoot)

  // 父目录是 aidp 多仓库工作区 → docs 归工作区仓库共享，子仓库不种（避免业务文档分裂）
  const parentAgents = path.join(projectRoot, '..', 'AGENTS.md')
  const inWorkspace =
    existsSync(parentAgents) && readFileSync(parentAgents, 'utf8').includes(WORKSPACE_AGENTS_MARK)

  const docsSeeds: string[] = []
  if (!inWorkspace) {
    for (const seed of DOCS_SEEDS) {
      if (writeIfMissing(path.join(projectRoot, seed.file), seed.content)) docsSeeds.push(seed.file)
    }
  }
  return { gitignore, hook, checkScript, memory, docsSeeds }
}
