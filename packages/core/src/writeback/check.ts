import { existsSync } from 'node:fs'
import path from 'node:path'
import { loadManifest } from '../kbgen/manifest.js'
import { gitAnchorCommit, gitChangedSince, gitGrepFiles, gitHead, gitIsNewer, gitLastTouch, gitLsFiles, type ChangedFile } from '../probe/vcs.js'

export type CheckStatus = 'fresh' | 'stale' | 'no-kb' | 'no-anchor' | 'not-a-repo'

/** 多仓库工作区（根级 kb 统管）下单个子仓库的判定明细 */
export interface RepoCheck {
  dir: string
  /** 该仓基线（manifest.repos[dir].head） */
  head: string
  /** 基线以来的知识相关变更（路径带 <dir>/ 前缀，相对工作区根） */
  relevant: ChangedFile[]
  stale: boolean
}

export interface CheckResult {
  status: CheckStatus
  /** 自知识锚点以来变更的全部源码文件（不含 kb/docs 侧产物） */
  sourceChanged: ChangedFile[]
  /** 其中与知识相关的变更（被 kb/docs 引用 / 命中启发式知识目录）；stale 时非空 */
  relevant: ChangedFile[]
  /** 知识无关变更数（被豁免） */
  irrelevantCount: number
  /** kb 侧最后变更参照（'worktree' | 提交号 | ''） */
  kbRef: string
  /** 源码侧最后变更参照 */
  srcRef: string
  /** 知识锚点：kb/docs 侧最后一次提交 */
  anchor: string
  head: string
  project: string
  /** 多仓库工作区模式：逐子仓库判定明细（路径带 <dir>/ 前缀） */
  repos?: RepoCheck[]
}

/** 知识侧路径：这些的变更视为知识同步动作，不算源码变更 */
export const KB_SIDE_PATHS = ['kb', 'AGENTS.md', 'AGENTS-kb-append.md', 'docs', '.githooks']
const KB_SIDE_FILES = ['AGENTS.md', 'AGENTS-kb-append.md', '.gitignore']

/** 启发式知识目录名（跨语言惯例）：新文件落在这里算候选新知识 */
const HEURISTIC_DIR_RE =
  /(^|\/)(components?|ui|widgets|pages?|views|screens|common|commons|utils?|shared|libs?|helpers|base|core|kit|services?|apis?|clients?|gateway|adapters|integrations|remote|rpc)(\/|$)/i

/** 是否知识侧产物（保鲜检查与回写映射共用同一口径） */
export function isKbArtifact(p: string): boolean {
  return KB_SIDE_PATHS.some((k) => p === k || p.startsWith(k + '/')) || KB_SIDE_FILES.includes(p)
}

/**
 * kb 保鲜门禁。与 scaffold/check-script.ts 的单文件版同算法——改这里必须同步改那边。
 *
 * 三种模式（按 kb/ 是否已 git 跟踪与 manifest.repos 自动判定）：
 * - 多仓库工作区（本地模式 + manifest.repos 非空，根级 kb 统管）：代码在各子仓库独立 git 里，
 *   逐子仓库按各自基线（repos[dir].head）判定——基线以来知识相关变更未回写 → stale；
 *   相关性 grep（根 kb/docs 引用）以「<子目录>/<子仓库内路径>」在根上执行。
 * - git 模式（kb 已入库）：锚点 = kb/docs 侧最后一次提交；知识相关性 = 文件被 kb/docs 引用（git grep）
 *   或位于启发式知识目录；同步判定 = kb 侧最后变更不早于知识相关源码的最后变更（工作区未提交变更视为最新）。
 * - 本地模式（kb 不入库，决策 B）：锚点 = manifest.head（生成/回写时记录的源码 HEAD）；
 *   相关性 grep 含未跟踪文件；同步判定 = 相关源码的最后提交不晚于 manifest.head 且工作区无未提交相关变更。
 */
