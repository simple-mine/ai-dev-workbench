import path from 'node:path'
import { collectSources, type FactsBundle } from '../model/facts.js'
import type { ProbeReport } from '../probe/report.js'
import type { KbKind } from './render.js'
import { kebab, presentAreas, sanitizeFileName } from './render.js'

export interface PlannedKbEntry {
  entryId: string
  /** 相对项目根 */
  relPath: string
  kind: KbKind
  /** 影响本条目的源文件（指纹用）；空 = 索引类，每次刷新 */
  sources: string[]
  /** 对应事实 id（component/wiring） */
  factId?: string
}

/**
 * 由事实包规划 kb 文件树（写哪些文件、各自受哪些源文件影响）。
 * 区域内按知识性质二级分区：`biz/`（业务：domains/flows）、`tech/`（技术：components/apis/common）；
 * 区域总账 README 留区根。lessons.md（经验教训）归人工/回写维护，不在此规划。
 */
export function planKbEntries(project: string, bundle: FactsBundle, probe: ProbeReport | null): PlannedKbEntry[] {
  const entries: PlannedKbEntry[] = []
  const usedPaths = new Set<string>()

  const uniquePath = (p: string): string => {
    if (!usedPaths.has(p)) {
      usedPaths.add(p)
      return p
    }
    // 碰撞回退：-N 插在扩展名前（OA.md → OA-2.md），不能落在扩展名后产生无扩展名文件
    const ext = path.extname(p)
    const stem = p.slice(0, p.length - ext.length)
    let i = 2
    while (usedPaths.has(`${stem}-${i}${ext}`)) i += 1
    const final = `${stem}-${i}${ext}`
    usedPaths.add(final)
    return final
  }

  entries.push({ entryId: 'kb-root', relPath: uniquePath('kb/README.md'), kind: 'kb-root', sources: [] })

  if (bundle.standards.length > 0) {
    const sources = [...new Set(bundle.standards.flatMap((s) => collectSources(s)))].slice(0, 80)
    entries.push({ entryId: 'standards', relPath: uniquePath('kb/standards.md'), kind: 'standards', sources })
  }

  const areas = presentAreas(bundle, probe)
  for (const area of areas) {
    const comps = bundle.components.filter((c) => c.area === area)
    const commons = bundle.commonMethods.filter((c) => c.area === area)
    const wirings = bundle.wirings.filter((w) => w.area === area)
    const pages = bundle.pages.filter((p) => p.area === area)
    const domains = bundle.domains.filter((d) => d.area === area)
    const flows = bundle.flows.filter((f) => f.area === area)

    if (comps.length + commons.length + wirings.length + pages.length + domains.length + flows.length > 0) {
      entries.push({
        entryId: `area-${area}`,
        relPath: uniquePath(`kb/${area}/README.md`),
        kind: 'area-readme',
        sources: [],
      })
    }
    if (commons.length > 0) {
      const sources = [...new Set(commons.flatMap((c) => collectSources(c)))].slice(0, 80)
      entries.push({ entryId: `common-${area}`, relPath: uniquePath(`kb/${area}/tech/common.md`), kind: 'common', sources })
    }
    for (const c of comps) {
      const rel = uniquePath(`kb/${area}/tech/components/${sanitizeFileName(c.name, c.id)}.md`)
      entries.push({ entryId: `component-${c.id}`, relPath: rel, kind: 'component', sources: collectSources(c), factId: c.id })
    }
    for (const w of wirings) {
      const rel = uniquePath(`kb/${area}/tech/apis/${kebab(w.service) || w.id}/README.md`)
      entries.push({ entryId: `wiring-${w.id}`, relPath: rel, kind: 'wiring', sources: collectSources(w), factId: w.id })
    }
    for (const d of domains) {
      // 文件名取稳定 domain-id 而非可变业务名：重跑换名/换摘要不再产生新文件（OA.md → OA.md-2 旧账的根治）
      const rel = uniquePath(`kb/${area}/biz/domains/${sanitizeFileName(d.id, 'dom')}.md`)
      entries.push({ entryId: `domain-${d.id}`, relPath: rel, kind: 'domain', sources: collectSources(d), factId: d.id })
    }
    for (const f of flows) {
      const rel = uniquePath(`kb/${area}/biz/flows/${sanitizeFileName(f.id, 'flow')}.md`)
      entries.push({ entryId: `flow-${f.id}`, relPath: rel, kind: 'flow', sources: collectSources(f), factId: f.id })
    }
  }

  return entries
}
