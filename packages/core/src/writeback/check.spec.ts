import { execFile } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { generateKb } from '../kbgen/generate.js'
import { checkKbFreshness } from './check.js'
import { copyFixtureToTmp } from '../testing/fixtures.js'

const exec = promisify(execFile)
async function git(root: string, ...args: string[]): Promise<void> {
  await exec('git', args, { cwd: root })
}
async function head(root: string): Promise<string> {
  return (await exec('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim()
}

const tmpRoot = copyFixtureToTmp('pure-backend-go')
afterAll(() => void tmpRoot)

/** cm-parse-paging 登记 internal/common/paging.go，wiring-sms 登记 internal/client/sms.go（kb 文档含这些路径） */
function facts() {
  return {
    schemaVersion: 1 as const,
    project: 'budget-notify',
    generatedAt: new Date().toISOString(),
    components: [],
    commonMethods: [
      {
        id: 'cm-parse-paging',
        name: 'ParsePaging',
        signature: 'func ParsePaging(pageStr, sizeStr string) (page, size int)',
        declaredIn: 'internal/common/paging.go',
        area: 'be' as const,
        purpose: '分页参数解析',
        evidence: [{ file: 'internal/common/paging.go', lines: '4-10' }],
      },
    ],
    wirings: [
      {
        id: 'wiring-sms',
        service: 'sms',
        area: 'be' as const,
        protocol: 'http',
        baseUrl: 'SMS_BASE_URL',
        envKeys: ['SMS_BASE_URL'],
        auth: 'HMAC-SHA256',
        notes: [],
        clientPaths: ['internal/client/sms.go'],
        endpoints: [{ path: '/api/v2/sms/send', method: 'POST', name: '发送短信', purpose: '', callerPath: 'internal/client/sms.go' }],
        evidence: [{ file: 'internal/client/sms.go', lines: '12-30' }],
      },
    ],
    standards: [],
    pages: [],
    domains: [],
    flows: [],
  }
}

describe('kb 保鲜门禁（无状态：kb 文档本体 + git 历史推导）', () => {
  it('初始：无 kb → no-kb；生成并提交后 → fresh（锚点=kb 侧最后提交）', async () => {
    expect((await checkKbFreshness(tmpRoot)).status).toBe('no-kb')

    await git(tmpRoot, 'init', '-b', 'main')
    await git(tmpRoot, 'config', 'user.email', 't@t.local')
    await git(tmpRoot, 'config', 'user.name', 't')
    await git(tmpRoot, 'config', 'core.autocrlf', 'false')
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'init')
    generateKb(tmpRoot, 'budget-notify', facts(), null)
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'kb init')

    const r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('fresh')
    expect(r.anchor).toBe(await head(tmpRoot))
  })

  it('被 kb 引用的源码变更未同步 → stale；同步 kb（提交晚于源码）→ fresh', async () => {
    appendFileSync(path.join(tmpRoot, 'internal/client/sms.go'), '\n// changed 1\n')
    await git(tmpRoot, 'add', 'internal/client/sms.go')
    await git(tmpRoot, 'commit', '-m', 'code only')
    let r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('stale')
    expect(r.relevant.map((c) => c.path)).toContain('internal/client/sms.go')

    appendFileSync(path.join(tmpRoot, 'kb/be/tech/apis/sms/README.md'), '\n<!-- 同步变更 -->\n')
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'code + kb')
    r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('fresh')
  })

  it('知识无关变更（未被引用且不在启发式知识目录）直接豁免', async () => {
    appendFileSync(path.join(tmpRoot, 'main.go'), '\n// 内部实现调整\n')
    await git(tmpRoot, 'add', 'main.go')
    await git(tmpRoot, 'commit', '-m', 'irrelevant change')
    const r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('fresh')
    expect(r.relevant.map((c) => c.path)).not.toContain('main.go')
    expect(r.irrelevantCount).toBeGreaterThanOrEqual(1)
  })

  it('启发式知识目录里的新文件（未被引用）仍需核对', async () => {
    writeFileSync(path.join(tmpRoot, 'internal/client/pay.go'), 'package client\n\n// 新接线占位\n')
    await git(tmpRoot, 'add', 'internal/client/pay.go')
    await git(tmpRoot, 'commit', '-m', 'new client candidate')
    const r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('stale')
    expect(r.relevant.map((c) => c.path)).toContain('internal/client/pay.go')
  })

  it('未提交源码（pre-commit 时机）→ stale；kb 也在工作区更新 → fresh', async () => {
    appendFileSync(path.join(tmpRoot, 'internal/common/paging.go'), '\n// uncommitted\n')
    let r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('stale')

    appendFileSync(path.join(tmpRoot, 'kb/be/tech/common.md'), '\n<!-- 手工同步 -->\n')
    r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('fresh')
    // 清场：把工作区的代码+kb 一起入库，后续用例从干净状态开始
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'code + kb (worktree case)')
  })

  it('设计文档（docs/）也算知识侧：更新 docs 放行', async () => {
    appendFileSync(path.join(tmpRoot, 'internal/common/paging.go'), '\n// changed 2\n')
    await git(tmpRoot, 'add', 'internal/common/paging.go')
    await git(tmpRoot, 'commit', '-m', 'code only 2')
    expect((await checkKbFreshness(tmpRoot)).status).toBe('stale')

    const { mkdirSync } = await import('node:fs')
    mkdirSync(path.join(tmpRoot, 'docs/design'), { recursive: true })
    writeFileSync(path.join(tmpRoot, 'docs/design/paging.md'), '# 分页设计\n', 'utf8')
    appendFileSync(path.join(tmpRoot, 'docs/design/paging.md'), '上限 500 的原因：单页导出性能。\n')
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'code + design doc')
    expect((await checkKbFreshness(tmpRoot)).status).toBe('fresh')
  })

  it('漂移归因：commits 按提交聚合（新→旧），worktree 归空 hash 组且排最前；同一文件多次触碰出现在多个组', async () => {
    appendFileSync(path.join(tmpRoot, 'internal/client/sms.go'), '\n// drift topic A\n')
    await git(tmpRoot, 'add', 'internal/client/sms.go')
    await git(tmpRoot, 'commit', '-m', 'feat: 漂移主题A')
    appendFileSync(path.join(tmpRoot, 'internal/client/sms.go'), '\n// drift topic B\n')
    await git(tmpRoot, 'add', 'internal/client/sms.go')
    await git(tmpRoot, 'commit', '-m', 'fix: 漂移主题B')
    appendFileSync(path.join(tmpRoot, 'internal/client/sms.go'), '\n// drift worktree\n')

    const r = await checkKbFreshness(tmpRoot)
    expect(r.status).toBe('stale')
    const commits = r.commits ?? []
    expect(commits).toHaveLength(3)
    expect(commits[0]?.hash).toBe('')
    expect(commits[0]?.subject).toBe('未提交变更')
    expect(commits[0]?.files).toEqual(['internal/client/sms.go'])
    expect(commits[1]?.subject).toBe('fix: 漂移主题B')
    expect(commits[2]?.subject).toBe('feat: 漂移主题A')
    expect(commits[1]?.hash).not.toBe('')
    expect(commits[1]?.date).not.toBe('')
    expect(commits.filter((g) => g.files.includes('internal/client/sms.go'))).toHaveLength(3)

    // 清场：入库同步 kb → fresh
    appendFileSync(path.join(tmpRoot, 'kb/be/tech/apis/sms/README.md'), '\n<!-- 归因用例同步 -->\n')
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'code + kb (attribution)')
    expect((await checkKbFreshness(tmpRoot)).status).toBe('fresh')
  })
})

