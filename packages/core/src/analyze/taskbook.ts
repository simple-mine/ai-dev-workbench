import { readFileSync } from 'node:fs'
import path from 'node:path'
import { UNIT_OUTPUT_EXAMPLE } from '../model/facts.js'
import { GENERATOR_TAG } from '../model/version.js'
import type { AnalysisUnit } from './units.js'

export interface TaskbookContext {
  project: string
  rootPath: string
  /** 单元产出 JSON 的绝对路径（agent 引擎写、merge 读） */
  unitOutputPath: string
}

/** 渲染单个分析任务书（markdown）。agent 引擎与 sdk 引擎共用，保证口径一致。 */
export function renderTaskbook(unit: AnalysisUnit, ctx: TaskbookContext): string {
  const lines: string[] = []
  lines.push(`# 分析任务书：${unit.title}`, '')
  lines.push(`- 单元 ID：\`${unit.id}\`（kind=${unit.kind}, area=${unit.area}）`)
  lines.push(`- 项目：${ctx.project}（${ctx.rootPath}）`)
  lines.push(`- 产出文件：${ctx.unitOutputPath}`)
  lines.push(`- 生成器：${GENERATOR_TAG}`, '')
  lines.push('## 目标', '', unit.goal, '')
  if (unit.scopeDirs.length > 0) {
    lines.push('## 范围目录（相对项目根）', '')
    for (const d of unit.scopeDirs) lines.push(`- ${d}`)
    lines.push('')
  }
  lines.push('## 取证文件（相对项目根，全部要读）', '')
  lines.push('| # | 文件 |')
  lines.push('|---|---|')
  unit.evidenceFiles.forEach((f, i) => lines.push(`| ${i + 1} | ${f} |`))
  lines.push('')
  lines.push('## 输出要求', '')
  lines.push('- 产出为一个 JSON 对象（UTF-8），只允许包含下列键，没发现的键直接省略：')
  lines.push('```json')
  lines.push(JSON.stringify(UNIT_OUTPUT_EXAMPLE, null, 2))
  lines.push('```')
  lines.push('- 硬性纪律：')
  lines.push('  1. 每条事实必须带 `evidence`（`file` 用上表相对路径，`lines` 用 "起-止" 行号）')
  lines.push('  2. 只依据取证文件内容，不臆造、不推测；宁可少报，不可错报')
  lines.push('  3. `name`/`id` 用代码里的真实标识符；id 前缀按目标列出的规则（comp-/cm-/wiring-/std-/page-/dom-）')
  lines.push('  4. 描述用中文，标识符/签名保持原样')
  lines.push('  5. area 只能取 fe | be | code')
  lines.push('  6. domains 每条 item 必须带 refs（代码里真实存在、且能在 evidence 所引行号内逐字命中的标识符/路径/注解原文）；merge 时机器校验，命中不了的条目直接丢弃')
  lines.push('')
  return lines.join('\n')
}

export interface WorklistMeta {
  project: string
  rootPath: string
  reason: 'analyze' | 'writeback'
  since?: string
  until?: string
  pendingUnits: number
  mergeCommand: string
  /** 每个单元的产出 JSON 绝对路径 */
  unitOutputPath: (unitId: string) => string
}

/** agent 引擎工作单：聚合所有单元任务书 + 执行说明 */
export function renderWorklist(units: AnalysisUnit[], meta: WorklistMeta): string {
  const ctxFor = (u: AnalysisUnit): TaskbookContext => ({
    project: meta.project,
    rootPath: meta.rootPath,
    unitOutputPath: meta.unitOutputPath(u.id),
  })
  const head: string[] = []
  head.push(`# AIDP ${meta.reason === 'analyze' ? '分析' : '回写'}工作单 · ${meta.project}`, '')
  head.push(`- 生成器：${GENERATOR_TAG}`)
  head.push(`- 项目根：${meta.rootPath}`)
  if (meta.reason === 'writeback' && meta.since && meta.until) {
    head.push(`- 变更区间：${meta.since}..${meta.until}`)
  }
  head.push(`- 待执行单元：${meta.pendingUnits}`, '')
  head.push('## 执行说明（给 AI 会话操作者）', '')
  head.push('1. 逐个单元阅读下方任务书，用文件工具读取全部取证文件')
  head.push('2. 按任务书要求把结果 JSON 写到该单元的「产出文件」路径（覆盖写）')
  head.push('3. 某单元确实无事实可提取时，写 `{}` 即可')
  head.push('4. 全部单元完成后，运行合并与生成：')
  head.push('   ```bash')
  head.push(`   ${meta.mergeCommand}`)
  head.push('   ```')
  head.push('5. 严守任务书里的证据纪律：不臆造', '')
  head.push('---', '')
  const body = units.map((u) => renderTaskbook(u, ctxFor(u))).join('\n---\n\n')
  return head.join('\n') + '\n' + body
}

/** sdk 引擎用：任务书 + 取证文件内容拼装成单个 prompt */
export function buildUnitPrompt(
  unit: AnalysisUnit,
  ctx: TaskbookContext,
  root: string,
  opts?: { maxFileChars?: number; maxTotalChars?: number },
): string {
  const maxFile = opts?.maxFileChars ?? 16000
  const maxTotal = opts?.maxTotalChars ?? 90000
  const parts: string[] = [renderTaskbook(unit, ctx)]
  parts.push('## 取证文件内容（按任务书文件清单原样给出）', '')
  let total = 0
  for (const rel of unit.evidenceFiles) {
    let content = ''
    try {
      content = readFileSync(path.join(root, rel), 'utf8')
    } catch {
      parts.push(`### ${rel}`, '', '（读取失败，跳过）', '')
      continue
    }
    if (content.length > maxFile) content = content.slice(0, maxFile) + '\n…（已截断）'
    if (total + content.length > maxTotal) {
      parts.push(`### ${rel}`, '', '（超出上下文预算，跳过；请基于已给内容输出）', '')
      continue
    }
    total += content.length
    const ext = rel.split('.').pop() ?? ''
    parts.push(`### ${rel}`, '', '```' + ext, content, '```', '')
  }
  parts.push('现在输出该单元的 JSON（只要 JSON，不要解释文字）。')
  return parts.join('\n')
}
