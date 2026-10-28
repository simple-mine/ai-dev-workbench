import { describe, expect, it } from 'vitest'
import { UNIT_OUTPUT_EXAMPLE } from '../model/facts.js'
import { extractJson, runSdkUnit } from './sdk.js'
import type { AnalysisUnit } from './units.js'

const unit: AnalysisUnit = {
  id: 'common-fe',
  kind: 'common',
  area: 'fe',
  title: '前端公共方法清单',
  goal: '识别公共方法',
  scopeDirs: ['fe/src/common'],
  evidenceFiles: ['fe/src/common/format.ts'],
}

const ctx = { project: 'asset-web', rootPath: 'unused-in-test', unitOutputPath: 'unused.json' }

describe('sdk 引擎', () => {
  it('extractJson：容忍围栏与前后解释文字', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(extractJson('好的，结果如下：\n{"a": {"b": [1,2]}}\n以上。')).toEqual({ a: { b: [1, 2] } })
    expect(() => extractJson('完全没有 JSON')).toThrow()
  })

  it('合法产出直接通过', async () => {
    const call = async () => JSON.stringify(UNIT_OUTPUT_EXAMPLE)
    const r = await runSdkUnit(unit, ctx, 'no-root', call)
    expect(r.ok).toBe(true)
    expect(r.output?.commonMethods?.length).toBeGreaterThan(0)
  })

  it('首次坏产出 → 带校验错误重试一次成功', async () => {
    let n = 0
    const call = async () => {
      n += 1
      return n === 1 ? '这不是 JSON' : JSON.stringify({ commonMethods: [] })
    }
    const r = await runSdkUnit(unit, ctx, 'no-root', call)
    expect(r.ok).toBe(true)
    expect(n).toBe(2)
  })

  it('重试后仍失败 → ok=false 带错误信息', async () => {
    const call = async () => '还是不行'
    const r = await runSdkUnit(unit, ctx, 'no-root', call)
    expect(r.ok).toBe(false)
    expect(r.error).toContain('JSON 解析失败')
  })
})
