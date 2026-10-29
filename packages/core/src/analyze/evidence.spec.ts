import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { refHitsRange, sanitizeDomainEvidence } from './evidence.js'
import type { DomainFact } from '../model/facts.js'

const tmpRoot = mkdtempSync(path.join(tmpdir(), 'aidp-evidence-'))
afterAll(() => void tmpRoot)

mkdirSync(path.join(tmpRoot, 'src'), { recursive: true })
writeFileSync(path.join(tmpRoot, 'src', 'order.go'), 'package main\n\n// @ApiOperation("创建订单")\nfunc CreateOrder() {}\n', 'utf8')

function domain(items: DomainFact['items']): DomainFact[] {
  return [
    {
      id: 'dom-order',
      name: '订单域',
      area: 'be',
      summary: '订单入口',
      items,
      evidence: [],
    },
  ]
}

describe('证据门禁（sanitizeDomainEvidence）', () => {
  it('refs 在证据行号内命中 → 保留', () => {
    const r = sanitizeDomainEvidence(tmpRoot, domain([
      { id: 'i1', name: '创建订单入口', detail: '', refs: ['创建订单', 'CreateOrder'], evidence: [{ file: 'src/order.go', lines: '1-5' }] },
    ]))
    expect(r.dropped).toHaveLength(0)
    expect(r.domains[0]?.items).toHaveLength(1)
  })

  it('refs 命不中所引行号 → 丢弃该条目并给原因', () => {
    const r = sanitizeDomainEvidence(tmpRoot, domain([
      { id: 'i1', name: '真实条目', detail: '', refs: ['CreateOrder'], evidence: [{ file: 'src/order.go', lines: '1-5' }] },
      { id: 'i2', name: '编造条目', detail: '', refs: ['DeleteOrder'], evidence: [{ file: 'src/order.go', lines: '1-5' }] },
      { id: 'i3', name: '行号越界', detail: '', refs: ['CreateOrder'], evidence: [{ file: 'src/order.go', lines: '1-999' }] },
      { id: 'i4', name: '无 refs', detail: '', refs: [], evidence: [{ file: 'src/order.go', lines: '1-5' }] },
    ]))
    expect(r.domains[0]?.items.map((i) => i.id)).toEqual(['i1'])
    expect(r.dropped.map((d) => d.id)).toEqual(['i2', 'i3', 'i4'])
    expect(r.dropped.find((d) => d.id === 'i2')?.reason).toContain('DeleteOrder')
  })

  it('全部条目被丢弃 → 整域丢弃', () => {
    const r = sanitizeDomainEvidence(tmpRoot, domain([
      { id: 'i1', name: '编造', detail: '', refs: ['不存在'], evidence: [{ file: 'src/order.go', lines: '1-5' }] },
    ]))
    expect(r.domains).toHaveLength(0)
    expect(r.dropped.find((d) => d.id === 'dom-order')?.reason).toContain('整域丢弃')
  })

  it('refHitsRange：文件缺失 / 无行号 / 格式非法均判不命中', () => {
    expect(refHitsRange(tmpRoot, 'src/missing.go', '1-2', 'x').hit).toBe(false)
    expect(refHitsRange(tmpRoot, 'src/order.go', undefined, 'x').hit).toBe(false)
    expect(refHitsRange(tmpRoot, 'src/order.go', 'abc', 'x').hit).toBe(false)
    expect(refHitsRange(tmpRoot, 'src/order.go', '3-4', '@ApiOperation("创建订单")').hit).toBe(true)
  })
})
