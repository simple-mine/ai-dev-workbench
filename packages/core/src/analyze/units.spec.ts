import { describe, expect, it } from 'vitest'
import { probeProject } from '../probe/index.js'
import { walkFiles } from '../probe/walk.js'
import { copyFixtureToTmp } from '../testing/fixtures.js'
import { planUnitsForFiles, planUnitsWithFiles } from './units.js'

describe('分析单元规划', () => {
  it('前后端夹具规划出组件/公共方法/接线/规范/页面单元', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const probe = await probeProject(root)
    const units = planUnitsWithFiles(probe, walkFiles(root))

    const ids = units.map((u) => u.id)
    expect(ids).toContain('components-fe')
    expect(ids).toContain('pages-fe')
    expect(ids).toContain('common-fe')
    expect(ids).toContain('common-be')
    expect(ids).toContain('wiring-fe')
    expect(ids).toContain('wiring-be')
    expect(ids).toContain('standards-fe')
    expect(ids).toContain('standards-be')

    const componentsFe = units.find((u) => u.id === 'components-fe')
    expect(componentsFe?.evidenceFiles).toContain('fe/src/components/UserTable.vue')
    const wiringBe = units.find((u) => u.id === 'wiring-be')
    expect(wiringBe?.evidenceFiles).toContain('be/app/clients/notify.py')
    expect(wiringBe?.evidenceFiles).toContain('be/.env.example')
  })

  it('变更文件按目录归类成回写定向单元', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const probe = await probeProject(root)
    const units = planUnitsForFiles(probe, [
      { status: 'M', path: 'fe/src/components/UserTable.vue' },
      { status: 'A', path: 'be/app/clients/pay.go' },
      { status: 'D', path: 'fe/src/pages/GonePage.vue' },
    ])
    const byId = new Map(units.map((u) => [u.kind, u]))
    expect(byId.get('components')?.evidenceFiles).toContain('fe/src/components/UserTable.vue')
    expect(byId.get('wiring')?.evidenceFiles).toContain('be/app/clients/pay.go')
    // 删除文件不进取证
    expect(units.some((u) => u.evidenceFiles.includes('fe/src/pages/GonePage.vue'))).toBe(false)
  })

  it('入口类文件（Controller/Provider）自动规划业务域单元：analyze 与回写两路径', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const { writeFileSync } = await import('node:fs')
    const path = await import('node:path')
    writeFileSync(
      path.join(root, 'be/app/OrderController.py'),
      'class OrderController:\n    """订单入口"""\n',
      'utf8',
    )
    writeFileSync(
      path.join(root, 'be/app/QuotaProvider.java'),
      '@RestController\n@RequestMapping("/quota")\nclass QuotaProvider {}\n',
      'utf8',
    )
    const probe = await probeProject(root)
    const units = planUnitsWithFiles(probe, walkFiles(root))
    const domains = units.find((u) => u.id === 'domains-be')
    expect(domains?.kind).toBe('domains')
    expect(domains?.evidenceFiles).toContain('be/app/OrderController.py')
    expect(domains?.evidenceFiles).toContain('be/app/QuotaProvider.java')

    const wb = planUnitsForFiles(probe, [{ status: 'M', path: 'be/app/OrderController.py' }])
    expect(wb.map((u) => u.kind)).toContain('domains')
    expect(wb.find((u) => u.kind === 'domains')?.evidenceFiles).toContain('be/app/OrderController.py')
  })

  it('入口类超上限：domains 按模块目录分桶成多单元，全覆盖且目录不拆散', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const path = await import('node:path')
    const dirs = ['be/app/quota', 'be/app/bill', 'be/app/pay']
    let i = 0
    for (const d of dirs) {
      mkdirSync(path.join(root, d), { recursive: true })
      for (let j = 0; j < 10; j++) writeFileSync(path.join(root, d, `Ctl${i++}Controller.java`), 'class X {}\n', 'utf8')
    }
    const probe = await probeProject(root)
    const units = planUnitsWithFiles(probe, walkFiles(root), { maxEvidencePerUnit: 24 })
    const domainsUnits = units.filter((u) => u.id.startsWith('domains-be'))
    expect(domainsUnits.length).toBeGreaterThan(1)
    expect(domainsUnits.map((u) => u.id)).toEqual(['domains-be-1', 'domains-be-2'])
    const covered = domainsUnits.flatMap((u) => u.evidenceFiles).filter((f) => f.endsWith('Controller.java'))
    expect(new Set(covered).size).toBe(30)
    for (const u of domainsUnits) expect(u.evidenceFiles.length).toBeLessThanOrEqual(24)
    // 同模块目录的入口类留在同一单元：quota 目录只出现在一个桶里
    const quotaOwners = domainsUnits.filter((u) => u.evidenceFiles.some((f) => f.startsWith('be/app/quota/')))
    expect(quotaOwners).toHaveLength(1)
  })

  it('实现层大文件规划 flows 单元（排除入口类与实体目录）', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const path = await import('node:path')
    mkdirSync(path.join(root, 'be/app/impl'), { recursive: true })
    writeFileSync(path.join(root, 'be/app/impl/BigServiceImpl.py'), 'class BigServiceImpl:\n'.repeat(200), 'utf8')
    mkdirSync(path.join(root, 'be/app/entity'), { recursive: true })
    writeFileSync(path.join(root, 'be/app/entity/BigDO.py'), 'x = 1\n'.repeat(300), 'utf8')
    const probe = await probeProject(root)
    const units = planUnitsWithFiles(probe, walkFiles(root))
    const flows = units.find((u) => u.id === 'flows-be')
    expect(flows?.kind).toBe('flows')
    expect(flows?.evidenceFiles).toContain('be/app/impl/BigServiceImpl.py')
    expect(flows?.evidenceFiles).not.toContain('be/app/entity/BigDO.py')
  })
})
