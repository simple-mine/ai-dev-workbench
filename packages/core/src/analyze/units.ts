import path from 'node:path'
import type { Area } from '../model/version.js'
import type { ProbeReport } from '../probe/report.js'
import { areaOfDir } from '../probe/report.js'
import { isSourceFile } from '../probe/walk.js'

export type UnitKind = 'components' | 'common' | 'wiring' | 'standards' | 'pages' | 'survey' | 'domains'

export interface AnalysisUnit {
  id: string
  kind: UnitKind
  area: Area
  title: string
  goal: string
  scopeDirs: string[]
  /** 相对项目根的取证文件（有界） */
  evidenceFiles: string[]
}

const GOALS: Record<UnitKind, string> = {
  components:
    '识别可复用组件：名称、职责、对外 API 面（props/参数/事件/导出）、装配要点。每个组件一条事实，id 用 comp-<小写连字符名>。',
  common:
    '识别公共方法/工具函数：签名、声明位置、用途与使用约束（谁该用、什么时候用）。id 用 cm-<小写连字符名>。',
  wiring:
    '识别第三方/外部服务接线：每个外部服务一条事实（服务短名、协议、baseUrl 或其环境变量、鉴权/签名方式、全部出站端点、客户端代码位置）。id 用 wiring-<服务名>。',
  standards:
    '从代码与配置中归纳编码规范：统一信封、分页约定、命名习惯、分层结构、错误处理等可执行规则。每条规则必须给代码证据。id 用 std-<主题>。',
  pages:
    '识别页面/路由：每个页面一条事实（名称、路由、用到的组件、职责）。id 用 page-<小写连字符名>。',
  survey:
    '自由侦察：项目没有明显的组件/公共方法目录结构时，从取证文件中提取任何值得沉淀的组件、公共方法、接线与规范事实。',
  domains:
    '识别业务域事实：从入口类与流程/单据/状态枚举中提取业务域——每个业务域一条事实（name 用业务中文名，summary 概括入口根路径与单据/流程构成）；items 列可核事实（入口端点分组、流程类型常量、状态枚举、业务规则常量），每条 item 的 refs 必须填代码里真实存在、且能在 evidence 所引行号内逐字命中的标识符/路径/注解原文（merge 时机器校验，命中不了直接丢弃）。只收代码可证事实，禁止推断与臆造。id 用 dom-<小写连字符名>。',
}

/** 入口类文件名启发式：Controller/Resource/Endpoint（多语言）+ Java 的 Provider（Spring/Dubbo 门面） */
const ENTRY_FILE_RE = /[^/]*(?:controller|resource|endpoint)\.(?:java|kt|cs|py|go|rb|ts|js)$/i
const JAVA_PROVIDER_RE = /[^/]*provider\.java$/i

function isEntryFile(p: string): boolean {
  return ENTRY_FILE_RE.test(p) || JAVA_PROVIDER_RE.test(p)
}

const LINT_BASENAMES = [
  'tsconfig.json', 'jsconfig.json', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml',
  'eslint.config.js', 'eslint.config.mjs', '.prettierrc', '.prettierrc.json', 'prettier.config.js',
  '.editorconfig', 'checkstyle.xml', 'setup.cfg', 'pyproject.toml', 'Makefile', 'Dockerfile',
  '.eslintrc', '.ruff.toml', 'ruff.toml', 'go.mod',
]

function filesUnder<T extends { path: string }>(files: T[], dirs: string[]): T[] {
  if (dirs.length === 0) return []
  return files.filter((f) => dirs.some((d) => f.path === d || f.path.startsWith(d + '/')))
}

function takeSmallest(files: { path: string; size: number }[], limit: number): string[] {
  return [...files].sort((a, b) => a.size - b.size).slice(0, limit).map((f) => f.path).sort()
}

