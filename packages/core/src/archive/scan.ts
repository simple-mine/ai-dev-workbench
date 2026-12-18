import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { parseFrontmatter } from '../kbgen/frontmatter.js'
import { toPosix } from '../probe/walk.js'
import type {
  ArchiveCandidate,
  ArchiveIssue,
  ArchiveReport,
  ArchiveSummary,
  ArchiveVerdict,
  ArchivedDoc,
  BugDoc,
  BugStatus,
  LessonRef,
} from './types.js'

const exec = promisify(execFile)

/** 月桶目录名 */
const MONTH_RE = /^\d{4}-\d{2}$/
/** kb 扫描时跳过的目录（lessons 在 kb 的 tech/ 下，体量很小，不做穷举式全库扫描） */
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', 'vendor', '.idea', '.vscode'])

interface BugDirEntry {
  abs: string
  dir: string
  month: string
  slug: string
}

/** 列出 docs/bug/<YYYY-MM>/<DD-slug>/ 目录（含缺 bug.md 的，交给校验报告） */
function listBugDirs(root: string): BugDirEntry[] {
  const base = path.join(root, 'docs', 'bug')
  if (!existsSync(base)) return []
  const out: BugDirEntry[] = []
  for (const month of readdirSync(base).sort()) {
    if (!MONTH_RE.test(month)) continue
    const monthAbs = path.join(base, month)
    if (!safeIsDir(monthAbs)) continue
    for (const slug of readdirSync(monthAbs).sort()) {
      if (slug.startsWith('.')) continue
      const abs = path.join(monthAbs, slug)
      if (!safeIsDir(abs)) continue
      out.push({ abs, dir: toPosix(path.relative(root, abs)), month, slug })
    }
  }
  return out
}

function safeIsDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function readIfExists(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function statusOf(raw: unknown): BugStatus {
  const s = String(raw ?? '').toLowerCase().trim()
  if (s === 'open' || s === 'done' || s === 'blocked') return s
  return 'unknown'
}

function titleOf(content: string, fallback: string): string {
  const m = content.match(/^#\s+(.+)$/m)
  return (m?.[1] ?? fallback).trim()
}

/** 从缺陷登记（bug/）小节解析活跃行：month/slug 集合 */
function parsePanel(readme: string): Set<string> {
  const rows = new Set<string>()
  const sections = readme.split(/^## /m)
  const bugSection = sections.find((s) => s.startsWith('缺陷登记'))
  if (!bugSection) return rows
  for (const line of bugSection.split(/\r?\n/)) {
    if (!line.trimStart().startsWith('|')) continue
    // 兼容 `| bug/2026-11/12-xxx/ |` 与 `| 2026-10/30-xxx/ |` 两种写法；示例行不会被 month 命中
    const m = line.match(/^\|\s*(?:bug\/)?(\d{4}-\d{2})\/([^/|\s]+)\/?\s*\|/)
    if (m?.[1] && m[2]) rows.add(`${m[1]}/${m[2]}`)
  }
  return rows
}

/** 已办结/拟删墓碑注记（README 中引用行） */
function parseTombstoneNote(readme: string): string {
  const lines = readme
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('>') && /(已办结|已归档|拟删清单)/.test(l))
  return lines.join('\n')
}

/** 递归收集 kb 下的 markdown（只收 .md，体量可控） */
function kbMarkdownFiles(root: string): string[] {
  const base = path.join(root, 'kb')
  if (!existsSync(base)) return []
  const out: string[] = []
  const walk = (abs: string): void => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(abs, e.name))
      } else if (e.isFile() && e.name.endsWith('.md')) {
        out.push(toPosix(path.relative(root, path.join(abs, e.name))))
      }
    }
  }
  walk(base)
  return out.sort()
}

