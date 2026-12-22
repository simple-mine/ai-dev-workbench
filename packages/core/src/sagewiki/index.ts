import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * sage-wiki 知识库模式（LLM Wiki 外部通道）。
 * 仓库内 kb/ 仍是权威源（随代码 git 走）；sage-wiki 负责检索/问答/知识沉淀。
 * 同步口径：kb 生成物 → sage-wiki 文章（PUT /v1/articles/{concept}，upsert）。
 * 增量：本地缓存 `.aidp/sage-wiki-sync.json` 记录 concept→内容 sha1，内容未变不重复 PUT。
 */
export interface SageWikiConfig {
  /** sage-wiki 服务地址（如 http://127.0.0.1:8484），末尾斜杠已移除 */
  url: string
  /** Bearer token；本地免鉴权实例可为空串 */
  token: string
}

export interface SageWikiArticle {
  /** sage-wiki 文章 concept id（小写连字符） */
  concept: string
  /** 相对项目根的 kb 文档路径（POSIX 分隔符） */
  path: string
}

export interface SageWikiSyncItem extends SageWikiArticle {
  ok: boolean
  /** 内容未变（命中本地增量缓存）或 dry-run 跳过，未发请求 */
  skipped?: boolean
  error?: string
}

export interface SageWikiSyncReport {
  total: number
  synced: number
  skipped: number
  failed: number
  dryRun: boolean
  items: SageWikiSyncItem[]
}

export interface SageWikiSyncOptions {
  dryRun?: boolean
  /** 忽略本地增量缓存，强制全量 PUT */
  force?: boolean
  /** 测试注入；默认使用全局 fetch */
  fetchImpl?: typeof fetch
}

export const SAGE_WIKI_SYNC_CACHE_REL = '.aidp/sage-wiki-sync.json'

interface SageWikiSyncCache {
  version: 1
  url: string
  articles: Record<string, { path: string; sha1: string }>
}

function readSyncCache(projectRoot: string, url: string): SageWikiSyncCache {
  const empty: SageWikiSyncCache = { version: 1, url, articles: {} }
  const abs = path.join(projectRoot, SAGE_WIKI_SYNC_CACHE_REL)
  if (!existsSync(abs)) return empty
  try {
    const parsed = JSON.parse(readFileSync(abs, 'utf8')) as Partial<SageWikiSyncCache>
    if (parsed.version !== 1 || parsed.url !== url || !parsed.articles) return empty
    return { version: 1, url, articles: parsed.articles }
  } catch {
    return empty
  }
}

function writeSyncCache(projectRoot: string, cache: SageWikiSyncCache): void {
  const abs = path.join(projectRoot, SAGE_WIKI_SYNC_CACHE_REL)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, `${JSON.stringify(cache, null, 2)}\n`, 'utf8')
}

function sha1(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

/** 读取 sage-wiki 配置：需要 SAGE_WIKI_URL；SAGE_WIKI_TOKEN 可选（loopback 免鉴权） */
export function loadSageWikiConfig(env: NodeJS.ProcessEnv = process.env): SageWikiConfig | null {
  const url = (env.SAGE_WIKI_URL ?? '').trim().replace(/\/+$/, '')
  if (!url) return null
  return { url, token: (env.SAGE_WIKI_TOKEN ?? '').trim() }
}

/** kb 文件名/服务名 → sage-wiki concept（小写连字符，符合 ^[a-z0-9]+(-[a-z0-9]+)*$） */
export function sageWikiConcept(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort()
}

function listMdFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.md') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort()
}

/**
 * 收集要同步到 sage-wiki 的 kb 文章（确定性顺序）：
 * - kb/standards.md → standards
 * - kb/<area>/tech/common.md → common-<area>
 * - kb/<area>/tech/apis/<service>/README.md → <service>
 * - kb/<area>/biz/domains/*.md → 文件名（去 .md）
 * - kb/<area>/biz/flows/*.md → 文件名（去 .md）
 * 同一 concept 冲突时保留先出现的一篇（standards → common → apis → domains → flows）。
 */
