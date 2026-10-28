import { describe, expect, it } from 'vitest'
import { collectSources, emptyBundle, mergeUnitOutput } from './facts.js'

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
