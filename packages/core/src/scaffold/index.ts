import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CHECK_MJS, PRE_COMMIT } from './check-script.js'
import { WORKSPACE_AGENTS_MARK } from '../workspace/index.js'

export interface ScaffoldReport {
  gitignore: 'added' | 'present'
  hook: 'written' | 'unchanged'
  checkScript: 'written' | 'unchanged'
  memory: 'created' | 'present'
  /** 记忆落点闸：written 装好/同步 · present 已在 · skipped 人工配置不可解析或显式禁用 */
  guard: 'written' | 'present' | 'skipped'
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
    file: 'docs/README.md',
    content: `# docs · 活跃面板（req/bug 分区）

登记表只当活跃面板：需求全量在列，缺陷仅活跃态（open/blocked）在列，置 done 的同一笔提交移出缺陷行；历史靠目录树 + 墓碑行（docs 入库时另可查 git，删行信息零丢失）。

## 需求登记（req/，全量）

| 目录 | 主题 | 状态 | 日期 |
|---|---|---|---|
| （示例）2026-10-28-notify-recall/ | 通知撤回 | open | 2026-10-28 |

## 缺陷登记（bug/，仅活跃 open/blocked）

| 目录 | 主题 | 归属需求 | 状态 | 日期 |
|---|---|---|---|---|
| （示例）2026-10/30-login-500/ | 登录接口 500 | — | open | 2026-10-30 |

- 目录落位：需求 \`req/<日期>-<主题>/\`（kebab-case）；缺陷 \`bug/<YYYY-MM>/<DD>-<主题>/\`（按月分桶，无 bug- 前缀——位置即类型）
- 目录内固定件：\`requirement.md\`（需求任务书）或 \`bug.md\`（缺陷单，头部记 \`belongs-to: req/<目录名>\` 归属，无明确归属留空）+ \`design.md\`（当前设计）+ \`test-report.md\`（自测报告）+ \`assets/\`（附件），均按需落
- 登记铁律：\`req/\` 新建目录必须登记一行（全量在列）；\`bug/\` 目录仅活跃态在列，置 done 的同一笔提交移出登记行；验收条款以可执行命令表述
- done 门禁（经验教训转正）：置 done 前必答「根因是否模式级」——是（并发/契约/状态同步/落库时序等会复发）→ 提炼进 \`kb/<区域>/tech/lessons.md\`（业务知识级则增补对应 domain 条目），bug.md 记一行「教训已回写：<kb 路径>」再销账；否（一次性失误）→ 直接移出登记行
- 缺陷单 frontmatter 必填：\`tags\` / \`description\` / \`status\`（open|done|blocked）/ \`version\` / \`date\`，另加 \`belongs-to: req/<目录名>\`（归属需求，可空）
- 销档（墓碑）：缺陷 done 且教训已转正 → 移出上表，并在表下追加「已办结」注记行（完整路径 + 一句根因 + 教训路径）；docs 未入库时删除目录前必须人工确认
- 设计只留当前有效版：修正 = 原地重写 \`design.md\` 并删除被取代旧版（历史在 git，不保留误导源）

需求与缺陷内容归本项目自管，不依赖任何外部平台。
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

条目铁律：一行一条（\`- [YYYY-MM-DD] 事实\`），单条 ≤200 字。追加自由（会话学到就记），巩固定期做：同主题多条合并为一条最新态（演进写「曾 A 后定 B」，轮次细节归 \`docs/\` 主题目录）；done/搁置主题收敛成一行 + 指针；被推翻口径删行（历史在 git）。\`aidp check\` 会体检臃肿（总行数 >100 或单条 >300 字即拦）。

## 术语与事实（业务名词 / 领域知识）

## 风格裁决（用户拍板的编码与交互口味）

## 调用方式（接线 / 公共方法 / 工具链手法）

## 踩坑（排障结论与陷阱）

## 协作偏好（与本项目团队协作的方式）
`
}

/** MEMORY.md 记忆体检阈值（与 check.mjs 单文件版同口径——改这里必须同步改那边） */
export const MEMORY_MAX_LINES = 100
export const MEMORY_ENTRY_MAX_CHARS = 300

export interface MemoryHygiene {
  /** MEMORY.md 总行数 */
  lines: number
  /** 超长条目（行号/字数/预览），条目 = 以「- [YYYY-MM-DD]」开头的行 */
  oversized: { line: number; chars: number; preview: string }[]
}

/**
 * 记忆体检：臃肿（总行数超限或存在超长条目）→ 返回问题清单供门禁提示巩固。
 * 无 MEMORY.md 返回 null（不体检）。巩固铁律见 projectMemorySeed。
 */
