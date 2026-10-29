import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadManifest } from '../kbgen/manifest.js'
import { probeProject } from '../probe/index.js'
import { IGNORED_DIR_NAMES } from '../probe/walk.js'
import { isProjectDir } from '../scan/index.js'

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

/**
 * 判定目录是否多仓库工作区：自身不是项目、不是 git 仓库，
 * 一级子目录中有 ≥2 个项目目录（独立仓库或已接入 kb 的项目）。
 * 典型形态：业务目录下并排挂前端仓库与后端仓库。
 */
export function detectWorkspace(dir: string): WorkspaceInfo | null {
  let st
  try {
    st = statSync(dir)
  } catch {
    return null
  }
  if (!st.isDirectory()) return null
  if (isProjectDir(dir)) return null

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
  lines.push(`# AGENTS.md · ${ws.name} 工作区（${ws.projects.length} 个独立仓库）`, '')
  lines.push(
    '本目录不是 git 仓库，是业务工作区：下含多个**独立 git 仓库**，共同构成同一业务系统。',
    '知识资产（kb / AGENTS.md / 保鲜门禁）按仓库各自独立维护；本文件只做路由，不入任何仓库。',
    '',
  )
  lines.push('| 子目录 | 区域 | 技术栈 | kb |', '|---|---|---|---|')
  for (const p of ws.projects) {
    const area = (p.areas ?? []).map((a) => AREA_LABEL[a] ?? a).join('+') || '—'
    const kb = p.onboarded ? (p.kbEntries !== undefined ? `已接入（${p.kbEntries} 条）` : '已接入') : '未接入'
    lines.push(`| \`${p.dir}/\` | ${area} | ${p.stack || '—'} | ${kb} |`)
  }
  lines.push(
    '',
    '## 开发纪律（在本工作区干活的 AI 会话必读）',
    '',
    '1. **先读目标仓库的协议**：改动任何子目录前，先读该仓库根的 `AGENTS.md` 与相关 `kb/` 文档；没有 `kb/`（未接入）的仓库先执行 aidp 接入（kb-onboard），不要绕过。',
    '2. **跨端需求顺序**：多仓库联动时先改后端/服务方（对外契约的权威定义方），再改前端/消费方对接；契约有变必须同步该仓库 kb 的接线契约文档（`kb/*/apis/`）。',
    '3. **提交纪律**：变更在**所属子仓库内**提交（`git -C <子目录> add/commit`）；各仓库各挂各的 kb 保鲜门禁，**代码与 kb 同一个 commit**；一个跨端需求 = 每仓库各一个 commit，不留"提醒用户自己提交"的尾巴；push 一律留人审。',
    '4. **门禁拦截时**：说明该仓库 kb 没跟上代码，按该仓库 AGENTS.md 的回写协议补齐后重试；确属无需沉淀，用户明示后才可 `AIDP_CHECK=warn` 放行。',
    '5. **结构变化**（子仓库增删）后重新生成本文件：`aidp workspace --path "<工作区根>"`。',
    '',
    '> 本文件由 aidp 工作区模式生成；工作区根不是 git 仓库，本文件不参与版本控制。',
  )
  return lines.join('\n')
}

export interface WorkspaceAgentsReport {
  workspace: WorkspaceInfo
  /** 路由文件落位 */
  file: string
  action: 'created' | 'updated' | 'unchanged' | 'protected'
}

/**
 * 生成/更新工作区路由 AGENTS.md（幂等）。
 * 写保护：已有文件含生成标记 → 托管更新；无标记的人工文件 → 默认保护（force 可覆盖）。
 * 不是工作区 → 返回 null。
 */
export async function ensureWorkspaceAgents(
  dir: string,
  opts: { force?: boolean; dryRun?: boolean } = {},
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
  if ((action === 'created' || action === 'updated') && !opts.dryRun) {
    writeFileSync(file, content, 'utf8')
  }
  return { workspace, file, action }
}

export interface WorkspaceGroup {
  root: string
  name: string
  projectRoots: string[]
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
 * 把一组项目根按"父目录是否为多仓库工作区"聚合。
 * - 父目录 ≠ 扫描根（中间层目录）：≥2 个项目即聚组（显然的工作区嵌套层），组名 = 目录名；
 * - 父目录 = 扫描根：按共享业务前缀聚类成若干子组（存放区里无关项目不误聚），组名 = 前缀。
 */
export function groupWorkspaces(scanRoot: string, projectRoots: string[]): WorkspaceGroup[] {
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
    if (isProjectDir(parent)) continue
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
