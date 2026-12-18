import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { FactsBundleSchema, UnitOutputSchema, emptyBundle, type FactsBundle, type UnitOutput } from '../model/facts.js'
import { ProbeReportSchema, type ProbeReport } from '../probe/report.js'

/** 项目内数据布局（全部随项目走，去中心化）：
 *  <项目>/.aidp/probe.json            探测缓存
 *  <项目>/.aidp/bundle.json           事实包缓存
 *  <项目>/.aidp/units/<unitId>.json   分析单元产出（agent 会话写入）
 *  <项目>/.aidp/worklists/<ts>-<reason>.md
 *  <项目>/kb/.manifest.json           kb 台账（entries 登记索引 + head 知识基线；本地模式 kb 不入库，head 供门禁推导；.aidp/ 整体 gitignore）
 */

const AIDP_DIR = '.aidp'

function aidpDir(projectRoot: string): string {
  return path.join(projectRoot, AIDP_DIR)
}

function unitsDir(projectRoot: string): string {
  return path.join(aidpDir(projectRoot), 'units')
}

export function saveProbe(projectRoot: string, report: ProbeReport): void {
  mkdirSync(aidpDir(projectRoot), { recursive: true })
  writeFileSync(path.join(aidpDir(projectRoot), 'probe.json'), JSON.stringify(report, null, 2), 'utf8')
}

export function loadProbe(projectRoot: string): ProbeReport | null {
  const file = path.join(aidpDir(projectRoot), 'probe.json')
  if (!existsSync(file)) return null
  try {
    return ProbeReportSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

export function saveBundle(projectRoot: string, bundle: FactsBundle): void {
  mkdirSync(aidpDir(projectRoot), { recursive: true })
  writeFileSync(path.join(aidpDir(projectRoot), 'bundle.json'), JSON.stringify(bundle, null, 2), 'utf8')
}

export function loadBundle(projectRoot: string, project = ''): FactsBundle {
  const file = path.join(aidpDir(projectRoot), 'bundle.json')
  if (!existsSync(file)) return emptyBundle(project)
  try {
    return FactsBundleSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return emptyBundle(project)
  }
}

export function saveUnitOutput(projectRoot: string, unitId: string, output: unknown): void {
  mkdirSync(unitsDir(projectRoot), { recursive: true })
  writeFileSync(path.join(unitsDir(projectRoot), `${unitId}.json`), JSON.stringify(output, null, 2), 'utf8')
}

export interface LoadedUnitOutput {
  unitId: string
  output: UnitOutput | null
  error?: string
}

/** 读取全部单元产出（agent 会话写入的），逐个 zod 校验，坏文件不致命 */
export function loadUnitOutputs(projectRoot: string, unitIds?: string[]): LoadedUnitOutput[] {
  const dir = unitsDir(projectRoot)
  if (!existsSync(dir)) return []
  const wanted = unitIds ? new Set(unitIds) : null
  const out: LoadedUnitOutput[] = []
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.json')) continue
    const unitId = f.slice(0, -'.json'.length)
    if (wanted && !wanted.has(unitId)) continue
    try {
      const parsed = UnitOutputSchema.safeParse(JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
      if (parsed.success) out.push({ unitId, output: parsed.data })
      else out.push({ unitId, output: null, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') })
    } catch (err) {
      out.push({ unitId, output: null, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return out
}

export function worklistPath(projectRoot: string, reason: 'analyze' | 'writeback' | 'archive'): string {
  const dir = path.join(aidpDir(projectRoot), 'worklists')
  mkdirSync(dir, { recursive: true })
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  return path.join(dir, `${ts}-${reason}.md`)
}

export function unitOutputAbsPath(projectRoot: string, unitId: string): string {
  return path.join(unitsDir(projectRoot), `${unitId}.json`)
}
