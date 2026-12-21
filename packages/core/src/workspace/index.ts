import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { loadManifest } from '../kbgen/manifest.js'
import { probeProject } from '../probe/index.js'
import { IGNORED_DIR_NAMES } from '../probe/walk.js'
import { gitHead } from '../probe/vcs.js'
import { isProjectDir, projectMarkersOf } from '../scan/index.js'

const exec = promisify(execFile)

/** 工作区路由文件（根 AGENTS.md）的生成标记；含此标记的文件由 aidp 托管可覆盖更新 */
export const WORKSPACE_AGENTS_MARK = '<!-- aidp:workspace-agents -->'

export interface WorkspaceProject {
  /** 相对工作区根的目录名 */
  dir: string
  name: string
  root: string
  onboarded: boolean
  /** enrich 后填充：区域（fe/be/code 组合） */
  areas?: string[]
  /** enrich 后填充：技术栈摘要，如 "Java · maven" */
  stack?: string
  /** enrich 后填充：kb 条目数（已接入时） */
  kbEntries?: number
}

export interface WorkspaceInfo {
  root: string
  name: string
  projects: WorkspaceProject[]
}

/** 目录是否已是 aidp 工作区根（AGENTS.md 带生成标记）；工作区标记优先于项目判定（工作区文档仓库自身有 .git） */
function isAidpWorkspaceRoot(dir: string): boolean {
  const f = path.join(dir, 'AGENTS.md')
  if (!existsSync(f)) return false
  try {
    return readFileSync(f, 'utf8').includes(WORKSPACE_AGENTS_MARK)
  } catch {
    return false
  }
}

/**
 * 目录自身是否"一个项目"（有包清单或已接入 kb）。
 * 仅 .git 不算——那是工作区文档仓库的合法身份，不是代码项目。
 */
function isProjectItself(dir: string): boolean {
  if (existsSync(path.join(dir, 'kb', '.manifest.json'))) return true
  try {
    return projectMarkersOf(dir).some((m) => m !== '.git')
  } catch {
    return false
  }
}

/**
 * 判定目录是否多仓库工作区：自身不是代码项目（包清单/kb；仅 .git 的工作区文档仓库合法），
 * 一级子目录中有 ≥2 个项目目录（独立仓库或已接入 kb 的项目）。
 * 典型形态：业务目录下并排挂前端仓库与后端仓库。
 * 集中式形态（根级 kb 统管）：工作区根自己持有 kb/.manifest.json（isProjectItself 命中），
 * 但一级子目录有 ≥2 个独立 git 仓库——仍是工作区，放行（kb 在根、代码在子仓库）。
 */
export function detectWorkspace(dir: string): WorkspaceInfo | null {
  let st
  try {
    st = statSync(dir)
  } catch {
    return null
  }
  if (!st.isDirectory()) return null
  if (!isAidpWorkspaceRoot(dir) && isProjectItself(dir) && workspaceRepos(dir).length < 2) return null

  let entries: import('node:fs').Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  const projects: WorkspaceProject[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (IGNORED_DIR_NAMES.has(e.name) || e.name.startsWith('.')) continue
    const child = path.join(dir, e.name)
    const onboarded = existsSync(path.join(child, 'kb', '.manifest.json'))
    if (!onboarded && !isProjectDir(child)) continue
    projects.push({ dir: e.name, name: e.name, root: child, onboarded })
  }
  if (projects.length < 2) return null
  projects.sort((a, b) => a.dir.localeCompare(b.dir))
  return { root: dir, name: path.basename(dir) || dir, projects }
}

/** 探测补全各子项目的区域/技术栈/kb 状态（探测失败不阻塞，字段留空） */
export async function describeWorkspace(ws: WorkspaceInfo): Promise<WorkspaceInfo> {
  const projects: WorkspaceProject[] = []
  for (const p of ws.projects) {
    const enriched: WorkspaceProject = { ...p }
    try {
      const probe = await probeProject(p.root)
      enriched.areas = probe.areas
      enriched.stack = [
        probe.languages.slice(0, 2).map((l) => l.lang).join(' + ') || null,
        probe.manifests.map((m) => m.ecosystem).slice(0, 2).join('/') || null,
      ]
        .filter(Boolean)
        .join(' · ')
      if (p.onboarded) enriched.kbEntries = loadManifest(p.root).entries.length
    } catch {
      /* 探测失败保留结构信息 */
    }
    projects.push(enriched)
  }
  return { ...ws, projects }
}

