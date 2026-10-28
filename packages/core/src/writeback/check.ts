import { existsSync } from 'node:fs'
import path from 'node:path'
import { gitAnchorCommit, gitChangedSince, gitGrepFiles, gitHead, gitIsNewer, gitLastTouch, type ChangedFile } from '../probe/vcs.js'

export type CheckStatus = 'fresh' | 'stale' | 'no-kb' | 'no-anchor' | 'not-a-repo'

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
 * kb 保鲜门禁（无状态：不依赖 manifest/基线，一切从 kb 文档本体 + git 历史推导）。
 * 与 scaffold/check-script.ts 的单文件版同算法——改这里必须同步改那边。
 *
 * 锚点 = kb/docs 侧最后一次提交；知识相关性 = 文件被 kb/docs 引用（git grep）或位于启发式知识目录；
 * 同步判定 = kb 侧最后变更不早于知识相关源码的最后变更（工作区未提交变更视为最新）。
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
  if (head === '') return { ...base, status: 'not-a-repo' }
  const anchor = await gitAnchorCommit(projectRoot, KB_SIDE_PATHS)
  if (!anchor) return { ...base, status: 'no-anchor' }

  const all = await gitChangedSince(projectRoot, anchor)
  const sourceChanged = all.filter((c) => !isKbArtifact(c.path))
  if (sourceChanged.length === 0) {
    return { ...base, anchor, sourceChanged, relevant: [], irrelevantCount: 0, kbRef: 'worktree', srcRef: '', status: 'fresh' }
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
    return { ...base, anchor, sourceChanged, relevant, irrelevantCount, kbRef: 'worktree', srcRef: '', status: 'fresh' }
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