/** 实际规划入口：需要项目文件清单（含大小）与探测报告 */
export function planUnitsWithFiles(
  report: ProbeReport,
  files: { path: string; size: number }[],
  opts?: { maxEvidencePerUnit?: number },
): AnalysisUnit[] {
  const cap = opts?.maxEvidencePerUnit ?? 24
  const sourceFiles = files.filter((f) => isSourceFile(f.path))
  const entryFiles = sourceFiles.filter((f) => isEntryFile(f.path))
  const units: AnalysisUnit[] = []

  const dirsOf = (dirs: string[], area: Area): string[] =>
    dirs.filter((d) => areaOfDir(d, { feRoot: report.feRoot, beRoot: report.beRoot, areas: report.areas }) === area)

  for (const area of report.areas) {
    const componentDirs = dirsOf(report.candidates.componentDirs, area)
    const pageDirs = dirsOf(report.candidates.pageDirs, area)
    const commonDirs = dirsOf(report.candidates.commonDirs, area)
    const serviceDirs = dirsOf(report.candidates.serviceDirs, area)

    // 组件单元：候选目录优先；fe 区无候选目录时退到区域根 src
    let compScope = componentDirs
    if (compScope.length === 0 && area === 'fe') {
      const root = report.feRoot ? `${report.feRoot}/src` : 'src'
      compScope = files.some((f) => f.path.startsWith(root + '/')) ? [root] : []
    }
    if (compScope.length > 0) {
      const evidence = takeSmallest(filesUnder(sourceFiles, compScope), cap)
      if (evidence.length > 0) {
        units.push({
          id: `components-${area}`,
          kind: 'components',
          area,
          title: `${area === 'fe' ? '前端' : area === 'be' ? '后端' : '代码'}可复用组件清单`,
          goal: GOALS.components,
          scopeDirs: compScope,
          evidenceFiles: evidence,
        })
      }
    }

    // 公共方法单元
    if (commonDirs.length > 0) {
      const evidence = takeSmallest(filesUnder(sourceFiles, commonDirs), cap)
      if (evidence.length > 0) {
        units.push({
          id: `common-${area}`,
          kind: 'common',
          area,
          title: `${area === 'fe' ? '前端' : area === 'be' ? '后端' : '代码'}公共方法清单`,
          goal: GOALS.common,
          scopeDirs: commonDirs,
          evidenceFiles: evidence,
        })
      }
    }

    // 接线单元：服务目录 + 配置文件
    const wiringEvidence = [
      ...takeSmallest(filesUnder(sourceFiles, serviceDirs), Math.min(cap, 20)),
      ...report.configHints
        .filter((h) => h.kind === 'env' || h.kind === 'app-config')
        .map((h) => h.file),
    ]
    if (wiringEvidence.length > 0) {
      units.push({
        id: `wiring-${area}`,
        kind: 'wiring',
        area,
        title: `${area === 'fe' ? '前端' : area === 'be' ? '后端' : '代码'}第三方/外部服务接线`,
        goal: GOALS.wiring,
        scopeDirs: serviceDirs,
        evidenceFiles: [...new Set(wiringEvidence)].slice(0, cap + 4),
      })
    }

    // 规范单元：lint/构建配置 + 代表性源码
    const lintFiles = files
      .map((f) => f.path)
      .filter((p) => LINT_BASENAMES.includes(p.split('/').pop() ?? '') || p.includes('/.github/workflows/'))
      .slice(0, 8)
    const sampleDirs = commonDirs.length > 0 ? commonDirs : compScope
    const samples = takeSmallest(filesUnder(sourceFiles, sampleDirs), 6)
    const entries = report.candidates.entryPoints.slice(0, 3)
    const stdEvidence = [...new Set([...lintFiles, ...samples, ...entries])].slice(0, 20)
    if (stdEvidence.length > 0) {
      units.push({
        id: `standards-${area}`,
        kind: 'standards',
        area,
        title: `${area === 'fe' ? '前端' : area === 'be' ? '后端' : '代码'}编码规范归纳`,
        goal: GOALS.standards,
        scopeDirs: [],
        evidenceFiles: stdEvidence,
      })
    }

    // 页面单元
    if (pageDirs.length > 0) {
      const evidence = takeSmallest(filesUnder(sourceFiles, pageDirs), cap)
      if (evidence.length > 0) {
        units.push({
          id: `pages-${area}`,
          kind: 'pages',
          area,
          title: '页面/路由清单',
          goal: GOALS.pages,
          scopeDirs: pageDirs,
          evidenceFiles: evidence,
        })
      }
    }

    // 业务域单元：入口类文件（Controller/Provider 等）为取证，提取单据/流程/状态等可证业务事实。
    // 入口类超过单单元取证上限时按模块目录分桶成多个单元（目录保持完整、路径字典序稳定），
    // 覆盖全部入口类而不是只取最大的 cap 个——漏桶就是漏业务域
    const areaEntryFiles = entryFiles.filter((f) => areaOfDir(path.dirname(f.path), { feRoot: report.feRoot, beRoot: report.beRoot, areas: report.areas }) === area)
    if (areaEntryFiles.length > 0) {
      const byDir = new Map<string, { path: string; size: number }[]>()
      for (const f of areaEntryFiles) {
        const dir = path.dirname(f.path)
        const list = byDir.get(dir) ?? []
        list.push(f)
        byDir.set(dir, list)
      }
      const chunks: { path: string; size: number }[][] = []
      let cur: { path: string; size: number }[] = []
      for (const [, files] of [...byDir.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        for (let i = 0; i < files.length; i += cap) {
          const seg = files.slice(i, i + cap).sort((a, b) => a.path.localeCompare(b.path))
          if (cur.length > 0 && cur.length + seg.length > cap) {
            chunks.push(cur)
            cur = []
          }
          cur.push(...seg)
        }
      }
      if (cur.length > 0) chunks.push(cur)
      chunks.forEach((chunk, i) => {
        const evidence = chunk.map((f) => f.path).sort()
        units.push({
          id: chunks.length === 1 ? `domains-${area}` : `domains-${area}-${i + 1}`,
          kind: 'domains',
          area,
          title: `${area === 'fe' ? '前端' : area === 'be' ? '后端' : '代码'}业务域事实提取${chunks.length > 1 ? `（${i + 1}/${chunks.length}）` : ''}`,
          goal: GOALS.domains,
          scopeDirs: [...new Set(evidence.map((f) => path.dirname(f)))].slice(0, 8),
          evidenceFiles: evidence,
        })
      })
    }
  }

  // 兜底：一个单元都没有（陌生结构项目）→ survey
  if (units.length === 0) {
    const evidence = takeSmallest(sourceFiles, 40)
    units.push({
      id: 'survey-code',
      kind: 'survey',
      area: 'code',
      title: '项目自由侦察',
      goal: GOALS.survey,
      scopeDirs: [],
      evidenceFiles: evidence,
    })
  }
  return units
}

/** 回写场景：只针对变更文件生成定向分析单元 */
export function planUnitsForFiles(
  report: ProbeReport,
  changed: { status: 'A' | 'M' | 'D'; path: string }[],
  opts?: { maxEvidencePerUnit?: number },
): AnalysisUnit[] {
  const cap = opts?.maxEvidencePerUnit ?? 24
  const exists = changed.filter((c) => c.status !== 'D').map((c) => c.path)
  if (exists.length === 0) return []

  const inDirs = (p: string, dirs: string[]): boolean => dirs.some((d) => p === d || p.startsWith(d + '/'))
  const classify = (p: string): UnitKind => {
    if (isEntryFile(p)) return 'domains'
    if (inDirs(p, report.candidates.componentDirs)) return 'components'
    if (inDirs(p, report.candidates.commonDirs)) return 'common'
    if (inDirs(p, report.candidates.serviceDirs)) return 'wiring'
    if (inDirs(p, report.candidates.pageDirs)) return 'pages'
    return 'survey'
  }

  const byKind = new Map<UnitKind, string[]>()
  for (const p of exists) {
    const kind = classify(p)
    const list = byKind.get(kind) ?? []
    list.push(p)
    byKind.set(kind, list)
  }

  const units: AnalysisUnit[] = []
  for (const [kind, paths] of byKind) {
    const area = areaOfDir(paths[0] ?? '', { feRoot: report.feRoot, beRoot: report.beRoot, areas: report.areas })
    units.push({
      id: `wb-${kind}-${area}`,
      kind,
      area,
      title: `回写定向分析（${kind}）`,
      goal: GOALS[kind],
      scopeDirs: [],
      evidenceFiles: paths.slice(0, cap),
    })
  }
  return units
}
