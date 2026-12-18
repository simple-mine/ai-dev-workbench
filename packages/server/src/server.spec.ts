import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { generateKb, loadProbe, planUnitsWithFiles, saveUnitOutput, walkFiles } from '@aidp/core'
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
    expect(data.docsFiles.map((f) => f.path)).toContain('README.md')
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

describe('集中式工作区整体接入（扫描根=工作区根）', () => {
  it('fleet 唯一工作区组、kb 桶仓不进待接入；init 根整备路由 + 子仓 400；merge 后 manifest.repos 逐仓基线、根进舰队', async () => {
    const app = createApp()
    const wsRoot = mkdtempSync(path.join(tmpdir(), 'aidp-central-ws-'))
    try {
      // 双代码子仓（独立 git，各带一笔提交——repoHeads 需要非空 HEAD）+ kb/ 下预置知识桶仓
      const web = path.join(wsRoot, 'web')
      const svc = path.join(wsRoot, 'svc')
      mkdirSync(path.join(web, 'src/utils'), { recursive: true })
      writeFileSync(path.join(web, 'package.json'), '{"name":"web"}\n')
      writeFileSync(path.join(web, 'src', 'utils', 'shared.js'), 'export function formatDate(d) {\n  return d.toISOString().slice(0, 10)\n}\n')
      mkdirSync(path.join(svc, 'src/main/java/demo'), { recursive: true })
      writeFileSync(path.join(svc, 'pom.xml'), '<project xmlns="http://maven.apache.org/POM/4.0.0"></project>\n')
      writeFileSync(
        path.join(svc, 'src', 'main', 'java', 'demo', 'SmsService.java'),
        'package demo;\n\npublic class SmsService {\n  public String send(String to) {\n    return to;\n  }\n}\n',
      )
      for (const repo of [web, svc]) {
        await git(repo, 'init', '-b', 'main')
        await git(repo, 'config', 'user.email', 't@t.local')
        await git(repo, 'config', 'user.name', 't')
        await git(repo, 'config', 'core.autocrlf', 'false')
        await git(repo, 'add', '-A')
        await git(repo, 'commit', '-m', 'init')
      }
      const bucket = path.join(wsRoot, 'kb', 'be-kb')
      mkdirSync(bucket, { recursive: true })
      writeFileSync(path.join(bucket, 'README.md'), '# 手写知识桶\n')
      await git(bucket, 'init', '-b', 'main')

      // fleet：唯一工作区组收编双子仓；kb 桶仓不进待接入
      const fleetRes = await app.request(`/api/fleet?root=${encodeURIComponent(wsRoot)}`)
      expect(fleetRes.status).toBe(200)
      const fleet = (await fleetRes.json()) as {
        fleet: unknown[]
        candidates: { name: string }[]
        workspaces: { root: string; name: string; projectRoots: string[] }[]
      }
      expect(fleet.candidates.map((c) => c.name).sort()).toEqual(['svc', 'web'])
      expect(fleet.workspaces).toHaveLength(1)
      expect(fleet.workspaces[0]?.root).toBe(wsRoot)
      expect(fleet.workspaces[0]?.projectRoots.sort()).toEqual([web, svc].sort())

      // init 工作区根：路由 AGENTS.md + 工作区摘要；docs 种工作区版
      const initRes = await app.request('/api/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: wsRoot }),
      })
      expect(initRes.status).toBe(200)
      const init = (await initRes.json()) as { workspace: { name: string; projects: number } | null }
      expect(init.workspace?.projects).toBe(2)
      expect(readFileSync(path.join(wsRoot, 'AGENTS.md'), 'utf8')).toContain('aidp:workspace-agents')
      expect(readFileSync(path.join(wsRoot, 'docs', 'README.md'), 'utf8')).toContain('工作区')

      // 子仓单独接入被拦（init/analyze/merge 三口都拦）
      for (const ep of ['/api/init', '/api/analyze', '/api/merge']) {
        const res = await app.request(ep, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: web }),
        })
        expect(res.status, ep).toBe(400)
      }

      // analyze 工作区根：提示词带集中式说明，单元按子仓分 be/fe
      const analyzeRes = await app.request('/api/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: wsRoot }),
      })
      expect(analyzeRes.status).toBe(200)
      const analyze = (await analyzeRes.json()) as { ok: boolean; prompt: string; units: { id: string }[] }
      expect(analyze.ok).toBe(true)
      expect(analyze.units.length).toBeGreaterThan(0)
      expect(analyze.prompt).toContain('多仓库工作区')

      // 注入单元产出 → merge：kb 落工作区根 + manifest.repos 逐仓基线 + bundle/changelog 回写
      const probe = loadProbe(wsRoot)
      expect(probe).not.toBeNull()
      const units = planUnitsWithFiles(probe!, walkFiles(wsRoot))
      for (const u of units) {
        saveUnitOutput(wsRoot, u.id, {
          domains: [{ id: 'demo-domain', name: '演示业务域', area: 'be', summary: '集成测试注入', items: [], evidence: [] }],
        })
      }
      const mergeRes = await app.request('/api/merge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: wsRoot }),
      })
      expect(mergeRes.status).toBe(200)
      const merge = (await mergeRes.json()) as { ok: boolean; written: number }
      expect(merge.ok).toBe(true)
      expect(merge.written).toBeGreaterThan(0)

      const manifest = JSON.parse(readFileSync(path.join(wsRoot, 'kb', '.manifest.json'), 'utf8')) as {
        repos: Record<string, { head: string }>
      }
      expect(Object.keys(manifest.repos).sort()).toEqual(['svc', 'web'])
      expect(manifest.repos['web']?.head).toBeTruthy()
      expect(existsSync(path.join(wsRoot, '.aidp', 'bundle.json'))).toBe(true)

      // 再扫：根以已接入进舰队，待接入清空（子仓不再重复出现）
      const fleet2Res = await app.request(`/api/fleet?root=${encodeURIComponent(wsRoot)}`)
      const fleet2 = (await fleet2Res.json()) as { fleet: { root: string }[]; candidates: unknown[] }
      expect(fleet2.fleet.map((p) => p.root)).toContain(wsRoot)
      expect(fleet2.candidates).toEqual([])
    } finally {
      rmSync(wsRoot, { recursive: true, force: true })
    }
  })
})