const AREA_LABEL: Record<string, string> = { fe: '前端', be: '后端', code: '代码' }

export function renderWorkspaceAgents(ws: WorkspaceInfo): string {
  const lines: string[] = []
  lines.push(WORKSPACE_AGENTS_MARK)
  lines.push(`# AGENTS.md · ${ws.name} 工作区（${ws.projects.length} 个独立仓库 · 根级 kb 统管）`, '')
  lines.push(
    '本目录是多仓库业务工作区：下含多个**独立 git 仓库**，共同构成同一业务系统；工作区根本身也是 git 仓库（只管 docs/ 与本文件）。',
    '**本文件是全工作区唯一的 AGENTS.md**——协议与知识收归工作区根；子仓库不放任何治理文件（AGENTS.md/kb/MEMORY/门禁都不放，也不单独接入）。',
    '',
  )
  lines.push('## kb 路由（kb 落工作区根，按区域分桶——后端改动读 be 桶、前端改动读 fe 桶）', '')
  lines.push('| 子目录 | 区域 | 技术栈 | kb 路由 |', '|---|---|---|---|')
  for (const p of ws.projects) {
    const area = (p.areas ?? []).map((a) => AREA_LABEL[a] ?? a).join('+') || '—'
    const route = (p.areas ?? [])
      .flatMap((a) => (a === 'fe' || a === 'be' ? [`kb/${a}/`] : []))
      .sort()
      .join(' + ') || 'kb/'
    lines.push(`| \`${p.dir}/\` | ${area} | ${p.stack || '—'} | ${route} |`)
  }
  lines.push(
    '',
    '## 知识分层（根级统管：docs 共享 + kb 按区域分桶）', '',
    '| 资产 | 位置 | 随哪个 git 走 | 维护方式 |',
    '|---|---|---|---|',
    '| 业务需求 / 系统设计 / 决策日志 | `docs/`（工作区仓库根，req/bug 分区 + 活跃面板） | **工作区仓库** | 跨端需求一个主题目录（requirement/design 同处），前后端共用；缺陷按月分桶，done 前过教训转正门禁 |',
    '| 代码知识（biz：业务域/流程；tech：组件/接线/规范/教训） | `kb/`（工作区根，**本地模式不入库**） | 不入库 | 基线见 `kb/.manifest.json` 的 `repos`（逐子仓库）；`aidp writeback` 回写、`aidp check` 自检 |',
    '| agent 项目记忆（术语/风格/调用/踩坑/偏好） | 根 `MEMORY.md` | **工作区仓库** | 会话随手追加一行；巩固（同主题合并最新态/done 收敛一行指针）；提交由人审 |',
    '',
    '回写分层：改代码 → `aidp writeback --path <工作区根>` 回写根级 kb 并推进基线；业务需求、系统设计、契约语义变化 → 更新 `docs/` 对应主题目录（在**工作区仓库**单独 commit）。',
    '',
    '## 开发纪律（在本工作区干活的 AI 会话必读）',
    '',
    '1. **会话以工作区根为工作目录**：先读本文件与 `kb/README.md`；改后端先读 `kb/be/` 相关条目、改前端先读 `kb/fe/`——区内知识按性质分区：业务在 `kb/<区域>/biz/`（业务域/流程），技术在 `kb/<区域>/tech/`（公共方法 `tech/common.md`、外部接线 `tech/apis/`、经验教训 `tech/lessons.md`），禁止跳过 kb 按通用风格写码。',
    '2. **跨端需求顺序**：先改后端/服务方（对外契约的权威定义方），再改前端/消费方对接；契约有变必须同步 `kb/be/tech/apis/` 接线契约文档。',
    '3. **提交纪律**：代码变更在**所属子仓库内**提交（`git -C <子目录> add/commit`；子仓库主干禁直改，先建功能分支，门禁全绿后 `merge --no-ff` 回主干）；push 一律留人审。kb/AGENTS 本地模式不入库，不随 git 提交。',
    '4. **保鲜门禁**：`aidp check --path <工作区根>`——本地模式按 `kb/.manifest.json` 的 `repos` 逐子仓库判定；知识相关源码变更未回写 → 拦截，跑 `aidp writeback` 后放行；确属无需沉淀，用户明示后才可 `AIDP_CHECK=warn` 放行。',
    '5. **接入/回写全部在工作区根执行**：`aidp analyze --path <工作区根>`（kb 自动按子仓库分 be/fe 区）；子仓库不放任何治理文件，也不单独接入。',
    '6. **结构变化**（子仓库增删）后重新生成本文件：`aidp workspace --path "<工作区根>"`。',
    '7. **临时产物纪律**：排查/自测的临时脚本、日志、截图、测试数据统一放工作区根 `.tmp/<票号或主题>/`（不入库，`.gitignore` 已排除）；任务闭环或归档后清除该目录，只保留最新可复用工具。',
    '',
    '> 本文件由 aidp 工作区模式生成；工作区仓库只管 docs/ 与本文件，代码子仓库被 .gitignore 排除。',
  )
  return lines.join('\n')
}

