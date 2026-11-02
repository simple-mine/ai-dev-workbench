import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { generateKb } from '../kbgen/generate.js'
import { emptyBundle } from '../model/facts.js'
import { detectWorkspace, ensureWorkspaceAgents, groupWorkspaces, renderWorkspaceAgents, sharedNamePrefix, workspaceRepos } from './index.js'

const base = mkdtempSync(path.join(tmpdir(), 'aidp-workspace-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

function makeDir(rel: string, files: string[] = []): string {
  const abs = path.join(base, rel)
  mkdirSync(abs, { recursive: true })
  for (const f of files) {
    const target = path.join(abs, f)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, '\n')
  }
  return abs
}

describe('工作区探测（detectWorkspace）', () => {
  it('目录下 ≥2 个独立项目 → 工作区；单项目/自身是项目 → 不是', async () => {
    const ws = makeDir('group-a', [])
    makeDir(path.join('group-a', 'svc-be'), ['pom.xml', path.join('.git', 'config')])
    makeDir(path.join('group-a', 'web-fe'), [path.join('.git', 'config'), 'src/main/x.js'])
    const single = makeDir('group-b', [])
    makeDir(path.join('group-b', 'only-one'), ['go.mod'])
    const projectRoot = makeDir('plain-project', ['package.json'])

    const detected = detectWorkspace(ws)
    expect(detected?.projects.map((p) => p.dir)).toEqual(['svc-be', 'web-fe'])
    expect(detectWorkspace(single)).toBeNull()
    expect(detectWorkspace(projectRoot)).toBeNull()
  })

  it('已接入（kb）与未接入混排：onboarded 标记正确，渲染为根级 kb 统管（集中式）', () => {
    const ws = makeDir('group-c', [])
    makeDir(path.join('group-c', 'old-svc'), ['go.mod', path.join('kb', '.manifest.json')])
    makeDir(path.join('group-c', 'new-web'), ['package.json'])
    const detected = detectWorkspace(ws)
    expect(detected?.projects.find((p) => p.dir === 'old-svc')?.onboarded).toBe(true)
    expect(detected?.projects.find((p) => p.dir === 'new-web')?.onboarded).toBe(false)
    const md = renderWorkspaceAgents(detected!)
    expect(md).toContain('group-c 工作区（2 个独立仓库 · 根级 kb 统管）')
    expect(md).toContain('`old-svc/`')
    expect(md).toContain('唯一的 AGENTS.md')
    expect(md).toContain('git -C')
    // 集中式话术：不再有分布式表述
    expect(md).not.toContain('各自独立维护')
    expect(md).not.toContain('未接入')
  })
})

describe('工作区路由生成（ensureWorkspaceAgents）', () => {
  it('无 AGENTS.md → created（git init + 共享 docs 种子 + gitignore 子仓库）；重复执行 → unchanged；人工文件 → protected', async () => {
    const ws = makeDir('group-d', [])
    makeDir(path.join('group-d', 'be'), ['pom.xml'])
    makeDir(path.join('group-d', 'fe'), ['package.json'])

    const first = await ensureWorkspaceAgents(ws)
    expect(first?.action).toBe('created')
    expect(first?.git).toBe('initialized')
    expect(first?.docsSeeds.sort()).toEqual(['docs/design/index.md', 'docs/process/decisions.md', 'docs/requirements/README.md'].sort())
    const agents = readFileSync(path.join(ws, 'AGENTS.md'), 'utf8')
    expect(agents).toContain('知识分层')
    expect(agents).toContain('工作区仓库')
    expect(agents).toContain('MEMORY.md')
    expect(agents).toContain('kb 落工作区根，按区域分桶')
    const gi = readFileSync(path.join(ws, '.gitignore'), 'utf8')
    expect(gi).toContain('be/')
    expect(gi).toContain('fe/')

    const again = await ensureWorkspaceAgents(ws)
    expect(again?.action).toBe('unchanged')
    expect(again?.git).toBe('present')

    const manual = path.join(ws, 'AGENTS.md')
    writeFileSync(manual, '# 人工写的说明\n', 'utf8')
    const protectedRun = await ensureWorkspaceAgents(ws)
    expect(protectedRun?.action).toBe('protected')
    const forced = await ensureWorkspaceAgents(ws, { force: true })
    expect(forced?.action).toBe('updated')
  })

  it('工作区模式下子仓库 generateKb：AGENTS.md 文档路由指向 ../docs，不建本仓库 docs', async () => {
    const ws = makeDir('group-f', [])
    const beRoot = makeDir(path.join('group-f', 'svc'), ['pom.xml'])
    makeDir(path.join('group-f', 'web'), ['package.json'])
    const report = await ensureWorkspaceAgents(ws)
    expect(report?.action).toBe('created')

    generateKb(beRoot, 'svc', emptyBundle('svc'), null, {})
    const agents = readFileSync(path.join(beRoot, 'AGENTS.md'), 'utf8')
    expect(agents).toContain('../docs/requirements/')
    expect(agents).toContain('工作区共享')
    expect(agents).not.toContain('需求与设计内容归本项目自管')
    expect(existsSync(path.join(beRoot, 'docs'))).toBe(false)
  })

  it('不是工作区 → null', async () => {
    const plain = makeDir('group-e/not-ws', [])
    makeDir(path.join('group-e/not-ws', 'solo'), ['go.mod'])
    expect(await ensureWorkspaceAgents(plain)).toBeNull()
  })
})

describe('多仓库工作区子仓库发现（workspaceRepos）', () => {
  it('一级子目录中含 .git 的才算代码子仓库；隐藏目录跳过', () => {
    const ws = makeDir('group-repos', [])
    makeDir(path.join('group-repos', 'server'), ['pom.xml', path.join('.git', 'config')])
    makeDir(path.join('group-repos', 'web'), ['package.json', path.join('.git', 'config')])
    makeDir(path.join('group-repos', 'docs-only'), ['index.md'])
    makeDir(path.join('group-repos', '.cache'), [path.join('.git', 'config')])
    expect(workspaceRepos(ws)).toEqual(['server', 'web'])
  })

  it('集中式形态：根持 kb 但子目录 ≥2 独立 git 仓库 → 仍是工作区（detectWorkspace 放行）', () => {
    const ws = makeDir('group-central', [path.join('kb', '.manifest.json')])
    makeDir(path.join('group-central', 'server'), ['pom.xml', path.join('.git', 'config')])
    makeDir(path.join('group-central', 'web'), ['package.json', path.join('.git', 'config')])
    const detected = detectWorkspace(ws)
    expect(detected?.projects.map((p) => p.dir)).toEqual(['server', 'web'])
    // 对照：单仓库项目（有 kb、无独立子仓库）仍判为项目不是工作区
    const solo = makeDir('group-solo', [path.join('kb', '.manifest.json'), 'go.mod'])
    makeDir(path.join('group-solo', 'pkg'), ['x.go'])
    expect(detectWorkspace(solo)).toBeNull()
  })
})

describe('工作区分组（groupWorkspaces）', () => {
  it('中间层目录：同父 ≥2 项目聚成组；父自身是项目（monorepo）排除', () => {
    const scanRoot = makeDir('scan-root', [])
    const wsChildA = makeDir(path.join('scan-root', 'ws1', 'proj-a'), ['go.mod'])
    const wsChildB = makeDir(path.join('scan-root', 'ws1', 'proj-b'), ['package.json'])
    const topProject = makeDir(path.join('scan-root', 'top'), ['go.mod'])
    const monoInner = makeDir(path.join('scan-root', 'mono', 'inner'), ['package.json'])
    makeDir('scan-root/mono', ['pom.xml']) // mono 自身是项目 → 不算工作区

    const groups = groupWorkspaces(scanRoot, [wsChildA, wsChildB, topProject, monoInner])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.name).toBe('ws1')
    expect(groups[0]?.projectRoots.sort()).toEqual([wsChildA, wsChildB].sort())
  })

  it('扫描根直接子项目：共享业务前缀才聚组（存放区不误聚）', () => {
    const scanRoot = makeDir('scan-root2', [])
    makeDir(path.join('scan-root2', 'monitor-dtjk-server'), ['pom.xml'])
    makeDir(path.join('scan-root2', 'monitor-dtjk-web'), ['package.json'])
    makeDir(path.join('scan-root2', 'ai-dev-workbench'), ['package.json'])
    makeDir(path.join('scan-root2', 'ontology-workbench'), ['package.json'])

    const groups = groupWorkspaces(scanRoot, [
      path.join(scanRoot, 'monitor-dtjk-server'),
      path.join(scanRoot, 'monitor-dtjk-web'),
      path.join(scanRoot, 'ai-dev-workbench'),
      path.join(scanRoot, 'ontology-workbench'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.name).toBe('monitor-dtjk')
    expect(groups[0]?.projectRoots).toHaveLength(2)
  })

  it('公共前缀判定：跨段前缀命中、无关联名不命中', () => {
    expect(sharedNamePrefix(['monitor-dtjk-server', 'monitor-dtjk-web'])).toBe('monitor-dtjk')
    expect(sharedNamePrefix(['ai-dev-workbench', 'ontology-workbench', 'ZCode-WorkSpec'])).toBeNull()
    expect(sharedNamePrefix(['onlyone'])).toBeNull()
  })
})
