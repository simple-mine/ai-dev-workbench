import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { FactsBundle } from '../model/facts.js'
import { generateKb } from './generate.js'
import { AGENTS_MANUAL_BEGIN } from './render.js'
import { parseFrontmatter } from './frontmatter.js'
import { loadManifest } from './manifest.js'
import { copyFixtureToTmp } from '../testing/fixtures.js'

function fixtureBundle(): FactsBundle {
  return {
    schemaVersion: 1,
    project: 'asset-web',
    generatedAt: new Date().toISOString(),
    components: [
      {
        id: 'comp-user-table',
        name: 'UserTable',
        area: 'fe',
        kind: 'ui-component',
        description: '用户清单表格',
        sourcePaths: ['fe/src/components/UserTable.vue'],
        apiSurface: [
          { name: 'rows', kind: 'prop', signature: 'UserRow[]', required: true, description: '数据行' },
          { name: 'freeze', kind: 'emit', signature: '(id: string) => void' },
        ],
        usageNotes: ['装配公式：SearchBar + UserTable + 分页'],
        evidence: [{ file: 'fe/src/components/UserTable.vue', lines: '5-30' }],
      },
      {
        id: 'comp-search-bar',
        name: 'SearchBar',
        area: 'fe',
        kind: 'ui-component',
        description: '关键字搜索条',
        sourcePaths: ['fe/src/components/SearchBar.vue'],
        apiSurface: [{ name: 'keyword', kind: 'prop', signature: 'string', required: true }],
        usageNotes: [],
        evidence: [],
      },
    ],
    commonMethods: [
      {
        id: 'cm-format-money',
        name: 'formatMoney',
        signature: 'function formatMoney(cents: number): string',
        declaredIn: 'fe/src/common/format.ts',
        area: 'fe',
        purpose: '分转元千分位，全站金额展示唯一入口',
        evidence: [{ file: 'fe/src/common/format.ts', lines: '3-6' }],
      },
      {
        id: 'cm-ok',
        name: 'ok',
        signature: 'def ok(data=None, message="ok") -> dict',
        declaredIn: 'be/app/common/envelope.py',
        area: 'be',
        purpose: '统一成功信封',
        evidence: [{ file: 'be/app/common/envelope.py', lines: '5-8' }],
      },
    ],
    wirings: [
      {
        id: 'wiring-notify',
        service: 'notify',
        area: 'be',
        protocol: 'http',
        baseUrl: 'NOTIFY_BASE_URL',
        envKeys: ['NOTIFY_BASE_URL', 'NOTIFY_TOKEN', 'NOTIFY_APP_SECRET'],
        auth: 'Bearer token + HMAC-SHA256(x-sign, timestamp)',
        notes: ['幂等头 x-request-id'],
        clientPaths: ['be/app/clients/notify.py'],
        endpoints: [
          { path: '/openapi/v3/message/send', method: 'POST', name: '发消息', purpose: '站内/短信通知', callerPath: 'be/app/clients/notify.py' },
          { path: '/openapi/v3/message/{msgId}', method: 'GET', name: '查送达', purpose: '', callerPath: 'be/app/clients/notify.py' },
        ],
        evidence: [{ file: 'be/app/clients/notify.py', lines: '10-40' }],
      },
    ],
    standards: [
      {
        id: 'std-envelope',
        category: 'api-envelope',
        rule: '所有接口必须返回统一信封 { code, message, data }',
        area: 'be',
        evidence: [{ file: 'be/app/common/envelope.py', lines: '5-8' }],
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
        description: '用户列表页',
      },
    ],
    domains: [],
  }
}

const tmpRoot = copyFixtureToTmp('webapp-vue-python')
afterAll(() => {
  /* 临时目录由系统清理 */
  void tmpRoot
})