/** 工作区共享 docs 种子（业务口径：跨端共用一份；只建缺失，永不覆盖人工内容） */
const WORKSPACE_DOCS_SEEDS: { file: string; content: string }[] = [
  {
    file: 'docs/README.md',
    content: `# docs · 活跃面板（工作区共享：req/bug 分区）

本目录是**整个业务系统**的业务文档库，前后端共用，不按仓库拆分。登记表只当活跃面板：需求全量在列，缺陷仅活跃态（open/blocked）在列，置 done 的同一笔提交移出缺陷行（历史靠目录树 + 墓碑行，删行信息零丢失）。

## 需求登记（req/，全量）

| 目录 | 主题 | 状态 | 日期 |
|---|---|---|---|
| （示例）2026-10-30-notify-recall/ | 通知撤回（前端交互 + 后端接口） | open | 2026-10-30 |

## 缺陷登记（bug/，仅活跃 open/blocked）

| 目录 | 主题 | 归属需求 | 状态 | 日期 |
|---|---|---|---|---|
| （示例）2026-11/01-login-500/ | 登录接口 500 | — | open | 2026-11-01 |

- 目录落位：需求 \`req/<日期>-<主题>/\`（kebab-case）；缺陷 \`bug/<YYYY-MM>/<DD>-<主题>/\`（按月分桶，无 bug- 前缀——位置即类型）
- 目录内固定件：\`requirement.md\`（需求任务书）或 \`bug.md\`（缺陷单，头部记 \`belongs-to: req/<目录名>\` 归属，无明确归属留空）+ \`design.md\`（当前设计，含前后端契约的业务语义）+ \`test-report.md\` + \`assets/\`，均按需落
- done 门禁（经验教训转正）：置 done 前必答「根因是否模式级」——是（并发/契约/状态同步/落库时序等会复发）→ 提炼进 \`kb/<区域>/tech/lessons.md\`（业务知识级则增补对应 domain 条目），bug.md 记一行「教训已回写：<kb 路径>」再销账；否（一次性失误）→ 直接移出登记行
- 缺陷单 frontmatter 必填：\`tags\` / \`description\` / \`status\`（open|done|blocked）/ \`version\` / \`date\`，另加 \`belongs-to: req/<目录名>\`（归属需求，可空）
- 销档（墓碑）：缺陷 done 且教训已转正 → 移出上表，并在表下追加「已办结」注记行（完整路径 + 一句根因 + 教训路径）；docs 未入库时删除目录前必须人工确认
- 设计只留当前有效版：修正 = 原地重写 \`design.md\` 并删除被取代旧版（历史在 git，不保留误导源）
- 跨端需求只落**一个目录**（前后端实现拆解写在同一目录内分节）
- 业务文档归本工作区仓库自管，随工作区 git 提交
`,
  },
  {
    file: 'docs/process/decisions.md',
    content: `# 决策日志（append-only，工作区共享）

格式：\`[日期][主题] 决策 → 理由（+被否方案）\`。只追加不修改。业务与架构层面的决策记这里；纯代码层决策记各仓库 kb。

- [2026-10-30][初始化] 工作区接入 aidp：docs 共享随工作区仓库，kb 各仓库自持 → 业务资产一份，代码知识随代码
`,
  },
]

export interface WorkspaceAgentsReport {
  workspace: WorkspaceInfo
  /** 路由文件落位 */
  file: string
  action: 'created' | 'updated' | 'unchanged' | 'protected'
  /** 工作区仓库 git 状态 */
  git: 'initialized' | 'present' | 'skipped'
  /** 本次种下的共享 docs 文件 */
  docsSeeds: string[]
}

