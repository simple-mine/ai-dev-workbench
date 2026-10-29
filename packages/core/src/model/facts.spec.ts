import { describe, expect, it } from 'vitest'
import { collectSources, emptyBundle, mergeUnitOutput, type CommonMethodFact, type DomainFact, type WiringFact } from './facts.js'

describe('事实合并', () => {
  it('按 id upsert，同 id 后写覆盖前写', () => {
    let bundle = emptyBundle('p')
    bundle = mergeUnitOutput(bundle, {
      commonMethods: [
        { id: 'cm-a', name: 'a', signature: 'v1', declaredIn: 'u.ts', area: 'fe', purpose: '', evidence: [] },
      ],
    })
    bundle = mergeUnitOutput(bundle, {
      commonMethods: [
        { id: 'cm-a', name: 'a', signature: 'v2', declaredIn: 'u.ts', area: 'fe', purpose: '', evidence: [] },
        { id: 'cm-b', name: 'b', signature: '', declaredIn: 'v.ts', area: 'be', purpose: '', evidence: [] },
      ],
    })
    expect(bundle.commonMethods).toHaveLength(2)
    expect(bundle.commonMethods.find((m) => m.id === 'cm-a')?.signature).toBe('v2')
  })

  it('源文件全删的事实在合并时被移除', () => {
    let bundle = emptyBundle('p')
    bundle = mergeUnitOutput(bundle, {
      components: [
        { id: 'c-1', name: 'A', area: 'fe', kind: 'ui-component', description: '', sourcePaths: ['a.vue'], apiSurface: [], usageNotes: [], evidence: [] },
        { id: 'c-2', name: 'B', area: 'fe', kind: 'ui-component', description: '', sourcePaths: ['b.vue'], apiSurface: [], usageNotes: [], evidence: [] },
      ],
    })
    bundle = mergeUnitOutput(bundle, {}, ['a.vue'])
    expect(bundle.components.map((c) => c.id)).toEqual(['c-2'])
  })

  it('collectSources 汇聚 sourcePaths/clientPaths/declaredIn/evidence', () => {
    const sources = collectSources({
      sourcePaths: ['a.ts'],
      clientPaths: ['c.ts'],
      declaredIn: 'd.ts',
      evidence: [{ file: 'e.ts' }, { file: 'a.ts' }],
    })
    expect(new Set(sources)).toEqual(new Set(['a.ts', 'c.ts', 'd.ts', 'e.ts']))
  })
})

const domain = (id: string, entryFile: string, items: number): DomainFact => ({
  id,
  name: `域-${id}`,
  area: 'be',
  summary: '',
  items: Array.from({ length: items }, (_, i) => ({
    id: `${id}-i${i}`,
    name: `事实${i}`,
    detail: '',
    refs: ['/quota/page'],
    evidence: [{ file: entryFile, lines: '1-9' }],
  })),
  evidence: [{ file: entryFile, lines: '1-9' }],
})

const method = (id: string, name: string, evids: number): CommonMethodFact => ({
  id,
  name,
  signature: '',
  declaredIn: 'be/app/common/util.py',
  area: 'be',
  purpose: '',
  evidence: Array.from({ length: evids }, () => ({ file: 'be/app/common/util.py', lines: '1-9' })),
})

describe('换 id 的语义去重（重跑换 id 不产生新旧并存的重复事实）', () => {
  it('同一入口类换 id 重跑：条目多的新域顶掉旧的薄版本', () => {
    const b = emptyBundle('p')
    b.domains = [domain('dom-quota-caver', 'provider/QuotaCaverController.java', 5)]
    const out = mergeUnitOutput(b, { domains: [domain('dom-quota-carryover', 'provider/QuotaCaverController.java', 18)] })
    expect(out.domains.map((d) => d.id)).toEqual(['dom-quota-carryover'])
  })

  it('旧域条目更多时保留旧域：取富版本而非盲取新', () => {
    const b = emptyBundle('p')
    b.domains = [domain('dom-rich', 'provider/AController.java', 10)]
    const out = mergeUnitOutput(b, { domains: [domain('dom-thin', 'provider/AController.java', 3)] })
    expect(out.domains.map((d) => d.id)).toEqual(['dom-rich'])
  })

  it('不同入口类的域互不干扰；无域级证据的域按 id 独立保留', () => {
    const b = emptyBundle('p')
    b.domains = [domain('dom-a', 'provider/AController.java', 4), { ...domain('dom-x', '', 2), evidence: [] }]
    const out = mergeUnitOutput(b, { domains: [domain('dom-b', 'provider/BController.java', 6)] })
    expect(out.domains.map((d) => d.id).sort()).toEqual(['dom-a', 'dom-b', 'dom-x'])
  })

  it('declaredIn+name 相同换 id 的公共方法去重；bundle 已有重复时空产出合并即自愈', () => {
    const b = emptyBundle('p')
    b.commonMethods = [method('cm-is-equ', 'isEqu', 1), method('cm-is-equ-v2', 'isEqu', 2)]
    const out = mergeUnitOutput(b, {})
    expect(out.commonMethods.map((m) => m.id)).toEqual(['cm-is-equ-v2'])
  })

  it('同一外部服务换 id 的接线去重：端点多者胜，并列取后到', () => {
    const wiring = (id: string, endpoints: number): WiringFact => ({
      id,
      service: 'zhcz-base-uum',
      area: 'be',
      protocol: 'http',
      baseUrl: '',
      envKeys: [],
      auth: '',
      notes: [],
      clientPaths: [],
      endpoints: Array.from({ length: endpoints }, () => ({ path: '/api/x', method: 'GET', name: '', purpose: '', callerPath: '' })),
      evidence: [],
    })
    const b = emptyBundle('p')
    b.wirings = [wiring('wiring-uum-oauth2', 2)]
    const out = mergeUnitOutput(b, { wirings: [wiring('wiring-zhcz-base-uum', 2)] })
    expect(out.wirings.map((w) => w.id)).toEqual(['wiring-zhcz-base-uum'])
  })

  it('flows 按同 id upsert 合并（同 id 覆盖）', () => {
    const flow = (id: string, steps: number) => ({
      id,
      name: '流程',
      area: 'be' as const,
      summary: '',
      steps: Array.from({ length: steps }, (_, i) => ({
        id: `${id}-s${i}`,
        name: `步骤${i}`,
        detail: '',
        caller: { file: 'a.py', lines: '1-2', token: 't' },
        evidence: [],
      })),
      evidence: [],
    })
    const b = emptyBundle('p')
    b.flows = [flow('flow-a', 2)]
    const out = mergeUnitOutput(b, { flows: [flow('flow-a', 5)] })
    expect(out.flows).toHaveLength(1)
    expect(out.flows[0]?.steps).toHaveLength(5)
  })
})
