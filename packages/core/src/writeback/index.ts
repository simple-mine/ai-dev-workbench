import { existsSync } from 'node:fs'
import path from 'node:path'
import { collectSources, type FactsBundle } from '../model/facts.js'
import { loadManifest, MANIFEST_REL } from '../kbgen/manifest.js'
import { HEURISTIC_DIR_RE, isKbArtifact } from './check.js'
import { KB_GREP_EXCLUDES } from './exemptions.js'
import { gitChangedFiles, gitGrepFiles, gitHead, gitIsNewer, gitResolveRef, gitTouchGroups, gitUncommittedCount, type ChangedFile, type TouchGroup } from '../probe/vcs.js'

/** 回写清单三档（全量 changed 的重划分，宁滥勿缺——与门禁欠包含口径相反，漏看的代价是永久欠账）：
 * 删除且无引用的变更不入档（kb 未引用过该路径，无从沉淀）。 */
export interface PlanTiers {
  /** 档一：被 kb/docs 引用（映射到受影响条目，必核） */
  referenced: ChangedFile[]
  /** 档二：未被引用但落在启发式知识目录（必扫） */
  heuristic: ChangedFile[]
  /** 档三：其余变更（候选新知识，至少过一眼） */
  other: ChangedFile[]
}

export interface WritebackPlan {
  project: string
  projectRoot: string
  since: string
  until: string
  head: string
  uncommitted: number
  changed: ChangedFile[]
  added: ChangedFile[]
  modified: ChangedFile[]
  deleted: ChangedFile[]
  /** 源文件变化牵连到的 kb 条目（manifest.id） */
  affectedEntryIds: string[]
  affectedPaths: string[]
  /** 变更过但未被任何 kb 文档引用的源文件（候选新知识；= tiers.heuristic + tiers.other 的非删除部分） */
  unmappedFiles: string[]
  /** 三档分层清单（agent 定时任务消费面：三档都要过，只是取证深度不同） */
  tiers: PlanTiers
  /** 区间内提交归因（新→旧；hash '' 为未提交；多仓模式文件带 <dir>/ 前缀；仅含已提交区间，与 changed 同口径） */
  commits: TouchGroup[]
  notARepo: boolean
  hasKb: boolean
}

/** 多仓库工作区（根级 kb 统管）回写区间哨兵：变更起点 = manifest.repos 各子仓库基线，非单一 ref */
export const REPOS_BASELINE = 'repos-baseline'

/**
 * 规划一次回写：git 变更 → kb 条目映射。纯确定性，不调 AI。
 * 映射依据 = kb 文档本体（被变更路径"引用"的文档，git grep），manifest 只作 id→path 索引加速。
 * 多仓库工作区（manifest.repos 非空）：变更按子仓库聚合（git -C 各自仓库 基线..HEAD），
 * 路径带 <子目录>/ 前缀（与根 kb 文档里的证据路径同形），映射逻辑复用。
 */
