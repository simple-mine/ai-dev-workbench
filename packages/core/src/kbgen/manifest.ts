import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { GENERATOR_TAG } from '../model/version.js'

export const KB_DIR = 'kb'
export const MANIFEST_REL = 'kb/.manifest.json'
export const CHANGELOG_REL = 'kb/.changelog.md'

/**
 * kb 台账：
 * entries 只作 id→path 的登记索引（供 scan 计数与回写映射加速），不含指纹。
 * head 为知识基线（最后一次生成/回写对应的源码 HEAD）：仅本地模式（kb 不入库）参与门禁推导，
 * git 模式（kb 已提交）的锚点仍从 git 历史推导。
 * repos 为多仓库工作区（根级 kb 统管）的逐子仓库基线：子目录名 → 该子仓库 HEAD——
 * 集中式下代码在各子仓库独立 git 里，单一 head 锚点不成立，门禁/回写按 repos 逐仓推导；单仓库项目缺省为空。
 */
export const KbManifestEntry = z.object({
  id: z.string(),
  path: z.string(),
  kind: z.string(),
  curated: z.boolean().default(false),
  generator: z.string().default(GENERATOR_TAG),
  updatedAt: z.string().default(''),
})

export const KbRepoBaseline = z.object({ head: z.string().default('') })

export const KbManifestSchema = z.object({
  version: z.literal(1),
  project: z.string().default(''),
  updatedAt: z.string(),
  head: z.string().default(''),
  repos: z.record(z.string(), KbRepoBaseline).default({}),
  entries: z.array(KbManifestEntry).default([]),
})

export type KbManifestEntry = z.infer<typeof KbManifestEntry>
export type KbManifest = z.infer<typeof KbManifestSchema>

export function loadManifest(projectRoot: string): KbManifest {
  const file = path.join(projectRoot, MANIFEST_REL)
  const empty: KbManifest = { version: 1, project: '', updatedAt: '', head: '', repos: {}, entries: [] }
  if (!existsSync(file)) return empty
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const rawEntries = Array.isArray(raw.entries) ? (raw.entries as Record<string, unknown>[]) : []
    const rawRepos = (raw.repos ?? {}) as Record<string, unknown>
    const repos: Record<string, { head: string }> = {}
    for (const [dir, val] of Object.entries(rawRepos)) {
      const head = typeof val === 'string' ? val : String((val as { head?: unknown })?.head ?? '')
      if (head) repos[dir] = { head }
    }
    return KbManifestSchema.parse({
      version: 1,
      project: (raw.project as string) ?? '',
      updatedAt: (raw.updatedAt as string) ?? '',
      head: String(raw.head ?? ''),
      repos,
      entries: rawEntries.map((e) => ({
        id: String(e.id ?? ''),
        path: String(e.path ?? ''),
        kind: String(e.kind ?? ''),
        curated: Boolean(e.curated),
        generator: String(e.generator ?? GENERATOR_TAG),
        updatedAt: String(e.updatedAt ?? ''),
      })),
    })
  } catch {
    return empty
  }
}

export function saveManifest(projectRoot: string, manifest: KbManifest): void {
  const file = path.join(projectRoot, MANIFEST_REL)
  writeFileSync(file, JSON.stringify(manifest, null, 2), 'utf8')
}

export interface ChangelogEntry {
  title: string
  lines: string[]
}

/** append-only 变更日志：无则带表头创建 */
export function appendChangelog(projectRoot: string, entry: ChangelogEntry): void {
  const file = path.join(projectRoot, CHANGELOG_REL)
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const block = [`## ${stamp} · ${entry.title}`, ...entry.lines.map((l) => `- ${l}`), ''].join('\n')
  if (!existsSync(file)) {
    writeFileSync(file, `# kb 变更日志（append-only，由 aidp 维护）\n\n${block}`, 'utf8')
    return
  }
  const existing = readFileSync(file, 'utf8')
  writeFileSync(file, existing.endsWith('\n') ? `${existing}${block}` : `${existing}\n${block}`, 'utf8')
}
