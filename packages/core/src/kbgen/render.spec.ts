import { describe, expect, it } from 'vitest'
import { emptyBundle } from '../model/facts.js'
import type { ProbeReport } from '../probe/report.js'
import { planKbEntries } from './plan.js'
import { renderAreaReadme, renderKbRoot, sanitizeFileName } from './render.js'

const probe: ProbeReport = {
  rootPath: '',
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

describe('sanitizeFileName', () => {
  it('ASCII 名称保留（含驼峰与点号），下划线转连字符', () => {
    expect(sanitizeFileName('UserTable', 'x')).toBe('UserTable')
    expect(sanitizeFileName('a.b', 'x')).toBe('a.b')
    expect(sanitizeFileName('quota_common', 'x')).toBe('quota-common')
  })

  it('纯中文名清空后回退到稳定 id（旧版会把「指标额度_通用」洗成 _）', () => {
    expect(sanitizeFileName('指标调整调剂', 'dom-quota-adjust')).toBe('dom-quota-adjust')
    expect(sanitizeFileName('指标额度_通用', 'dom-quota-common')).toBe('dom-quota-common')
    expect(sanitizeFileName('指标结转&结余', 'dom-quota-caver')).toBe('dom-quota-caver')
  })

  it('混合名保留可作文件名的 ASCII 段，中英混排不留首尾连字符', () => {
    expect(sanitizeFileName('OA 系统', 'x')).toBe('OA')
    expect(sanitizeFileName('指标 A/B 对账', 'dom-x')).toBe('A-B')
  })

  it('名称与 id 皆空时给兜底 doc', () => {
    expect(sanitizeFileName('///', '')).toBe('doc')
  })
})

describe('README 链接与 planKbEntries 落盘路径同源', () => {
  const b = emptyBundle('quota-svc')
  b.domains = [
    { id: 'dom-a', name: '指标额度_通用', area: 'be', summary: '', items: [], evidence: [] },
    { id: 'dom-b', name: '指标额度_使用', area: 'be', summary: '', items: [], evidence: [] },
  ]
  b.components = [
    {
      id: 'comp-x',
      name: '指标看板',
      area: 'be',
      kind: 'service',
      description: '',
      sourcePaths: [],
      apiSurface: [],
      usageNotes: [],
      evidence: [],
    },
  ]
  const entries = planKbEntries('quota-svc', b, probe)
  const paths = new Map(entries.map((e) => [e.entryId, e.relPath]))

  it('区域 README 的链接逐条等于计划路径（去 kb/<area>/ 前缀）', () => {
    const md = renderAreaReadme('be', b, paths)
    for (const id of ['dom-a', 'dom-b']) {
      const rel = paths.get(`domain-${id}`)!
      expect(md).toContain(`| ${rel.replace(/^kb\/be\//, '')} |`)
    }
    expect(md).toContain(paths.get('component-comp-x')!.replace(/^kb\/be\//, ''))
  })

  it('根 README 的链接逐条等于计划路径', () => {
    const md = renderKbRoot('quota-svc', b, probe, paths)
    expect(md).toContain(paths.get('domain-dom-a')!)
    expect(md).toContain(paths.get('domain-dom-b')!)
  })

  it('不传映射时保持旧行为（链接由名称现算），不报错', () => {
    const md = renderAreaReadme('be', b)
    expect(md).toContain('domains/dom-a.md')
  })
})
