import { execFile, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateKb } from '../kbgen/generate.js'
import { loadManifest } from '../kbgen/manifest.js'
import type { FactsBundle } from '../model/facts.js'
import { CHECK_MJS } from '../scaffold/check-script.js'
import { collectRepoHeads } from '../workspace/index.js'
import { checkKbFreshness } from './check.js'
import { planWriteback } from './index.js'

const exec = promisify(execFile)

async function git(root: string, ...args: string[]): Promise<void> {
  await exec('git', args, { cwd: root })
}

/** 工作区根 + 双子仓库（集中式：kb 落根，wiring 证据路径形如 <子目录>/<子仓库内路径>） */
const ws = mkdtempSync(path.join(tmpdir(), 'aidp-multirepo-'))
const serverDir = path.join(ws, 'server')
const webDir = path.join(ws, 'web')
afterAll(() => rmSync(ws, { recursive: true, force: true }))

function bundle(): FactsBundle {
  return {
    schemaVersion: 1,
    project: 'dtjk',
    generatedAt: new Date().toISOString(),
    components: [],
    commonMethods: [],
    wirings: [
      {
        id: 'wiring-sms',
        service: 'sms',
        area: 'be',
        protocol: 'http',
        baseUrl: 'SMS_BASE_URL',
        envKeys: ['SMS_BASE_URL'],
        auth: 'HMAC-SHA256',
        notes: [],
        clientPaths: ['server/src/client/SmsClient.java'],
        endpoints: [{ path: '/sms/send', method: 'POST', name: '发送短信', purpose: '', callerPath: 'server/src/client/SmsClient.java' }],
        evidence: [{ file: 'server/src/client/SmsClient.java', lines: '1-10' }],
      },
    ],
    standards: [],
    pages: [],
    domains: [],
    flows: [],
  }
}

describe('多仓库工作区（根级 kb 统管）保鲜门禁 + 回写规划', () => {
  beforeAll(async () => {
    mkdirSync(path.join(serverDir, 'src/client'), { recursive: true })
    mkdirSync(path.join(webDir, 'src/page'), { recursive: true })
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient {}\n')
    writeFileSync(path.join(webDir, 'src/page/Home.vue'), '<template/>\n')
    for (const dir of [ws, serverDir, webDir]) {
      await git(dir, 'init', '-b', 'main')
      await git(dir, 'config', 'user.email', 't@t.local')
      await git(dir, 'config', 'user.name', 't')
      await git(dir, 'config', 'core.autocrlf', 'false')
      await git(dir, 'add', '-A')
      await git(dir, 'commit', '-m', 'init')
    }
  })

  it('repoHeads 盖戳进 manifest.repos；旧 manifest（无 repos）兼容回退', () => {
    generateKb(ws, 'dtjk', bundle(), null, { repoHeads: { server: 'x'.repeat(40), web: 'y'.repeat(40) } })
    const raw = JSON.parse(readFileSync(path.join(ws, 'kb/.manifest.json'), 'utf8')) as Record<string, unknown>
    expect(raw.repos).toEqual({ server: { head: 'x'.repeat(40) }, web: { head: 'y'.repeat(40) } })
    delete raw.repos
    writeFileSync(path.join(ws, 'kb/.manifest.json'), JSON.stringify(raw), 'utf8')
    expect(loadManifest(ws).repos).toEqual({})
  })

  it('盖逐仓基线 → 子仓库无变更 → fresh；知识无关变更 → 豁免 fresh', async () => {
    const repoHeads = await collectRepoHeads(ws)
    expect(Object.keys(repoHeads).sort()).toEqual(['server', 'web'])
    generateKb(ws, 'dtjk', bundle(), null, { repoHeads })

    let r = await checkKbFreshness(ws)
    expect(r.status).toBe('fresh')
    expect(r.repos).toEqual([])

    // web 提交知识无关文件（不被 kb 引用、不命中启发式知识目录）→ 豁免
    writeFileSync(path.join(webDir, 'NOTES.md'), '笔记\n')
    await git(webDir, 'add', '-A')
    await git(webDir, 'commit', '-m', 'notes')
    r = await checkKbFreshness(ws)
    expect(r.status).toBe('fresh')
    expect(r.irrelevantCount).toBe(1)
  })

  it('子仓库未提交的知识相关变更 → stale（worktree）；提交后仍 stale（HEAD 领先基线）', async () => {
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* changed */ }\n')

    let r = await checkKbFreshness(ws)
    expect(r.status).toBe('stale')
    expect(r.relevant.map((c) => c.path)).toContain('server/src/client/SmsClient.java')
    expect(r.repos?.find((x) => x.dir === 'server')?.stale).toBe(true)

    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'change sms')
    r = await checkKbFreshness(ws)
    expect(r.status).toBe('stale')
    expect(r.anchor).toBe('')
    expect(r.repos?.find((x) => x.dir === 'server')?.stale).toBe(true)
  })

  it('planWriteback 多仓聚合（逐仓基线区间）：变更带 <子目录>/ 前缀并映射到根 kb 条目；重盖基线 → fresh', async () => {
    // 此刻各仓基线仍是上一用例盖的旧 HEAD：server（SmsClient 变更）与 web（NOTES 新增）均领先基线
    const plan = await planWriteback('dtjk', ws, { since: 'repos-baseline' })
    expect(plan.since).toBe('repos-baseline')
    expect(plan.changed.map((c) => c.path)).toContain('web/NOTES.md')
    expect(plan.changed.map((c) => c.path)).toContain('server/src/client/SmsClient.java')
    expect(plan.affectedEntryIds).toContain('wiring-wiring-sms')
    expect(plan.affectedPaths).toContain('kb/be/tech/apis/sms/README.md')

    // 回写重盖基线 → fresh
    generateKb(ws, 'dtjk', bundle(), null, { repoHeads: await collectRepoHeads(ws) })
    expect((await checkKbFreshness(ws)).status).toBe('fresh')
  })

  it('单文件门禁 check.mjs 与 core 版同判定：stale 拦截 / 重盖基线后放行', async () => {
    const checkMjs = path.join(ws, '.githooks', 'check.mjs')
    mkdirSync(path.dirname(checkMjs), { recursive: true })
    writeFileSync(checkMjs, CHECK_MJS, 'utf8')

    // 当前已重盖基线（上一用例）→ 放行
    let r = spawnSync('node', [checkMjs, '--quiet'], { cwd: ws, encoding: 'utf8' })
    expect(r.status).toBe(0)

    // 子仓库知识相关变更（未提交）→ 拦截（非 quiet 输出逐仓文件清单，带 <子目录>/ 前缀）
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* again */ }\n')
    r = spawnSync('node', [checkMjs], { cwd: ws, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(String(r.stderr)).toContain('server/src/client/SmsClient.java')

    // 提交该变更并重盖基线 → 放行（未提交的知识相关变更即便基线最新也应拦截）
    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'change again')
    generateKb(ws, 'dtjk', bundle(), null, { repoHeads: await collectRepoHeads(ws) })
    r = spawnSync('node', [checkMjs, '--quiet'], { cwd: ws, encoding: 'utf8' })
    expect(r.status).toBe(0)
  })
})
