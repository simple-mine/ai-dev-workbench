import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { FactsBundle } from '../model/facts.js'
import { GENERATOR_TAG } from '../model/version.js'
import { detectGates } from '../probe/gates.js'
import type { ProbeReport } from '../probe/report.js'
import { isAidpGenerated, parseFrontmatter } from './frontmatter.js'
import { WORKSPACE_AGENTS_MARK } from '../workspace/index.js'
import {
  loadManifest,
  saveManifest,
  type KbManifest,
  type KbManifestEntry,
} from './manifest.js'
import {
  planKbEntries,
  type PlannedKbEntry,
} from './plan.js'
import {
  AGENTS_GENERATED_MARK,
  AGENTS_MANUAL_BEGIN,
  extractAgentsManualBlock,
  renderAgentsAppend,
  renderAgentsMd,
  renderAreaReadme,
  renderCommon,
  renderComponent,
  renderDomain,
  renderFlow,
  renderKbRoot,
  renderStandards,
  renderWiring,
  type KbKind,
  type KbPathMap,
} from './render.js'

function emptyProbe(projectRoot: string): ProbeReport {
  return {
    rootPath: projectRoot,
    probedAt: '',
    fileCount: 0,
    languages: [],
    manifests: [],
    configHints: [],
    envKeys: [],
    areas: ['code'],
    feRoot: '',
    beRoot: '',
    candidates: { componentDirs: [], pageDirs: [], commonDirs: [], serviceDirs: [], entryPoints: [] },
    dirProfile: [],
    git: { isRepo: false, branch: '', head: '' },
  }
}

export interface GenerateOptions {
  dryRun?: boolean
  /** 覆盖人工写的文件（curated 条目仍然永不覆盖） */
  force?: boolean
  /** 只刷新这些条目（外加索引类 kb-root/area-readme） */
  onlyEntryIds?: Set<string>
  /** 是否处理 AGENTS.md（回写场景默认不动） */
  includeAgents?: boolean
  /** 本次生成对应的源码 HEAD：写入 manifest.head，本地模式（kb 不入库）门禁以此为知识基线 */
  head?: string
  /** 多仓库工作区（根级 kb 统管）：各子仓库当前 HEAD，写入 manifest.repos 逐仓基线；单仓库项目不传 */
  repoHeads?: Record<string, string>
}

export interface ProtectedFile {
  path: string
  reason: 'curated' | 'hand-written'
}

export interface GenerateReport {
  planned: PlannedKbEntry[]
  written: string[]
  unchanged: string[]
  protected: ProtectedFile[]
  /** 本次回收的过期/无登记生成文档（换 id/改名残留）；dry-run 时为将回收清单 */
  removed: string[]
  manifest: KbManifest
  agents: 'created' | 'updated' | 'unchanged' | 'append-suggested' | 'skipped'
}

function renderEntry(
  entry: PlannedKbEntry,
  project: string,
  bundle: FactsBundle,
  probe: ProbeReport | null,
  paths: KbPathMap,
): string {
  switch (entry.kind) {
    case 'kb-root':
      return renderKbRoot(project, bundle, probe, paths)
    case 'standards':
      return renderStandards(bundle)
    case 'area-readme':
      return renderAreaReadme(entry.entryId.replace(/^area-/, '') as 'fe' | 'be' | 'code', bundle, paths)
    case 'common': {
      const area = entry.entryId.replace(/^common-/, '') as 'fe' | 'be' | 'code'
      return renderCommon(area, bundle.commonMethods.filter((m) => m.area === area))
    }
    case 'component': {
      const fact = bundle.components.find((c) => `component-${c.id}` === entry.entryId)
      return fact ? renderComponent(fact) : `<!-- 组件事实缺失：${entry.entryId} -->\n`
    }
    case 'wiring': {
      const fact = bundle.wirings.find((w) => `wiring-${w.id}` === entry.entryId)
      return fact ? renderWiring(fact) : `<!-- 接线事实缺失：${entry.entryId} -->\n`
    }
    case 'domain': {
      const fact = bundle.domains.find((d) => `domain-${d.id}` === entry.entryId)
      return fact ? renderDomain(fact) : `<!-- 业务域事实缺失：${entry.entryId} -->\n`
    }
    case 'flow': {
      const fact = bundle.flows.find((f) => `flow-${f.id}` === entry.entryId)
      return fact ? renderFlow(fact) : `<!-- 业务流程事实缺失：${entry.entryId} -->\n`
    }
    default:
      return ''
  }
}

