import { appendFileSync, mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { generateKb } from '../kbgen/generate.js'
import { emptyBundle } from '../model/facts.js'
import {
  WORKSPACE_AGENTS_MARK,
  detectWorkspace,
  ensureWorkspaceAgents,
  groupWorkspaces,
  isCentralWorkspaceRoot,
  renderWorkspaceAgents,
  sharedNamePrefix,
  workspaceRepos,
} from './index.js'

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
    expect(md).toContain('临时产物纪律')
    expect(md).toContain('.tmp/<票号或主题>/')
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
    expect(first?.docsSeeds.sort()).toEqual(['docs/README.md', 'docs/process/decisions.md'].sort())
    const agents = readFileSync(path.join(ws, 'AGENTS.md'), 'utf8')
    expect(agents).toContain('知识分层')
    expect(agents).toContain('工作区仓库')
    expect(agents).toContain('MEMORY.md')
    expect(agents).toContain('kb 落工作区根，按区域分桶')
    expect(agents).toContain('.tmp/<票号或主题>/')
    const gi = readFileSync(path.join(ws, '.gitignore'), 'utf8')
    expect(gi).toContain('be/')
    expect(gi).toContain('fe/')
    // 根级 kb 本地模式不入库（基线走 manifest.repos 逐仓判定）
    expect(gi).toContain('kb/')
    // agent 临时产物统一 .tmp/ 且不入库
    expect(gi).toContain('.tmp/')

    const again = await ensureWorkspaceAgents(ws)
    expect(again?.action).toBe('unchanged')
    expect(again?.git).toBe('present')

    // 幂等追加的换行分隔：尾部已有其他块（如 .aidp/）时，新增子仓/根级 kb 也必须独占一行，不串行
    appendFileSync(path.join(ws, '.gitignore'), '\n# aidp 解析缓存\n.aidp/\n', 'utf8')
    makeDir(path.join('group-d', 'extra-svc'), ['go.mod', path.join('.git', 'config')])
    const third = await ensureWorkspaceAgents(ws)
    expect(third?.action).toBe('updated')
    const giLines = readFileSync(path.join(ws, '.gitignore'), 'utf8').split(/\r?\n/)
    expect(giLines).toContain('kb/')
    expect(giLines).toContain('extra-svc/')
    expect(giLines).toContain('.aidp/')
    expect(giLines).toContain('.tmp/')
    expect(giLines.some((l) => l !== '.aidp/' && l.includes('.aidp/'))).toBe(false)
    expect(giLines.filter((l) => l === '.tmp/').length).toBe(1)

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
    expect(agents).toContain('../docs/README.md')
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

describe('集中式工作区根识别（isCentralWorkspaceRoot）与扫描根整体分组', () => {
  it('kb/ 下预置 git 知识桶仓 → 集中式根；项目存放区（无根级 kb/AGENTS 标记）→ 不是', () => {
    const central = makeDir('central-ws', [])
    makeDir(path.join('central-ws', 'ai-audit'), ['package.json', path.join('.git', 'config')])
    makeDir(path.join('central-ws', 'be-audit'), ['pom.xml', path.join('.git', 'config')])
    makeDir(path.join('central-ws', 'kb', 'be-kb'), [path.join('.git', 'config'), 'README.md'])
    expect(isCentralWorkspaceRoot(central)).toBe(true)

    // 存放区：同样 ≥2 项目直挂，但没有根级 kb 桶/AGENTS 标记 → 不当工作区（无关项目不误聚）
    const storage = makeDir('storage-area', [])
    makeDir(path.join('storage-area', 'alpha'), ['package.json', path.join('.git', 'config')])
    makeDir(path.join('storage-area', 'beta'), ['go.mod', path.join('.git', 'config')])
    expect(isCentralWorkspaceRoot(storage)).toBe(false)
  })

  it('已集中式接入（根 kb/.manifest.json）或根 AGENTS.md 带生成标记 → 集中式根', () => {
    const onboardedCentral = makeDir('central-on', [path.join('kb', '.manifest.json')])
    makeDir(path.join('central-on', 'web'), ['package.json', path.join('.git', 'config')])
    makeDir(path.join('central-on', 'svc'), ['pom.xml', path.join('.git', 'config')])
    expect(isCentralWorkspaceRoot(onboardedCentral)).toBe(true)

    const marked = makeDir('central-marked', [])
    makeDir(path.join('central-marked', 'fe'), ['package.json'])
    makeDir(path.join('central-marked', 'be'), ['pom.xml'])
    writeFileSync(path.join(marked, 'AGENTS.md'), `${WORKSPACE_AGENTS_MARK}\n# 工作区路由\n`, 'utf8')
    expect(isCentralWorkspaceRoot(marked)).toBe(true)
  })

  it('groupWorkspaces：扫描根本身是集中式工作区 → 唯一一组收编直接子仓（不再拆独立项目、kb 桶仓不聚组）', () => {
    const scanRoot = makeDir('scan-central', [])
    const ai = makeDir(path.join('scan-central', 'ai-audit'), ['package.json', path.join('.git', 'config')])
    const skill = makeDir(path.join('scan-central', 'ai-dev-skill'), ['package.json', path.join('.git', 'config')])
    const be = makeDir(path.join('scan-central', 'be-audit'), ['pom.xml', path.join('.git', 'config')])
    const fe = makeDir(path.join('scan-central', 'fe-audit'), ['package.json', path.join('.git', 'config')])
    makeDir(path.join('scan-central', 'kb', 'be-kb'), [path.join('.git', 'config')])
    makeDir(path.join('scan-central', 'kb', 'fe-kb'), [path.join('.git', 'config'), 'package.json'])

    const groups = groupWorkspaces(scanRoot, [
      ai,
      skill,
      be,
      fe,
      path.join(scanRoot, 'kb', 'be-kb'),
      path.join(scanRoot, 'kb', 'fe-kb'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.root).toBe(scanRoot)
    expect(groups[0]?.name).toBe('scan-central')
    expect(groups[0]?.projectRoots.sort()).toEqual([ai, skill, be, fe].sort())
  })
})
