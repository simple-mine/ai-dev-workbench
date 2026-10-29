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
})
