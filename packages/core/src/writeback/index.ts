import { existsSync } from 'node:fs'
import path from 'node:path'
import { collectSources, type FactsBundle } from '../model/facts.js'
import { loadManifest, MANIFEST_REL } from '../kbgen/manifest.js'
import { isKbArtifact } from './check.js'
import { gitChangedFiles, gitGrepFiles, gitHead, gitUncommittedCount, type ChangedFile } from '../probe/vcs.js'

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
  /** 变更过但未被任何 kb 文档引用的源文件（候选新知识） */
  unmappedFiles: string[]
  notARepo: boolean
  hasKb: boolean
}

/**
 * 规划一次回写：git 变更 → kb 条目映射。纯确定性，不调 AI。
 * 映射依据 = kb 文档本体（被变更路径"引用"的文档，git grep），manifest 只作 id→path 索引加速。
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
    notARepo: head === '',
    hasKb,
  }

  if (head === '') return base
  const since = opts.since ?? ''
  if (!since) return { ...base, head }

  // 知识侧产物（kb/docs/hooks 等）不参与回写映射与统计
  const changed = (await gitChangedFiles(projectRoot, since, opts.until ?? 'HEAD')).filter(
    (c) => !isKbArtifact(c.path),
  )

  const manifestByPath = new Map(manifest.entries.map((e) => [e.path, e.id]))
  const affectedIds = new Set<string>()
  const affectedPaths = new Set<string>()
  const unmapped: string[] = []

  for (const c of changed) {
    const docs = await gitGrepFiles(projectRoot, c.path, ['kb', 'AGENTS.md'])
    if (docs.length > 0) {
      for (const doc of docs) {
        const id = manifestByPath.get(doc)
        if (id) affectedIds.add(id)
        affectedPaths.add(doc)
      }
    } else if (c.status !== 'D') {
      unmapped.push(c.path)
    }
  }

  return {
    ...base,
    since,
    changed,
    added: changed.filter((c) => c.status === 'A'),
    modified: changed.filter((c) => c.status === 'M'),
    deleted: changed.filter((c) => c.status === 'D'),
    affectedEntryIds: [...affectedIds].sort(),
    affectedPaths: [...affectedPaths].sort(),
    unmappedFiles: unmapped.sort(),
  }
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
