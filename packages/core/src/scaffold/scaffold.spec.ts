import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkMemoryHygiene, ensureScaffold } from './index.js'
import { WORKSPACE_AGENTS_MARK } from '../workspace/index.js'
import { copyFixtureToTmp } from '../testing/fixtures.js'

const tmpRoot = copyFixtureToTmp('pure-backend-go')
const wsBase = mkdtempSync(path.join(tmpdir(), 'aidp-scaffold-ws-'))
afterAll(() => {
  void tmpRoot
  rmSync(wsBase, { recursive: true, force: true })
})

describe('项目脚手架（无状态门禁 + 文档体系，随仓库走）', () => {
  it('写入 .gitignore/.githooks/pre-commit+check.mjs/docs 种子，幂等', () => {
    const r1 = ensureScaffold(tmpRoot)
    expect(r1.gitignore).toBe('added')
    expect(existsSync(path.join(tmpRoot, '.githooks', 'pre-commit'))).toBe(true)
    const check = path.join(tmpRoot, '.githooks', 'check.mjs')
    expect(existsSync(check)).toBe(true)
    expect(readFileSync(path.join(tmpRoot, '.githooks', 'pre-commit'), 'utf8')).toContain('node .githooks/check.mjs')
    for (const seed of ['docs/README.md', 'docs/process/decisions.md']) {
      expect(existsSync(path.join(tmpRoot, seed)), seed).toBe(true)
    }
    expect(r1.docsSeeds.length).toBe(2)
    expect(r1.memory).toBe('created')
    expect(existsSync(path.join(tmpRoot, 'MEMORY.md'))).toBe(true)
    const memoryText = readFileSync(path.join(tmpRoot, 'MEMORY.md'), 'utf8')
    expect(memoryText).toContain('入库的 agent 记忆')
    expect(memoryText).toContain('## 踩坑')
    const gi1 = readFileSync(path.join(tmpRoot, '.gitignore'), 'utf8')
    expect(gi1).toContain('.aidp/')
    expect(gi1).toContain('.tmp/')
    // 记忆落点闸：脚本 + config 注册一次装好
    expect(r1.guard).toBe('written')
    expect(existsSync(path.join(tmpRoot, '.zcode', 'hooks', 'guard-memory.mjs'))).toBe(true)
    const guardCfg = JSON.parse(readFileSync(path.join(tmpRoot, '.zcode', 'config.json'), 'utf8')) as {
      hooks: { enabled: boolean; events: { PreToolUse: { matcher?: string }[] } }
    }
    expect(guardCfg.hooks.enabled).toBe(true)
    expect(guardCfg.hooks.events.PreToolUse.some((g) => g.matcher === 'Write|Edit|ApplyPatch')).toBe(true)

    const r2 = ensureScaffold(tmpRoot)
    expect(r2.gitignore).toBe('present')
    expect(r2.hook).toBe('unchanged')
    expect(r2.checkScript).toBe('unchanged')
    expect(r2.docsSeeds).toEqual([])
    expect(r2.memory).toBe('present')
    expect(r2.guard).toBe('present')
  })

  it('docs 种子只建不覆盖：人工改过后保持原样，hook/check.mjs 托管同步', () => {
    const idx = path.join(tmpRoot, 'docs/README.md')
    writeFileSync(idx, '# 人工的主题登记\n', 'utf8')
    const r = ensureScaffold(tmpRoot)
    expect(r.docsSeeds).toEqual([])
    expect(readFileSync(idx, 'utf8')).toContain('人工的主题登记')
    // 托管文件（门禁脚本）内容不同则同步到最新
    const check = path.join(tmpRoot, '.githooks', 'check.mjs')
    writeFileSync(check, '// 被人改坏了\n', 'utf8')
    const r2 = ensureScaffold(tmpRoot)
    expect(r2.checkScript).toBe('written')
    expect(readFileSync(check, 'utf8')).not.toContain('被人改坏了')
  })

  it('父目录是 aidp 工作区 → 子仓库不种 docs（业务文档归工作区仓库共享），门禁照常', () => {
    // 造工作区标记：父目录 AGENTS.md 含生成标记；子目录作为"项目"
    writeFileSync(path.join(wsBase, 'AGENTS.md'), `${WORKSPACE_AGENTS_MARK}\n# 工作区路由\n`, 'utf8')
    const child = path.join(wsBase, 'svc')
    mkdirSync(child, { recursive: true })

    const r = ensureScaffold(child)
    expect(r.docsSeeds).toEqual([])
    expect(existsSync(path.join(child, 'docs'))).toBe(false)
    expect(existsSync(path.join(child, '.githooks', 'check.mjs'))).toBe(true)
    // 项目记忆随代码仓库走：工作区子仓库照样种（docs 才走工作区共享）
    expect(r.memory).toBe('created')
    expect(existsSync(path.join(child, 'MEMORY.md'))).toBe(true)
  })

  it('根自身是工作区根（AGENTS.md 带生成标记）→ 也不种单项目版 docs，门禁照常', () => {
    const wsLike = path.join(wsBase, 'self-ws')
    mkdirSync(wsLike, { recursive: true })
    writeFileSync(path.join(wsLike, 'AGENTS.md'), `${WORKSPACE_AGENTS_MARK}\n# 工作区路由\n`, 'utf8')

    const r = ensureScaffold(wsLike)
    expect(r.docsSeeds).toEqual([])
    expect(existsSync(path.join(wsLike, 'docs'))).toBe(false)
    expect(existsSync(path.join(wsLike, '.githooks', 'check.mjs'))).toBe(true)
  })

  it('已有 .gitignore 追加而不破坏原内容', () => {
    writeFileSync(path.join(tmpRoot, '.gitignore'), '*.log\n.aidp/\n', 'utf8')
    const r = ensureScaffold(tmpRoot)
    expect(r.gitignore).toBe('added')
    const text = readFileSync(path.join(tmpRoot, '.gitignore'), 'utf8')
    expect(text).toContain('*.log')
    expect(text).toContain('.aidp/')
    expect(text).toContain('.tmp/')
    expect(text.match(/^\.aidp\/$/gm)?.length).toBe(1)
  })

  it('记忆落点闸合并规则：已有钩子配置追加不破坏 / 已注册只同步脚本 / 显式禁用与坏 JSON 跳过', () => {
    const p = mkdtempSync(path.join(tmpdir(), 'aidp-guard-'))
    rmSync(p, { recursive: true, force: true })
    mkdirSync(path.join(p, '.zcode'), { recursive: true })

    // 场景一：已有人工钩子配置（ai-audit 风格，enabled true，无 matcher 组）→ 追加 guard 组且原样保留
    const userCfg = {
      hooks: {
        enabled: true,
        events: {
          PreToolUse: [{ hooks: [{ type: 'process', command: 'node', args: ['audit.js'] }] }],
          Stop: [{ hooks: [{ type: 'process', command: 'node', args: ['audit.js'] }] }],
        },
      },
    }
    writeFileSync(path.join(p, '.zcode', 'config.json'), JSON.stringify(userCfg, null, 2), 'utf8')
    const r1 = ensureScaffold(p)
    expect(r1.guard).toBe('written')
    const merged = JSON.parse(readFileSync(path.join(p, '.zcode', 'config.json'), 'utf8')) as {
      hooks: { enabled: boolean; events: { PreToolUse: unknown[]; Stop: unknown[] } }
    }
    expect(merged.hooks.events.PreToolUse.length).toBe(2) // 原 ai-audit + guard
    expect(merged.hooks.events.Stop.length).toBe(1) // 未动
    expect(JSON.stringify(merged).includes('audit.js')).toBe(true)

    // 场景二：已注册 guard → present，脚本被改坏会托管同步回最新
    const r2 = ensureScaffold(p)
    expect(r2.guard).toBe('present')
    const script = path.join(p, '.zcode', 'hooks', 'guard-memory.mjs')
    writeFileSync(script, '// 被人改坏\n', 'utf8')
    const r3 = ensureScaffold(p)
    expect(r3.guard).toBe('written') // 脚本同步视为 written
    expect(readFileSync(script, 'utf8')).not.toContain('被人改坏')

    // 场景三：hooks.enabled 显式 false → 尊重跳过
    const p2 = mkdtempSync(path.join(tmpdir(), 'aidp-guard2-'))
    rmSync(p2, { recursive: true, force: true })
    mkdirSync(path.join(p2, '.zcode'), { recursive: true })
    writeFileSync(path.join(p2, '.zcode', 'config.json'), '{"hooks":{"enabled":false,"events":{}}}', 'utf8')
    expect(ensureScaffold(p2).guard).toBe('skipped')

    // 场景四：坏 JSON → 跳过不碰
    const p3 = mkdtempSync(path.join(tmpdir(), 'aidp-guard3-'))
    rmSync(p3, { recursive: true, force: true })
    mkdirSync(path.join(p3, '.zcode'), { recursive: true })
    writeFileSync(path.join(p3, '.zcode', 'config.json'), '{oops', 'utf8')
    expect(ensureScaffold(p3).guard).toBe('skipped')
    expect(readFileSync(path.join(p3, '.zcode', 'config.json'), 'utf8')).toBe('{oops')

    rmSync(p, { recursive: true, force: true })
    rmSync(p2, { recursive: true, force: true })
    rmSync(p3, { recursive: true, force: true })
  })
})

