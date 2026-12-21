import { execFile } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { generateKb } from '../kbgen/generate.js'
import { CHANGELOG_REL } from '../kbgen/manifest.js'
import type { FactsBundle } from '../model/facts.js'
import { deletedSourceFiles, planWriteback } from './index.js'
import { copyFixtureToTmp } from '../testing/fixtures.js'

const exec = promisify(execFile)

async function git(root: string, ...args: string[]): Promise<void> {
  await exec('git', args, { cwd: root })
}

function minimalBundle(): FactsBundle {
  return {
    schemaVersion: 1,
    project: 'budget-notify',
    generatedAt: new Date().toISOString(),
    components: [],
    commonMethods: [
      {
        id: 'cm-parse-paging',
        name: 'ParsePaging',
        signature: 'func ParsePaging(pageStr, sizeStr string) (page, size int)',
        declaredIn: 'internal/common/paging.go',
        area: 'be',
        purpose: '分页参数解析',
        evidence: [{ file: 'internal/common/paging.go', lines: '4-10' }],
      },
    ],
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

const tmpRoot = copyFixtureToTmp('pure-backend-go')
afterAll(() => void tmpRoot)

describe('回写规划（git 差异 → kb 条目映射）', () => {
  it('完整流程：init → 分析生成 kb → 改码提交 → 差异映射到受影响条目', async () => {
    await git(tmpRoot, 'init', '-b', 'main')
    await git(tmpRoot, 'config', 'user.email', 't@t.local')
    await git(tmpRoot, 'config', 'user.name', 'tester')
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'init')

    generateKb(tmpRoot, 'budget-notify', minimalBundle(), null)

    // 改一个已登记源文件 + 提交
    appendFileSync(path.join(tmpRoot, 'internal/client/sms.go'), '\n// new comment for writeback test\n')
    writeFileSync(path.join(tmpRoot, 'internal/client/pay.go'), 'package client\n\n// 新接线：支付网关（占位）\n')
    appendFileSync(path.join(tmpRoot, 'main.go'), '\n// unrelated tweak\n')
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'change sms + add pay')

    const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd: tmpRoot })).stdout.trim()
    const base = `${head}^`

    const plan = await planWriteback('budget-notify', tmpRoot, { since: base })
    expect(plan.changed.length).toBeGreaterThanOrEqual(2)
    expect(plan.affectedEntryIds).toContain('wiring-wiring-sms')
    expect(plan.affectedPaths).toContain('kb/be/tech/apis/sms/README.md')
    expect(plan.unmappedFiles).toContain('internal/client/pay.go')

    // 三档分层（清单消费面）：引用命中必核 / 启发式目录必扫 / 其余至少过一眼
    expect(plan.tiers.referenced.map((c) => c.path)).toContain('internal/client/sms.go')
    expect(plan.tiers.heuristic.map((c) => c.path)).toContain('internal/client/pay.go')
    expect(plan.tiers.other.map((c) => c.path)).toContain('main.go')
    // 提交归因：区间内唯一提交，文件齐
    expect(plan.commits.map((g) => g.subject)).toEqual(['change sms + add pay'])
    expect(plan.commits[0]?.hash).not.toBe('')
    expect(plan.commits[0]?.files).toEqual(expect.arrayContaining(['internal/client/sms.go', 'internal/client/pay.go', 'main.go']))

    const deleted = deletedSourceFiles(minimalBundle(), ['internal/common/paging.go'])
    expect(deleted).toContain('cm-parse-paging')
    expect(deleted).not.toContain('wiring-sms')
  })

  it('kb 自身的变化不参与映射', async () => {
    const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd: tmpRoot })).stdout.trim()
    await git(tmpRoot, 'add', '-A')
    await git(tmpRoot, 'commit', '-m', 'touch kb', '--allow-empty')
    const plan = await planWriteback('budget-notify', tmpRoot, { since: head })
    expect(plan.changed.filter((c) => c.path.startsWith('kb/'))).toEqual([])
  })
})

describe('变更日志', () => {
  it('append-only 写入', async () => {
    const { appendChangelog } = await import('../kbgen/manifest.js')
    appendChangelog(tmpRoot, { title: 'writeback · test', lines: ['变更 2 文件', '受影响 1 条目'] })
    const content = path.join(tmpRoot, CHANGELOG_REL)
    const text = await import('node:fs').then((fs) => fs.readFileSync(content, 'utf8'))
    expect(text).toContain('# kb 变更日志')
    expect(text).toContain('## ')
    expect(text).toContain('受影响 1 条目')
  })
})
