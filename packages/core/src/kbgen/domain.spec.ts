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
  it('planKbEntries 规划 kb/be/biz/domains/<id>.md，kind=domain，sources 含 item 证据文件', () => {
    const entries = planKbEntries('order-svc', bundle(), probe)
    const d = entries.find((e) => e.kind === 'domain')
    expect(d).toBeTruthy()
    expect(d?.relPath).toBe('kb/be/biz/domains/dom-quota-adjust.md')
    expect(d?.entryId).toBe('domain-dom-quota-adjust')
    expect(d?.sources).toContain('flow/FlowTypeEnum.java')
    const areaReadme = entries.find((e) => e.entryId === 'area-be')
    expect(areaReadme).toBeTruthy()
  })

  it('generateKb 写出业务域文档（含事实表与证据）并登记 manifest', () => {
    const report = generateKb(tmpRoot, 'order-svc', bundle(), probe, {})
    const rel = 'kb/be/biz/domains/dom-quota-adjust.md'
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

describe('中文域名含下划线时：文件名回退 domain-id，README 链接与落盘同源', () => {
  const root2 = mkdtempSync(path.join(tmpdir(), 'aidp-domain-kb-collision-'))
  afterAll(() => void root2)

  function collideBundle(): FactsBundle {
    const b = emptyBundle('quota-svc')
    const mk = (id: string, name: string) => ({
      id,
      name,
      area: 'be' as const,
      summary: `${name} 摘要`,
      items: [
        {
          id: `${id}-fact`,
          name: '示例事实',
          detail: 'demo',
          refs: ['QUOTA_EXEC_KEY'],
          evidence: [{ file: 'QuotaCaverController.java', lines: '10-20' }],
        },
      ],
      evidence: [{ file: 'QuotaCaverController.java', lines: '10-20' }],
    })
    // 三个中文 @menu 名清洗后都会塌缩：修复前分别落到 _.md/_.md-2/_.md-3，且 README 三行链接全指 _.md
    b.domains = [
      mk('dom-quota-common', '指标额度_通用'),
      mk('dom-bgt-info', '指标额度_指标文号'),
      mk('dom-quota-payment', '指标额度_使用'),
    ]
    return b
  }

  it('planKbEntries：塌缩名各自回退到 domain-id，路径互不冲突', () => {
    const entries = planKbEntries('quota-svc', collideBundle(), probe)
    const rels = entries.filter((e) => e.kind === 'domain').map((e) => e.relPath)
    expect(rels).toEqual([
      'kb/be/biz/domains/dom-quota-common.md',
      'kb/be/biz/domains/dom-bgt-info.md',
      'kb/be/biz/domains/dom-quota-payment.md',
    ])
  })

  it('generateKb：三份域文档分别落盘，区域/根 README 链接逐条指向真实文件', () => {
    const report = generateKb(root2, 'quota-svc', collideBundle(), probe, {})
    for (const rel of ['kb/be/biz/domains/dom-quota-common.md', 'kb/be/biz/domains/dom-bgt-info.md', 'kb/be/biz/domains/dom-quota-payment.md']) {
      expect(report.written).toContain(rel)
      expect(existsSync(path.join(root2, rel)), rel).toBe(true)
    }
    const areaReadme = readFileSync(path.join(root2, 'kb/be/README.md'), 'utf8')
    expect(areaReadme).toContain('domains/dom-bgt-info.md')
    expect(areaReadme).toContain('domains/dom-quota-payment.md')
    expect(areaReadme).toContain('domains/dom-quota-common.md')
    expect(areaReadme).not.toContain('_.md')
    const rootReadme = readFileSync(path.join(root2, 'kb/README.md'), 'utf8')
    expect(rootReadme).toContain('kb/be/biz/domains/dom-bgt-info.md')
    expect(rootReadme).not.toContain('_.md')
  })
})
