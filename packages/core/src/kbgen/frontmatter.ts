import { GENERATOR_ID, GENERATOR_TAG } from '../model/version.js'

export interface Frontmatter {
  tags?: string[]
  description?: string
  status?: string
  generator?: string
  version?: string
  date?: string
  curated?: boolean
  [key: string]: unknown
}

/** 朴素 YAML frontmatter 解析（只支持 `key: value` 扁平行，够 kb 文档用） */
export function parseFrontmatter(content: string): Frontmatter {
  if (!content.startsWith('---')) return {}
  const end = content.indexOf('\n---', 3)
  if (end < 0) return {}
  const block = content.slice(3, end)
  const fm: Frontmatter = {}
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/)
    if (!m) continue
    const key = m[1] ?? ''
    let value: unknown = (m[2] ?? '').trim().replace(/^['"]|['"]$/g, '')
    if (value === 'true') value = true
    else if (value === 'false') value = false
    else if (/^-?\d+(\.\d+)?$/.test(String(value))) value = Number(value)
    else if (String(value).startsWith('[')) {
      value = String(value)
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter((s) => s.length > 0)
    }
    fm[key] = value
  }
  return fm
}

export function buildFrontmatter(fields: {
  tags: string[]
  description: string
  curated?: boolean
  extra?: Record<string, string>
}): string {
  const lines = [
    '---',
    `tags: [${fields.tags.join(', ')}]`,
    `description: ${fields.description.replace(/\n/g, ' ')}`,
    'status: generated',
    `generator: ${GENERATOR_TAG}`,
    'version: v1',
    `date: ${new Date().toISOString().slice(0, 10)}`,
    `curated: ${fields.curated === true ? 'true' : 'false'}`,
  ]
  for (const [k, v] of Object.entries(fields.extra ?? {})) lines.push(`${k}: ${v}`)
  lines.push('---')
  return lines.join('\n')
}

export function isAidpGenerated(fm: Frontmatter): boolean {
  return typeof fm.generator === 'string' && fm.generator.startsWith(GENERATOR_ID + '@')
}
