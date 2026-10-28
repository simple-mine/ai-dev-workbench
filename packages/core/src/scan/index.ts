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

/**
 * 舰队视图（无状态、去中心化的“工作台列表”替代品）：
 * 扫描目录下所有含 kb/.manifest.json 的项目，逐个做保鲜检查。
 * 不维护任何中央注册表——发现即视图。
 */
export async function scanFleet(dir: string, opts: { maxDepth?: number } = {}): Promise<FleetProject[]> {
  const maxDepth = opts.maxDepth ?? 3
  const roots: string[] = []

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
