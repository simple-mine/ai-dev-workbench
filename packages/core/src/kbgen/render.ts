import {
  collectSources,
  type ApiMember,
  type ComponentFact,
  type CommonMethodFact,
  type DomainFact,
  type FactsBundle,
  type FlowEndpoint,
  type FlowFact,
  type StandardFact,
  type WiringFact,
} from '../model/facts.js'
import type { Area } from '../model/version.js'
import { GENERATOR_TAG } from '../model/version.js'
import type { ProbeReport } from '../probe/report.js'
import { buildFrontmatter } from './frontmatter.js'

export type KbKind = 'kb-root' | 'standards' | 'area-readme' | 'common' | 'component' | 'wiring' | 'domain' | 'flow' | 'agents'

const AREA_LABEL: Record<Area, string> = { fe: '前端', be: '后端', code: '代码' }

export function sanitizeFileName(name: string, fallback: string): string {
  const clean = (s: string): string =>
    s
      .replace(/[\s_]+/g, '-')
      .replace(/[^\w.\-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
  const cleaned = clean(name)
  if (cleaned.length > 0) return cleaned
  // 中文等不可作文件名的名称回退到稳定 id；两者皆空时给兜底
  return clean(fallback) || 'doc'
}

/** entryId → 计划落盘路径（planKbEntries 产物）。README/AGENTS 链接一律取自此映射，与实际写盘路径同源，禁止另行重算文件名 */
export type KbPathMap = Map<string, string>

/** 计划路径 kb/<area>/a/b.md → 区级 README 里的相对链接 a/b.md */
function linkInArea(relPath: string): string {
  return relPath.replace(/^kb\/[^/]+\//, '')
}

export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .replace(/[^\w\-]/g, '')
    .toLowerCase()
}

function evidenceLines(files: { file: string; lines?: string; note?: string }[], limit = 30): string[] {
  return files.slice(0, limit).map((e) => `- ${e.file}${e.lines ? `:${e.lines}` : ''}${e.note ? ` —— ${e.note}` : ''}`)
}

/** kb/README.md —— 总账与导航 */
export function renderKbRoot(project: string, bundle: FactsBundle, probe: ProbeReport | null, paths?: KbPathMap): string {
  const areas = presentAreas(bundle, probe)
  const lines: string[] = []
  lines.push(
    buildFrontmatter({
      tags: ['kb', 'index'],
      description: `${project} 知识库总账：画像、导航与使用规则`,
    }),
    '',
  )
  lines.push(`# 知识库 · ${project}`, '')
  lines.push('> 由 aidp 自动生成与维护。人工润色后把 frontmatter 的 `curated` 改为 `true`，生成器将不再覆盖本文。')
  lines.push('> 文档与代码冲突时以代码为准，并回改对应文档。证据行号仅为溯源。', '')
  lines.push('## 项目画像', '')
  if (probe) {
    lines.push(`- 区域：${probe.areas.join(' + ')}`)
    lines.push(`- 语言构成：${probe.languages.slice(0, 6).map((l) => `${l.lang} ${l.files}件/${Math.round(l.share * 100)}%`).join(' · ') || '未识别'}`)
    lines.push(`- 包清单：${probe.manifests.map((m) => `${m.ecosystem}(${m.file})`).join('、') || '无'}`)
    lines.push(`- 环境变量键：${probe.envKeys.length} 个（详见各接线文档）`)
  } else {
    lines.push('- （探测报告缺失）')
  }
  lines.push('')
  lines.push('## 使用规则（AI 开发必读）', '')
  lines.push('1. 动手前先按下方导航定位知识入口，禁止跳过 kb 按通用风格写码')
  lines.push('2. 公共方法先查 `kb/<区域>/tech/common.md`，能复用绝不新造')
  lines.push('3. 涉及外部服务的修改，先读对应 `kb/<区域>/tech/apis/<服务>/README.md`，不要翻外部平台源码')
  lines.push('4. 经验教训（避坑规则）查 `kb/<区域>/tech/lessons.md`（人工/回写维护）')
  lines.push('5. 新增组件/公共方法/接线 → 对应 kb 条目登记 + 追加 kb/.changelog.md（或运行 aidp writeback）')
  lines.push('6. 知识库模式为 LLM Wiki（sage-wiki MCP）：检索优先 `wiki_search`/`wiki_read`，回写 kb 后运行 `aidp wiki-sync` 同步 sage-wiki', '')
  lines.push('## 目录导航', '')
  lines.push('| 区域 | 知识 | 入口 |')
  lines.push('|---|---|---|')
  for (const area of areas) {
    const comps = bundle.components.filter((c) => c.area === area)
    const commons = bundle.commonMethods.filter((c) => c.area === area)
    const wirings = bundle.wirings.filter((w) => w.area === area)
    const pages = bundle.pages.filter((p) => p.area === area)
    const domains = bundle.domains.filter((d) => d.area === area)
    const flows = bundle.flows.filter((f) => f.area === area)
    const bizCells: string[] = []
    if (domains.length > 0) bizCells.push(`业务域 ${domains.length} 个`)
    if (flows.length > 0) bizCells.push(`流程 ${flows.length} 条`)
    const techCells: string[] = []
    if (comps.length > 0) techCells.push(`组件 ${comps.length} 件`)
    if (pages.length > 0) techCells.push(`页面 ${pages.length} 个`)
    if (commons.length > 0) techCells.push(`公共方法 ${commons.length} 个`)
    if (wirings.length > 0) techCells.push(`接线 ${wirings.length} 项`)
    const bizEntries: string[] = []
    if (domains.length > 0)
      bizEntries.push(
        domains.map((d) => paths?.get(`domain-${d.id}`) ?? `kb/${area}/biz/domains/${sanitizeFileName(d.id, 'dom')}.md`).join(' · '),
      )
    if (flows.length > 0)
      bizEntries.push(
        flows.map((f) => paths?.get(`flow-${f.id}`) ?? `kb/${area}/biz/flows/${sanitizeFileName(f.id, 'flow')}.md`).join(' · '),
      )
    const techEntries: string[] = []
    if (commons.length > 0) techEntries.push(`kb/${area}/tech/common.md`)
    if (wirings.length > 0)
      techEntries.push(
        wirings
          .map((w) => (paths?.get(`wiring-${w.id}`) ?? `kb/${area}/tech/apis/${kebab(w.service) || w.id}/README.md`).replace(/\/README\.md$/, '/'))
          .join(' · '),
      )
    const label = `${area}（${AREA_LABEL[area]}）`
    if (bizCells.length > 0) lines.push(`| ${label} · 业务 | ${bizCells.join('·')} | ${bizEntries.join(' · ') || '—'} |`)
    if (techCells.length > 0) lines.push(`| ${label} · 技术 | ${techCells.join('·')} | ${techEntries.join(' · ') || '—'} |`)
  }
  if (bundle.standards.length > 0) lines.push(`| 全局 | 编码规范 ${bundle.standards.length} 条 | kb/standards.md |`)
  lines.push('')
  return lines.join('\n')
}

export function presentAreas(bundle: FactsBundle, probe: ProbeReport | null): Area[] {
  const set = new Set<Area>()
  for (const c of bundle.components) set.add(c.area)
  for (const m of bundle.commonMethods) set.add(m.area)
  for (const w of bundle.wirings) set.add(w.area)
  for (const p of bundle.pages) set.add(p.area)
  for (const s of bundle.standards) set.add(s.area)
  for (const d of bundle.domains) set.add(d.area)
  if (set.size === 0 && probe) for (const a of probe.areas) set.add(a)
  if (set.size === 0) set.add('code')
  return (['fe', 'be', 'code'] as Area[]).filter((a) => set.has(a))
}

/** kb/standards.md —— 编码规范推断 */
export function renderStandards(bundle: FactsBundle): string {
  const lines: string[] = []
  lines.push(
    buildFrontmatter({ tags: ['kb', 'standards'], description: `${bundle.project} 编码规范（从代码与配置证据归纳）` }),
    '',
  )
  lines.push('# 编码规范', '')
  lines.push('> 自动归纳版：每条规则附代码证据；采纳前请人工确认，确认后可将本文 curated 置 true。', '')
  const byCategory = new Map<string, StandardFact[]>()
  for (const s of bundle.standards) {
    const list = byCategory.get(s.category) ?? []
    list.push(s)
    byCategory.set(s.category, list)
  }
  for (const [category, rules] of [...byCategory.entries()].sort()) {
    lines.push(`## ${category}`, '')
    for (const r of rules) {
      lines.push(`- ${r.rule}（${r.area}）`)
      for (const e of r.evidence.slice(0, 3)) lines.push(`  - 证据：${e.file}${e.lines ? `:${e.lines}` : ''}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

/** kb/<area>/README.md —— 区域总账（业务域 + 业务流程 + 组件清单 + 页面装配公式 + 公共方法索引） */
export function renderAreaReadme(area: Area, bundle: FactsBundle, paths?: KbPathMap): string {
  const label = AREA_LABEL[area]
  const comps = bundle.components.filter((c) => c.area === area).sort((a, b) => a.name.localeCompare(b.name))
  const pages = bundle.pages.filter((p) => p.area === area)
  const commons = bundle.commonMethods.filter((c) => c.area === area)
  const domains = bundle.domains.filter((d) => d.area === area)
  const flows = bundle.flows.filter((f) => f.area === area)
  const lines: string[] = []
  lines.push(
    buildFrontmatter({ tags: ['kb', 'area-readme'], description: `${label}区总账：业务域 ${domains.length} 个·流程 ${flows.length} 条·组件 ${comps.length} 件·页面 ${pages.length} 个·公共方法 ${commons.length} 个` }),
    '',
  )
  lines.push(`# ${label}区总账`, '')
  lines.push('> 区内按知识性质分：`biz/`（业务：业务域/流程）与 `tech/`（技术：组件/接线/公共方法/经验教训）。', '')
  if (domains.length > 0) {
    lines.push('## 业务（biz/）', '')
    lines.push('### 业务域', '')
    lines.push('| 业务域 | 概述 | 文档 |')
    lines.push('|---|---|---|')
    for (const d of domains) {
      const link = paths?.get(`domain-${d.id}`) ?? `biz/domains/${sanitizeFileName(d.id, 'dom')}.md`
      lines.push(`| ${d.name} | ${d.summary || '—'} | ${linkInArea(link)} |`)
    }
    lines.push('')
  }
  if (flows.length > 0) {
    lines.push('### 业务流程', '')
    lines.push('| 流程 | 概述 | 文档 |')
    lines.push('|---|---|---|')
    for (const f of flows) {
      const link = paths?.get(`flow-${f.id}`) ?? `biz/flows/${sanitizeFileName(f.id, 'flow')}.md`
      lines.push(`| ${f.name} | ${f.summary || '—'} | ${linkInArea(link)} |`)
    }
    lines.push('')
  }
  if (comps.length + pages.length + commons.length > 0) lines.push('## 技术（tech/）', '')
  if (comps.length > 0) {
    lines.push('### 组件清单', '')
    lines.push('| 组件 | 职责 | 文档 |')
    lines.push('|---|---|---|')
    for (const c of comps) {
      const link = paths?.get(`component-${c.id}`) ?? `tech/components/${sanitizeFileName(c.name, c.id)}.md`
      lines.push(`| ${c.name} | ${c.description || '—'} | ${linkInArea(link)} |`)
    }
    lines.push('')
  }
  if (pages.length > 0) {
    lines.push('## 页面与装配公式', '')
    for (const p of pages) {
      const formula = p.componentsUsed.length > 0 ? ` = ${p.componentsUsed.join(' + ')}` : ''
      lines.push(`- **${p.name}**${p.route ? `（${p.route}）` : ''}${formula}${p.description ? ` —— ${p.description}` : ''}`)
    }
    lines.push('')
  }
  if (commons.length > 0) {
    lines.push('## 公共方法（速查，详见 common.md）', '')
    lines.push('| 方法 | 用途 |')
    lines.push('|---|---|')
    for (const m of commons.slice(0, 40)) lines.push(`| ${m.name} | ${m.purpose || '—'} |`)
    lines.push('')
  }
  return lines.join('\n')
}

/** kb/<area>/tech/common.md —— 公共方法清单 */
export function renderCommon(area: Area, methods: CommonMethodFact[]): string {
  const label = AREA_LABEL[area]
  const lines: string[] = []
  lines.push(
    buildFrontmatter({ tags: ['kb', 'common'], description: `${label}区公共方法清单（${methods.length} 个）：先查这里再新造` }),
    '',
  )
  lines.push(`# ${label}区公共方法`, '')
  lines.push('> 新代码必须优先复用下表方法；确实需要新方法时，开发完成后回写登记本文。', '')
  const byDeclared = new Map<string, CommonMethodFact[]>()
  for (const m of methods) {
    const list = byDeclared.get(m.declaredIn) ?? []
    list.push(m)
    byDeclared.set(m.declaredIn, list)
  }
  for (const [declaredIn, list] of [...byDeclared.entries()].sort()) {
    lines.push(`## ${declaredIn}`, '')
    lines.push('| 方法 | 签名 | 用途 | 证据 |')
    lines.push('|---|---|---|---|')
    for (const m of list) {
      const ev = m.evidence[0]
      lines.push(`| ${m.name} | \`${m.signature || '—'}\` | ${m.purpose || '—'} | ${ev ? `${ev.file}${ev.lines ? `:${ev.lines}` : ''}` : '—'} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function apiSurfaceTable(surface: ApiMember[]): string[] {
  if (surface.length === 0) return ['（未提取到 API 面，待人工补充）']
  const rows = ['| 名称 | 类别 | 签名/类型 | 必填 | 默认 | 说明 |', '|---|---|---|---|---|---|']
  for (const m of surface) {
    rows.push(
      `| ${m.name} | ${m.kind ?? '—'} | \`${m.signature ?? '—'}\` | ${m.required ? '是' : '否'} | ${m.defaultValue ?? '—'} | ${m.description ?? '—'} |`,
    )
  }
  return rows
}

/** kb/<area>/tech/components/<Name>.md —— 组件文档 */
export function renderComponent(fact: ComponentFact): string {
  const lines: string[] = []
  lines.push(
    buildFrontmatter({
      tags: ['kb', 'component'],
      description: `${fact.name} —— ${fact.description || fact.kind}`,
      extra: { 'component-id': fact.id },
    }),
    '',
  )
  lines.push(`# ${fact.name}（${fact.kind}）`, '')
  lines.push(`- 区域：${fact.area}`)
  lines.push(fact.sourcePaths.length > 0 ? `- 源码：${fact.sourcePaths.join('、')}` : '- 源码：—', '')
  lines.push('## 职责', '', fact.description || '（待补充）', '')
  lines.push('## API 面', '', ...apiSurfaceTable(fact.apiSurface), '')
  if (fact.usageNotes.length > 0) {
    lines.push('## 使用要点', '')
    for (const n of fact.usageNotes) lines.push(`- ${n}`)
    lines.push('')
  }
  if (fact.evidence.length > 0) {
    lines.push('## 证据', '', ...evidenceLines(fact.evidence), '')
  }
  return lines.join('\n')
}

/** kb/<area>/tech/apis/<service>/README.md —— 接线契约 */
export function renderWiring(fact: WiringFact): string {
  const lines: string[] = []
  lines.push(
    buildFrontmatter({
      tags: ['kb', 'wiring'],
      description: `${fact.service} 接线契约：${fact.protocol} · ${fact.endpoints.length} 个端点`,
      extra: { 'wiring-id': fact.id },
    }),
    '',
  )
  lines.push(`# 接线契约：${fact.service}`, '')
  lines.push('> 修改或调用该服务相关功能时直接读本文，不需要也不应去外部平台翻源码。差异在本文显式登记。', '')
  lines.push('## 通用约定', '')
  lines.push(`- 协议：${fact.protocol}`)
  lines.push(`- baseUrl：${fact.baseUrl || '—'}${fact.baseUrl && /^[A-Z][A-Z0-9_]+$/.test(fact.baseUrl) ? '（环境变量）' : ''}`)
  if (fact.auth) lines.push(`- 鉴权/签名：${fact.auth}`)
  if (fact.envKeys.length > 0) lines.push(`- 环境变量：${fact.envKeys.join('、')}`)
  if (fact.clientPaths.length > 0) lines.push(`- 客户端代码：${fact.clientPaths.join('、')}`)
  lines.push('')
  if (fact.endpoints.length > 0) {
    lines.push('## 接口全表', '')
    lines.push('| 方法 | 路径 | 名称 | 用途 | 调用点 |')
    lines.push('|---|---|---|---|---|')
    for (const e of fact.endpoints) {
      lines.push(`| ${e.method || '—'} | ${e.path} | ${e.name || '—'} | ${e.purpose || '—'} | ${e.callerPath || '—'} |`)
    }
    lines.push('')
  }
  if (fact.notes.length > 0) {
    lines.push('## 注意事项', '')
    for (const n of fact.notes) lines.push(`- ${n}`)
    lines.push('')
  }
  if (fact.evidence.length > 0) {
    lines.push('## 证据', '', ...evidenceLines(fact.evidence), '')
  }
  return lines.join('\n')
}

/** kb/<area>/biz/domains/<Name>.md —— 业务域事实（全部条目过证据门禁：refs 在证据行号内逐字命中） */
export function renderDomain(fact: DomainFact): string {
  const label = AREA_LABEL[fact.area]
  const lines: string[] = []
  lines.push(
    buildFrontmatter({
      tags: ['kb', 'domain'],
      description: `${fact.name} —— ${fact.summary || '业务域事实'}`,
      extra: { 'domain-id': fact.id },
    }),
    '',
  )
  lines.push(`# 业务域：${fact.name}（${label}）`, '')
  if (fact.summary) {
    lines.push(fact.summary, '')
  }
  lines.push('> 本文档全部条目经过证据门禁：refs 标识符在所引 file:lines 内逐字可命中；只记代码可证事实，不含推断。', '')
  lines.push('## 事实清单', '')
  lines.push('| 事实 | 标识符（代码内可检索） | 说明 | 证据 |')
  lines.push('|---|---|---|---|')
  for (const item of fact.items) {
    const ev = item.evidence.map((e) => `${e.file}${e.lines ? `:${e.lines}` : ''}`).join('；')
    const refs = item.refs.map((r) => `\`${r}\``).join('、')
    lines.push(`| ${item.name} | ${refs || '—'} | ${item.detail || '—'} | ${ev || '—'} |`)
  }
  lines.push('')
  if (fact.evidence.length > 0) {
    lines.push('## 域级证据', '', ...evidenceLines(fact.evidence), '')
  }
  return lines.join('\n')
}

function flowCite(e: FlowEndpoint): string {
  return `\`${e.token}\` @ ${e.file}${e.lines ? `:${e.lines}` : ''}`
}

/** kb/<area>/biz/flows/<flow-id>.md —— 业务流程链路（调用关系双侧 token 机器可核） */
export function renderFlow(fact: FlowFact): string {
  const label = AREA_LABEL[fact.area]
  const lines: string[] = []
  lines.push(
    buildFrontmatter({
      tags: ['kb', 'flow'],
      description: `${fact.name} —— ${fact.summary || '业务流程链路'}`,
      extra: { 'flow-id': fact.id },
    }),
    '',
  )
  lines.push(`# 业务流程：${fact.name}（${label}）`, '')
  if (fact.summary) {
    lines.push(fact.summary, '')
  }
  lines.push(
    '> 流程步骤的调用关系机器可核：调用点/被调点的 token 在所引 file:lines 内逐字命中（merge 时门禁校验）；只记代码可证事实，不含推断。',
    '',
  )
  lines.push('## 步骤链', '')
  lines.push('| # | 步骤 | 说明 | 调用点 | 被调点 |')
  lines.push('|---|---|---|---|---|')
  fact.steps.forEach((s, i) => {
    lines.push(`| ${i + 1} | ${s.name} | ${s.detail || '—'} | ${flowCite(s.caller)} | ${s.callee ? flowCite(s.callee) : '—'} |`)
  })
  lines.push('')
  const extraEv = fact.steps.flatMap((s) => s.evidence)
  const all = [...fact.evidence, ...extraEv]
  if (all.length > 0) {
    lines.push('## 证据', '', ...evidenceLines(all.slice(0, 30)), '')
  }
  return lines.join('\n')
}

/** 人工维护区标记：标记之间的内容 aidp 再生成时原样保留 */
export const AGENTS_MANUAL_BEGIN = '<!-- aidp:manual-start -->'
export const AGENTS_MANUAL_END = '<!-- aidp:manual-end -->'
export const AGENTS_GENERATED_MARK = 'generator: aidp'

export interface AgentsRenderOptions {
  gates?: { items: { label: string; commands: string[] }[]; migrationTool?: string }
  /** 人工维护区内容（不含标记行）；缺省给占位说明 */
  manualBlock?: string
  /** 工作区模式：业务文档统一在工作区仓库 docs/（相对本仓库路径，如 ../docs）；缺省=本仓库自管 */
  docsRoot?: string
}

function gateLines(opts: AgentsRenderOptions): string[] {
  const items = opts.gates?.items ?? []
  if (items.length === 0) {
    return ['- （未识别构建/测试体系——请人工补充，如 `mvn clean verify` / `npm run build && npm run test`）']
  }
  return items.flatMap((g) => [`- **${g.label}**`, ...g.commands.map((c) => `  - \`${c}\``)])
}

/** AGENTS.md（项目根，仅当不存在时生成完整版；完整治理结构） */
export function renderAgentsMd(
  project: string,
  bundle: FactsBundle,
  probe: ProbeReport | null,
  opts: AgentsRenderOptions = {},
  paths?: KbPathMap,
): string {
  const lines: string[] = []
  lines.push(`<!-- ${AGENTS_GENERATED_MARK} @ ${GENERATOR_TAG} -->`)
  lines.push(`# AGENTS.md · ${project}`, '')
  lines.push('> AI 开发总入口，由 aidp 生成骨架并维护「托管内容」；「人工维护区」（文末）归人工，再生成时原样保留。', '')

  if (probe) {
    lines.push('## 项目身份', '')
    lines.push(`- 区域构成：${probe.areas.join(' + ')}`)
    const named = probe.manifests.filter((m) => m.name).map((m) => `${m.ecosystem}:${m.name}`)
    if (named.length > 0) lines.push(`- 构件名：${[...new Set(named)].join('、')}`)
    if (probe.git.isRepo && probe.git.branch) lines.push(`- 主干分支：${probe.git.branch}`)
    lines.push('')
  }

  lines.push('## 规范优先级链（冲突时靠前者优先）', '')
  lines.push('1. `kb/standards.md`（项目实证归纳的编码规范）')
  lines.push('2. 本 `AGENTS.md`')
  lines.push('3. `kb/**` 其余知识条目')
  lines.push('4. 代码现状')
  lines.push('')
  lines.push('> 文档与代码冲突时：**以代码为准**，并回改对应 kb 条目 + 追加 `kb/.changelog.md`，禁止让漂移过夜。', '')

  lines.push('## kb 路由（先读知识库再动手）', '')
  lines.push('1. 开发前先读 `kb/README.md` 定位知识入口，禁止跳过 kb 按通用风格写码；区内知识按性质分区：业务知识在 `kb/<区域>/biz/`，技术知识在 `kb/<区域>/tech/`')
  lines.push('2. 公共方法先查 `kb/<区域>/tech/common.md` —— 能复用绝不新造')
  lines.push('3. 避坑规则查 `kb/<区域>/tech/lessons.md`（缺陷修复沉淀的经验教训）')
  if (bundle.standards.length > 0) lines.push('4. 分层、命名、信封、分页等以 `kb/standards.md` 为准')
  const wirings = bundle.wirings
  if (wirings.length > 0) {
    lines.push('5. 外部服务接线（改到谁先读谁，禁止翻外部平台源码）：')
    for (const w of wirings) {
      const rel = paths?.get(`wiring-${w.id}`) ?? `kb/${w.area}/tech/apis/${kebab(w.service) || w.id}/README.md`
      lines.push(`   - ${w.service} → ${rel}`)
    }
  }
  lines.push('')
  lines.push('## LLM Wiki 模式（sage-wiki 知识库）', '')
  lines.push('仓库 `kb/` 是知识权威源（随代码同 commit 维护），sage-wiki 通过 MCP 提供检索、问答与知识沉淀（工具前缀 `mcp__sage-wiki__`）：')
  lines.push('- 读：先 `wiki_search` / `wiki_read` 定位知识；跨条目综合用 `wiki_query` / `wiki_graph_query`；MCP 不可用时退回本地 `kb/`，禁止另建外部知识目录')
  lines.push('- 写：按回写协议更新 `kb/` 后运行 `aidp wiki-sync` 同步（`analyze --merge` / `refresh` / `writeback --merge` 在配置 `SAGE_WIKI_URL`（可选 `SAGE_WIKI_TOKEN`）时自动同步）；会话经验用 `wiki_capture` / `wiki_learn` 并同步记 `MEMORY.md`')
  lines.push('')

  lines.push('## 交付门禁（提交前必须全绿，按项目实情自动探测）', '')
  lines.push(...gateLines(opts))
  lines.push('')

  const docs = opts.docsRoot ?? 'docs'
  if (opts.docsRoot) {
    lines.push('## 文档体系（工作区共享：req/bug 分区 + 活跃面板）', '')
    lines.push('> 本仓库在多仓库工作区内：业务文档统一放工作区仓库 `' + docs + '/`（前后端共用一份，随工作区 git 提交）；本仓库只维护 kb/。', '')
  } else {
    lines.push('## 文档体系（项目自管：req/bug 分区 + 活跃面板）', '')
  }
  lines.push('```')
  lines.push(docs + '/')
  lines.push('├── README.md            活跃面板：需求全量登记 + 缺陷仅活跃态（open/blocked）在列')
  lines.push('├── onboarding.md        新人业务速览（AI 归纳自 kb+docs，细节以各原文为准）')
  lines.push('├── req/                 需求主题 <日期>-<主题>/：requirement.md 任务书 / design.md 当前设计 / impl-plan.md / test-report.md / assets/')
  lines.push('├── bug/                 缺陷主题按月分桶 <YYYY-MM>/<DD>-<主题>/：bug.md 现象/根因/方案 / fix-report.md')
  lines.push('├── design/              跨主题共享设计资产')
  lines.push('└── process/decisions.md append-only 决策日志：[日期][主题] 决策 → 理由（含被否方案）')
  lines.push('```')
  lines.push('- 登记铁律：`req/` 新建目录必须在 `' + docs + '/README.md` 登记一行（全量在列）；`bug/` 目录仅活跃态（open/blocked）在列，置 done 的同一笔提交移出登记行——历史靠目录树 + git，删行信息零丢失')
  lines.push('- 缺陷归属：bug.md 头部记 `belongs-to: req/<目录名>`（无明确归属留空；跨需求只写主归属）')
  lines.push('- done 门禁（经验教训转正）：置 done 前必答「根因是否模式级」——是（并发/契约/状态同步/落库时序等会复发）→ 提炼进 `kb/<区域>/tech/lessons.md`（业务知识级则增补对应 domain 条目），bug.md 记一行「教训已回写：<kb 路径>」再销账；否（一次性失误）→ 直接移出登记表')
  lines.push('- 设计只留当前有效版：修正 = 原地重写主题目录内 `design.md` 并删除被取代旧版（历史在 git，不保留误导源）')
  lines.push(opts.docsRoot
    ? '- 跨端需求只落一个目录（前后端拆解写在同一目录内分节）；文档变更在**工作区仓库**单独 commit'
    : '- 需求与设计内容归本项目自管，不依赖任何外部平台', '')

  lines.push('## 开发流程（设计先行）', '')
  lines.push('1. 需求先落文档：`' + docs + '/req/<日期-主题>/requirement.md`（目标/背景/验收条款）；缺陷修复落 `' + docs + '/bug/<YYYY-MM>/<DD>-<主题>/bug.md`（现象/根因/方案，头部记 belongs-to 归属需求）')
  lines.push('2. 方案：涉及结构/接口/数据模型变更的，先写或改主题目录内 `design.md`，**人审通过再动码**')
  lines.push('3. 开发：按 kb 路由复用公共方法与组件，按 `kb/standards.md` 落码')
  lines.push('4. 自测：需求验收条款逐条落测试桩（可执行测试用例，**与代码同一个 commit**），跑测试桩 + 交付门禁全绿并留存输出证据；未自测禁止提交')
  lines.push('5. 回写：更新受影响 kb 条目与设计文档，有决策追加 `decisions.md` → **与代码同一个 commit**（门禁校验）')
  lines.push(
    opts.docsRoot
      ? '6. 临时产物：排查/自测的临时脚本、日志、截图、测试数据统一放工作区根 `.tmp/<票号或主题>/`（不入库，`.gitignore` 已排除）；任务闭环或归档后清除，只保留最新可复用工具'
      : '6. 临时产物：排查/自测的临时脚本、日志、截图、测试数据统一放项目根 `.tmp/<票号或主题>/`（不入库，`.gitignore` 已排除）；任务闭环或归档后清除，只保留最新可复用工具',
  )
  lines.push('')

  lines.push('## Git 协议', '')
  lines.push('- commit：`type(scope): subject`，type ∈ feat | fix | refactor | style | docs | chore | test，scope 用业务域')
  lines.push('- 分支：主干（main/master）禁直改；功能 `feat/<域>-<主题>`、修复 `fix/<问题>`，**先建分支再动码**（多 agent/多人并行防踩踏）')
  lines.push('- 合并：门禁全绿后 `git merge --no-ff` 回主干，冲突自行解决，合并后删功能分支；共享文件合并前先 pull')
  lines.push('- kb 变更与代码**同一个 commit** 提交（pre-commit 门禁会校验）')
  lines.push('')

  lines.push('## 回写义务（每次开发后）', '')
  lines.push('- 新增/修改组件、公共方法、接线 → 更新对应 kb 条目，并追加 `kb/.changelog.md`')
  lines.push('- 缺陷修复置 done 前过 done 门禁：模式级根因提炼进 `kb/<区域>/tech/lessons.md`（业务知识级增补对应 domain 条目），再移出 docs 登记表')
  lines.push('- 或运行 `aidp writeback`（生成定向回写工作单，agent 会话执行后合并）')
  lines.push('- 知识无关变更（纯内部实现）由 `aidp check` 自动豁免，无需回写')
  lines.push('')

  lines.push('## 记忆落点（项目记忆随仓库走）', '')
  lines.push('- 会话沉淀的项目经验（术语/风格裁决/调用方式/踩坑/协作偏好）记根目录 `MEMORY.md`（与 README.md 同级），随代码同一个 commit 提交，任何 agent 工具可读')
  lines.push('- 宿主私有记忆（如 ZCode memory）只存本机环境与纯个人偏好，**禁止作为项目知识落点**——换工具必须零损失')
  lines.push('- 记忆巩固铁律：一行一条、单条 ≤200 字；追加自由，但同主题多条及时合并为一条最新态（演进写「曾 A 后定 B」，轮次细节归 `docs/` 主题目录），done/搁置主题收敛成一行指针，被推翻口径删行（历史在 git）；`aidp check` 体检臃肿（>100 行或单条 >300 字即拦）')
  lines.push('')

  lines.push('## 代码底线', '')
  lines.push('- 注释用中文，标识符用英文')
  lines.push('- 禁止硬编码密钥/凭据/连接串：一律走环境变量（本项目已知键见文末索引）')
  lines.push('- 隔离字段（租户/年度/单位等）由服务端注入，禁止信任前端传值')
  lines.push(
    opts.gates?.migrationTool
      ? `- 数据库结构变更只走 ${opts.gates.migrationTool}，禁止手工改库`
      : '- 数据库结构变更有迁移脚本的必须走迁移工具；本项目未识别到迁移工具时新增表结构需先补齐迁移方案',
  )
  lines.push('')

  if (probe && probe.envKeys.length > 0) {
    lines.push('## 环境变量键（接线索引）', '')
    lines.push(probe.envKeys.map((k) => `- ${k}`).join('\n'), '')
  }

  lines.push('## 人工维护区', '')
  lines.push('> 标记之间的内容归人工（门禁命令补充、专项约定、踩坑记录），aidp 再生成时原样保留：', '')
  lines.push(AGENTS_MANUAL_BEGIN)
  lines.push(opts.manualBlock ?? '（人工补充区：构建/测试命令修订、项目专项约定、历史踩坑写这里）')
  lines.push(AGENTS_MANUAL_END)
  lines.push('')
  return lines.join('\n')
}

/** 从既有 AGENTS.md 提取人工维护区内容（不含标记行）；无标记返回 undefined */
export function extractAgentsManualBlock(content: string): string | undefined {
  const begin = content.indexOf(AGENTS_MANUAL_BEGIN)
  if (begin < 0) return undefined
  const end = content.indexOf(AGENTS_MANUAL_END, begin)
  if (end < 0) return undefined
  const inner = content.slice(begin + AGENTS_MANUAL_BEGIN.length, end)
  return inner.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
}

/** AGENTS-kb-append.md（已有人工 AGENTS.md 时的追加建议稿） */
export function renderAgentsAppend(project: string, bundle: FactsBundle, paths?: KbPathMap): string {
  const lines: string[] = []
  lines.push(`# AGENTS.md 追加建议（${project} 已有人工 AGENTS.md，以下段落请人工合并，aidp 不直接覆盖）`, '')
  lines.push('')
  lines.push('```markdown')
  lines.push(renderAgentsMd(project, bundle, null, {}, paths))
  lines.push('```')
  lines.push('')
  return lines.join('\n')
}
