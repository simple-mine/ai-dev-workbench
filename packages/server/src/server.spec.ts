import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { generateKb } from '@aidp/core'
import { createApp } from './index.js'
import { copyFixtureToTmp } from './testing.js'

const exec = promisify(execFile)

const projectsRoot = copyFixtureToTmp('pure-backend-go')
const projectRoot = projectsRoot
afterAll(() => void projectsRoot)

async function git(root: string, ...args: string[]): Promise<void> {
  await exec('git', args, { cwd: root })
}

describe('管理台服务端 API', () => {
  it('POST /api/init → GET /api/project：编码信息 + 门禁健康', async () => {
    const app = createApp()
    await git(projectRoot, 'init', '-b', 'main')
    await git(projectRoot, 'config', 'user.email', 't@t.local')
    await git(projectRoot, 'config', 'user.name', 't')
    await git(projectRoot, 'config', 'core.autocrlf', 'false')
    await git(projectRoot, 'add', '-A')
    await git(projectRoot, 'commit', '-m', 'init')

    const initRes = await app.request('/api/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: projectRoot }),
    })
    expect(initRes.status).toBe(200)
    const init = (await initRes.json()) as { scaffold: { checkScript: string } }
    expect(init.scaffold.checkScript).toBe('written')

    const res = await app.request(`/api/project?path=${encodeURIComponent(projectRoot)}`)
    expect(res.status).toBe(200)
    const data = (await res.json()) as {
      probe: { languages: { lang: string }[]; git: { isRepo: boolean } } | null
      check: { status: string }
      docsFiles: { path: string }[]
    }
    expect(data.probe?.languages.map((l) => l.lang)).toContain('go')
    expect(data.probe?.git.isRepo).toBe(true)
    expect(data.check.status).toBe('no-kb')
    expect(data.docsFiles.map((f) => f.path)).toContain('design/index.md')
  })

  it('生成 kb → GET /api/fleet + /api/file', async () => {
    const app = createApp()
    generateKb(projectRoot, 'budget-notify', {
      schemaVersion: 1,
      project: 'budget-notify',
      generatedAt: new Date().toISOString(),
      components: [],
      commonMethods: [],
      wirings: [],
      standards: [],
      pages: [],
      domains: [],
      flows: [],
    }, null)

    // 独立扫描根：已接入（含 kb/.manifest.json）→ 舰队；未接入（有清单标记）→ candidates
    const scanRoot = mkdtempSync(path.join(tmpdir(), 'aidp-scanroot-'))
    const onboarded = path.join(scanRoot, 'onboarded-demo')
    mkdirSync(path.join(onboarded, 'kb'), { recursive: true })
    writeFileSync(
      path.join(onboarded, 'kb', '.manifest.json'),
      JSON.stringify({ version: 1, project: 'onboarded-demo', updatedAt: new Date().toISOString(), entries: [] }),
    )
    mkdirSync(path.join(scanRoot, 'cand-web'), { recursive: true })
    writeFileSync(path.join(scanRoot, 'cand-web', 'package.json'), '{}\n')
    // 扫描根直接子项目：共享业务前缀的一对 → 聚成工作区
    for (const dir of ['ship-crew-api', 'ship-crew-web']) {
      mkdirSync(path.join(scanRoot, dir), { recursive: true })
      writeFileSync(path.join(scanRoot, dir, 'package.json'), '{}\n')
    }

    const fleetRes = await app.request(`/api/fleet?root=${encodeURIComponent(scanRoot)}`)
    const fleet = (await fleetRes.json()) as {
      fleet: { name: string; status: string; root: string }[]
      candidates: { name: string; root: string; markers: string[] }[]
      workspaces: { root: string; name: string; projectRoots: string[] }[]
    }
    expect(fleet.fleet.map((p) => p.name)).toContain('onboarded-demo')
    expect(fleet.candidates.map((c) => c.name)).toContain('cand-web')
    expect(fleet.candidates.some((c) => c.root === onboarded)).toBe(false)
    expect(fleet.workspaces).toHaveLength(1)
    expect(fleet.workspaces[0]?.projectRoots).toContain(path.join(scanRoot, 'ship-crew-web'))

    const wsRes = await app.request('/api/workspace', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: scanRoot }),
    })
    expect(wsRes.status).toBe(200)
    const ws = (await wsRes.json()) as { ok: boolean; agents: string; workspace: { projects: { dir: string }[] } }
    expect(ws.ok).toBe(true)
    expect(ws.agents).toBe('created')
    expect(ws.workspace.projects.map((p) => p.dir).sort()).toEqual(['cand-web', 'onboarded-demo', 'ship-crew-api', 'ship-crew-web'])
    expect(readFileSync(path.join(scanRoot, 'AGENTS.md'), 'utf8')).toContain('aidp:workspace-agents')

    const notWsRes = await app.request('/api/workspace', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: projectRoot }),
    })
    expect(notWsRes.status).toBe(400)
    rmSync(scanRoot, { recursive: true, force: true })

    const fileRes = await app.request(`/api/file?path=${encodeURIComponent(path.join(projectRoot, 'kb', 'README.md'))}`)
    expect(fileRes.status).toBe(200)
    const file = (await fileRes.json()) as { content: string }
    expect(file.content).toContain('知识库')
  })

  it('POST /api/analyze：生成工作单与单元清单', async () => {
    const app = createApp()
    const res = await app.request('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: projectRoot }),
    })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { ok: boolean; worklistPath: string; prompt: string; units: { id: string }[] }
    expect(data.ok).toBe(true)
    expect(data.units.length).toBeGreaterThan(0)
    expect(data.worklistPath).toContain('worklists')
    expect(data.prompt).toContain(data.worklistPath)
    expect(data.prompt).toContain('.aidp/units/')
  })
})