export function collectSageWikiArticles(projectRoot: string): SageWikiArticle[] {
  const kbDir = path.join(projectRoot, 'kb')
  if (!existsSync(kbDir)) return []
  const byConcept = new Map<string, SageWikiArticle>()
  const add = (rawConcept: string, relPath: string): void => {
    const concept = sageWikiConcept(rawConcept)
    if (!concept || byConcept.has(concept)) return
    byConcept.set(concept, { concept, path: relPath })
  }

  if (existsSync(path.join(kbDir, 'standards.md'))) add('standards', 'kb/standards.md')

  const areas = listDirs(kbDir)
  for (const area of areas) {
    const commonRel = `kb/${area}/tech/common.md`
    if (existsSync(path.join(projectRoot, commonRel))) add(`common-${area}`, commonRel)
  }
  for (const area of areas) {
    const apisDir = path.join(kbDir, area, 'tech', 'apis')
    for (const service of listDirs(apisDir)) {
      const rel = `kb/${area}/tech/apis/${service}/README.md`
      if (existsSync(path.join(projectRoot, rel))) add(service, rel)
    }
  }
  for (const area of areas) {
    const domainsDir = path.join(kbDir, area, 'biz', 'domains')
    for (const name of listMdFiles(domainsDir)) {
      const rel = `kb/${area}/biz/domains/${name}`
      add(name.replace(/\.md$/, ''), rel)
    }
  }
  for (const area of areas) {
    const flowsDir = path.join(kbDir, area, 'biz', 'flows')
    for (const name of listMdFiles(flowsDir)) {
      const rel = `kb/${area}/biz/flows/${name}`
      add(name.replace(/\.md$/, ''), rel)
    }
  }
  return [...byConcept.values()]
}

/**
 * 把项目 kb 同步进 sage-wiki（逐篇 PUT /v1/articles/{concept}，服务端 upsert 幂等）。
 * 内容 sha1 未变的文章跳过（除非 force）；单篇失败不中断，失败项进 report.items。
 */
export async function syncKbToSageWiki(
  projectRoot: string,
  config: SageWikiConfig,
  opts: SageWikiSyncOptions = {},
): Promise<SageWikiSyncReport> {
  const articles = collectSageWikiArticles(projectRoot)
  const doFetch = opts.fetchImpl ?? fetch
  const dryRun = opts.dryRun === true
  const oldCache = opts.force ? { version: 1 as const, url: config.url, articles: {} } : readSyncCache(projectRoot, config.url)
  const nextCache: SageWikiSyncCache = { version: 1, url: config.url, articles: {} }
  const items: SageWikiSyncItem[] = []
  let synced = 0
  let skipped = 0
  let failed = 0

  for (const article of articles) {
    let content: string
    try {
      content = readFileSync(path.join(projectRoot, article.path), 'utf8')
    } catch (err) {
      items.push({ ...article, ok: false, error: err instanceof Error ? err.message : String(err) })
      failed += 1
      continue
    }
    const hash = sha1(content)
    const unchanged = oldCache.articles[article.concept]?.sha1 === hash
    if (unchanged) {
      nextCache.articles[article.concept] = { path: article.path, sha1: hash }
      items.push({ ...article, ok: true, skipped: true })
      skipped += 1
      continue
    }
    if (dryRun) {
      items.push({ ...article, ok: true })
      synced += 1
      continue
    }
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (config.token) headers.Authorization = `Bearer ${config.token}`
      const res = await doFetch(`${config.url}/v1/articles/${encodeURIComponent(article.concept)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ content }),
      })
      if (res.ok) {
        items.push({ ...article, ok: true })
        nextCache.articles[article.concept] = { path: article.path, sha1: hash }
        synced += 1
      } else {
        const body = (await res.text().catch(() => '')).slice(0, 200)
        items.push({ ...article, ok: false, error: `HTTP ${res.status}${body ? `：${body}` : ''}` })
        failed += 1
      }
    } catch (err) {
      items.push({ ...article, ok: false, error: err instanceof Error ? err.message : String(err) })
      failed += 1
    }
  }

  // dry-run 不落缓存；缓存只保留本次成功的文章（文章下线时自然淘汰）
  if (!dryRun) writeSyncCache(projectRoot, nextCache)

  return { total: articles.length, synced, skipped, failed, dryRun, items }
}
