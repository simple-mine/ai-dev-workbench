import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 记忆收割：把宿主 agent 的私有记忆（如 ZCode memory 目录）扫描分类，
 * 生成并入本仓库根 MEMORY.md 的迁移工作单——项目知识入库随 git 走，换宿主工具零损失。
 * aidp 只读宿主记忆目录（由 --from 显式指定），不写、不依赖任何宿主路径。
 */

export type MemoryCategory =
  | 'terminology'
  | 'style'
  | 'invocation'
  | 'pitfall'
  | 'preference'
  | 'environment'
  | 'stale'

export interface HarvestedMemory {
  /** 源文件名（如 kingbase-schema-search-path.md），供回溯源记忆核对 */
  source: string
  name: string
  description: string
  /** 宿主记忆条目类型（ZCode taxonomy：user/feedback/project/reference）；读不到为空 */
  type: string
  /** 从 description/body 提取的首个日期（YYYY-MM-DD），读不到为空 */
  date: string
  category: MemoryCategory
  /** 正文头几行摘录，供工作单核对 */
  excerpt: string
}

export interface HarvestReport {
  fromDir: string
  total: number
  entries: HarvestedMemory[]
  byCategory: Record<MemoryCategory, number>
}

/** 分类标签：前五类对应 MEMORY.md 小节，后两类不并入 */
export const MEMORY_CATEGORY_LABEL: Record<MemoryCategory, string> = {
  terminology: '术语与事实',
  style: '风格裁决',
  invocation: '调用方式',
  pitfall: '踩坑',
  preference: '协作偏好',
  environment: '机器环境',
  stale: '疑似时效',
}

const CATEGORY_ORDER: MemoryCategory[] = [
  'terminology',
  'style',
  'invocation',
  'pitfall',
  'preference',
  'environment',
  'stale',
]

/**
 * 有序分类。两级文本策略：
 * - stale/environment 只看 name+description——时效性/本机性是条目级属性，摘要没提就不整条误杀
 *   （正文里混着的「分支已分叉」段落不该连累整条知识，工作单逐条核对时自然剥离）；
 * - preference/style/pitfall/invocation 并入正文头 300 字——用户纠正、定版故事往往写在 body 里
 */
const RE_STALE = /(分叉|未推送|待提交|待合并|待定|待用户|临时分支|下次\s*pull|(任务|改造|开发|迁移|回写)[^，。;；]{0,8}进行中|in.?progress)/i
const RE_ENVIRONMENT = /(^|\s)win[-_]|windows|gitbash|本机|这台机器|python 环境|浏览器驱动/i
const RE_PREFERENCE = /(偏好|口味|习惯|停笔|等确认|派工|协作方式|如何改造|用户纠正|被批评|用户打断)/
const RE_STYLE = /(风格|规范|standard|style|命名|注释|格式|铁律|一律|统一|批量写|批量读)/i
const RE_PITFALL = /(坑|根因|排障|报错|失败|陷阱|quirk|pitfall|假绿|断言|workaround|修复)/i
const RE_INVOCATION = /(调用|接线|契约|contract|api|接口|recipe|手法|用法|util|工具类|封装|约定|路由|convention)/i

function classify(name: string, description: string, type: string, bodyHead: string): MemoryCategory {
  const meta = `${name} ${description}`
  const full = `${meta} ${bodyHead}`
  if (RE_STALE.test(meta)) return 'stale'
  if (RE_ENVIRONMENT.test(meta)) return 'environment'
  // 风格先于偏好：定版叙事常有「规则与用户偏好相反」表述，别让"偏好"二字把写码规矩拉进偏好桶
  if (RE_STYLE.test(full)) return 'style'
  if (type === 'user' || /^user-/.test(name) || RE_PREFERENCE.test(full)) return 'preference'
  if (RE_PITFALL.test(full)) return 'pitfall'
  if (RE_INVOCATION.test(full)) return 'invocation'
  return 'terminology'
}

interface ParsedMemory {
  name: string
  description: string
  type: string
  body: string
}

/**
 * 宿主记忆条目解析（ZCode memory 形态）：flat key: value + 折行续写 + metadata 嵌套 type。
 * kbgen 的朴素 frontmatter 解析器读不到嵌套与折行，这里自带一份。
 */
export function parseMemoryFile(content: string): ParsedMemory | null {
  if (!content.startsWith('---')) return null
  const end = content.indexOf('\n---', 3)
  if (end < 0) return null
  const block = content.slice(3, end)
  const body = content.slice(end + 4)

  let name = ''
  let description = ''
  let type = ''
  let currentKey = ''
  let inMetadata = false
  for (const line of block.split(/\r?\n/)) {
    const top = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/)
    if (top) {
      currentKey = top[1] ?? ''
      inMetadata = currentKey === 'metadata'
      const value = (top[2] ?? '').trim()
      if (currentKey === 'name') name = value
      if (currentKey === 'description') description = value
      continue
    }
    if (!/^\s+\S/.test(line)) continue
    if (inMetadata) {
      const m = line.match(/^\s+type\s*:\s*(\S+)/)
      if (m) type = m[1] ?? ''
    } else if (currentKey === 'description') {
      // YAML 折行续写：缩进行的剩余文本并入 description
      description += ' ' + line.trim()
    }
  }
  return { name, description: description.trim(), type, body }
}