export function checkMemoryHygiene(projectRoot: string): MemoryHygiene | null {
  const file = path.join(projectRoot, 'MEMORY.md')
  if (!existsSync(file)) return null
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  const oversized: MemoryHygiene['oversized'] = []
  lines.forEach((l, i) => {
    if (/^\s*-\s*\[\d{4}-\d{2}-\d{2}\]/.test(l) && l.length > MEMORY_ENTRY_MAX_CHARS) {
      oversized.push({ line: i + 1, chars: l.length, preview: l.slice(0, 60) + (l.length > 60 ? '…' : '') })
    }
  })
  return { lines: lines.length, oversized }
}

/** 种子根目录 MEMORY.md：只在缺失时创建，永不覆盖（agent 随手追加，内容归项目自管） */
export function seedProjectMemory(projectRoot: string): 'created' | 'present' {
  const file = path.join(projectRoot, 'MEMORY.md')
  if (existsSync(file)) return 'present'
  writeFileSync(file, projectMemorySeed(path.basename(projectRoot)), 'utf8')
  return 'created'
}

/**
 * 记忆落点闸脚本（aidp 托管，内容变更随脚手架同步）：挂 ZCode 工作区 PreToolUse，
 * 拦截对宿主私有记忆目录的 Write/Edit/ApplyPatch——AGENTS.md 纪律是约定，这是技术强制。
 * 只拦文件工具，留 Bash 逃生口给合法的本机环境/纯个人偏好记忆。
 */
const GUARD_MEMORY_SCRIPT = `// 记忆落点闸（aidp 托管 · PreToolUse · Write|Edit|ApplyPatch）
// 项目纪律「AGENTS.md 记忆落点」的技术强制：宿主私有记忆目录禁写项目知识。
// 策略：目标路径落在 ZCode 宿主记忆目录 → exit 2 拒绝并指路；其余一律放行（exit 0）。
// 合法逃生口：本机环境/纯个人偏好类记忆可用 Bash 直写（本闸只拦文件工具）。
import { readFileSync } from 'node:fs'

let raw = ''
try {
  raw = readFileSync(0, 'utf8')
} catch {
  process.exit(0) // 无 stdin 不拦，绝不因闸自身故障卡会话
}
let input
try {
  input = JSON.parse(raw)
} catch {
  process.exit(0)
}
const ti = input?.tool_input ?? input?.toolInput ?? {}
const target = String(ti.file_path ?? ti.path ?? ti.notebook_path ?? '')
const norm = target.replace(/\\\\/g, '/').toLowerCase()
if (norm.includes('/.zcode/cli/memories/')) {
  console.error(
    '[记忆落点闸] 宿主私有记忆禁写项目知识（纪律见工作区根 AGENTS.md「记忆落点」节）：' +
      '术语/风格/调用方式/踩坑/协作偏好 → 写工作区根 MEMORY.md 对应小节（一行一条；同主题多条及时合并为最新态，超长压缩归 docs）；' +
      '确属本机环境/纯个人偏好的记忆可用 Bash 直写记忆目录。',
  )
  process.exit(2)
}
process.exit(0)
`

/**
 * 装记忆落点闸：托管同步闸脚本 + 幂等合并进工作区 .zcode/config.json（PreToolUse 追加 matcher 组）。
 * 保护规则：人工 config 不可解析 → 跳过不碰；hooks.enabled 显式 false → 尊重跳过；
 * 已有 guard-memory 注册 → 只同步脚本不动配置（用户可能自定义过）；其余情况追加组并确保 enabled。
 */
export function ensureMemoryGuard(projectRoot: string): 'written' | 'present' | 'skipped' {
  const scriptRel = path.join('.zcode', 'hooks', 'guard-memory.mjs')
  const scriptAction = writeIfChanged(path.join(projectRoot, scriptRel), GUARD_MEMORY_SCRIPT)

  const configFile = path.join(projectRoot, '.zcode', 'config.json')
  let config: Record<string, unknown>
  let existed = false
  if (existsSync(configFile)) {
    existed = true
    try {
      const parsed = JSON.parse(readFileSync(configFile, 'utf8')) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'skipped'
      config = parsed as Record<string, unknown>
    } catch {
      return 'skipped' // 人工配置不可解析，不碰
    }
  } else {
    config = {}
  }

  const hooks = (config.hooks ??= {}) as Record<string, unknown>
  if (existed && hooks.enabled === false) return 'skipped' // 用户显式关了钩子，尊重
  const events = (hooks.events ??= {}) as Record<string, unknown>
  const pre = Array.isArray(events.PreToolUse)
    ? (events.PreToolUse as unknown[])
    : (events.PreToolUse = [])
  const registered = pre.some((g) => JSON.stringify(g ?? {}).includes('guard-memory.mjs'))
  if (registered) return scriptAction === 'written' ? 'written' : 'present'

  pre.push({
    matcher: 'Write|Edit|ApplyPatch',
    hooks: [
      {
        type: 'process',
        command: process.execPath,
        args: [path.join(projectRoot, scriptRel)],
        timeoutMs: 5000,
        statusMessage: '记忆落点闸',
      },
    ],
  })
  hooks.enabled = true
  mkdirSync(path.dirname(configFile), { recursive: true })
  writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n', 'utf8')
  return 'written'
}