describe('kb 生成器', () => {
  it('全量生成 kb 树 + AGENTS.md + manifest', () => {
    const report = generateKb(tmpRoot, 'asset-web', fixtureBundle(), null)
    for (const rel of [
      'kb/README.md',
      'kb/standards.md',
      'kb/fe/README.md',
      'kb/fe/common.md',
      'kb/fe/components/UserTable.md',
      'kb/fe/components/SearchBar.md',
      'kb/be/README.md',
      'kb/be/common.md',
      'kb/be/apis/notify/README.md',
      'kb/.manifest.json',
      'AGENTS.md',
    ]) {
      expect(existsSync(path.join(tmpRoot, rel)), rel).toBe(true)
    }
    expect(report.protected).toEqual([])
    expect(report.agents).toBe('created')

    const wiringDoc = readFileSync(path.join(tmpRoot, 'kb/be/apis/notify/README.md'), 'utf8')
    expect(wiringDoc).toContain('/openapi/v3/message/send')
    expect(wiringDoc).toContain('NOTIFY_APP_SECRET')

    const fm = parseFrontmatter(wiringDoc)
    expect(fm.generator).toMatch(/^aidp@/)
    expect(fm.status).toBe('generated')

    const manifest = loadManifest(tmpRoot)
    expect(manifest.entries.map((e) => e.id)).toContain('wiring-wiring-notify')
  })

  it('幂等：二次生成全部 unchanged，不写文件', () => {
    const report = generateKb(tmpRoot, 'asset-web', fixtureBundle(), null)
    expect(report.written).toEqual([])
    expect(report.unchanged.length).toBeGreaterThan(0)
  })

  it('manifest 为纯登记索引：含 project/条目，无指纹无基线', () => {
    generateKb(tmpRoot, 'asset-web', fixtureBundle(), null)
    const manifest = loadManifest(tmpRoot)
    expect(manifest.project).toBe('asset-web')
    expect(manifest.entries.length).toBeGreaterThan(0)
    expect(manifest.entries[0] && 'sources' in manifest.entries[0]).toBe(false)
    expect('baseline' in manifest).toBe(false)
  })

  it('写保护：人工文件默认保护，--force 可覆盖', () => {
    const target = path.join(tmpRoot, 'kb/fe/README.md')
    writeFileSync(target, '# 人工维护的总账\n', 'utf8')
    const r1 = generateKb(tmpRoot, 'asset-web', fixtureBundle(), null)
    expect(r1.protected.find((p) => p.path === 'kb/fe/README.md')?.reason).toBe('hand-written')

    const r2 = generateKb(tmpRoot, 'asset-web', fixtureBundle(), null, { force: true })
    expect(r2.protected.find((p) => p.path === 'kb/fe/README.md')).toBeUndefined()
    expect(readFileSync(target, 'utf8')).not.toContain('人工维护的总账')
  })

  it('写保护：curated 条目连 --force 也不覆盖，且被登记为人工维护', () => {
    const target = path.join(tmpRoot, 'kb/fe/components/UserTable.md')
    const content = readFileSync(target, 'utf8')
    const curated = content.replace('curated: false', 'curated: true')
    writeFileSync(target, curated, 'utf8')

    const r = generateKb(tmpRoot, 'asset-web', fixtureBundle(), null, { force: true })
    expect(r.protected.find((p) => p.path === 'kb/fe/components/UserTable.md')?.reason).toBe('curated')
    expect(readFileSync(target, 'utf8')).toContain('curated: true')

    const manifest = loadManifest(tmpRoot)
    const entry = manifest.entries.find((e) => e.id === 'component-comp-user-table')
    expect(entry?.curated).toBe(true)
  })

  it('定向刷新：only 之外的事实条目不动', () => {
    // 给 bundle 加一个新组件事实，但 only 只指向另一个既有条目
    const bundle = fixtureBundle()
    bundle.components.push({
      id: 'comp-money-input',
      name: 'MoneyInput',
      area: 'fe',
      kind: 'ui-component',
      description: '金额输入',
      sourcePaths: ['fe/src/components/MoneyInput.vue'],
      apiSurface: [],
      usageNotes: [],
      evidence: [],
    })
    const r = generateKb(tmpRoot, 'asset-web', bundle, null, {
      onlyEntryIds: new Set(['component-comp-search-bar']),
      includeAgents: false,
    })
    expect(r.written).not.toContain('kb/fe/components/MoneyInput.md')
    expect(r.written.length).toBeLessThanOrEqual(3) // kb-root + area-readme + search-bar
  })

  it('已有 AGENTS.md 时不覆盖，改出追加建议稿', () => {
    writeFileSync(path.join(tmpRoot, 'AGENTS.md'), '# 人工写的入口文档\n', 'utf8')
    const r = generateKb(tmpRoot, 'asset-web', fixtureBundle(), null)
    expect(r.agents).toBe('append-suggested')
    expect(readFileSync(path.join(tmpRoot, 'AGENTS.md'), 'utf8')).toContain('人工写的入口文档')
    expect(existsSync(path.join(tmpRoot, 'AGENTS-kb-append.md'))).toBe(true)
  })

  it('AGENTS.md 为完整治理文档：优先级链/门禁/Git 协议/代码底线/人工维护区', () => {
    const root2 = copyFixtureToTmp('webapp-vue-python')
    generateKb(root2, 'asset-web', fixtureBundle(), null)
    const text = readFileSync(path.join(root2, 'AGENTS.md'), 'utf8')
    expect(text).toContain('规范优先级链')
    expect(text).toContain('交付门禁')
    expect(text).toContain('npm run build')
    expect(text).toContain('Git 协议')
    expect(text).toContain('merge --no-ff')
    expect(text).toContain('代码底线')
    expect(text).toContain(AGENTS_MANUAL_BEGIN)
  })

  it('人工维护区：再生成时原样保留，托管内容照常更新', () => {
    const root3 = copyFixtureToTmp('webapp-vue-python')
    const b1 = fixtureBundle()
    generateKb(root3, 'asset-web', b1, null)
    const agentsFile = path.join(root3, 'AGENTS.md')

    // 人工在维护区补充内容
    const gen1 = readFileSync(agentsFile, 'utf8')
    const withManual = gen1.replace(
      /<!-- aidp:manual-start -->[\s\S]*?<!-- aidp:manual-end -->/,
      '<!-- aidp:manual-start -->\n- 自定义门禁：内部脚本 scripts/verify.sh\n- 2026 踩坑：vant 升级需同步 lockfile\n<!-- aidp:manual-end -->',
    )
    writeFileSync(agentsFile, withManual, 'utf8')

    // 事实变化（新增接线）后再生成
    const b2 = fixtureBundle()
    b2.wirings.push({
      id: 'wiring-sms',
      service: 'sms',
      area: 'be',
      protocol: 'http',
      baseUrl: '',
      envKeys: [],
      auth: '',
      notes: [],
      clientPaths: [],
      endpoints: [],
      evidence: [],
    })
    const r = generateKb(root3, 'asset-web', b2, null)
    expect(r.agents).toBe('updated')
    const gen2 = readFileSync(agentsFile, 'utf8')
    expect(gen2).toContain('scripts/verify.sh')
    expect(gen2).toContain('vant 升级需同步 lockfile')
    expect(gen2).toContain('sms → kb/be/apis/sms/README.md')
    // 幂等：原样再生成 → unchanged
    const r2 = generateKb(root3, 'asset-web', b2, null)
    expect(r2.agents).toBe('unchanged')
  })
})
