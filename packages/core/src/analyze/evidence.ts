import { existsSync, readFileSync } from 'node:fs'
import type { DomainFact, DomainItem, FlowFact, FlowStep } from '../model/facts.js'

export interface EvidenceDrop {
  /** 被丢弃的 domain / item 的 id */
  id: string
  name: string
  reason: string
}

/** token 是否逐字出现在 file 的 lines 行号范围内（1-based，含端点） */
export function refHitsRange(projectRoot: string, file: string, lines: string | undefined, token: string, lineCache?: Map<string, string[]>): { hit: boolean; why: string } {
  if (!lines) return { hit: false, why: '证据未给行号' }
  const [a, b] = lines.split('-').map(Number)
  if (!a || !b || a > b) return { hit: false, why: `行号格式非法：${lines}` }
  const cacheKey = `${projectRoot}::${file}`
  let ls = lineCache?.get(cacheKey)
  if (!ls) {
    const abs = `${projectRoot}/${file}`
    if (!existsSync(abs)) return { hit: false, why: `证据文件不存在：${file}` }
    ls = readFileSync(abs, 'utf8').split(/\r?\n/)
    lineCache?.set(cacheKey, ls)
  }
  if (b > ls.length) return { hit: false, why: `行号越界：${file} 共 ${ls.length} 行，引用到 ${b} 行` }
  for (let i = a; i <= b; i += 1) {
    if ((ls[i - 1] ?? '').includes(token)) return { hit: true, why: '' }
  }
  return { hit: false, why: `token 未出现在 ${file}:${lines} 内` }
}

/**
 * 证据门禁（merge 前调用）：业务域条目的 refs 必须在所引 file:lines 内逐字命中，否则丢弃。
 * 把「宁可少报、不可错报」从提示词纪律升级为代码保证：不真实的条目进不了 kb。
 * 条目全被丢弃的 domain 整体丢弃。
 */
export function sanitizeDomainEvidence(
  projectRoot: string,
  domains: DomainFact[],
): { domains: DomainFact[]; dropped: EvidenceDrop[] } {
  const lineCache = new Map<string, string[]>()
  const dropped: EvidenceDrop[] = []
  const kept: DomainFact[] = []
  for (const domain of domains) {
    const items: DomainItem[] = []
    for (const item of domain.items) {
      if (item.refs.length === 0) {
        dropped.push({ id: item.id, name: item.name, reason: '无 refs（每条 item 至少要有一个可在证据行号内逐字命中的标识符/原文）' })
        continue
      }
      if (item.evidence.length === 0) {
        dropped.push({ id: item.id, name: item.name, reason: '无 evidence' })
        continue
      }
      const bad = item.refs.find((ref) => !item.evidence.some((e) => refHitsRange(projectRoot, e.file, e.lines, ref, lineCache).hit))
      if (bad !== undefined) {
        const first = item.evidence[0]
        const why = first ? refHitsRange(projectRoot, first.file, first.lines, bad, lineCache).why : '无证据'
        dropped.push({ id: item.id, name: item.name, reason: `ref "${bad}" 不可核（${why}）` })
        continue
      }
      items.push(item)
    }
    if (items.length === 0) {
      dropped.push({ id: domain.id, name: domain.name, reason: '全部条目未过证据门禁，整域丢弃' })
      continue
    }
    kept.push({ ...domain, items })
  }
  return { domains: kept, dropped }
}

function flowEndpointHits(projectRoot: string, side: { file: string; lines: string; token: string }, role: string, lineCache?: Map<string, string[]>): { ok: boolean; why: string } {
  const hit = refHitsRange(projectRoot, side.file, side.lines, side.token, lineCache)
  return hit.hit ? { ok: true, why: '' } : { ok: false, why: `${role} token "${side.token}" 不可核（${hit.why}）` }
}

/**
 * 流程证据门禁（merge 前调用）：每步的调用点/被调点 token 必须在所引 file:lines 内逐字命中，否则丢步。
 * 「A 调 B」只有调用点与被调点双侧可核才成立——流程内容同样只收代码可证事实。
 * 步骤全被丢弃的流程整体丢弃。
 */
export function sanitizeFlowEvidence(
  projectRoot: string,
  flows: FlowFact[],
): { flows: FlowFact[]; dropped: EvidenceDrop[] } {
  const lineCache = new Map<string, string[]>()
  const dropped: EvidenceDrop[] = []
  const kept: FlowFact[] = []
  for (const flow of flows) {
    const steps: FlowStep[] = []
    for (const step of flow.steps) {
      const caller = flowEndpointHits(projectRoot, step.caller, '调用点', lineCache)
      if (!caller.ok) {
        dropped.push({ id: step.id, name: step.name, reason: caller.why })
        continue
      }
      if (step.callee) {
        const callee = flowEndpointHits(projectRoot, step.callee, '被调点', lineCache)
        if (!callee.ok) {
          dropped.push({ id: step.id, name: step.name, reason: callee.why })
          continue
        }
      }
      steps.push(step)
    }
    if (steps.length === 0) {
      dropped.push({ id: flow.id, name: flow.name, reason: '全部步骤未过证据门禁，整条流程丢弃' })
      continue
    }
    kept.push({ ...flow, steps })
  }
  return { flows: kept, dropped }
}