describe('记忆体检（MEMORY.md 巩固门禁）', () => {
  it('无 MEMORY.md → null 不体检；健康记忆 → 空 oversized', () => {
    const none = mkdtempSync(path.join(tmpdir(), 'aidp-mem0-'))
    expect(checkMemoryHygiene(none)).toBeNull()
    writeFileSync(path.join(none, 'MEMORY.md'), '# 记忆\n\n## 踩坑\n\n- [2026-11-12] 短条目一行\n', 'utf8')
    const r = checkMemoryHygiene(none)!
    expect(r.lines).toBe(6)
    expect(r.oversized).toEqual([])
    rmSync(none, { recursive: true, force: true })
  })

  it('超长条目被点名（条目 = 「- [日期]」开头行，非条目长行不计）', () => {
    const p = mkdtempSync(path.join(tmpdir(), 'aidp-mem1-'))
    const long = '- [2026-11-12] ' + '长'.repeat(400)
    writeFileSync(path.join(p, 'MEMORY.md'), '# 记忆\n\n' + long + '\n普通长文本行不计入条目' + 'x'.repeat(500) + '\n- [2026-11-12] 短条目\n', 'utf8')
    const r = checkMemoryHygiene(p)!
    expect(r.oversized.length).toBe(1)
    expect(r.oversized[0]!.line).toBe(3)
    expect(r.oversized[0]!.chars).toBe(long.length)
    expect(r.oversized[0]!.preview.endsWith('…')).toBe(true)
    rmSync(p, { recursive: true, force: true })
  })
})