export async function planWriteback(
  project: string,
  projectRoot: string,
  opts: { since?: string; until?: string } = {},
): Promise<WritebackPlan> {
  const head = await gitHead(projectRoot)
  const uncommitted = await gitUncommittedCount(projectRoot)
  const hasKb = existsSync(path.join(projectRoot, MANIFEST_REL))
  const manifest = loadManifest(projectRoot)

  const base: WritebackPlan = {
    project,
    projectRoot,
    since: opts.since ?? '',
    until: opts.until ?? 'HEAD',
    head,
    uncommitted,
    changed: [],
    added: [],
    modified: [],
    deleted: [],
    affectedEntryIds: [],
    affectedPaths: [],
    unmappedFiles: [],
    tiers: { referenced: [], heuristic: [], other: [] },
    commits: [],
    notARepo: head === '',
    hasKb,
  }

  // 多仓库工作区：逐子仓库聚合变更（since 哨兵或缺省 → 各仓取 repos 基线；显式 ref 对各仓尝试）
  const repoDirs = Object.keys(manifest.repos).filter((d) => existsSync(path.join(projectRoot, d)))
  if (repoDirs.length > 0) {
    const changed: ChangedFile[] = []
    const perRepo: { dir: string; repoRoot: string; sinceRef: string; paths: string[] }[] = []
    let uncommittedSum = uncommitted
    for (const dir of repoDirs) {
      const repoRoot = path.join(projectRoot, dir)
      const sinceRef = opts.since && opts.since !== REPOS_BASELINE ? opts.since : (manifest.repos[dir]?.head ?? '')
      if (!sinceRef) continue
      const list = (await gitChangedFiles(repoRoot, sinceRef, 'HEAD')).filter((c) => !isKbArtifact(c.path))
      changed.push(...list.map((c) => ({ status: c.status, path: `${dir}/${c.path}` })))
      perRepo.push({ dir, repoRoot, sinceRef, paths: list.map((c) => c.path) })
      uncommittedSum += await gitUncommittedCount(repoRoot)
    }
    const mapped = await mapChanges(projectRoot, changed, new Map(manifest.entries.map((e) => [e.path, e.id])))
    // 提交归因逐仓聚合（文件带 <dir>/ 前缀；只保留已提交组，与 changed 同口径）
    const commits: TouchGroup[] = []
    for (const r of perRepo) {
      const groups = await gitTouchGroups(r.repoRoot, r.sinceRef, r.paths.slice(0, 100))
      commits.push(...groups.filter((g) => g.hash !== '').map((g) => ({ ...g, files: g.files.map((p) => `${r.dir}/${p}`) })))
    }
    return {
      ...base,
      since: opts.since && opts.since !== REPOS_BASELINE ? opts.since : REPOS_BASELINE,
      uncommitted: uncommittedSum,
      ...mapped,
      commits,
    }
  }

  if (head === '') return base
  const since = opts.since ?? ''
  if (!since) return { ...base, head }

  // 知识侧产物（kb/docs/hooks 等）不参与回写映射与统计
  const changed = (await gitChangedFiles(projectRoot, since, opts.until ?? 'HEAD')).filter(
    (c) => !isKbArtifact(c.path),
  )

  const manifestByPath = new Map(manifest.entries.map((e) => [e.path, e.id]))
  const mapped = await mapChanges(projectRoot, changed, manifestByPath)
  const commits = await gitTouchGroups(projectRoot, since, changed.map((c) => c.path).slice(0, 100))

  return {
    ...base,
    since,
    ...mapped,
    commits: commits.filter((g) => g.hash !== ''),
  }
}

/** 变更 → kb 条目映射 + 三档分层：被变更路径"引用"的 kb 文档（git grep 本体）→ 档一；无引用且非删除 → 按启发式目录分档二/档三。单仓/多仓共用（多仓路径带 <子目录>/ 前缀，与 kb 证据路径同形） */
async function mapChanges(
  projectRoot: string,
  changed: ChangedFile[],
  manifestByPath: Map<string, string>,
): Promise<Pick<WritebackPlan, 'changed' | 'added' | 'modified' | 'deleted' | 'affectedEntryIds' | 'affectedPaths' | 'unmappedFiles' | 'tiers'>> {
  const affectedIds = new Set<string>()
  const affectedPaths = new Set<string>()
  const unmapped: string[] = []
  const tiers: PlanTiers = { referenced: [], heuristic: [], other: [] }

  for (const c of changed) {
    const docs = await gitGrepFiles(projectRoot, c.path, ['kb', 'AGENTS.md', ...KB_GREP_EXCLUDES])
    if (docs.length > 0) {
      for (const doc of docs) {
        const id = manifestByPath.get(doc)
        if (id) affectedIds.add(id)
        affectedPaths.add(doc)
      }
      tiers.referenced.push(c)
    } else if (c.status !== 'D') {
      unmapped.push(c.path)
      if (HEURISTIC_DIR_RE.test(c.path)) tiers.heuristic.push(c)
      else tiers.other.push(c)
    }
  }

  return {
    changed,
    added: changed.filter((c) => c.status === 'A'),
    modified: changed.filter((c) => c.status === 'M'),
    deleted: changed.filter((c) => c.status === 'D'),
    affectedEntryIds: [...affectedIds].sort(),
    affectedPaths: [...affectedPaths].sort(),
    unmappedFiles: unmapped.sort(),
    tiers,
  }
}

/** --advance-to 的解析结果：仅包含本次要推进的目标（其余仓/锚点维持原值，未覆盖漂移留在下一轮清单） */
export interface AdvanceResolution {
  /** 多仓：要推进的子仓 → 目标提交；未指定的仓不出现在结果里（generateKb 只覆盖传入键） */
  repoHeads?: Record<string, string>
  /** 单仓本地模式：manifest.head 的推进目标 */
  head?: string
}

