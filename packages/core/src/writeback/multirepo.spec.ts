import { execFile, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
import { planWriteback, REPOS_BASELINE, resolveAdvanceTargets } from './index.js'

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

    // 三档分层 + 提交归因（多仓：文件带 <子目录>/ 前缀，仅含已提交组）
    expect(plan.tiers.referenced.map((c) => c.path)).toContain('server/src/client/SmsClient.java')
    expect(plan.tiers.other.map((c) => c.path)).toContain('web/NOTES.md')
    expect(plan.commits.length).toBeGreaterThan(0)
    expect(plan.commits.every((g) => g.hash !== '')).toBe(true)
    expect(plan.commits.some((g) => g.files.includes('server/src/client/SmsClient.java'))).toBe(true)
    expect(plan.commits.some((g) => g.files.includes('web/NOTES.md'))).toBe(true)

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

  it('漂移归因：repos[].commits 按提交聚合且文件带 <子目录>/ 前缀，跨仓摊平进顶层 commits', async () => {
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* drift 1 */ }\n')
    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'feat: 归因主题一')
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* drift 2 */ }\n')
    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'fix: 归因主题二')
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* drift wt */ }\n')

    const r = await checkKbFreshness(ws)
    expect(r.status).toBe('stale')
    const server = r.repos?.find((x) => x.dir === 'server')
    const commits = server?.commits ?? []
    expect(commits[0]?.hash).toBe('')
    expect(commits[0]?.files).toEqual(['server/src/client/SmsClient.java'])
    expect(commits.map((g) => g.subject)).toEqual(expect.arrayContaining(['feat: 归因主题一', 'fix: 归因主题二']))
    for (const g of commits) for (const f of g.files) expect(f.startsWith('server/')).toBe(true)
    // 顶层摊平与该仓分组一致（本工作区只有 server 有漂移）
    expect((r.commits ?? []).map((g) => g.hash)).toEqual(commits.map((g) => g.hash))
    expect((r.commits ?? []).length).toBeGreaterThan(0)

    // 清场：同步 kb 文档 + 重盖基线 → fresh
    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'drift wt committed')
    appendFileSync(path.join(ws, 'kb/be/tech/apis/sms/README.md'), '\n<!-- 归因用例同步 -->\n')
    await git(ws, 'add', 'kb/be/tech/apis/sms/README.md')
    await git(ws, 'commit', '-m', 'kb sync for attribution')
    generateKb(ws, 'dtjk', bundle(), null, { repoHeads: await collectRepoHeads(ws) })
    expect((await checkKbFreshness(ws)).status).toBe('fresh')
  })

  it('resolveAdvanceTargets：分组收拢目标须落在 (基线, HEAD] 内；未指定的仓维持原基线', async () => {
    // 状态承接上一用例：基线已重盖到当前 HEAD
    const stamped = loadManifest(ws)
    const baseSha = stamped.repos.server?.head ?? ''
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* adv 1 */ }\n')
    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'adv commit 1')
    writeFileSync(path.join(serverDir, 'src/client/SmsClient.java'), 'class SmsClient { /* adv 2 */ }\n')
    await git(serverDir, 'add', '-A')
    await git(serverDir, 'commit', '-m', 'adv commit 2')
    const headSha = (await exec('git', ['rev-parse', 'HEAD'], { cwd: serverDir })).stdout.trim()
    const prevSha = (await exec('git', ['rev-parse', 'HEAD^'], { cwd: serverDir })).stdout.trim()

    // server 只推进到第一个提交（HEAD^），web 未指定 → 维持原基线：adv commit 2 的漂移留在下一轮
    const ok = await resolveAdvanceTargets(ws, stamped, REPOS_BASELINE, headSha, `server=${prevSha}`)
    expect(ok.repoHeads).toEqual({ server: prevSha })

    // 目标=基线本身（未越过）→ 拒绝；目标无法解析 → 拒绝
    await expect(resolveAdvanceTargets(ws, stamped, REPOS_BASELINE, headSha, `server=${baseSha}`)).rejects.toThrow('未越过')
    await expect(resolveAdvanceTargets(ws, stamped, REPOS_BASELINE, headSha, 'server=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef')).rejects.toThrow('无法解析')
    // 未匹配任何子仓 → 拒绝
    await expect(resolveAdvanceTargets(ws, stamped, REPOS_BASELINE, headSha, 'nosuchrepo=main')).rejects.toThrow('未匹配到任何子仓')

    // 清场：重盖基线 → fresh（后续无残留漂移）
    generateKb(ws, 'dtjk', bundle(), null, { repoHeads: await collectRepoHeads(ws) })
    expect((await checkKbFreshness(ws)).status).toBe('fresh')
  })
})
