import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { emptyBundle, type FactsBundle } from '../model/facts.js'
import type { ProbeReport } from '../probe/report.js'
import { generateKb } from './generate.js'
import { planKbEntries } from './plan.js'
import { renderDomain } from './render.js'

const tmpRoot = mkdtempSync(path.join(tmpdir(), 'aidp-domain-kb-'))
afterAll(() => void tmpRoot)

const probe: ProbeReport = {
  rootPath: tmpRoot,
  probedAt: '',
  fileCount: 0,
  languages: [],
  manifests: [],
  configHints: [],
  envKeys: [],
  areas: ['be'],
  feRoot: '',
  beRoot: '',
  candidates: { componentDirs: [], pageDirs: [], commonDirs: [], serviceDirs: [], entryPoints: [] },
  dirProfile: [],
  git: { isRepo: false, branch: '', head: '' },
}

function bundle(): FactsBundle {
  const b = emptyBundle('order-svc')
  b.domains = [
    {
      id: 'dom-quota-adjust',
      name: '指标调整',
      area: 'be',
      summary: '指标调剂及配套单据入口与流程类型注册表',
      items: [
        {
          id: 'ft-transfer-cancel',
          name: '流程类型 08 转移支付取消关联',
          detail: 'FlowTypeEnum 常量，自带 page/finish 行为',
          refs: ['TRANSFER_CANCEL_RELATION', '转移支付取消关联'],
          evidence: [{ file: 'flow/FlowTypeEnum.java', lines: '2661-2661' }],
        },
      ],
      evidence: [{ file: 'flow/FlowTypeEnum.java', lines: '114-123' }],
    },
  ]
  return b
}

describe('domains → kb 规划与渲染', () => {
  it('planKbEntries 规划 kb/be/domains/<id>.md，kind=domain，sources 含 item 证据文件', () => {
    const entries = planKbEntries('order-svc', bundle(), probe)
    const d = entries.find((e) => e.kind === 'domain')
    expect(d).toBeTruthy()
    expect(d?.relPath).toBe('kb/be/domains/dom-quota-adjust.md')
    expect(d?.entryId).toBe('domain-dom-quota-adjust')
    expect(d?.sources).toContain('flow/FlowTypeEnum.java')
    const areaReadme = entries.find((e) => e.entryId === 'area-be')
    expect(areaReadme).toBeTruthy()
  })

  it('generateKb 写出业务域文档（含事实表与证据）并登记 manifest', () => {
    const report = generateKb(tmpRoot, 'order-svc', bundle(), probe, {})
    const rel = 'kb/be/domains/dom-quota-adjust.md'
    expect(report.written).toContain(rel)
    const md = readFileSync(path.join(tmpRoot, rel), 'utf8')
    expect(md).toContain('# 业务域：指标调整')
    expect(md).toContain('TRANSFER_CANCEL_RELATION')
    expect(md).toContain('flow/FlowTypeEnum.java:2661-2661')
    const readme = readFileSync(path.join(tmpRoot, 'kb/be/README.md'), 'utf8')
    expect(readme).toContain('## 业务域')
    expect(existsSync(path.join(tmpRoot, 'kb/.manifest.json'))).toBe(true)
  })

  it('renderDomain：条目带证据列，空摘要不出节', () => {
    const md = renderDomain(bundle().domains[0]!)
    expect(md).toContain('只记代码可证事实')
    expect(md).toContain('| 流程类型 08 转移支付取消关联 |')
    expect(md).toContain('## 域级证据')
  })
})
