import { z } from 'zod'
import type { Area } from './version.js'

const areaEnum = z.enum(['fe', 'be', 'code'])

export const Evidence = z.object({
  /** 相对项目根路径 */
  file: z.string(),
  /** 行号，如 "12-40" */
  lines: z.string().optional(),
  note: z.string().optional(),
})

export const ApiMember = z.object({
  name: z.string(),
  /** prop | method | emit | export | slot 等 */
  kind: z.string().optional(),
  signature: z.string().optional(),
  required: z.boolean().optional(),
  defaultValue: z.string().optional(),
  description: z.string().optional(),
})

export const ComponentFact = z.object({
  id: z.string(),
  name: z.string(),
  area: areaEnum,
  kind: z.string().default('ui-component'),
  description: z.string().default(''),
  sourcePaths: z.array(z.string()).default([]),
  apiSurface: z.array(ApiMember).default([]),
  usageNotes: z.array(z.string()).default([]),
  evidence: z.array(Evidence).default([]),
})

export const CommonMethodFact = z.object({
  id: z.string(),
  name: z.string(),
  signature: z.string().default(''),
  declaredIn: z.string(),
  area: areaEnum.default('code'),
  purpose: z.string().default(''),
  evidence: z.array(Evidence).default([]),
})

export const EndpointFact = z.object({
  path: z.string(),
  method: z.string().default(''),
  name: z.string().default(''),
  purpose: z.string().default(''),
  callerPath: z.string().default(''),
})

export const WiringFact = z.object({
  id: z.string(),
  /** 服务短名，如 sms / notify / master-data */
  service: z.string(),
  area: areaEnum,
  /** http | rpc | mq | db | sdk */
  protocol: z.string().default('http'),
  baseUrl: z.string().default(''),
  envKeys: z.array(z.string()).default([]),
  auth: z.string().default(''),
  notes: z.array(z.string()).default([]),
  clientPaths: z.array(z.string()).default([]),
  endpoints: z.array(EndpointFact).default([]),
  evidence: z.array(Evidence).default([]),
})

export const StandardFact = z.object({
  id: z.string(),
  /** naming | layering | error-handling | api-envelope | paging | auth | testing | style | other */
  category: z.string(),
  rule: z.string(),
  area: areaEnum.default('code'),
  evidence: z.array(Evidence).default([]),
})

export const PageFact = z.object({
  id: z.string(),
  name: z.string(),
  route: z.string().default(''),
  area: areaEnum.default('fe'),
  sourcePaths: z.array(z.string()).default([]),
  componentsUsed: z.array(z.string()).default([]),
  description: z.string().default(''),
})

/** 业务域事实的可核条目：refs 里的标识符/注解原文必须能在 evidence 行号内逐字命中（证据门禁） */
export const DomainItem = z.object({
  id: z.string(),
  name: z.string(),
  detail: z.string().default(''),
  refs: z.array(z.string()).default([]),
  evidence: z.array(Evidence).default([]),
})

export const DomainFact = z.object({
  id: z.string(),
  name: z.string(),
  area: areaEnum,
  summary: z.string().default(''),
  items: z.array(DomainItem).default([]),
  evidence: z.array(Evidence).default([]),
})

/** 流程步骤的单侧证据端点：token 必须在该 file:lines 内逐字命中（证据门禁） */
export const FlowEndpoint = z.object({
  file: z.string(),
  lines: z.string(),
  token: z.string(),
  note: z.string().optional(),
})

export const FlowStep = z.object({
  id: z.string(),
  name: z.string(),
  detail: z.string().default(''),
  /** 调用点：A 调 B 的发生位置 */
  caller: FlowEndpoint,
  /** 被调点：被调方法声明/实现位置（入口步骤可省略，如外部系统触发） */
  callee: FlowEndpoint.optional(),
  evidence: z.array(Evidence).default([]),
})

export const FlowFact = z.object({
  id: z.string(),
  name: z.string(),
  area: areaEnum,
  summary: z.string().default(''),
  steps: z.array(FlowStep).default([]),
  evidence: z.array(Evidence).default([]),
})

export const UnitOutputSchema = z.object({
  components: z.array(ComponentFact).optional(),
  commonMethods: z.array(CommonMethodFact).optional(),
  wirings: z.array(WiringFact).optional(),
  standards: z.array(StandardFact).optional(),
  pages: z.array(PageFact).optional(),
  domains: z.array(DomainFact).optional(),
  flows: z.array(FlowFact).optional(),
})

export const FactsBundleSchema = z.object({
  schemaVersion: z.literal(1),
  project: z.string(),
  generatedAt: z.string(),
  components: z.array(ComponentFact).default([]),
  commonMethods: z.array(CommonMethodFact).default([]),
  wirings: z.array(WiringFact).default([]),
  standards: z.array(StandardFact).default([]),
  pages: z.array(PageFact).default([]),
  domains: z.array(DomainFact).default([]),
  flows: z.array(FlowFact).default([]),
})