/**
 * 把事实包生成到项目仓库的 kb/（含 AGENTS.md）。
 * 写保护规则：
 *  - frontmatter 无 aidp 生成标记 → 人工文件，默认保护，force 可覆盖
 *  - 有生成标记且 curated: true → 人工润色过，永不覆盖（只报告待同步）
 */
export function generateKb(
  projectRoot: string,
  project: string,
  bundle: FactsBundle,
  probe: ProbeReport | null,
  opts: GenerateOptions = {},
): GenerateReport {
  const only = opts.onlyEntryIds ?? null
  const all = planKbEntries(project, bundle, probe)
  // 链接与落盘同源：即使 only 定向刷新，索引页也要拿到全量条目的计划路径
  const paths: KbPathMap = new Map(all.map((e) => [e.entryId, e.relPath]))
  const planned = all.filter(
    (e) =>
      !only ||
      only.has(e.entryId) ||
      e.kind === 'kb-root' ||
      e.kind === 'area-readme',
  )

  const old = loadManifest(projectRoot)
  const oldById = new Map(old.entries.map((e) => [e.id, e]))
  const written: string[] = []
  const unchanged: string[] = []
  const protectedFiles: ProtectedFile[] = []
  const removed: string[] = []

  const nextEntries: KbManifestEntry[] = []

  for (const entry of planned) {
    const relPath = entry.relPath
    const abs = path.join(projectRoot, relPath)
    const content = renderEntry(entry, project, bundle, probe, paths)
    let action: 'write' | 'unchanged' | 'protected' = 'write'

    if (existsSync(abs)) {
      const existing = readFileSync(abs, 'utf8')
      const fm = parseFrontmatter(existing)
      if (isAidpGenerated(fm)) {
        if (fm.curated === true) {
          action = 'protected'
          protectedFiles.push({ path: relPath, reason: 'curated' })
        } else if (existing === content) {
          action = 'unchanged'
        }
      } else if (!opts.force) {
        action = 'protected'
        protectedFiles.push({ path: relPath, reason: 'hand-written' })
      } else if (existing === content) {
        action = 'unchanged'
      }
    }

    if (action === 'write' && !opts.dryRun) {
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, content, 'utf8')
    }
    if (action === 'write') written.push(relPath)
    else if (action === 'unchanged') unchanged.push(relPath)

    // manifest：纯登记索引（无指纹）；受保护的人工文件视为 curated
    const prev = oldById.get(entry.entryId)
    const isCurated = action === 'protected'
    nextEntries.push({
      id: entry.entryId,
      path: relPath,
      kind: entry.kind,
      curated: isCurated || (prev?.curated ?? false),
      generator: GENERATOR_TAG,
      updatedAt: new Date().toISOString(),
    })
  }

  // 登记对账：全量计划内但本次 only 未刷新的条目，登记原样保留；
  // 计划外的孤儿条目分拣——人工文件/curated 保留登记，纯生成物连文件一起回收（换 id/改名不再滞留旧文档）
  const plannedIds = new Set(nextEntries.map((e) => e.id))
  const fullPlanIds = new Set(all.map((e) => e.entryId))
  const plannedPaths = new Set(planned.map((e) => e.relPath))
  for (const prev of old.entries) {
    if (plannedIds.has(prev.id)) continue
    if (fullPlanIds.has(prev.id)) {
      nextEntries.push({ ...prev, generator: prev.generator })
      continue
    }
    const abs = path.join(projectRoot, prev.path)
    let keepAsCurated = false
    if (existsSync(abs)) {
      const fm = parseFrontmatter(readFileSync(abs, 'utf8'))
      keepAsCurated = !isAidpGenerated(fm) || fm.curated === true
    }
    if (keepAsCurated) {
      nextEntries.push({ ...prev, curated: true })
    } else if (plannedPaths.has(prev.path)) {
      // 旧路径已被本次计划的新条目接管（换 id 后同路径落盘）：文件是新内容，只淘汰登记，不删文件
    } else {
      if (!opts.dryRun && existsSync(abs)) unlinkSync(abs)
      removed.push(prev.path)
    }
  }

  let agents: GenerateReport['agents'] = 'skipped'
  if (opts.includeAgents !== false) {
    const agentsAbs = path.join(projectRoot, 'AGENTS.md')
    const gates = detectGates(projectRoot, probe ?? emptyProbe(projectRoot))
    // 父目录是 aidp 多仓库工作区 → 业务文档路由指向工作区共享 docs/
    const parentAgents = path.join(projectRoot, '..', 'AGENTS.md')
    const docsRoot =
      existsSync(parentAgents) && readFileSync(parentAgents, 'utf8').includes(WORKSPACE_AGENTS_MARK)
        ? '../docs'
        : undefined
    const agentsContent = (manualBlock?: string) =>
      renderAgentsMd(project, bundle, probe, { gates, manualBlock, docsRoot }, paths)
    if (!existsSync(agentsAbs)) {
      if (!opts.dryRun) writeFileSync(agentsAbs, agentsContent(), 'utf8')
      written.push('AGENTS.md')
      agents = 'created'
    } else {
      const existing = readFileSync(agentsAbs, 'utf8')
      // 人工维护区：标记之间的内容原样保留，托管内容照常更新
      const manual = extractAgentsManualBlock(existing)
      const next = agentsContent(manual)
      if (existing === next) {
        unchanged.push('AGENTS.md')
        agents = 'unchanged'
      } else if (
        existing.includes(AGENTS_GENERATED_MARK) ||
        existing.includes(AGENTS_MANUAL_BEGIN) ||
        existing.includes('本文件由 aidp 生成') || // v1.0 旧版生成标记，兼容自更新
        opts.force
      ) {
        if (!opts.dryRun) writeFileSync(agentsAbs, next, 'utf8')
        written.push('AGENTS.md')
        agents = 'updated'
      } else {
        // 人工 AGENTS.md：不覆盖，给追加建议稿
        const appendRel = 'AGENTS-kb-append.md'
        const appendAbs = path.join(projectRoot, appendRel)
        const appendContent = renderAgentsAppend(project, bundle, paths)
        if (!existsSync(appendAbs) || readFileSync(appendAbs, 'utf8') !== appendContent) {
          if (!opts.dryRun) writeFileSync(appendAbs, appendContent, 'utf8')
          written.push(appendRel)
        }
        agents = 'append-suggested'
      }
    }
  }

  const repos: Record<string, { head: string }> = { ...old.repos }
  if (opts.repoHeads) {
    for (const [dir, head] of Object.entries(opts.repoHeads)) {
      if (head) repos[dir] = { head }
    }
  }
  const manifest: KbManifest = {
    version: 1,
    project,
    updatedAt: new Date().toISOString(),
    head: opts.head ?? old.head,
    repos,
    entries: nextEntries.sort((a, b) => a.path.localeCompare(b.path)),
  }
  if (!opts.dryRun) saveManifest(projectRoot, manifest)

  // 磁盘清扫：kb/ 下已无登记的 aidp 生成文件（换 id/改名的残留，如 _.md-2、Api.md）一并回收；人工文件不受影响
  const registered = new Set(nextEntries.map((e) => e.path))
  removed.push(...sweepKbUnregistered(projectRoot, registered, opts.dryRun === true))

  return { planned, written, unchanged, protected: protectedFiles, removed, manifest, agents }
}

/** 递归找 kb/ 下不在登记内的 aidp 生成文件（dryRun 只报不删）；清空的子目录顺手移除 */
function sweepKbUnregistered(projectRoot: string, registered: Set<string>, dryRun: boolean): string[] {
  const root = path.join(projectRoot, 'kb')
  const removed: string[] = []
  if (!existsSync(root)) return removed
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = path.join(dir, name)
      if (statSync(abs).isDirectory()) {
        if (name === '.git') continue // 嵌套 git 仓（kb 桶仓）的对象库不扫，二进制不当文本读
        visit(abs)
        continue
      }
      const rel = path.relative(projectRoot, abs).split(path.sep).join('/')
      if (registered.has(rel)) continue
      const fm = parseFrontmatter(readFileSync(abs, 'utf8'))
      if (isAidpGenerated(fm) && fm.curated !== true) {
        if (!dryRun) unlinkSync(abs)
        removed.push(rel)
      }
    }
    if (dir !== root && readdirSync(dir).length === 0) rmdirSync(dir)
  }
  visit(root)
  return removed
}