function extractDate(text: string): string {
  return text.match(/20\d{2}-\d{2}-\d{2}/)?.[0] ?? ''
}

function firstSentence(text: string): string {
  const cut = text.replace(/\s+/g, ' ').trim()
  const m = cut.match(/^[^。；;]+[。；;]?/)
  const sentence = (m?.[0] ?? cut).trim()
  return sentence.length > 90 ? sentence.slice(0, 90) + '…' : sentence
}

function excerptOf(body: string): string {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('**') && !l.startsWith('[') && !l.startsWith('---'))
  const text = lines.slice(0, 2).join(' ')
  return text.length > 200 ? text.slice(0, 200) + '…' : text
}

/** 扫描宿主记忆目录：MEMORY.md 是索引跳过，其余 .md 逐条解析分类 */
export function harvestHostMemory(fromDir: string): HarvestReport {
  const entries: HarvestedMemory[] = []
  for (const file of readdirSync(fromDir)) {
    if (!file.endsWith('.md') || file === 'MEMORY.md') continue
    let parsed: ParsedMemory | null = null
    try {
      parsed = parseMemoryFile(readFileSync(path.join(fromDir, file), 'utf8'))
    } catch {
      continue
    }
    if (!parsed) continue
    entries.push({
      source: file,
      name: parsed.name || file.replace(/\.md$/, ''),
      description: parsed.description,
      type: parsed.type,
      date: extractDate(parsed.description) || extractDate(parsed.body),
      category: classify(parsed.name || file, parsed.description, parsed.type, parsed.body.slice(0, 300)),
      excerpt: excerptOf(parsed.body),
    })
  }
  entries.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name))
  const byCategory = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, entries.filter((e) => e.category === c).length]),
  ) as Record<MemoryCategory, number>
  return { fromDir, total: entries.length, entries, byCategory }
}

/** 迁移工作单：并入五节按 MEMORY.md 小节顺序；机器环境/时效两类只给处置建议 */
export function renderHarvestDraft(report: HarvestReport, project: string): string {
  const lines: string[] = []
  lines.push(`# 记忆收割工作单 · ${project}`, '')
  lines.push(`> 源：宿主私有记忆（\`${report.fromDir}\`）→ 目标：本仓库根 \`MEMORY.md\`（入库，随 git 走）。`)
  lines.push('> 用法：agent 会话逐条核对——「建议并入」条目改写为一行事实放进 MEMORY.md 对应小节（超三行详文毕业进 kb/ 或 docs/，留指针），完成后删除本工作单。', '')
  lines.push(
    `统计：${CATEGORY_ORDER.map((c) => `${MEMORY_CATEGORY_LABEL[c]} ${report.byCategory[c]}`).join(' · ')}`,
    '',
  )

  const mergeTargets: MemoryCategory[] = ['terminology', 'style', 'invocation', 'pitfall', 'preference']
  for (const cat of mergeTargets) {
    const group = report.entries.filter((e) => e.category === cat)
    if (group.length === 0) continue
    lines.push(`## 建议并入 MEMORY.md · ${MEMORY_CATEGORY_LABEL[cat]}（${group.length} 条）`, '')
    for (const e of group) {
      lines.push(`- ${e.date ? `[${e.date}] ` : ''}${firstSentence(e.description || e.name)}`)
      lines.push(`  ← 源 \`${e.source}\`${e.type ? `（type: ${e.type}）` : ''}：${e.excerpt}`)
    }
    lines.push('')
  }

  const env = report.entries.filter((e) => e.category === 'environment')
  if (env.length > 0) {
    lines.push(`## 机器环境 · 默认留在宿主记忆（${env.length} 条，团队同环境可并入 AGENTS.md 人工维护区）`, '')
    for (const e of env) lines.push(`- ${e.name}：${firstSentence(e.description || e.excerpt)} ← 源 \`${e.source}\``)
    lines.push('')
  }

  const stale = report.entries.filter((e) => e.category === 'stale')
  if (stale.length > 0) {
    lines.push(`## 疑似时效性 · 默认丢弃（${stale.length} 条，确认仍有效才并入且去掉时效表述）`, '')
    for (const e of stale) lines.push(`- ${e.name}：${firstSentence(e.description || e.excerpt)} ← 源 \`${e.source}\``)
    lines.push('')
  }
  return lines.join('\n')
}
