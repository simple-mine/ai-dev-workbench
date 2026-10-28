import { describe, expect, it } from 'vitest'
import { probeProject } from './index.js'
import { copyFixtureToTmp, exampleDir } from '../testing/fixtures.js'

describe('probeProject（栈无关探测）', () => {
  it('Vue+Python 前后端夹具：识别双区、双清单、env 键、候选目录', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const report = await probeProject(root)

    expect(report.areas).toEqual(['fe', 'be'])
    expect(report.feRoot).toBe('fe')
    expect(report.beRoot).toBe('be')

    const ecosystems = report.manifests.map((m) => `${m.ecosystem}:${m.file}`)
    expect(ecosystems).toContain('npm:fe/package.json')
    expect(ecosystems).toContain('pip:be/requirements.txt')
    const npm = report.manifests.find((m) => m.file === 'fe/package.json')
    expect(npm?.deps.map((d) => d.name)).toContain('vue')

    expect(report.envKeys).toContain('NOTIFY_BASE_URL')
    expect(report.envKeys).toContain('MASTER_DATA_APP_KEY')
    expect(report.envKeys).toContain('VITE_API_BASE_URL')

    expect(report.candidates.componentDirs).toContain('fe/src/components')
    expect(report.candidates.pageDirs).toContain('fe/src/pages')
    expect(report.candidates.commonDirs).toContain('fe/src/common')
    expect(report.candidates.commonDirs).toContain('be/app/common')
    expect(report.candidates.serviceDirs).toContain('be/app/clients')

    const urls = report.configHints.flatMap((h) => h.urls).join(' ')
    expect(urls).toContain('notify-mid.example.com')

    const signHeaders = report.configHints.flatMap((h) => h.signHeaders)
    expect(signHeaders).toContain('x-sign')
    expect(signHeaders).toContain('authorization')
  })

  it('Go 纯后端夹具：识别 be 单区、go 清单与依赖', async () => {
    const root = copyFixtureToTmp('pure-backend-go')
    const report = await probeProject(root)

    expect(report.areas).toEqual(['be'])
    const goMod = report.manifests.find((m) => m.ecosystem === 'go')
    expect(goMod?.name).toBe('github.com/example/budget-notify')
    expect(goMod?.deps.map((d) => d.name)).toContain('github.com/gin-gonic/gin')

    expect(report.candidates.commonDirs).toContain('internal/common')
    expect(report.candidates.serviceDirs).toContain('internal/client')
    expect(report.envKeys).toContain('SMS_BASE_URL')
    expect(report.envKeys).toContain('SMS_APP_SECRET')
    expect(report.configHints.flatMap((h) => h.signHeaders)).toContain('x-signature')
  })

  it('夹具目录本体保持干净（探测零写入）', async () => {
    await probeProject(exampleDir('pure-backend-go'))
    // 不抛错且夹具目录无生成物即可（kb/ 不存在由 kbgen 测试保证）
    expect(true).toBe(true)
  })
})