export type Evidence = z.infer<typeof Evidence>
export type ApiMember = z.infer<typeof ApiMember>
export type ComponentFact = z.infer<typeof ComponentFact>
export type CommonMethodFact = z.infer<typeof CommonMethodFact>
export type EndpointFact = z.infer<typeof EndpointFact>
export type WiringFact = z.infer<typeof WiringFact>
export type StandardFact = z.infer<typeof StandardFact>
export type PageFact = z.infer<typeof PageFact>
export type DomainItem = z.infer<typeof DomainItem>
export type DomainFact = z.infer<typeof DomainFact>
export type FlowEndpoint = z.infer<typeof FlowEndpoint>
export type FlowStep = z.infer<typeof FlowStep>
export type FlowFact = z.infer<typeof FlowFact>
export type UnitOutput = z.infer<typeof UnitOutputSchema>
export type FactsBundle = z.infer<typeof FactsBundleSchema>
export type { Area }

export function emptyBundle(project: string): FactsBundle {
  return {
    schemaVersion: 1,
    project,
    generatedAt: new Date().toISOString(),
    components: [],
    commonMethods: [],
    wirings: [],
    standards: [],
    pages: [],
    domains: [],
    flows: [],
  }
}

/** 业务域语义去重：域级首条证据文件（入口类）相同即视为同一业务域的先后版本。
 *  LLM 重跑域单元可能换 id（dom-quota-caver → dom-quota-carryover），按 id upsert 认不出替代关系，
 *  新旧两份会并存并各自落盘成两份文档；这里保条目多的（并列取后到=新产出）。 */
function dedupeDomains(list: DomainFact[]): DomainFact[] {
  const byEntry = new Map<string, DomainFact>()
  for (const d of list) {
    const key = d.evidence[0]?.file ?? `\0${d.id}`
    const prev = byEntry.get(key)
    if (!prev || d.items.length >= prev.items.length) byEntry.set(key, d)
  }
  return [...byEntry.values()]
}

/** 公共方法语义去重：declaredIn+name 相同即同一方法（重跑可能换 id，如 cm-is-equ → cm-amt-check-util-is-equ），证据多者胜，并列取后到 */
function dedupeCommonMethods(list: CommonMethodFact[]): CommonMethodFact[] {
  const byKey = new Map<string, CommonMethodFact>()
  for (const m of list) {
    const key = `${m.declaredIn}\0${m.name}`
    const prev = byKey.get(key)
    if (!prev || m.evidence.length >= prev.evidence.length) byKey.set(key, m)
  }
  return [...byKey.values()]
}

/** 接线语义去重：同一外部服务（service 同名）换 id 重跑只留一份，端点多者胜，并列取后到 */
function dedupeWirings(list: WiringFact[]): WiringFact[] {
  const byService = new Map<string, WiringFact>()
  for (const w of list) {
    const key = w.service.trim().toLowerCase()
    const prev = byService.get(key)
    if (!prev || w.endpoints.length >= prev.endpoints.length) byService.set(key, w)
  }
  return [...byService.values()]
}

/** 单元产出合并进 bundle（按 id upsert；sources 全量命中的既有事实会被移除；换 id 的同名域/方法按入口类、声明位+方法名语义去重） */
export function mergeUnitOutput(bundle: FactsBundle, output: UnitOutput, deletedSources: string[] = []): FactsBundle {
  const deleted = new Set(deletedSources)
  const prune = <T extends { id: string }>(list: T[]): T[] =>
    list.filter((item) => {
      const sources = collectSources(item as unknown as Parameters<typeof collectSources>[0])
      if (sources.length === 0) return true
      return !sources.every((s) => deleted.has(s))
    })
  const upsert = <T extends { id: string }>(list: T[], incoming: T[] | undefined): T[] => {
    if (!incoming || incoming.length === 0) return list
    const byId = new Map(list.map((item) => [item.id, item]))
    for (const item of incoming) byId.set(item.id, item)
    return [...byId.values()]
  }
  return {
    ...bundle,
    generatedAt: new Date().toISOString(),
    components: prune(upsert(bundle.components, output.components)),
    commonMethods: prune(dedupeCommonMethods(upsert(bundle.commonMethods, output.commonMethods))),
    wirings: prune(dedupeWirings(upsert(bundle.wirings, output.wirings))),
    standards: prune(upsert(bundle.standards, output.standards)),
    pages: prune(upsert(bundle.pages, output.pages)),
    domains: prune(dedupeDomains(upsert(bundle.domains, output.domains))),
    flows: prune(upsert(bundle.flows, output.flows)),
  }
}