describe('归档巡检 API（docs/bug 扫描 / 工作单 / 验收）', () => {
  it('GET /api/archive + POST worklist/verify', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'aidp-archive-api-'))
    try {
      mkdirSync(path.join(root, 'docs', 'bug', '2026-01', '01-done'), { recursive: true })
      writeFileSync(
        path.join(root, 'docs', 'bug', '2026-01', '01-done', 'bug.md'),
        '---\ntags: [bug]\ndescription: 已转正\ndate: 2026-01-01\nstatus: done\nversion: v1\n---\n\n# 01-done\n\n- 教训已回写：kb/be/tech/lessons.md\n',
        'utf8',
      )
      mkdirSync(path.join(root, 'docs', 'bug', '2026-01', '02-open'), { recursive: true })
      writeFileSync(
        path.join(root, 'docs', 'bug', '2026-01', '02-open', 'bug.md'),
        '---\ntags: [bug]\ndescription: 处理中\ndate: 2026-01-02\nstatus: open\nversion: v1\n---\n\n# 02-open\n',
        'utf8',
      )
      writeFileSync(
        path.join(root, 'docs', 'README.md'),
        '# docs\n\n## 缺陷登记（bug/，仅活跃 open/blocked）\n\n| 目录 | 主题 | 归属需求 | 状态 | 日期 |\n|---|---|---|---|---|\n| bug/2026-01/02-open/ | 处理中 | — | open | 2026-01-02 |\n',
        'utf8',
      )

      const app = createApp()
      const scanRes = await app.request(`/api/archive?path=${encodeURIComponent(root)}`)
      expect(scanRes.status).toBe(200)
      const scan = (await scanRes.json()) as { summary: { total: number; ready: number; active: number } }
      expect(scan.summary.total).toBe(2)
      expect(scan.summary.ready).toBe(1)
      expect(scan.summary.active).toBe(1)

      const wlRes = await app.request('/api/archive/worklist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: root }),
      })
      expect(wlRes.status).toBe(200)
      const wl = (await wlRes.json()) as { ok: boolean; worklistPath: string; prompt: string; candidates: unknown[] }
      expect(wl.ok).toBe(true)
      expect(wl.worklistPath).toContain('archive')
      expect(wl.prompt).toContain('aidp archive --verify')
      expect(wl.candidates.length).toBe(1)

      const verifyRes = await app.request('/api/archive/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: root }),
      })
      expect(verifyRes.status).toBe(200)
      const verify = (await verifyRes.json()) as { ok: boolean; summary: { ready: number } }
      expect(verify.ok).toBe(true)
      expect(verify.summary.ready).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