/**
 * 生成/更新工作区路由 AGENTS.md（幂等），并把工作区根整备为「文档仓库」：
 * - git init（默认；共享 docs 必须有版本控制，代码子仓库被 .gitignore 排除）
 * - 种 docs/ 登记与决策种子（只建缺失）
 * - AGENTS.md 写保护：含生成标记 → 托管更新；人工文件 → 默认保护（force 可覆盖）
 * 不是工作区 → 返回 null。
 */
export async function ensureWorkspaceAgents(
  dir: string,
  opts: { force?: boolean; dryRun?: boolean; initGit?: boolean } = {},
): Promise<WorkspaceAgentsReport | null> {
  const detected = detectWorkspace(dir)
  if (!detected) return null
  const workspace = await describeWorkspace(detected)
  const file = path.join(dir, 'AGENTS.md')
  const content = renderWorkspaceAgents(workspace)

  let action: WorkspaceAgentsReport['action'] = 'created'
  if (existsSync(file)) {
    const existing = readFileSync(file, 'utf8')
    if (!existing.includes(WORKSPACE_AGENTS_MARK) && !opts.force) action = 'protected'
    else if (existing === content) action = 'unchanged'
    else action = 'updated'
  }

  // 工作区仓库整备：git init + 忽略代码子仓库 + 共享 docs 种子
  let git: WorkspaceAgentsReport['git'] = 'skipped'
  const docsSeeds: string[] = []
  const writeIfMissing = (rel: string, text: string): boolean => {
    const abs = path.join(dir, rel)
    if (existsSync(abs)) return false
    if (!opts.dryRun) {
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, text, 'utf8')
    }
    return true
  }

  if (!opts.dryRun) {
    if (opts.initGit !== false) {
      if (!existsSync(path.join(dir, '.git'))) {
        await exec('git', ['init'], { cwd: dir })
        git = 'initialized'
      } else {
        git = 'present'
      }
    }
    // .gitignore：忽略代码子仓库 + 根级 kb + agent 临时产物（幂等追加）
    const gi = path.join(dir, '.gitignore')
    const repoDirs = [...workspace.projects.map((p) => `${p.dir}/`), 'kb/']
    const giText = existsSync(gi) ? readFileSync(gi, 'utf8') : ''
    // 换行分隔：追加项必须独占一行，不能拼到上一行尾巴（如 .aidp/kb/ 这种串行）
    const appendBlock = (text: string, lines: string[], signal: string, header: string): string => {
      if (lines.length === 0) return text
      const head = text.includes(signal) ? '' : `\n${header}\n`
      return `${text.replace(/\s*$/, '')}\n${head}${lines.join('\n')}\n`
    }
    const missing = repoDirs.filter((d) => !new RegExp(`(^|\\n)${d.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(\\r?\\n|$)`).test(giText))
    let giNext = appendBlock(
      giText,
      missing,
      '# aidp 代码子仓库',
      '# aidp 代码子仓库（独立 git 仓库，不入工作区仓库）',
    )
    if (!/(^|\n)\.tmp\/?(\r?\n|$)/.test(giNext)) {
      giNext = appendBlock(giNext, ['.tmp/'], '# agent 临时产物', '# agent 临时产物（不入库；任务闭环/归档后清除）')
    }
    if (giNext !== giText) writeFileSync(gi, giNext, 'utf8')
    for (const seed of WORKSPACE_DOCS_SEEDS) {
      if (writeIfMissing(seed.file, seed.content)) docsSeeds.push(seed.file)
    }
  }

  if ((action === 'created' || action === 'updated') && !opts.dryRun) {
    writeFileSync(file, content, 'utf8')
  }
  return { workspace, file, action, git, docsSeeds }
}

export interface WorkspaceGroup {
  root: string
  name: string
  projectRoots: string[]
}

/**
 * 多仓库工作区的代码子仓库：一级子目录中的独立 git 仓库（子目录含 .git）。
 * 集中式形态（根级 kb 统管）的判定特征——工作区根自己可能也持有 kb/.manifest.json，
 * 因此不能用 detectWorkspace（它把"自身是项目"的目录排除），这里只认子目录独立仓库这一硬特征。
 */
export function workspaceRepos(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && existsSync(path.join(dir, e.name, '.git')))
      .map((e) => e.name)
      .sort()
  } catch {
    return []
  }
}

/** 收集各代码子仓库当前 HEAD（写 manifest.repos 逐仓基线用）；无子仓库返回 {} */
export async function collectRepoHeads(root: string): Promise<Record<string, string>> {
  const heads: Record<string, string> = {}
  for (const dir of workspaceRepos(root)) {
    const head = await gitHead(path.join(root, dir))
    if (head) heads[dir] = head
  }
  return heads
}

