import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { findCandidates } from './index.js'

const base = mkdtempSync(path.join(tmpdir(), 'aidp-candidates-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

/** 在扫描根下造一个目录，并写入标记文件（自动补齐父目录） */
function makeDir(rel: string, files: string[]): string {
  const abs = path.join(base, rel)
  mkdirSync(abs, { recursive: true })
  for (const f of files) {
    const target = path.join(abs, f)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, '\n')
  }
  return abs
}

describe('候选项目发现（findCandidates）', () => {
  const goRoot = makeDir('go-svc', ['go.mod', 'main.go'])
  makeDir('webapp', ['package.json'])
  const pyRoot = makeDir('workspace/py-svc', ['pyproject.toml']) // 深一层：父目录无标记 → 下钻后命中
  makeDir('onboarded', ['package.json', path.join('kb', '.manifest.json')]) // 已接入 → 只进舰队
  makeDir('plain', ['index.js']) // 只有源码、无清单无 .git → 非项目
  makeDir(path.join('skipped', 'node_modules', 'lib'), ['package.json']) // node_modules 跳过
  makeDir('monorepo', ['package.json']) // 根有清单 → 命中
  makeDir(path.join('monorepo', 'packages', 'inner'), ['package.json']) // 命中后不下钻，内层不单列

  it('有包清单标记的目录是候选；已接入（含 kb）的不算', () => {
    const out = findCandidates(base, { maxDepth: 2 })
    const roots = out.map((c) => c.root)
    expect(roots).toContain(goRoot)
    expect(roots).toContain(pyRoot)
    expect(roots).not.toContain(path.join(base, 'onboarded'))
    expect(roots).not.toContain(path.join(base, 'plain'))
  })

  it('忽略目录不进候选；命中后不下钻（子目录不再单列）', () => {
    const out = findCandidates(base, { maxDepth: 2 })
    const roots = out.map((c) => c.root)
    expect(roots).not.toContain(path.join(base, 'skipped', 'node_modules', 'lib'))
    expect(roots).toContain(path.join(base, 'monorepo'))
    expect(roots).not.toContain(path.join(base, 'monorepo', 'packages', 'inner'))
  })

  it('markers 报出识别依据', () => {
    const out = findCandidates(base, { maxDepth: 2 })
    const go = out.find((c) => c.root === goRoot)
    expect(go?.name).toBe('go-svc')
    expect(go?.markers).toContain('go.mod')
  })
})
