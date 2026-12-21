import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { gitGrepFiles } from '../probe/vcs.js'
import { CHANGELOG_REL } from '../kbgen/manifest.js'

/**
 * 豁免登记（回溯检测的存储侧）：回写合并后，"判过无需沉淀"的变更记在这里；
 * 日后 kb/docs 新增引用指向这些路径 → 漏判（当时判错了，知识覆盖有缺口）。
 * 确定性推导零 AI；文件随 kb 入 git，随项目自持。
 */
export const EXEMPTIONS_REL = 'kb/.exemptions.json'

export const ExemptionItem = z.object({
  /** 变更路径（多仓带 <dir>/ 前缀，与 kb 证据路径同形） */
  path: z.string(),
  /** 豁免时间（ISO） */
  date: z.string(),
  /** 该轮基线推进目标（上下文参考） */
  until: z.string().default(''),
})
export const ExemptionsSchema = z.object({
  version: z.literal(1),
  items: z.array(ExemptionItem).default([]),
})

export type ExemptionItem = z.infer<typeof ExemptionItem>
export type Exemptions = z.infer<typeof ExemptionsSchema>

export function loadExemptions(projectRoot: string): Exemptions {
  const file = path.join(projectRoot, EXEMPTIONS_REL)
  if (!existsSync(file)) return { version: 1, items: [] }
  try {
    return ExemptionsSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return { version: 1, items: [] }
  }
}

/** kb 侧引用检索的排除项：豁免清册/变更日志自身包含源码路径，计入引用会把登记误判为"已被引用" */
export const KB_GREP_EXCLUDES = [`:(exclude)${EXEMPTIONS_REL}`, `:(exclude)${CHANGELOG_REL}`]

function saveExemptions(projectRoot: string, data: Exemptions): void {
  const file = path.join(projectRoot, EXEMPTIONS_REL)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
}

/** 引用检索口径与保鲜门禁同源：kb/docs/AGENTS.md（排除登记/日志自身） */
function referencedNow(projectRoot: string, p: string): Promise<boolean> {
  return gitGrepFiles(projectRoot, p, ['kb', 'docs', 'AGENTS.md', ...KB_GREP_EXCLUDES]).then((docs) => docs.length > 0)
}

/** 回溯检测：豁免文件现被 kb/docs 引用 → 漏判（当时"无需沉淀"的判定错了）。零成本：无登记时直接空。 */
export async function detectRetroHits(projectRoot: string): Promise<ExemptionItem[]> {
  const data = loadExemptions(projectRoot)
  if (data.items.length === 0) return []
  const hits: ExemptionItem[] = []
  for (const item of data.items) {
    if (await referencedNow(projectRoot, item.path)) hits.push(item)
  }
  return hits
}

/**
 * 回写合并后登记豁免（--merge 收尾调用）：候选 = 本轮三档中未被引用的变更（heuristic+other）。
 * 此刻已被 kb 引用的（本轮写成新知识，或上一轮豁免后本轮补核的）不入册/出清——漏判条目随登记一并清账。
 */
export async function recordExemptions(
  projectRoot: string,
  candidatePaths: string[],
  until: string,
): Promise<{ recorded: number; hits: ExemptionItem[] }> {
  const data = loadExemptions(projectRoot)
  const hits = await detectRetroHits(projectRoot)
  const cleared = new Set(hits.map((h) => h.path))
  const kept = data.items.filter((i) => !cleared.has(i.path))
  const known = new Set(kept.map((i) => i.path))
  const date = new Date().toISOString()
  let recorded = 0
  for (const p of candidatePaths) {
    if (known.has(p)) continue
    if (await referencedNow(projectRoot, p)) continue
    kept.push({ path: p, date, until })
    known.add(p)
    recorded += 1
  }
  saveExemptions(projectRoot, { version: 1, items: kept })
  return { recorded, hits }
}
