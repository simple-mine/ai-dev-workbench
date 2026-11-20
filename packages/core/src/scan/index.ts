import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { loadManifest } from '../kbgen/manifest.js'
import { IGNORED_DIR_NAMES } from '../probe/walk.js'
import { checkKbFreshness, type CheckResult } from '../writeback/check.js'

export interface FleetProject {
  /** 项目根绝对路径 */
  root: string
  name: string
  entries: number
  curated: number
  baselineHead: string
  head: string
  status: CheckResult['status'] | 'error'
  staleFiles: number
}

export interface CandidateProject {
  /** 项目根绝对路径 */
  root: string
  name: string
  /** 识别标记（包清单文件名 / .git） */
  markers: string[]
}

/** 目录被认定为“一个项目”的包清单标记；.git 目录单独判定 */
const PROJECT_MARKERS = new Set([
  'package.json', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle',
  'Cargo.toml', 'requirements.txt', 'pyproject.toml', 'setup.py', 'composer.json', 'Gemfile',
])

export function projectMarkersOf(dir: string): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const markers: string[] = []
  for (const m of PROJECT_MARKERS) if (names.includes(m)) markers.push(m)
  if (names.includes('.git')) markers.push('.git')
  for (const n of names) {
    if (n.endsWith('.csproj') || n.endsWith('.sln')) {
      markers.push(n)
      break
    }
  }
  return markers
}

/** 目录是否"像一个独立项目"：有包清单标记 / .git / 已接入 kb（工作区探测与候选发现共用口径） */
export function isProjectDir(dir: string): boolean {
  return projectMarkersOf(dir).length > 0
}

/**
 * 候选项目发现：扫描根下「像项目但还没接入 kb」的目录，供工作台直接选择初始化。
 * 与 scanFleet 互补：已含 kb/.manifest.json 的在舰队里，不算候选；命中后不下钻。
 */
export function findCandidates(dir: string, opts: { maxDepth?: number } = {}): CandidateProject[] {
  const maxDepth = opts.maxDepth ?? 2
  const out: CandidateProject[] = []

  const walk = (current: string, depth: number): void => {
    if (depth > maxDepth) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      if (IGNORED_DIR_NAMES.has(e.name) || e.name.startsWith('.')) continue
      const child = path.join(current, e.name)
      if (existsSync(path.join(child, 'kb', '.manifest.json'))) continue
      const markers = projectMarkersOf(child)
      if (markers.length > 0) {
        out.push({ root: child, name: e.name, markers })
        continue
      }
      walk(child, depth + 1)
    }
  }
  walk(dir, 1)
  return out.sort((a, b) => a.root.localeCompare(b.root))
}

/**
 * 舰队视图（无状态、去中心化的“工作台列表”替代品）：
 * 扫描目录下所有含 kb/.manifest.json 的项目，逐个做保鲜检查。
 * 不维护任何中央注册表——发现即视图。
 */
export async function scanFleet(dir: string, opts: { maxDepth?: number } = {}): Promise<FleetProject[]> {
  const maxDepth = opts.maxDepth ?? 3
  const roots: string[] = []
  // 扫描根本身已接入（集中式工作区根 kb 落根，或用户把扫描根直接指向项目根）：根本身纳入舰队
  if (existsSync(path.join(dir, 'kb', '.manifest.json'))) roots.push(dir)

  const walk = (current: string, depth: number): void => {
    if (depth > maxDepth) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      if (IGNORED_DIR_NAMES.has(e.name) || e.name.startsWith('.')) continue
      const child = path.join(current, e.name)
      if (existsSync(path.join(child, 'kb', '.manifest.json'))) {
        roots.push(child)
        // 命中后不再下钻（kb 项目内部不再找项目）
        continue
      }
      walk(child, depth + 1)
    }
  }
  walk(dir, 1)
  roots.sort()

  const out: FleetProject[] = []
  for (const root of roots) {
    const manifest = loadManifest(root)
    try {
      const check = await checkKbFreshness(root)
      out.push({
        root,
        name: manifest.project || path.basename(root),
        entries: manifest.entries.length,
        curated: manifest.entries.filter((e) => e.curated).length,
        baselineHead: check.anchor,
        head: check.head,
        status: check.status,
        staleFiles: check.relevant.length,
      })
    } catch {
      out.push({
        root,
        name: manifest.project || path.basename(root),
        entries: manifest.entries.length,
        curated: manifest.entries.filter((e) => e.curated).length,
        baselineHead: manifest.updatedAt ? '有' : '',
        head: '',
        status: 'error',
        staleFiles: 0,
      })
    }
  }
  return out
}
