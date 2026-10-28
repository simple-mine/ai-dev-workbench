import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectGates } from './gates.js'
import { probeProject } from './index.js'
import { copyFixtureToTmp } from '../testing/fixtures.js'

describe('门禁命令探测（detectGates）', () => {
  it('Vue+FaskAPI 夹具：npm scripts + Python（无 pytest → 人工补充占位）', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    const probe = await probeProject(root)
    const gates = detectGates(root, probe)

    const npm = gates.items.find((g) => g.label.startsWith('fe · npm'))
    expect(npm?.commands).toContain('npm run build')
    expect(npm?.commands).not.toContain('npm run typecheck')

    const py = gates.items.find((g) => g.label.includes('Python'))
    expect(py?.commands[0]).toContain('人工补充')
    expect(gates.migrationTool).toBeUndefined()
  })

  it('Go 夹具：go build/test', async () => {
    const root = copyFixtureToTmp('pure-backend-go')
    const probe = await probeProject(root)
    const gates = detectGates(root, probe)
    const go = gates.items.find((g) => g.label === 'Go')
    expect(go?.commands).toEqual(['go build ./...', 'go test ./...'])
  })

  it('Maven wrapper 与 lockfile 包管理器识别', async () => {
    const root = copyFixtureToTmp('webapp-vue-python')
    // 造一个 maven + wrapper + pnpm-lock 的形态
    writeFileSync(path.join(root, 'mvnw'), '#!/bin/sh\n', 'utf8')
    writeFileSync(path.join(root, 'pom.xml'), '<project><artifactId>demo</artifactId></project>', 'utf8')
    writeFileSync(path.join(root, 'fe/pnpm-lock.yaml'), '', 'utf8')
    const probe = await probeProject(root)
    const gates = detectGates(root, probe)
    const maven = gates.items.find((g) => g.label.includes('Maven'))
    expect(maven?.commands).toEqual(['./mvnw clean verify'])
    const npm = gates.items.find((g) => g.label.startsWith('fe ·'))
    expect(npm?.label).toBe('fe · pnpm')
    expect(npm?.commands.some((c) => c.startsWith('pnpm run'))).toBe(true)
  })
})
