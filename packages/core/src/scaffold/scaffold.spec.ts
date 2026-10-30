import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ensureScaffold } from './index.js'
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
    for (const seed of ['docs/requirements/README.md', 'docs/design/index.md', 'docs/process/decisions.md']) {
      expect(existsSync(path.join(tmpRoot, seed)), seed).toBe(true)
    }
    expect(r1.docsSeeds.length).toBe(3)
    expect(r1.memory).toBe('created')
    expect(existsSync(path.join(tmpRoot, 'MEMORY.md'))).toBe(true)
    const memoryText = readFileSync(path.join(tmpRoot, 'MEMORY.md'), 'utf8')
    expect(memoryText).toContain('入库的 agent 记忆')
    expect(memoryText).toContain('## 踩坑')
    expect(readFileSync(path.join(tmpRoot, '.gitignore'), 'utf8')).toContain('.aidp/')

    const r2 = ensureScaffold(tmpRoot)
    expect(r2.gitignore).toBe('present')
    expect(r2.hook).toBe('unchanged')
    expect(r2.checkScript).toBe('unchanged')
    expect(r2.docsSeeds).toEqual([])
    expect(r2.memory).toBe('present')
  })

  it('docs 种子只建不覆盖：人工改过后保持原样，hook/check.mjs 托管同步', () => {
    const idx = path.join(tmpRoot, 'docs/design/index.md')
    writeFileSync(idx, '# 人工的设计登记\n', 'utf8')
    const r = ensureScaffold(tmpRoot)
    expect(r.docsSeeds).toEqual([])
    expect(readFileSync(idx, 'utf8')).toContain('人工的设计登记')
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

  it('已有 .gitignore 追加而不破坏原内容', () => {
    writeFileSync(path.join(tmpRoot, '.gitignore'), '*.log\n', 'utf8')
    const r = ensureScaffold(tmpRoot)
    expect(r.gitignore).toBe('added')
    const text = readFileSync(path.join(tmpRoot, '.gitignore'), 'utf8')
    expect(text).toContain('*.log')
    expect(text).toContain('.aidp/')
  })
})