/**
 * 公共业务前缀：≥2 个项目名按 '-' 分段后共享的段前缀（保留至少 1 段差异，长度 ≥3）。
 * 用于区分「扫描根=项目存放区」（ai-dev-workbench / ontology-workbench 无公共前缀）
 * 与「扫描根=业务工作区」（monitor-dtjk-server / monitor-dtjk-web 共享 monitor-dtjk）。
 */
export function sharedNamePrefix(names: string[]): string | null {
  if (names.length < 2) return null
  const split = names.map((n) => n.toLowerCase().split('-'))
  const first = split[0] ?? []
  const common: string[] = []
  for (let i = 0; i < first.length - 1; i += 1) {
    const seg = first[i] ?? ''
    if (split.every((parts) => parts[i] === seg)) common.push(seg)
    else break
  }
  const joined = common.join('-')
  return joined.length >= 3 ? joined : null
}

/**
 * 扫描根本身是否"集中式工作区根"（管理台整体接入口径）。
 * 门槛：detectWorkspace 成立（自身非代码项目，一级子目录 ≥2 个项目）；
 * 信号（满足其一——区分真工作区与项目存放区，防止存放区里无关项目被误聚）：
 * - 根 AGENTS.md 已带工作区生成标记（生成过路由）；
 * - 根 kb/.manifest.json 已存在（已集中式接入，kb 落根）；
 * - kb/ 下有 ≥1 个独立 git 仓（预置 kb 桶仓，如 be-kb/fe-kb）。
 */
export function isCentralWorkspaceRoot(dir: string): boolean {
  if (detectWorkspace(dir) === null) return false
  if (isAidpWorkspaceRoot(dir)) return true
  if (existsSync(path.join(dir, 'kb', '.manifest.json'))) return true
  const kbDir = path.join(dir, 'kb')
  try {
    return readdirSync(kbDir, { withFileTypes: true }).some(
      (e) => e.isDirectory() && !e.name.startsWith('.') && existsSync(path.join(kbDir, e.name, '.git')),
    )
  } catch {
    return false
  }
}

/**
 * 把一组项目根按"父目录是否为多仓库工作区"聚合。
 * - 扫描根本身是集中式工作区：整体聚为唯一一组（kb 桶仓由调用方从候选里剔除），不再拆独立项目；
 * - 父目录 ≠ 扫描根（中间层目录）：≥2 个项目即聚组（显然的工作区嵌套层），组名 = 目录名；
 * - 父目录 = 扫描根：按共享业务前缀聚类成若干子组（存放区里无关项目不误聚），组名 = 前缀。
 */
export function groupWorkspaces(scanRoot: string, projectRoots: string[]): WorkspaceGroup[] {
  if (isCentralWorkspaceRoot(scanRoot)) {
    const members = projectRoots.filter((p) => path.resolve(path.dirname(p)) === path.resolve(scanRoot))
    if (members.length >= 2) {
      return [{ root: scanRoot, name: path.basename(scanRoot) || scanRoot, projectRoots: [...members].sort() }]
    }
  }
  const byParent = new Map<string, string[]>()
  for (const p of projectRoots) {
    const parent = path.dirname(p)
    byParent.set(parent, [...(byParent.get(parent) ?? []), p])
  }
  const out: WorkspaceGroup[] = []
  const push = (root: string, name: string, roots: string[]) =>
    out.push({ root, name, projectRoots: [...roots].sort() })

  for (const [parent, roots] of byParent) {
    if (roots.length < 2) continue
    if (isProjectItself(parent)) continue
    if (path.resolve(parent) !== path.resolve(scanRoot)) {
      push(parent, path.basename(parent), roots)
      continue
    }
    // 扫描根直接子项目：两两共享前缀的聚成一组，其余视为存放区里的独立项目
    const rest = [...roots]
    while (rest.length >= 2) {
      const head = rest.shift()!
      const mates = rest.filter((r) => sharedNamePrefix([path.basename(head), path.basename(r)]) !== null)
      if (mates.length === 0) continue
      const prefix = sharedNamePrefix([path.basename(head), ...mates.map((m) => path.basename(m))])
      push(parent, prefix ?? path.basename(parent), [head, ...mates])
      rest.splice(0, rest.length, ...rest.filter((r) => !mates.includes(r)))
    }
  }
  return out.sort((a, b) => a.root.localeCompare(b.root))
}