/**
 * --advance-to 目标解析与校验（merge 基线推进绑定清单覆盖，分组序贯收拢的基础）：
 * 多仓值格式 "<repo>=<ref>" 逗号分隔；单值时逐仓尝试解析。
 * 目标必须落在 (基线, HEAD] 区间内——超出 HEAD 会吞掉未回写漂移，不越过基线属倒退，均拒绝。
 * 校验失败抛 Error（含仓前缀），由调用方转用户提示。
 */
export async function resolveAdvanceTargets(
  projectRoot: string,
  manifest: { repos: Record<string, { head: string }> },
  since: string,
  untilRef: string,
  advanceTo?: string,
): Promise<AdvanceResolution> {
  if (!advanceTo) return {}
  const liveDirs = Object.keys(manifest.repos).filter((d) => existsSync(path.join(projectRoot, d)))
  if (liveDirs.length > 0) {
    const spec: Record<string, string> = {}
    if (advanceTo.includes('=')) {
      for (const part of advanceTo.split(',')) {
        const i = part.indexOf('=')
        const dir = part.slice(0, i).trim()
        const ref = part.slice(i + 1).trim()
        if (!dir || !ref) throw new Error(`--advance-to 分段无效："${part}"（多仓格式：<repo>=<ref>，逗号分隔）`)
        spec[dir] = ref
      }
    }
    const repoHeads: Record<string, string> = {}
    for (const dir of liveDirs) {
      const ref = spec[dir] ?? (Object.keys(spec).length > 0 ? undefined : advanceTo)
      if (!ref) continue
      const repoRoot = path.join(projectRoot, dir)
      const target = await gitResolveRef(repoRoot, ref)
      if (!target) throw new Error(`[${dir}] --advance-to ${ref} 无法解析为提交`)
      const sinceRef = since === REPOS_BASELINE ? (manifest.repos[dir]?.head ?? '') : since
      const headSha = await gitHead(repoRoot)
      if (sinceRef && !(await gitIsNewer(repoRoot, sinceRef, target))) {
        throw new Error(`[${dir}] 推进目标 ${ref}（${target.slice(0, 8)}）未越过该仓基线 ${sinceRef.slice(0, 8)}——基线只能前进`)
      }
      if (target !== headSha && !(await gitIsNewer(repoRoot, target, headSha))) {
        throw new Error(`[${dir}] 推进目标 ${ref} 超出当前 HEAD ${headSha.slice(0, 8)}——会吞掉未回写漂移`)
      }
      repoHeads[dir] = target
    }
    if (Object.keys(repoHeads).length === 0) {
      throw new Error(`--advance-to 未匹配到任何子仓（多仓格式：<repo>=<ref>，逗号分隔；子仓：${liveDirs.join(' ')}）`)
    }
    return { repoHeads }
  }
  const target = await gitResolveRef(projectRoot, advanceTo)
  if (!target) throw new Error(`--advance-to ${advanceTo} 无法解析为提交`)
  if (!(await gitIsNewer(projectRoot, since, target))) {
    throw new Error(`推进目标 ${advanceTo}（${target.slice(0, 8)}）未越过基线 ${since.slice(0, 8)}——基线只能前进`)
  }
  if (target !== untilRef && !(await gitIsNewer(projectRoot, target, untilRef))) {
    throw new Error(`推进目标 ${advanceTo} 超出当前 HEAD ${untilRef.slice(0, 8)}——会吞掉未回写漂移`)
  }
  return { head: target }
}

/** 事实包里其源文件全部被删除的事实 id（回写合并时会被移除） */
export function deletedSourceFiles(bundle: FactsBundle, deletedPaths: string[]): string[] {
  const deleted = new Set(deletedPaths)
  const out: string[] = []
  const check = (id: string, sources: string[]): void => {
    if (sources.length > 0 && sources.every((s) => deleted.has(s))) out.push(id)
  }
  for (const c of bundle.components) check(c.id, collectSources(c))
  for (const m of bundle.commonMethods) check(m.id, collectSources(m))
  for (const w of bundle.wirings) check(w.id, collectSources(w))
  for (const p of bundle.pages) check(p.id, collectSources(p))
  return out
}
