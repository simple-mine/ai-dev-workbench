import { collectConfigHints } from './config.js'
import { findManifests, isNpmFeManifest, isNpmServerManifest, SERVER_ECOSYSTEMS } from './manifests.js'
import { areaOfDir, ProbeReportSchema, type ProbeReport } from './report.js'
import { gitSummary } from './vcs.js'
import { isSourceFile, langOf, walkFiles, type WalkedFile } from './walk.js'

const COMPONENT_DIR_NAMES = new Set(['components', 'component', 'ui', 'widgets'])
const PAGE_DIR_NAMES = new Set(['pages', 'views', 'screens', 'routes'])
const COMMON_DIR_NAMES = new Set([
  'common', 'commons', 'util', 'utils', 'shared', 'lib', 'libs',
  'helpers', 'base', 'core', 'stdlib', 'kit', 'foundation',
])
const SERVICE_DIR_NAMES = new Set([
  'services', 'service', 'api', 'apis', 'client', 'clients',
  'gateway', 'integrations', 'adapters', 'remote', 'rpc', 'http',
])

const ENTRY_BASENAMES = new Set([
  'main.go', 'main.py', 'main.ts', 'main.js', 'index.ts', 'index.js', 'index.html',
  'app.py', 'manage.py', 'wsgi.py', 'asgi.py', 'server.ts', 'server.js', '__main__.py',
])

function collectDirs(files: string[], names: Set<string>, maxDepth: number): string[] {
  const found = new Set<string>()
  const matches = (base: string): boolean =>
    names.has(base) || [...names].some((n) => base.endsWith(`-${n}`) || base.endsWith(`_${n}`))
  for (const f of files) {
    const parts = f.split('/')
    for (let depth = 1; depth < parts.length && depth <= maxDepth; depth += 1) {
      const dir = parts.slice(0, depth).join('/')
      if (matches(parts[depth - 1] ?? '')) found.add(dir)
    }
  }
  return [...found].sort()
}

function collectEntryPoints(files: string[]): string[] {
  const out: string[] = []
  for (const f of files) {
    const base = f.split('/').pop() ?? ''
    if (ENTRY_BASENAMES.has(base)) { out.push(f); continue }
    if (base.endsWith('Application.java') && /\.java$/.test(base)) out.push(f)
    if (base === 'main.go' && f.includes('/cmd/')) out.push(f)
  }
  return out.slice(0, 20)
}

function languageProfile(files: WalkedFile[]): { lang: string; files: number; share: number }[] {
  const tally = new Map<string, number>()
  let total = 0
  for (const f of files) {
    const lang = langOf(f.path)
    if (!lang) continue
    total += 1
    tally.set(lang, (tally.get(lang) ?? 0) + 1)
  }
  return [...tally.entries()]
    .map(([lang, count]) => ({ lang, files: count, share: Math.round((count / Math.max(total, 1)) * 100) / 100 }))
    .sort((a, b) => b.files - a.files)
}

function dirProfile(files: WalkedFile[], top: number): { dir: string; files: number }[] {
  const tally = new Map<string, number>()
  for (const f of files) {
    const parts = f.path.split('/')
    const dir = parts.length >= 3 ? parts.slice(0, 2).join('/') : parts.length === 2 ? (parts[0] ?? '') : '.'
    tally.set(dir, (tally.get(dir) ?? 0) + 1)
  }
  return [...tally.entries()]
    .map(([dir, count]) => ({ dir, files: count }))
    .sort((a, b) => b.files - a.files)
    .slice(0, top)
}

/**
 * 栈无关项目探测：文件画像 + 多生态包清单 + 配置/接线线索 + 候选目录启发 + git 基线。
 * 只做确定性事实采集，不做语义理解。
 */
export async function probeProject(rootPath: string, opts?: { maxFiles?: number }): Promise<ProbeReport> {
  const files = walkFiles(rootPath, opts?.maxFiles ?? 30000)
  const manifests = findManifests(rootPath, files.map((f) => f.path))

  // 先算候选目录（config 扫描要用 serviceDirs）
  const sourceFiles = files.filter((f) => isSourceFile(f.path)).map((f) => f.path)
  const componentDirs = collectDirs(sourceFiles, COMPONENT_DIR_NAMES, 5)
  const pageDirs = collectDirs(sourceFiles, PAGE_DIR_NAMES, 5)
  const commonDirs = collectDirs(sourceFiles, COMMON_DIR_NAMES, 5)
  const serviceDirs = collectDirs(sourceFiles, SERVICE_DIR_NAMES, 5)

  const configHints = collectConfigHints(rootPath, files.map((f) => f.path), serviceDirs)
  const envKeys = [...new Set(configHints.flatMap((h) => h.envKeys))].sort()

  // 区域判定
  const feManifest = manifests.find((m) => m.ecosystem === 'npm' && isNpmFeManifest(m))
  const npmServerManifests = manifests.filter((m) => m.ecosystem === 'npm' && isNpmServerManifest(m))
  const serverManifests = manifests.filter((m) => SERVER_ECOSYSTEMS.has(m.ecosystem))
  // 多模块工程（如 maven 多 pom）取最浅的服务清单作为后端根：根 pom 优先于子模块 pom
  const byDepth = (a: { subdir: string }, b: { subdir: string }): number =>
    a.subdir.split('/').length - b.subdir.split('/').length || a.subdir.localeCompare(b.subdir)
  const serverManifest = [...serverManifests].sort(byDepth)[0]
  const npmServerManifest = [...npmServerManifests].sort(byDepth)[0]
  const htmlFile = files.find((f) => (f.path.split('/').pop() ?? '') === 'index.html')

  let feRoot: string | null = null
  if (feManifest) feRoot = feManifest.subdir
  else if (htmlFile) feRoot = htmlFile.path.includes('/') ? htmlFile.path.split('/').slice(0, -1).join('/') : ''
  else if (componentDirs.length > 0 || pageDirs.length > 0) feRoot = ''

  let beRoot: string | null = null
  if (serverManifest && serverManifest.subdir !== feRoot) beRoot = serverManifest.subdir
  else if (npmServerManifest) beRoot = npmServerManifest.subdir
  else if (serverManifest) beRoot = serverManifest.subdir

  const hasFe = feRoot !== null
  const hasBe =
    beRoot !== null ||
    sourceFiles.some((f) => {
      const parts = f.split('/')
      return parts.slice(0, -1).some((p) => ['api', 'controller', 'controllers', 'router', 'routers', 'handler', 'handlers', 'endpoints'].includes(p))
    })
  const areas: ('fe' | 'be' | 'code')[] = hasFe && hasBe ? ['fe', 'be'] : hasFe ? ['fe'] : hasBe ? ['be'] : ['code']

  const git = await gitSummary(rootPath)

  const report = ProbeReportSchema.parse({
    rootPath,
    probedAt: new Date().toISOString(),
    fileCount: files.length,
    languages: languageProfile(files),
    manifests,
    configHints,
    envKeys,
    areas,
    feRoot: feRoot ?? '',
    beRoot: beRoot ?? '',
    candidates: {
      componentDirs,
      pageDirs,
      commonDirs,
      serviceDirs,
      entryPoints: collectEntryPoints(files.map((f) => f.path)),
    },
    dirProfile: dirProfile(files, 40),
    git,
  })
  return report
}

export { areaOfDir }
export type { ProbeReport }
