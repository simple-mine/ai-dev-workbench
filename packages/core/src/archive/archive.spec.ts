import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { scanArchive } from './scan.js'
import { verifyArchive } from './verify.js'
import { buildArchivePrompt, renderArchiveWorklist } from './worklist.js'

const root = mkdtempSync(path.join(tmpdir(), 'aidp-archive-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function writeBug(dir: string, frontmatter: string, body = ''): void {
  const abs = path.join(root, 'docs', 'bug', dir)
  mkdirSync(abs, { recursive: true })
  writeFileSync(path.join(abs, 'bug.md'), `---\n${frontmatter}\n---\n\n# ${dir}\n\n${body}\n`, 'utf8')
}

mkdirSync(path.join(root, 'docs'), { recursive: true })
writeFileSync(
  path.join(root, 'docs', 'README.md'),
  `# docs · 活跃面板

## 缺陷登记（bug/，仅活跃 open/blocked）

| 目录 | 主题 | 归属需求 | 状态 | 日期 |
|---|---|---|---|---|
| bug/2026-01/03-open-panel/ | 活跃缺陷 | — | open | 2026-01-03 |
| bug/2026-01/06-done-in-panel/ | done 未移行 | — | done | 2026-01-06 |

> 已办结缺陷：2026-01 归档（墓碑行示例）
`,
  'utf8',
)

mkdirSync(path.join(root, 'kb', 'be', 'tech'), { recursive: true })
writeFileSync(
  path.join(root, 'kb', 'be', 'tech', 'lessons.md'),
  `# 经验教训

## 规则一
规则一正文

→ 教训来源：docs/bug/2026-01/01-ready-done（产研 1）

## 规则二
规则二正文

→ 教训来源：docs/bug/2026-01/04-open-drift

## 规则三
→ 教训来源：docs/bug/2026-01/00-gone
`,
  'utf8',
)

writeBug(
  '2026-01/01-ready-done',
  `tags: [bug]
description: 已转正可销档
status: done
version: v1.0
date: 2026-01-01
belongs-to: req/2026-01-demo`,
  '- 教训已回写：kb/be/tech/lessons.md「规则一」',
)
writeBug('2026-01/02-needs-analysis', `tags: [bug]\ndescription: done 无教训证据\nstatus: done\nversion: v1.0\ndate: 2026-01-02`)
writeBug('2026-01/03-open-panel', `tags: [bug]\ndescription: 活跃缺陷\nstatus: open\nversion: v1.0\ndate: 2026-01-03`)
writeBug('2026-01/04-open-drift', `tags: [bug]\ndescription: open 但不在活跃表\nstatus: open\nversion: v1.0\ndate: 2026-01-04`)
writeBug(
  '2026-01/05-oneoff',
  `tags: [bug]\ndescription: 一次性数据问题\nstatus: done\nversion: v1.0\ndate: 2026-01-05`,
  '- 已回滚：kb lessons 条目撤除（一次性数据问题）',
)
writeBug('2026-01/06-done-in-panel', `tags: [bug]\ndescription: done 仍在活跃表\nstatus: done\nversion: v1.0\ndate: 2026-01-06`)
mkdirSync(path.join(root, 'docs', 'bug', '2026-01', '07-no-bug-md'), { recursive: true })

describe('归档巡检（docs/bug 扫描与分类）', () => {
  it('分类 ready / needs-analysis / drift / active，识别已销档与墓碑', async () => {
    const report = await scanArchive(root)
    expect(report.summary.total).toBe(7)
    expect(report.summary.done).toBe(4)
    expect(report.summary.open).toBe(2)
    expect(report.summary.ready).toBe(2)
    expect(report.summary.needsAnalysis).toBe(1)
    expect(report.summary.drift).toBe(3)
    expect(report.summary.active).toBe(1)
    expect(report.summary.archived).toBe(1)
    expect(report.docsTracked).toBe(false)
    expect(report.panel.activeRows).toBe(2)
    expect(report.panel.tombstoneNote).toContain('已办结缺陷')

    const byDir = new Map(report.candidates.map((c) => [c.slug, c]))
    expect(byDir.get('01-ready-done')?.verdict).toBe('ready')
    expect(byDir.get('01-ready-done')?.lessonWritten).toBe(true)
    expect(byDir.get('02-needs-analysis')?.verdict).toBe('needs-analysis')
    expect(byDir.get('03-open-panel')?.verdict).toBe('active')
    expect(byDir.get('04-open-drift')?.verdict).toBe('drift')
    expect(byDir.get('04-open-drift')?.lessonRefs[0]?.title).toBe('规则二')
    expect(byDir.get('05-oneoff')?.verdict).toBe('ready')
    expect(byDir.get('06-done-in-panel')?.verdict).toBe('drift')
    expect(byDir.get('07-no-bug-md')?.status).toBe('unknown')

    expect(report.archived.map((a) => a.slug)).toContain('00-gone')
    const codes = report.issues.map((i) => i.code)
    expect(codes).toContain('missing-bug-md')
    expect(codes).toContain('done-in-panel')
    expect(codes).toContain('done-no-lesson')
    expect(codes).toContain('status-drift')
  })

  it('工作单只列待处理候选，并带删除确认与验收命令', async () => {
    const report = await scanArchive(root)
    const markdown = renderArchiveWorklist(report, { project: 'demo', rootPath: root })
    expect(markdown).toContain('[ready] docs/bug/2026-01/01-ready-done')
    expect(markdown).toContain('[needs-analysis] docs/bug/2026-01/02-needs-analysis')
    expect(markdown).toContain('[drift] docs/bug/2026-01/04-open-drift')
    expect(markdown).not.toContain('[active] docs/bug/2026-01/03-open-panel')
    expect(markdown).toContain('删除目录前必须把拟删清单交给用户确认')
    expect(markdown).toContain('清理临时产物')
    expect(markdown).toContain('.tmp/<票号或主题>/')
    expect(markdown).toContain('aidp archive --verify --path')

    const prompt = buildArchivePrompt(root, '/tmp/x-archive.md')
    expect(prompt).toContain('/tmp/x-archive.md')
    expect(prompt).toContain('aidp archive --verify')
    expect(prompt).toContain('用户确认')
    expect(prompt).toContain('.tmp/<票号或主题>/')
  })

  it('验收：error 存在时 ok=false（done 仍在活跃表 / 缺 bug.md）', async () => {
    const result = await verifyArchive(root)
    expect(result.ok).toBe(false)
    expect(result.summary.errors).toBe(2)
    expect(result.issues.some((i) => i.code === 'done-in-panel')).toBe(true)
    expect(result.issues.some((i) => i.code === 'missing-bug-md')).toBe(true)
  })
})