export async function checkKbFreshness(projectRoot: string): Promise<CheckResult> {
  const head = await gitHead(projectRoot)
  const project = path.basename(projectRoot)
  const base: CheckResult = {
    status: 'fresh',
    sourceChanged: [],
    relevant: [],
    irrelevantCount: 0,
    kbRef: '',
    srcRef: '',
    anchor: '',
    head,
    project,
  }
  if (!existsSync(path.join(projectRoot, 'kb'))) return { ...base, status: 'no-kb' }
  const manifest = loadManifest(projectRoot)
  const kbTracked = (await gitLsFiles(projectRoot, ['kb'])).length > 0

  // 多仓库工作区（根级 kb 统管）：逐子仓库按 repos 基线判定，不依赖根仓库 git
  const repoBaselines = Object.entries(manifest.repos).filter(([dir]) => existsSync(path.join(projectRoot, dir)))
  if (!kbTracked && repoBaselines.length > 0) {
    const repoChecks: RepoCheck[] = []
    const relevantAll: ChangedFile[] = []
    const sourceAll: ChangedFile[] = []
    let irrelevant = 0
    for (const [dir, baseline] of repoBaselines) {
      const repoRoot = path.join(projectRoot, dir)
      const anchor = baseline.head
      const withPrefix = (c: ChangedFile): ChangedFile => ({ status: c.status, path: `${dir}/${c.path}` })
      const changed = (await gitChangedSince(repoRoot, anchor)).filter((c) => !isKbArtifact(c.path))
      if (changed.length === 0) continue
      // 引用 grep 在工作区根跑：kb 文档里的证据路径形如 <子目录>/<子仓库内路径>
      const toGrep = changed.filter((c) => !HEURISTIC_DIR_RE.test(c.path)).slice(0, 100)
      const grepResults = await Promise.all(
        toGrep.map((c) => gitGrepFiles(projectRoot, `${dir}/${c.path}`, ['kb', 'docs', 'AGENTS.md'])),
      )
      const hit = new Set<string>()
      for (let i = 0; i < toGrep.length; i += 1) {
        if ((grepResults[i] ?? []).length > 0) hit.add(toGrep[i]?.path ?? '')
      }
      const relevant = changed.filter((c) => hit.has(c.path) || HEURISTIC_DIR_RE.test(c.path))
      sourceAll.push(...changed.map(withPrefix))
      if (relevant.length === 0) {
        irrelevant += changed.length
        continue
      }
      // 同单仓本地模式：相关文件最后变更 worktree → stale；已提交且不晚于基线 → fresh
      const srcRef = await gitLastTouch(
        repoRoot,
        relevant.map((c) => c.path).slice(0, 100),
      )
      const stale = srcRef === 'worktree' || (srcRef !== anchor && !(await gitIsNewer(repoRoot, srcRef, anchor)))
      repoChecks.push({ dir, head: anchor, relevant: relevant.map(withPrefix), stale })
      if (stale) relevantAll.push(...relevant.map(withPrefix))
    }
    return {
      ...base,
      status: relevantAll.length > 0 ? 'stale' : 'fresh',
      sourceChanged: sourceAll,
      relevant: relevantAll,
      irrelevantCount: irrelevant,
      kbRef: 'repos-baseline',
      srcRef: relevantAll.length > 0 ? 'worktree-or-newer' : '',
      repos: repoChecks,
    }
  }

  if (head === '') return { ...base, status: 'not-a-repo' }
  const manifestHead = kbTracked ? '' : manifest.head
  const anchor = manifestHead || (await gitAnchorCommit(projectRoot, KB_SIDE_PATHS))
  if (!anchor) return { ...base, status: 'no-anchor' }

  const all = await gitChangedSince(projectRoot, anchor)
  const sourceChanged = all.filter((c) => !isKbArtifact(c.path))
  if (sourceChanged.length === 0) {
    return { ...base, anchor, sourceChanged, relevant: [], irrelevantCount: 0, kbRef: manifestHead ? anchor : 'worktree', srcRef: '', status: 'fresh' }
  }

  const relevantSet = new Set<string>()
  const toGrep = sourceChanged.filter((c) => !HEURISTIC_DIR_RE.test(c.path)).slice(0, 100)
  const grepResults = await Promise.all(
    toGrep.map((c) => gitGrepFiles(projectRoot, c.path, ['kb', 'docs', 'AGENTS.md'])),
  )
  for (let i = 0; i < toGrep.length; i += 1) {
    if ((grepResults[i] ?? []).length > 0) relevantSet.add(toGrep[i]?.path ?? '')
  }

  const relevant = sourceChanged.filter((c) => relevantSet.has(c.path) || HEURISTIC_DIR_RE.test(c.path))
  const irrelevantCount = sourceChanged.length - relevant.length
  if (relevant.length === 0) {
    return { ...base, anchor, sourceChanged, relevant, irrelevantCount, kbRef: manifestHead ? anchor : 'worktree', srcRef: '', status: 'fresh' }
  }

  // 本地模式：知识位 = manifest.head；相关源码已提交且不晚于它 → fresh
  if (!kbTracked && manifestHead) {
    const srcRef = await gitLastTouch(projectRoot, relevant.map((c) => c.path).slice(0, 100))
    if (srcRef === 'worktree') return { ...base, anchor, sourceChanged, relevant, irrelevantCount, kbRef: anchor, srcRef, status: 'stale' }
    const fresh = srcRef === manifestHead || (await gitIsNewer(projectRoot, srcRef, manifestHead))
    return { ...base, anchor, sourceChanged, relevant, irrelevantCount, kbRef: anchor, srcRef, status: fresh ? 'fresh' : 'stale' }
  }

  const kbRef = await gitLastTouch(projectRoot, KB_SIDE_PATHS)
  const srcRef = await gitLastTouch(projectRoot, relevant.map((c) => c.path).slice(0, 100))

  let status: CheckStatus
  if (kbRef === '') {
    status = 'stale'
  } else if (kbRef === 'worktree') {
    status = 'fresh'
  } else if (srcRef === 'worktree') {
    status = 'stale'
  } else {
    status = (await gitIsNewer(projectRoot, kbRef, srcRef)) ? 'stale' : 'fresh'
  }
  return { ...base, anchor, sourceChanged, relevant, irrelevantCount, kbRef, srcRef, status }
}