/** 解析 kb 中的 `→ 教训来源：docs/bug/<month>/<slug>` 回链，key = month/slug */
function parseLessonRefs(root: string): Map<string, LessonRef[]> {
  const refs = new Map<string, LessonRef[]>()
  for (const file of kbMarkdownFiles(root)) {
    const content = readIfExists(path.join(root, file))
    if (!content.includes('教训来源')) continue
    let title = ''
    for (const line of content.split(/\r?\n/)) {
      const h = line.match(/^##\s+(.+)$/)
      if (h?.[1]) title = h[1].trim()
      if (!line.includes('教训来源')) continue
      const tail = line.slice(line.indexOf('教训来源'))
      for (const m of tail.matchAll(/docs\/bug\/(\d{4}-\d{2})\/([a-z0-9][a-z0-9-]*)/gi)) {
        const key = `${m[1]}/${m[2]}`
        const list = refs.get(key) ?? []
        const exists = list.some((r) => r.file === file && r.title === title)
        if (!exists) list.push({ file, title })
        refs.set(key, list)
      }
    }
  }
  return refs
}

/** docs 是否已入库（git 跟踪）；非 git 仓库返回 false（删除不可恢复） */
async function isDocsTracked(root: string): Promise<boolean> {
  try {
    const { stdout } = await exec('git', ['ls-files', '--', 'docs'], { cwd: root, windowsHide: true })
    return stdout.trim().length > 0
  } catch {
    return false
  }
}

/** 读单个 bug 目录的 bug.md，缺失时返回 status=unknown 的占位文档 */
function readBugDoc(root: string, entry: BugDirEntry, panelRows: Set<string>, refs: Map<string, LessonRef[]>): BugDoc {
  const bugFile = path.join(entry.abs, 'bug.md')
  const content = readIfExists(bugFile)
  const fm = parseFrontmatter(content)
  const key = `${entry.month}/${entry.slug}`
  let fileCount = 0
  try {
    fileCount = readdirSync(entry.abs).length
  } catch {
    fileCount = 0
  }
  return {
    dir: entry.dir,
    month: entry.month,
    slug: entry.slug,
    title: titleOf(content, String(fm.description ?? entry.slug)),
    description: String(fm.description ?? '').trim(),
    status: statusOf(fm.status),
    version: String(fm.version ?? ''),
    date: String(fm.date ?? ''),
    belongsTo: String(fm['belongs-to'] ?? '').trim(),
    lessonWritten: /^\s*[-*]?\s*教训已回写[：:]/m.test(content),
    oneOff: /^\s*[-*]?\s*(教训[：:]\s*无|无需\s*lessons|一次性失误|已回滚[：:])/m.test(content) || /^##\s+已回滚/m.test(content),
    pendingLesson: /^\s*[-*]?\s*教训[（(]待|待\s*lessons\s*转正|^##\s+教训候选/m.test(content),
    lessonRefs: refs.get(key) ?? [],
    inPanel: panelRows.has(key),
    fileCount,
  }
}

function classify(doc: BugDoc): { verdict: ArchiveVerdict; reasons: string[] } {
  const hasEvidence = doc.lessonWritten || doc.lessonRefs.length > 0 || doc.oneOff
  const reasons: string[] = []
  if (doc.status === 'done') {
    if (doc.inPanel) {
      return { verdict: 'drift', reasons: ['status=done 但仍在缺陷活跃表——先移除登记行再销档'] }
    }
    if (doc.pendingLesson) {
      return { verdict: 'needs-analysis', reasons: ['bug.md 标「待转正/教训候选」——需先完成教训转正'] }
    }
    if (hasEvidence) {
      if (doc.lessonWritten) reasons.push('bug.md 已记「教训已回写」')
      if (doc.lessonRefs.length > 0) reasons.push(`lessons 回链 ${doc.lessonRefs.map((r) => r.file).join('、')}`)
      if (doc.oneOff) reasons.push('bug.md 明确一次性/已回滚')
      return { verdict: 'ready', reasons }
    }
    return { verdict: 'needs-analysis', reasons: ['status=done 但无教训证据——需判断根因是否模式级'] }
  }
  if (doc.status === 'open' || doc.status === 'blocked') {
    if (!doc.inPanel) {
      return { verdict: 'drift', reasons: [`status=${doc.status} 但已不在活跃表——确认是否闭环漏改状态`] }
    }
    return { verdict: 'active', reasons: [] }
  }
  return { verdict: 'drift', reasons: ['缺少 status frontmatter，状态未知——先补 bug.md 头部'] }
}

/** 扫描项目 docs/bug 的归档状态（只读） */
export async function scanArchive(root: string): Promise<ArchiveReport> {
  const panelRows = parsePanel(readIfExists(path.join(root, 'docs', 'README.md')))
  const tombstoneNote = parseTombstoneNote(readIfExists(path.join(root, 'docs', 'README.md')))
  const lessonRefs = parseLessonRefs(root)
  const docsTracked = await isDocsTracked(root)

  const entries = listBugDirs(root)
  const candidates: ArchiveCandidate[] = []
  const issues: ArchiveIssue[] = []
  const seen = new Set<string>()

  for (const entry of entries) {
    const key = `${entry.month}/${entry.slug}`
    seen.add(key)
    const doc = readBugDoc(root, entry, panelRows, lessonRefs)
    const { verdict, reasons } = classify(doc)
    candidates.push({ ...doc, verdict, reasons })
    if (!existsSync(path.join(entry.abs, 'bug.md'))) {
      issues.push({ severity: 'error', code: 'missing-bug-md', path: doc.dir, message: '目录缺少 bug.md，无法判定状态' })
    } else if (doc.status === 'unknown') {
      issues.push({ severity: 'warning', code: 'status-unknown', path: doc.dir, message: 'bug.md 缺少 status frontmatter' })
    }
    if (verdict === 'drift' && doc.status === 'done') {
      issues.push({ severity: 'error', code: 'done-in-panel', path: doc.dir, message: 'status=done 但仍在缺陷活跃表（登记未移行）' })
    }
    if (verdict === 'needs-analysis') {
      issues.push({ severity: 'warning', code: 'done-no-lesson', path: doc.dir, message: reasons[0] ?? 'done 但无教训证据' })
    }
    if (verdict === 'drift' && doc.status !== 'done') {
      issues.push({ severity: 'warning', code: 'status-drift', path: doc.dir, message: reasons[0] ?? '状态与活跃表不一致' })
    }
  }

  // 活跃表行指向不存在的目录（可能已删但忘了销行，或路径写错）
  for (const key of panelRows) {
    if (seen.has(key)) continue
    const [month, slug] = key.split('/')
    issues.push({
      severity: 'warning',
      code: 'stale-panel-row',
      path: `docs/README.md`,
      message: `活跃表行 ${month}/${slug} 没有对应目录（可能已销档但登记行未清）`,
    })
  }

  // 目录已删但有 lessons 回链 → 已销档；无墓碑注记则提示补存根
  const archived: ArchivedDoc[] = []
  for (const [key, refs] of lessonRefs) {
    if (seen.has(key)) continue
    const [month, slug] = key.split('/')
    archived.push({ dir: `docs/bug/${month}/${slug}`, month: month ?? '', slug: slug ?? '', lessonRefs: refs })
  }
  if (archived.length > 0 && tombstoneNote.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'archived-no-tombstone',
      path: 'docs/README.md',
      message: `有 ${archived.length} 个已销档目录只剩 lessons 回链，README 缺少已办结/墓碑注记`,
    })
  }

  const summary: ArchiveSummary = {
    total: candidates.length,
    done: candidates.filter((c) => c.status === 'done').length,
    open: candidates.filter((c) => c.status === 'open').length,
    blocked: candidates.filter((c) => c.status === 'blocked').length,
    ready: candidates.filter((c) => c.verdict === 'ready').length,
    needsAnalysis: candidates.filter((c) => c.verdict === 'needs-analysis').length,
    drift: candidates.filter((c) => c.verdict === 'drift').length,
    active: candidates.filter((c) => c.verdict === 'active').length,
    archived: archived.length,
    errors: issues.filter((i) => i.severity === 'error').length,
    warnings: issues.filter((i) => i.severity === 'warning').length,
  }

  return {
    root,
    docsDir: path.join(root, 'docs'),
    docsTracked,
    generatedAt: new Date().toISOString(),
    candidates: candidates.sort((a, b) => a.dir.localeCompare(b.dir)),
    archived: archived.sort((a, b) => a.dir.localeCompare(b.dir)),
    issues,
    panel: { activeRows: panelRows.size, tombstoneNote },
    summary,
  }
}