describe('kb 保鲜门禁（本地模式：kb 不入库，manifest.head 为知识基线）', () => {
  const localRoot = copyFixtureToTmp('pure-backend-go')
  afterAll(() => void localRoot)

  /** 额外登记 main.go（非启发式目录）作为公共方法，验证未跟踪 kb 的引用也能被 grep 到 */
  function localFacts() {
    const base = facts()
    return {
      ...base,
      commonMethods: [
        ...base.commonMethods,
        {
          id: 'cm-main-entry',
          name: 'RunMain',
          signature: 'func main()',
          declaredIn: 'main.go',
          area: 'be' as const,
          purpose: '入口',
          evidence: [{ file: 'main.go', lines: '1-5' }],
        },
      ],
    }
  }

  it('kb 未跟踪 + manifest.head：基线后无变更 → fresh；源码提交领先 → stale（未跟踪 kb 引用仍算相关）；基线推进 → fresh；未提交源码 → stale', async () => {
    await git(localRoot, 'init', '-b', 'main')
    await git(localRoot, 'config', 'user.email', 't@t.local')
    await git(localRoot, 'config', 'user.name', 't')
    await git(localRoot, 'config', 'core.autocrlf', 'false')
    await git(localRoot, 'add', '-A')
    await git(localRoot, 'commit', '-m', 'init')

    // 生成 kb 但保持未跟踪（不 git add），基线 = 当前 HEAD
    generateKb(localRoot, 'budget-notify', localFacts(), null, { head: await head(localRoot) })
    let r = await checkKbFreshness(localRoot)
    expect(r.status).toBe('fresh')
    expect(r.anchor).toBe(await head(localRoot))

    // 源码提交领先基线 → stale；main.go 不在启发式目录，仅因被未跟踪 kb 引用而相关（--untracked grep 生效）
    appendFileSync(path.join(localRoot, 'main.go'), '\n// changed local 1\n')
    await git(localRoot, 'add', 'main.go')
    await git(localRoot, 'commit', '-m', 'code only local')
    r = await checkKbFreshness(localRoot)
    expect(r.status).toBe('stale')
    expect(r.relevant.map((c) => c.path)).toContain('main.go')

    // 回写再生成推进基线到新 HEAD → fresh
    generateKb(localRoot, 'budget-notify', localFacts(), null, { head: await head(localRoot) })
    r = await checkKbFreshness(localRoot)
    expect(r.status).toBe('fresh')

    // 未提交源码（pre-commit 时机）→ stale
    appendFileSync(path.join(localRoot, 'main.go'), '\n// uncommitted local\n')
    r = await checkKbFreshness(localRoot)
    expect(r.status).toBe('stale')
  })
})