/**
 * 项目脚手架：把「保鲜门禁 + 文档体系 + 项目记忆」写进项目本身（随 git 走，零外部依赖）。
 * - .gitignore 追加 .aidp/（缓存目录不入库）
 * - .githooks/pre-commit + check.mjs：保鲜门禁（双模式：kb 入库走 git 历史，不入库走 manifest.head）
 * - .github/workflows/kb-freshness.yml：CI 兜底
 * - MEMORY.md：项目记忆骨架（agent 经验入库，含工作区子仓库——经验随代码仓库走，不共享）
 * - .zcode 记忆落点闸：技术强制项目知识不落宿主私有记忆（AGENTS.md 纪律的执行器）
 * - docs/ 体系种子：README（主题登记表）+ process/decisions，只建不覆盖
 */
export function ensureScaffold(projectRoot: string, opts: { dryRun?: boolean } = {}): ScaffoldReport {
  const gitignoreFile = path.join(projectRoot, '.gitignore')
  let gitignore: ScaffoldReport['gitignore'] = 'present'
  {
    const text = existsSync(gitignoreFile) ? readFileSync(gitignoreFile, 'utf8') : ''
    let next = text
    const appendBlock = (block: string) => {
      next = next.length > 0 ? `${next.replace(/\s*$/, '')}\n\n${block}` : block
    }
    if (!/(^|\n)\.aidp\/?(\r?\n|$)/.test(next)) appendBlock('# aidp 解析缓存（可再生）\n.aidp/\n')
    if (!/(^|\n)\.tmp\/?(\r?\n|$)/.test(next)) appendBlock('# agent 临时产物（不入库；任务闭环/归档后清除）\n.tmp/\n')
    if (next !== text) {
      if (!opts.dryRun) writeFileSync(gitignoreFile, next, 'utf8')
      gitignore = 'added'
    }
  }
  if (opts.dryRun) {
    return { gitignore, hook: 'unchanged', checkScript: 'unchanged', memory: 'present', guard: 'present', docsSeeds: [] }
  }

  const hook = writeIfChanged(path.join(projectRoot, '.githooks', 'pre-commit'), PRE_COMMIT)
  const checkScript = writeIfChanged(path.join(projectRoot, '.githooks', 'check.mjs'), CHECK_MJS)
  writeIfChanged(path.join(projectRoot, '.github', 'workflows', 'kb-freshness.yml'), CI_WORKFLOW)
  // 项目记忆随代码仓库走：工作区子仓库也种（docs 才走工作区共享）
  const memory = seedProjectMemory(projectRoot)
  // 记忆落点闸：技术强制层，接入即得（含工作区子仓库——会话从工作区根打开时生效）
  const guard = ensureMemoryGuard(projectRoot)

  // 父目录是 aidp 多仓库工作区 → docs 归工作区仓库共享，子仓库不种（避免业务文档分裂）；
  // 根自身是工作区根（AGENTS.md 带生成标记）→ docs 由 ensureWorkspaceAgents 种工作区版，这里同样不种单项目版
  const agentsMarkedIn = (f: string): boolean =>
    existsSync(f) && readFileSync(f, 'utf8').includes(WORKSPACE_AGENTS_MARK)
  const inWorkspace =
    agentsMarkedIn(path.join(projectRoot, '..', 'AGENTS.md')) || agentsMarkedIn(path.join(projectRoot, 'AGENTS.md'))

  const docsSeeds: string[] = []
  if (!inWorkspace) {
    for (const seed of DOCS_SEEDS) {
      if (writeIfMissing(path.join(projectRoot, seed.file), seed.content)) docsSeeds.push(seed.file)
    }
  }
  return { gitignore, hook, checkScript, memory, guard, docsSeeds }
}