/** 事实条目引用的源文件（用于删除判定与 kb 指纹） */
export function collectSources(
  fact:
    | {
        sourcePaths?: string[]
        clientPaths?: string[]
        declaredIn?: string
        evidence?: Evidence[]
        items?: { evidence?: Evidence[] }[]
        steps?: { caller: { file: string }; callee?: { file: string }; evidence?: Evidence[] }[]
      }
    | ComponentFact
    | CommonMethodFact
    | WiringFact
    | StandardFact
    | PageFact
    | DomainFact
    | FlowFact,
): string[] {
  const out = new Set<string>()
  const f = fact as {
    sourcePaths?: string[]
    clientPaths?: string[]
    declaredIn?: string
    evidence?: Evidence[]
    items?: { evidence?: Evidence[] }[]
    steps?: { caller: { file: string }; callee?: { file: string }; evidence?: Evidence[] }[]
  }
  for (const p of f.sourcePaths ?? []) out.add(p)
  for (const p of f.clientPaths ?? []) out.add(p)
  if (f.declaredIn) out.add(f.declaredIn)
  for (const e of f.evidence ?? []) if (e.file) out.add(e.file)
  for (const item of f.items ?? []) for (const e of item.evidence ?? []) if (e.file) out.add(e.file)
  for (const step of f.steps ?? []) {
    if (step.caller.file) out.add(step.caller.file)
    if (step.callee?.file) out.add(step.callee.file)
    for (const e of step.evidence ?? []) if (e.file) out.add(e.file)
  }
  return [...out]
}

export const UNIT_OUTPUT_EXAMPLE: Record<string, unknown> = {
  components: [
    {
      id: 'comp-user-table',
      name: 'UserTable',
      area: 'fe',
      kind: 'ui-component',
      description: '用户清单表格，标准列表页装配件之一',
      sourcePaths: ['fe/src/components/UserTable.vue'],
      apiSurface: [
        { name: 'rows', kind: 'prop', type: 'UserRow[]', required: true, description: '数据行' },
        { name: 'freeze', kind: 'emit', signature: "(id: string) => void" },
      ],
      usageNotes: ['装配公式：SearchBar + UserTable + 分页'],
      evidence: [{ file: 'fe/src/components/UserTable.vue', lines: '5-30', note: 'defineProps/defineEmits' }],
    },
  ],
  commonMethods: [
    {
      id: 'cm-format-money',
      name: 'formatMoney',
      signature: 'function formatMoney(cents: number): string',
      declaredIn: 'fe/src/common/format.ts',
      area: 'fe',
      purpose: '分转元并千分位，全站金额展示唯一入口',
      evidence: [{ file: 'fe/src/common/format.ts', lines: '3-6' }],
    },
  ],
  wirings: [
    {
      id: 'wiring-sms',
      service: 'sms',
      area: 'be',
      protocol: 'http',
      baseUrl: 'SMS_BASE_URL',
      envKeys: ['SMS_BASE_URL', 'SMS_APP_KEY', 'SMS_APP_SECRET'],
      auth: 'HMAC-SHA256(x-signature, appKey+timestamp)，x-timestamp 秒级',
      clientPaths: ['internal/client/sms.go'],
      endpoints: [
        { path: '/api/v2/sms/send', method: 'POST', name: '发送短信', callerPath: 'internal/client/sms.go' },
      ],
      evidence: [{ file: 'internal/client/sms.go', lines: '15-40', note: '签名构造' }],
    },
  ],
  standards: [
    {
      id: 'std-envelope',
      category: 'api-envelope',
      rule: '所有 HTTP 接口必须返回统一信封 { code, message, data }',
      area: 'be',
      evidence: [{ file: 'internal/common/response.go', lines: '8-14' }],
    },
  ],
  pages: [
    {
      id: 'page-user-list',
      name: 'UserListPage',
      route: '/users',
      area: 'fe',
      sourcePaths: ['fe/src/pages/UserListPage.vue'],
      componentsUsed: ['SearchBar', 'UserTable'],
      description: '用户列表页：搜索 + 表格 + 分页',
    },
  ],
  domains: [
    {
      id: 'dom-order',
      name: '订单域',
      area: 'be',
      summary: '订单创建/审核/作废的入口面与状态机（只收代码可证事实）',
      items: [
        {
          id: 'dom-order-create-entry',
          name: '订单创建入口',
          detail: 'POST /order/create，@ApiOperation("创建订单")',
          refs: ['/order/create', '创建订单'],
          evidence: [{ file: 'internal/handler/order.go', lines: '20-40' }],
        },
      ],
      evidence: [{ file: 'internal/handler/order.go', lines: '1-60' }],
    },
  ],
  flows: [
    {
      id: 'flow-order-approval',
      name: '订单审核链路',
      area: 'be',
      summary: '订单从提交到终审入账的调用链（每步调用关系双侧可核）',
      steps: [
        {
          id: 'flow-order-approval-submit',
          name: '提交送审',
          detail: '控制器调用审核服务',
          caller: { file: 'internal/handler/order.go', lines: '48-52', token: 'orderService.submitAudit' },
          callee: { file: 'internal/service/order_audit.go', lines: '30-34', token: 'func (s *OrderAuditService) SubmitAudit' },
        },
      ],
      evidence: [{ file: 'internal/service/order_audit.go', lines: '30-80' }],
    },
  ],
}
