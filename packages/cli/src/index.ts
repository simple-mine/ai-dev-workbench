import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Command } from 'commander'
import {
  appendChangelog,
  gitAnchorCommit,
  gitLsFiles,
  KB_SIDE_PATHS,
  checkKbFreshness,
  checkMemoryHygiene,
  MEMORY_MAX_LINES,
  createDefaultCaller,
  ensureScaffold,
  ensureWorkspaceAgents,
  generateKb,
  harvestHostMemory,
  MEMORY_CATEGORY_LABEL,
  renderHarvestDraft,
  seedProjectMemory,
  gitHead,
  loadBundle,
  loadManifest,
  loadProbe,
  loadSdkConfig,
  loadUnitOutputs,
  mergeUnitOutput,
  planUnitsForFiles,
  planUnitsWithFiles,
  planWriteback,
  resolveAdvanceTargets,
  recordExemptions,
  EXEMPTIONS_REL,
  probeProject,
  renderWorklist,
  runSdkUnit,
  sanitizeDomainEvidence,
  sanitizeFlowEvidence,
  saveBundle,
  saveProbe,
  saveUnitOutput,
  scanFleet,
  collectRepoHeads,
  workspaceRepos,
  unitOutputAbsPath,
  walkFiles,
  worklistPath,
  WORKSPACE_AGENTS_MARK,
  deletedSourceFiles,
  REPOS_BASELINE,
  scanArchive,
  renderArchiveWorklist,
  buildArchivePrompt,
  verifyArchive,
  loadSageWikiConfig,
  syncKbToSageWiki,
  type SageWikiConfig,
  type SageWikiSyncReport,
  type FactsBundle,
  type ProbeReport,
  type UnitOutput,
  type ArchiveCandidate,
  type ArchiveIssue,
  type TouchGroup,
} from '@aidp/core'
import { loadEnv, platformRoot } from './env.js'

const program = new Command()
program.name('aidp').description('AIDP —— 栈无关 AI 代码开发壳子（项目自持：kb 与基线随项目 git 走）').version('0.2.0')

function die(msg: string): never {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

/** 实际调用目录：pnpm --dir/npm run 会把脚本 cwd 切走，INIT_CWD 才是用户敲命令的位置 */
function invocationCwd(): string {
  return process.env.INIT_CWD?.trim() || process.cwd()
}

/** 项目根解析：--path 显式指定（相对路径基于调用目录），否则从调用目录向上找 .aidp/ 或 kb/.manifest.json 标记 */
function resolveProjectRoot(explicit?: string): string {
  const base = invocationCwd()
  if (explicit) {
    const abs = path.isAbsolute(explicit) ? explicit : path.resolve(base, explicit)
    if (!existsSync(abs)) die(`路径不存在：${abs}`)
    return abs
  }
  let dir = base
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(path.join(dir, '.aidp')) || existsSync(path.join(dir, 'kb', '.manifest.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return base
}

function projectNameOf(root: string, override?: string): string {
  if (override) return override
  const base = path.basename(root).toLowerCase()
  return base.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
}

/* --------------------------------- init --------------------------------- */

interface InitOpts {
  path?: string
  name?: string
}

program
  .command('init')
  .description('项目初始化：探测 + 保鲜门禁脚手架（.gitignore/.githooks/CI 模板）')
  .option('--path <dir>', '项目根（默认 cwd 向上找 .aidp/kb 标记）')
  .option('--name <name>', '项目名（默认目录名；写入 kb/.manifest.json）')
  .action(async (opts: InitOpts) => {
    const root = resolveProjectRoot(opts.path)
    console.log(`探测 ${root} …`)
    const probe = await probeProject(root)
    const name = projectNameOf(root, opts.name)
    saveProbe(root, probe)
    const scaffold = ensureScaffold(root)
    console.log(`✓ 已初始化 ${name}`)
    console.log(`  区域：${probe.areas.join(' + ')}  文件：${probe.fileCount}  git：${probe.git.isRepo ? `${probe.git.branch}@${probe.git.head.slice(0, 8)}` : '非 git 仓库'}`)
    console.log(`  语言：${probe.languages.slice(0, 5).map((l) => `${l.lang}(${l.files})`).join(' · ') || '未识别'}`)
    console.log(`  清单：${probe.manifests.map((m) => `${m.ecosystem}:${m.file}`).join('、') || '无'}`)
    console.log(`  脚手架：.gitignore ${scaffold.gitignore} · 门禁 ${scaffold.hook}/${scaffold.checkScript} · MEMORY.md ${scaffold.memory} · 记忆闸 ${scaffold.guard} · 文档种子 ${scaffold.docsSeeds.length} 个`)
    if (probe.git.isRepo) console.log(`  启用提交门禁（一次性）：cd "${root}" && git config core.hooksPath .githooks`)
    console.log(`  下一步：aidp analyze --path "${root}"`)
  })

/** 回写区间默认起点：多仓库工作区（repos 非空）逐仓基线；git 模式（kb 已入库）取知识侧最后提交；本地模式优先 manifest.head */
async function defaultWritebackSince(rootPath: string): Promise<string> {
  const manifest = loadManifest(rootPath)
  if (Object.keys(manifest.repos).length > 0) return REPOS_BASELINE
  const kbTracked = (await gitLsFiles(rootPath, ['kb'])).length > 0
  if (!kbTracked) {
    const manifestHead = manifest.head
    if (manifestHead) return manifestHead
  }
  return gitAnchorCommit(rootPath, KB_SIDE_PATHS)
}

/** 回写区间起点展示/标题：多仓哨兵 → 「逐仓基线」；ref → 截断 */
function sinceLabel(since: string): string {
  return since === REPOS_BASELINE ? '逐仓基线' : since.slice(0, 12)
}

/** 漂移提交归因组打印（check/refresh 护栏/回写计划共用；cap 5 组） */
function printDriftGroups(groups: TouchGroup[] | undefined, indent: string, out: (line: string) => void = console.error): void {
  if (!groups || groups.length === 0) return
  for (const g of groups.slice(0, 5)) {
    const id = g.hash === '' ? '（未提交）' : g.hash.slice(0, 8)
    const date = g.date !== '' ? ` ${g.date.slice(0, 10)}` : ''
    out(`${indent}${id}${date} ${g.subject}（${g.files.length} 文件）`)
  }
  if (groups.length > 5) out(`${indent}… 共 ${groups.length} 组`)
}

/**
 * 事实包缓存损坏守卫（refresh/writeback 清扫 kb 的共同前置）：
 * loadBundle 对解析失败的缓存静默回退空包，后续 generateKb 会把已登记 kb 当孤儿整本清扫——必须提前拦下。
 * 缺失文件由各命令自己的 die 守卫处理，这里只查"存在但坏"。
 */
function requireBundleCache(rootPath: string): void {
  const file = path.join(rootPath, '.aidp', 'bundle.json')
  if (!existsSync(file)) return
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    die(`事实包缓存损坏（.aidp/bundle.json 无法解析）——重跑 aidp analyze 重建；直接继续会把已登记 kb 当孤儿清扫`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    die(`事实包缓存损坏（.aidp/bundle.json 不是事实包对象）——重跑 aidp analyze 重建；直接继续会把已登记 kb 当孤儿清扫`)
  }
}

/** 最新漂移组摘要（推荐载体：把"漂移来自哪个主题"接进行动建议） */
function newestDriftLabel(groups: TouchGroup[] | undefined): string {
  const g = groups?.[0]
  if (!g) return ''
  const id = g.hash === '' ? '未提交' : g.hash.slice(0, 8)
  return `（最新：${id} ${g.subject}）`
}

/* -------------------------------- analyze ------------------------------- */

interface AnalyzeOpts {
  path?: string
  name?: string
  engine?: string
  dryRun?: boolean
  force?: boolean
  merge?: boolean
  maxEvidence?: string
}

function sageWikiConfigFromOptions(opts: { url?: string; token?: string } = {}): SageWikiConfig | null {
  const envCfg = loadSageWikiConfig()
  const url = (opts.url ?? envCfg?.url ?? '').trim().replace(/\/+$/, '')
  if (!url) return null
  return { url, token: (opts.token ?? envCfg?.token ?? '').trim() }
}

function printSageWikiSync(report: SageWikiSyncReport): void {
  if (report.total === 0) return
  if (report.synced === 0 && report.failed === 0) {
    console.log(`  sage-wiki 同步：无变更（${report.total} 篇均未变化）`)
    return
  }
  const prefix = report.dryRun ? '  sage-wiki 同步（dry-run）：' : '  sage-wiki 同步：'
  console.log(`${prefix}${report.synced}/${report.total} 篇${report.failed > 0 ? ` · 失败 ${report.failed}` : ''}`)
  for (const item of report.items) {
    if (!item.ok) console.log(`    ! ${item.concept}: ${item.error ?? '同步失败'}`)
  }
}

/** 配置了 sage-wiki（SAGE_WIKI_URL，可选 SAGE_WIKI_TOKEN）时，kb 写盘后自动同步；未配置静默跳过 */
async function syncSageWikiAfterWrite(rootPath: string): Promise<SageWikiSyncReport | null> {
  loadEnv()
  const cfg = loadSageWikiConfig()
  if (!cfg) return null
  const report = await syncKbToSageWiki(rootPath, cfg)
  printSageWikiSync(report)
  return report
}

async function mergeAndGenerate(
  rootPath: string,
  project: string,
  probe: ProbeReport,
  baseBundle: FactsBundle,
  outputs: { unitId: string; output: UnitOutput | null; error?: string }[],
  opts: {
    dryRun?: boolean
    force?: boolean
    engine: string
    onlyEntryIds?: Set<string>
    includeAgents?: boolean
    changelogTitle: string
    head: string
    /** 多仓库工作区：各子仓库 HEAD（写 manifest.repos 逐仓基线） */
    repoHeads?: Record<string, string>
    unitTotal: number
  },
): Promise<void> {
  let bundle = baseBundle
  for (const o of outputs) {
    if (!o.output) continue
    let output = o.output
    if (output.domains && output.domains.length > 0) {
      const { domains, dropped } = sanitizeDomainEvidence(rootPath, output.domains)
      if (dropped.length > 0) {
        console.log(`! 证据门禁丢弃 ${dropped.length} 条域事实（refs 在证据行号内不可核）：`)
        for (const d of dropped) console.log(`    ${d.id} ${d.name}：${d.reason}`)
      }
      output = { ...output, domains }
    }
    if (output.flows && output.flows.length > 0) {
      const { flows, dropped } = sanitizeFlowEvidence(rootPath, output.flows)
      if (dropped.length > 0) {
        console.log(`! 流程证据门禁丢弃 ${dropped.length} 条步骤/流程（调用点/被调点 token 在证据行号内不可核）：`)
        for (const d of dropped) console.log(`    ${d.id} ${d.name}：${d.reason}`)
      }
      output = { ...output, flows }
    }
    bundle = mergeUnitOutput(bundle, output)
  }
  const bad = outputs.filter((o) => !o.output)
  if (bad.length > 0) {
    console.log(`! ${bad.length} 个单元产出无效，已跳过：`)
    for (const b of bad) console.log(`    ${b.unitId}: ${b.error ?? '空产出'}`)
  }

  const report = generateKb(rootPath, project, bundle, probe, {
    dryRun: opts.dryRun,
    force: opts.force,
    onlyEntryIds: opts.onlyEntryIds,
    includeAgents: opts.includeAgents,
    head: opts.head,
    repoHeads: opts.repoHeads,
  })
  console.log(`  kb 生成：写入 ${report.written.length} · 不变 ${report.unchanged.length} · 保护 ${report.protected.length}${opts.dryRun ? '（dry-run，未落盘）' : ''}`)
  for (const p of report.protected) console.log(`    ! 保护 ${p.path}（${p.reason === 'curated' ? '人工润色过' : '人工文件'}）`)
  if (report.removed.length > 0) {
    console.log(`  kb 回收：${report.removed.length} 篇过期/无登记的生成文档${opts.dryRun ? '（dry-run，未删除）' : ''}`)
    for (const p of report.removed) console.log(`    - 回收 ${p}`)
  }

  if (!opts.dryRun) {
    saveBundle(rootPath, bundle)
    appendChangelog(rootPath, {
      title: opts.changelogTitle,
      lines: [
        `引擎 ${opts.engine}；单元 ${outputs.filter((o) => o.output).length}/${opts.unitTotal} 有效`,
        `kb 写入 ${report.written.length} 篇，保护 ${report.protected.length} 篇${report.removed.length > 0 ? `，回收 ${report.removed.length} 篇` : ''}`,
      ].filter((l) => l !== ''),
    })
    await syncSageWikiAfterWrite(rootPath)
  }
}

function entryIdsForOutputs(outputs: UnitOutput[]): Set<string> {
  const ids = new Set<string>()
  for (const o of outputs) {
    for (const c of o.components ?? []) ids.add(`component-${c.id}`)
    for (const w of o.wirings ?? []) ids.add(`wiring-${w.id}`)
    for (const d of o.domains ?? []) ids.add(`domain-${d.id}`)
    for (const f of o.flows ?? []) ids.add(`flow-${f.id}`)
    const areas = new Set([...(o.commonMethods ?? []).map((m) => m.area)])
    for (const a of areas) ids.add(`common-${a}`)
    if ((o.standards ?? []).length > 0) ids.add('standards')
  }
  return ids
}

program
  .command('analyze')
  .description('解析项目生成 kb（写入项目 kb/ 与 AGENTS.md；基线盖戳进 kb/.manifest.json）')
  .option('--path <dir>', '项目根')
  .option('--name <name>', '项目名覆盖')
  .option('--engine <engine>', 'auto（默认，有 AI 配置走 sdk，否则 agent）| sdk | agent')
  .option('--dry-run', '只打印计划，不写任何文件')
  .option('--force', '覆盖人工写的 kb 文件（curated 条目仍不覆盖）')
  .option('--merge', 'agent 引擎产出台账后合并单元产出并生成 kb')
  .option('--max-evidence <n>', '每单元取证文件上限', '24')
  .action(async (opts: AnalyzeOpts) => {
    loadEnv()
    const rootPath = resolveProjectRoot(opts.path)
    const project = projectNameOf(rootPath, opts.name)

    if (opts.merge) {
      const probe = loadProbe(rootPath)
      if (!probe) die('无探测缓存，请先完整跑一次 analyze')
      const files = walkFiles(rootPath)
      const units = planUnitsWithFiles(probe, files, { maxEvidencePerUnit: Number(opts.maxEvidence) || 24 })
      const loaded = loadUnitOutputs(rootPath, units.map((u) => u.id))
      if (loaded.length === 0) die('没有任何单元产出；请先按工作单把单元 JSON 写入 .aidp/units/ 后再 --merge')
      console.log(`合并单元产出：${loaded.length}/${units.length}`)
      await mergeAndGenerate(rootPath, project, probe, loadBundle(rootPath, project), loaded, {
        engine: 'agent',
        changelogTitle: `analyze · ${project}（agent 引擎合并）`,
        head: probe.git.head,
        repoHeads: await collectRepoHeads(rootPath),
        unitTotal: units.length,
      })
      const mergedKbTracked = (await gitLsFiles(rootPath, ['kb'])).length > 0
      console.log(`✓ 完成。kb 已写入 ${path.join(rootPath, 'kb')}${mergedKbTracked ? '；随项目 git 提交。' : '；本地模式：kb 不入库，知识基线见 kb/.manifest.json 的 head。'}`)
      return
    }

    console.log(`探测 ${rootPath} …`)
    const probe = await probeProject(rootPath)
    const files = walkFiles(rootPath)
    const units = planUnitsWithFiles(probe, files, { maxEvidencePerUnit: Number(opts.maxEvidence) || 24 })
    if (units.length === 0) die('规划不出任何分析单元（空项目？）')
    console.log(`区域 ${probe.areas.join('+')} · 单元 ${units.length} 个：${units.map((u) => u.id).join(', ')}`)

    const sdkCfg = loadSdkConfig()
    const engine = opts.engine === 'sdk' || opts.engine === 'agent' ? opts.engine : sdkCfg ? 'sdk' : 'agent'

    if (engine === 'sdk') {
      if (!sdkCfg) die('未配置 AI（.env: AI_BASE_URL / AI_API_KEY / AI_MODEL），或改用 --engine agent')
      const call = createDefaultCaller(sdkCfg)
      const outputs: { unitId: string; output: UnitOutput | null; error?: string }[] = []
      for (const unit of units) {
        process.stdout.write(`  sdk ${unit.id} … `)
        const result = await runSdkUnit(unit, { project, rootPath, unitOutputPath: unitOutputAbsPath(rootPath, unit.id) }, rootPath, call)
        if (result.ok) {
          outputs.push({ unitId: unit.id, output: result.output })
          if (!opts.dryRun) saveUnitOutput(rootPath, unit.id, result.output)
          console.log('✓')
        } else {
          outputs.push({ unitId: unit.id, output: null, error: result.error })
          console.log(`✗ ${result.error}`)
        }
      }
      await mergeAndGenerate(rootPath, project, probe, loadBundle(rootPath, project), outputs, {
        dryRun: opts.dryRun,
        force: opts.force,
        engine: 'sdk',
        changelogTitle: `analyze · ${project}（sdk 引擎）`,
        head: probe.git.head,
        repoHeads: await collectRepoHeads(rootPath),
        unitTotal: units.length,
      })
      if (!opts.dryRun) {
        saveProbe(rootPath, probe)
        ensureScaffold(rootPath)
      }
      console.log(`✓ 完成。kb 已写入 ${path.join(rootPath, 'kb')}${probe.git.head ? `；锚点 ${probe.git.head.slice(0, 12)}` : ''}`)
      return
    }

    // agent 引擎：工作单写进项目 .aidp/worklists/
    const worklist = renderWorklist(units, {
      project,
      rootPath,
      reason: 'analyze',
      pendingUnits: units.length,
      mergeCommand: `pnpm --dir "${platformRoot()}" aidp analyze --merge --path "${rootPath}"`,
      unitOutputPath: (unitId: string) => unitOutputAbsPath(rootPath, unitId),
    })
    if (opts.dryRun) {
      console.log(`(dry-run) 将生成工作单，含 ${units.length} 个单元任务书`)
      return
    }
    saveProbe(rootPath, probe)
    ensureScaffold(rootPath)
    const wl = worklistPath(rootPath, 'analyze')
    writeFileSync(wl, worklist, 'utf8')
    console.log(`✓ 工作单已生成：${wl}`)
    console.log(`  把工作单交给 ZCode 会话执行（读取证文件 → 写 .aidp/units/*.json → 跑合并命令）`)
    console.log(`  或配置 AI 后用全自动：aidp analyze --path "${rootPath}" --engine sdk`)
  })

/* ------------------------------- writeback ------------------------------ */

interface WritebackOpts {
  path?: string
  since?: string
  engine?: string
  dryRun?: boolean
  force?: boolean
  merge?: boolean
  json?: boolean
  advanceTo?: string
}

program
  .command('writeback')
  .description('开发后回写：git 变更 → 定向分析 → 受影响 kb 条目再生成 + 变更日志 + 基线推进')
  .option('--path <dir>', '项目根')
  .option('--since <ref>', '变更起点（默认 kb/.manifest.json 里的基线 head）')
  .option('--engine <engine>', 'sdk | agent | auto（默认）')
  .option('--dry-run', '只打印回写计划')
  .option('--force', '覆盖人工写的 kb 文件')
  .option('--merge', 'agent 产出齐后合并并回写')
  .option('--json', '以 JSON 输出回写计划（三档清单 + 提交归因；agent 定时任务消费面）')
  .option('--advance-to <ref>', 'merge 基线推进目标（缺省=各仓当前 HEAD）：多仓用 <repo>=<ref> 逗号分隔；推进到本轮清单实际覆盖的 ref，未覆盖漂移留在下一轮')
  .action(async (opts: WritebackOpts) => {
    loadEnv()
    const rootPath = resolveProjectRoot(opts.path)
    const manifest = loadManifest(rootPath)
    const project = manifest.project || projectNameOf(rootPath)
    const probe = loadProbe(rootPath)
    if (!probe) die('无探测缓存；请先 aidp analyze')

    if (opts.merge) {
      const since = opts.since ?? (await defaultWritebackSince(rootPath))
      if (!since) die('缺少 --since（manifest 里也没有基线）')
      requireBundleCache(rootPath)
      const plan = await planWriteback(project, rootPath, { since })
      const units = planUnitsForFiles(probe, plan.changed)
      const loaded = loadUnitOutputs(rootPath, units.map((u) => u.id))
      if (loaded.length === 0) die('没有回写单元产出；请先按回写工作单写入 .aidp/units/')
      const only = new Set<string>([...plan.affectedEntryIds, ...entryIdsForOutputs(loaded.map((l) => l.output ?? {}))])
      const deleted = deletedSourceFiles(loadBundle(rootPath, project), plan.deleted.map((d) => d.path))
      let bundle = loadBundle(rootPath, project)
      for (const l of loaded) if (l.output) bundle = mergeUnitOutput(bundle, l.output, deleted)
      let advance: Awaited<ReturnType<typeof resolveAdvanceTargets>> = {}
      if (opts.advanceTo) {
        try {
          advance = await resolveAdvanceTargets(rootPath, manifest, since, plan.head, opts.advanceTo)
        } catch (e) {
          die(e instanceof Error ? e.message : String(e))
        }
      }
      await mergeAndGenerate(rootPath, project, probe, bundle, loaded, {
        force: opts.force,
        engine: 'agent',
        onlyEntryIds: only,
        includeAgents: false,
        changelogTitle: `writeback · ${sinceLabel(since)}..${sinceLabel(plan.head)}`,
        head: advance.head ?? plan.head,
        repoHeads: advance.repoHeads ?? (await collectRepoHeads(rootPath)),
        unitTotal: units.length,
      })
      console.log(`✓ 回写完成；${plan.since === REPOS_BASELINE ? '逐仓基线已推进（manifest.repos）' : `知识锚点推进到 ${(advance.head ?? plan.head).slice(0, 12)}`}${opts.advanceTo ? '（--advance-to：未覆盖漂移留在下一轮清单）' : ''}`)
      // 回溯检测登记：本轮未沉淀的三档变更记入豁免清册；上一轮豁免若现被 kb 引用 → 报漏判并出清
      const { recorded, hits } = await recordExemptions(rootPath, [...plan.tiers.heuristic, ...plan.tiers.other].map((c) => c.path), advance.head ?? plan.head)
      if (recorded > 0) console.log(`  豁免登记：${recorded} 个未沉淀变更记入 ${EXEMPTIONS_REL}（回溯检测用）`)
      if (hits.length > 0) {
        console.log(`! 漏判 ${hits.length} 条（曾判无需沉淀的豁免文件现被 kb 引用，建议补核知识覆盖）：`)
        for (const h of hits.slice(0, 10)) console.log(`    ${h.path}（豁免于 ${h.date.slice(0, 10)}）`)
      }
      return
    }

    const since = opts.since ?? (await defaultWritebackSince(rootPath))
    if (!since) die('缺少 --since（manifest 无基线；先 analyze 或显式传 --since <ref>）')
    const plan = await planWriteback(project, rootPath, { since })
    if (opts.json) {
      console.log(JSON.stringify(plan, null, 2))
      return
    }
    if (plan.changed.length === 0) {
      console.log('✓ 区间内没有代码变更，无需回写')
      return
    }
    console.log(`区间 ${sinceLabel(since)}..${sinceLabel(plan.head)}：新增 ${plan.added.length} · 修改 ${plan.modified.length} · 删除 ${plan.deleted.length}`)
    printDriftGroups(plan.commits, '  ', console.log)
    console.log(`  三档清单：引用命中 ${plan.tiers.referenced.length}（必核） · 启发式目录 ${plan.tiers.heuristic.length}（必扫） · 其余 ${plan.tiers.other.length}（候选新知识，至少过一眼）`)
    for (const p of plan.affectedPaths) console.log(`  受影响：${p}`)
    for (const f of plan.unmappedFiles) console.log(`  未登记（候选新知识）：${f}`)
    if (plan.uncommitted > 0) console.log(`! 工作区还有 ${plan.uncommitted} 个未提交变更（回写只看已提交区间）`)
    if (opts.dryRun) return

    const units = planUnitsForFiles(probe, plan.changed)
    const sdkCfg = loadSdkConfig()
    const engine = opts.engine === 'sdk' || opts.engine === 'agent' ? opts.engine : sdkCfg ? 'sdk' : 'agent'

    if (engine === 'sdk') {
      if (!sdkCfg) die('未配置 AI（.env），或改用 --engine agent')
      requireBundleCache(rootPath)
      const call = createDefaultCaller(sdkCfg)
      const outputs: { unitId: string; output: UnitOutput | null; error?: string }[] = []
      for (const unit of units) {
        process.stdout.write(`  sdk ${unit.id} … `)
        const result = await runSdkUnit(unit, { project, rootPath, unitOutputPath: unitOutputAbsPath(rootPath, unit.id) }, rootPath, call)
        if (result.ok) {
          outputs.push({ unitId: unit.id, output: result.output })
          saveUnitOutput(rootPath, unit.id, result.output)
          console.log('✓')
        } else {
          outputs.push({ unitId: unit.id, output: null, error: result.error })
          console.log(`✗ ${result.error}`)
        }
      }
      const only = new Set<string>([...plan.affectedEntryIds, ...entryIdsForOutputs(outputs.map((o) => o.output ?? {}))])
      const deleted = deletedSourceFiles(loadBundle(rootPath, project), plan.deleted.map((d) => d.path))
      let bundle = loadBundle(rootPath, project)
      for (const o of outputs) if (o.output) bundle = mergeUnitOutput(bundle, o.output, deleted)
      let advance: Awaited<ReturnType<typeof resolveAdvanceTargets>> = {}
      if (opts.advanceTo) {
        try {
          advance = await resolveAdvanceTargets(rootPath, manifest, since, plan.head, opts.advanceTo)
        } catch (e) {
          die(e instanceof Error ? e.message : String(e))
        }
      }
      await mergeAndGenerate(rootPath, project, probe, bundle, outputs, {
        force: opts.force,
        engine: 'sdk',
        onlyEntryIds: only,
        includeAgents: false,
        changelogTitle: `writeback · ${sinceLabel(since)}..${sinceLabel(plan.head)}`,
        head: advance.head ?? plan.head,
        repoHeads: advance.repoHeads ?? (await collectRepoHeads(rootPath)),
        unitTotal: units.length,
      })
      console.log(`✓ 回写完成；${plan.since === REPOS_BASELINE ? '逐仓基线已推进（manifest.repos）' : `知识锚点推进到 ${(advance.head ?? plan.head).slice(0, 12)}`}${opts.advanceTo ? '（--advance-to：未覆盖漂移留在下一轮清单）' : ''}`)
      // 回溯检测登记（同 agent merge 分支）
      const { recorded, hits } = await recordExemptions(rootPath, [...plan.tiers.heuristic, ...plan.tiers.other].map((c) => c.path), advance.head ?? plan.head)
      if (recorded > 0) console.log(`  豁免登记：${recorded} 个未沉淀变更记入 ${EXEMPTIONS_REL}（回溯检测用）`)
      if (hits.length > 0) {
        console.log(`! 漏判 ${hits.length} 条（曾判无需沉淀的豁免文件现被 kb 引用，建议补核知识覆盖）：`)
        for (const h of hits.slice(0, 10)) console.log(`    ${h.path}（豁免于 ${h.date.slice(0, 10)}）`)
      }
      return
    }

    const worklist = renderWorklist(units, {
      project,
      rootPath,
      reason: 'writeback',
      since: since.slice(0, 12),
      until: plan.head.slice(0, 12),
      pendingUnits: units.length,
      mergeCommand: `pnpm --dir "${platformRoot()}" aidp writeback --merge --path "${rootPath}" --since ${since}`,
      unitOutputPath: (unitId: string) => unitOutputAbsPath(rootPath, unitId),
    })
    const wl = worklistPath(rootPath, 'writeback')
    writeFileSync(wl, worklist, 'utf8')
    console.log(`✓ 回写工作单已生成：${wl}`)
    console.log('  交给 ZCode 会话执行后运行工作单内的合并命令。')
  })

/* -------------------------------- harvest -------------------------------- */

interface HarvestOpts {
  from?: string
  path?: string
}

program
  .command('harvest')
  .description('收割宿主私有记忆（如 ZCode memory 目录）→ 生成并入本仓库 MEMORY.md 的迁移工作单')
  .requiredOption('--from <dir>', '宿主记忆目录（含条目 .md；MEMORY.md 索引自动跳过）')
  .option('--path <dir>', '项目根（默认 cwd 向上找 .aidp/kb 标记）')
  .action((opts: HarvestOpts) => {
    const from = opts.from ? (path.isAbsolute(opts.from) ? opts.from : path.resolve(invocationCwd(), opts.from)) : ''
    if (!from || !existsSync(from)) die(`记忆目录不存在：${from}`)
    const rootPath = resolveProjectRoot(opts.path)
    const project = projectNameOf(rootPath)
    const seeded = seedProjectMemory(rootPath)
    const report = harvestHostMemory(from)
    if (report.total === 0) {
      console.log(`（${from} 下没有可识别的记忆条目）`)
      return
    }
    const parts = (Object.keys(report.byCategory) as (keyof typeof report.byCategory)[])
      .filter((c) => report.byCategory[c] > 0)
      .map((c) => `${MEMORY_CATEGORY_LABEL[c]} ${report.byCategory[c]}`)
    console.log(`  收割 ${report.total} 条：${parts.join(' · ')}`)
    const out = path.join(rootPath, '.aidp', 'memory-harvest.md')
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, renderHarvestDraft(report, project), 'utf8')
    console.log(`✓ MEMORY.md ${seeded === 'created' ? '已创建骨架' : '已存在'}；迁移工作单 → ${out}`)
    console.log('  把工作单交给 agent 会话：逐条核对并入 MEMORY.md 对应小节后删除工作单（机器环境留宿主、时效条目默认丢弃）')
  })

/* -------------------------------- refresh ------------------------------- */

interface RefreshOpts {
  path?: string
  dryRun?: boolean
  /** 全量重渲染所有条目（默认只刷索引页/AGENTS）——模板升级引起条目路径变化时用（如 biz/tech 分区迁移） */
  full?: boolean
  /** 越过未回写漂移强制重盖逐仓基线（changelog 留痕） */
  force?: boolean
}

program
  .command('refresh')
  .description('治理文件同步（零 AI 成本）：用缓存事实重渲染 AGENTS.md 与索引页 + 种子 MEMORY.md + 托管脚手架——模板升级/新能力上线时，已初始化项目跑这个，不重跑 analyze')
  .option('--path <dir>', '项目根（默认 cwd 向上找 .aidp/kb 标记）')
  .option('--dry-run', '只打印将变化的文件，不写盘')
  .option('--full', '全量重渲染所有条目（默认只刷索引页/AGENTS）——模板升级引起条目路径变化时用（如 biz/tech 分区迁移）')
  .option('--force', '越过未回写漂移强制重盖逐仓基线（漂移未收拢时 refresh 默认拒绝，防静默洗白）')
  .action(async (opts: RefreshOpts) => {
    const rootPath = resolveProjectRoot(opts.path)
    const manifest = loadManifest(rootPath)
    const probe = loadProbe(rootPath)
    if (!probe) die('无探测缓存；请先 aidp analyze')
    // 守卫：bundle 缓存缺失时 loadBundle 静默回退空 bundle，重渲染会把已登记 kb 当孤儿清扫，必须拦下
    if (!existsSync(path.join(rootPath, '.aidp', 'bundle.json'))) die('无事实包缓存（.aidp/bundle.json）；请先 aidp analyze')
    requireBundleCache(rootPath)
    if (manifest.entries.length === 0) die('kb 台账为空；请先 aidp analyze')
    const project = manifest.project || projectNameOf(rootPath)

    // 多仓库护栏：refresh 顺手把逐仓基线重盖到当前 HEAD（repoHeads），漂移未回写时等于静默洗白——默认拒绝，--force 越过并留痕 changelog。
    // 仅多仓场景（单仓 refresh 不推进 manifest.head，git 模式锚点从 git 历史推导，均无洗白路径）
    const liveRepos = Object.keys(manifest.repos).filter((d) => existsSync(path.join(rootPath, d)))
    let forcedDrift = 0
    if (liveRepos.length > 0) {
      const freshness = await checkKbFreshness(rootPath)
      if (freshness.status === 'stale') {
        const commits = freshness.commits ?? []
        if (!opts.force) {
          console.error(`✗ ${project}：${freshness.relevant.length} 个知识相关变更未回写${commits.some((g) => g.hash !== '') ? `（来自 ${commits.filter((g) => g.hash !== '').length} 个提交）` : ''}，refresh 重盖逐仓基线会将其静默洗白：`)
          printDriftGroups(commits, '    ')
          die('先跑 aidp writeback 收拢漂移；确认 kb 已反映全部变更时用 refresh --force 重盖')
        }
        forcedDrift = freshness.relevant.length
      }
    }

    const scaffold = ensureScaffold(rootPath, { dryRun: opts.dryRun })
    console.log(`  脚手架：MEMORY.md ${scaffold.memory === 'created' ? '已创建' : '已存在'} · 门禁 ${scaffold.hook}/${scaffold.checkScript} · 记忆闸 ${scaffold.guard}${opts.dryRun ? '（dry-run，未落盘）' : ''}`)

    const report = generateKb(rootPath, project, loadBundle(rootPath, project), probe, {
      dryRun: opts.dryRun,
      includeAgents: true,
      // 默认只刷索引页（零成本同步文案）；--full 全量重排（路径迁移时新路径写盘 + 旧路径回收）
      onlyEntryIds: opts.full ? undefined : new Set(),
      // 多仓库工作区：顺手重盖各子仓库基线（存量项目无 repos → 本次补上即进入多仓库门禁模式）
      repoHeads: await collectRepoHeads(rootPath),
    })
    console.log(`  治理文件：AGENTS.md ${report.agents} · 索引写入 ${report.written.filter((p) => p !== 'AGENTS.md').length} · 不变 ${report.unchanged.length} · 保护 ${report.protected.length}${opts.dryRun ? '（dry-run，未落盘）' : ''}`)
    for (const p of report.protected) console.log(`    ! 保护 ${p.path}（${p.reason === 'curated' ? '人工润色过' : '人工文件'}）`)

    if (!opts.dryRun) {
      appendChangelog(rootPath, {
        title: `refresh · 治理文件同步 · ${project}`,
        lines: [
          `AGENTS.md ${report.agents}；MEMORY.md ${scaffold.memory}`,
          ...(Object.keys(report.manifest.repos).length > 0
            ? [`逐仓基线重盖：${Object.entries(report.manifest.repos).map(([d, b]) => `${d}@${b.head.slice(0, 8)}`).join(' ')}`]
            : []),
          ...(forcedDrift > 0 ? [`--force 越过 ${forcedDrift} 个未回写文件重盖逐仓基线（漂移从此查无可查，属人工确认行为）`] : []),
        ],
      })
      if (Object.keys(report.manifest.repos).length > 0) {
        console.log(`  逐仓基线：${Object.entries(report.manifest.repos).map(([d, b]) => `${d}@${b.head.slice(0, 8)}`).join(' · ')}`)
      }
      if (forcedDrift > 0) console.log(`  ! --force：越过 ${forcedDrift} 个未回写漂移重盖基线（已记入 kb/.changelog.md）`)
      const parentAgents = path.join(rootPath, '..', 'AGENTS.md')
      if (existsSync(parentAgents) && readFileSync(parentAgents, 'utf8').includes(WORKSPACE_AGENTS_MARK)) {
        console.log(`  工作区路由不含在本次同步：另跑 pnpm --dir "${platformRoot()}" aidp workspace --path "${path.dirname(rootPath)}"`)
      }
      await syncSageWikiAfterWrite(rootPath)
      console.log(`✓ 完成。存量宿主记忆收割：aidp harvest --from <宿主记忆目录> --path "${rootPath}"`)
    }
  })

/* ------------------------------- wiki-sync ------------------------------ */

interface WikiSyncOpts {
  path?: string
  url?: string
  token?: string
  dryRun?: boolean
  force?: boolean
  json?: boolean
}

program
  .command('wiki-sync')
  .description('同步 kb 到 sage-wiki 知识库（LLM Wiki 模式）：逐篇 upsert 为 sage-wiki 文章（内容 sha1 未变自动跳过）')
  .option('--path <dir>', '项目根（默认 cwd 向上找 .aidp/kb 标记）')
  .option('--url <url>', 'sage-wiki 地址（默认环境变量 SAGE_WIKI_URL）')
  .option('--token <token>', 'sage-wiki Bearer token（默认环境变量 SAGE_WIKI_TOKEN）')
  .option('--dry-run', '只列出将同步的文章，不发请求')
  .option('--force', '忽略本地增量缓存，强制全量 PUT')
  .option('--json', 'JSON 输出同步结果')
  .action(async (opts: WikiSyncOpts) => {
    loadEnv()
    const rootPath = resolveProjectRoot(opts.path)
    const cfg = sageWikiConfigFromOptions(opts)
    if (!cfg) die('未配置 sage-wiki：设置环境变量 SAGE_WIKI_URL（可选 SAGE_WIKI_TOKEN），或传 --url/--token')
    const report = await syncKbToSageWiki(rootPath, cfg, { dryRun: opts.dryRun, force: opts.force })
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2))
      if (report.failed > 0) process.exitCode = 1
      return
    }
    if (report.total === 0) {
      console.log('未发现可同步的 kb 文档（先跑 aidp analyze --merge）')
      return
    }
    if (report.dryRun) {
      const planned = report.items.filter((i) => i.ok && !i.skipped)
      if (planned.length === 0) {
        console.log(`(dry-run) 无可同步变更（${report.total} 篇均未变化）`)
        return
      }
      console.log(`(dry-run) 将同步 ${planned.length}/${report.total} 篇到 ${cfg.url}：`)
      for (const item of planned) console.log(`    ${item.concept} ← ${item.path}`)
      return
    }
    console.log(
      `sage-wiki 同步：${report.synced}/${report.total} 篇${report.skipped > 0 ? ` · 跳过未变化 ${report.skipped}` : ''} → ${cfg.url}${report.failed > 0 ? ` · 失败 ${report.failed}` : ''}`,
    )
    for (const item of report.items) {
      if (!item.ok) console.log(`    ! ${item.concept}: ${item.error ?? '同步失败'}`)
    }
    if (report.failed > 0) process.exitCode = 1
  })

/* --------------------------------- check -------------------------------- */

interface CheckOpts {
  path?: string
  quiet?: boolean
}

program
  .command('check')
  .description('kb 保鲜门禁：知识相关变更未回写 → 非零退出（pre-commit hook / CI 用）')
  .option('--path <dir>', '项目根')
  .option('--quiet', '只输出结论（hook 用）')
  .action(async (opts: CheckOpts) => {
    const rootPath = resolveProjectRoot(opts.path)
    const result = await checkKbFreshness(rootPath)
    const label = result.project
    // 回溯漏判警告：与保鲜状态无关的独立提示（漏判不影响门禁退出码）
    if (!opts.quiet && result.retroHits && result.retroHits.length > 0) {
      console.log(`! 漏判 ${result.retroHits.length} 条（曾判"无需沉淀"的豁免文件现被 kb 引用，建议补核知识覆盖）：`)
      for (const h of result.retroHits.slice(0, 10)) console.log(`    ${h.path}（豁免于 ${h.date.slice(0, 10)}）`)
    }
    if (result.status === 'fresh') {
      if (!opts.quiet) {
        const ignored = result.irrelevantCount > 0 ? `（${result.irrelevantCount} 个知识无关变更已豁免）` : ''
        console.log(`✓ ${label}：kb 与源码同步${ignored}`)
      }
      const mem = checkMemoryHygiene(rootPath)
      if (mem && (mem.lines > MEMORY_MAX_LINES || mem.oversized.length > 0)) {
        if (opts.quiet) {
          console.error(`[aidp] MEMORY.md 记忆臃肿：${mem.lines} 行，${mem.oversized.length} 条超长`)
        } else {
          console.error(`✗ ${label}：MEMORY.md 记忆臃肿（${mem.lines} 行${mem.oversized.length > 0 ? `，${mem.oversized.length} 条超长` : ''}）——按巩固铁律整理：`)
          console.error('  同主题多条合并为最新态（演进写「曾 A 后定 B」）；done 主题收敛成一行指针；单条超 300 字压缩（细节归 docs 主题目录）')
          for (const e of mem.oversized.slice(0, 5)) console.error(`    L${e.line}（${e.chars} 字）：${e.preview}`)
        }
        process.exit(1)
      }
      return
    }
    if (result.status === 'stale') {
      const commits = result.commits ?? []
      const commitCount = commits.filter((g) => g.hash !== '').length
      const fromLabel = commitCount > 0 ? `（来自 ${commitCount} 个提交）` : ''
      if (opts.quiet) console.error(`[aidp] kb 已过期：${result.relevant.length} 个知识相关文件变更未回写${fromLabel}`)
      else if (result.repos && result.repos.length > 0) {
        console.error(`✗ ${label}：kb 已过期（多仓库工作区，逐仓基线判定${fromLabel}）`)
        for (const repo of result.repos) {
          if (!repo.stale) continue
          console.error(`    [${repo.dir}] 基线 ${repo.head.slice(0, 8)} 以来：`)
          printDriftGroups(repo.commits, '      ')
          for (const c of repo.relevant.slice(0, 20)) console.error(`      ${c.status} ${c.path}`)
          if (repo.relevant.length > 20) console.error(`      … 共 ${repo.relevant.length} 个`)
        }
        if (result.irrelevantCount > 0) console.error(`  （另有 ${result.irrelevantCount} 个知识无关变更已豁免）`)
        console.error(`  建议${newestDriftLabel(commits)}：会话内顺手回写 → aidp writeback --path "${rootPath}"（推进逐仓基线）；本次确属无需沉淀可用 AIDP_CHECK=warn 放行`)
      } else {
        console.error(`✗ ${label}：kb 已过期（自知识锚点 ${result.anchor.slice(0, 12)} 起有知识相关变更${commitCount > 0 ? `，漂移来自 ${commitCount} 个提交` : ''}）`)
        printDriftGroups(commits, '    ')
        for (const c of result.relevant.slice(0, 20)) console.error(`    ${c.status} ${c.path}`)
        if (result.relevant.length > 20) console.error(`    … 共 ${result.relevant.length} 个`)
        if (result.irrelevantCount > 0) console.error(`  （另有 ${result.irrelevantCount} 个知识无关变更已豁免）`)
        console.error(`  建议${newestDriftLabel(commits)}：会话内顺手回写 → aidp writeback --path "${rootPath}"；本次确属无需沉淀可用 AIDP_CHECK=warn 放行`)
      }
      process.exit(1)
    }
    // no-kb / no-baseline / not-a-repo：门禁场景不拦截，说明状态即可
    if (!opts.quiet) {
      const tips: Record<string, string> = {
        'no-kb': '还没有 kb（先 aidp analyze）',
        'no-anchor': 'kb/docs 侧还没有提交历史（先提交一次 kb）',
        'not-a-repo': '不是 git 仓库，跳过门禁',
      }
      console.log(`- ${label}：${tips[result.status] ?? result.status}`)
    }
  })

/* --------------------------------- scan --------------------------------- */

interface ScanOpts {
  depth?: string
}

program
  .command('scan')
  .description('舰队视图：扫描目录下所有含 kb 的项目并做保鲜检查（无中央注册表）')
  .argument('<dir>', '扫描根目录')
  .option('--depth <n>', '最大下钻深度', '3')
  .action(async (dir: string, opts: ScanOpts) => {
    const root = path.resolve(dir)
    if (!existsSync(root)) die(`路径不存在：${root}`)
    const fleet = await scanFleet(root, { maxDepth: Number(opts.depth) || 3 })
    if (fleet.length === 0) {
      console.log(`（${root} 下没有含 kb/.manifest.json 的项目）`)
      return
    }
    const statusMark: Record<string, string> = {
      fresh: '✓',
      stale: '✗',
      'no-kb': '-',
      'no-anchor': '-',
      'not-a-repo': '-',
      error: '!',
    }
    for (const p of fleet) {
      const mark = statusMark[p.status] ?? '?'
      const stale = p.status === 'stale' ? ` · ${p.staleFiles} 个文件未回写` : ''
      console.log(`${mark} ${p.name}  [${p.entries} 条 · curated ${p.curated} · 基线 ${p.baselineHead.slice(0, 8) || '无'}]${stale}`)
      console.log(`    ${p.root}`)
    }
    const staleCount = fleet.filter((p) => p.status === 'stale').length
    console.log(`\n共 ${fleet.length} 个项目：${fleet.length - staleCount} 健康 · ${staleCount} 待回写`)
    if (staleCount > 0) process.exitCode = 1
  })

/* -------------------------------- archive -------------------------------- */

interface ArchiveOpts {
  path?: string
  worklist?: boolean
  verify?: boolean
  json?: boolean
}

function printArchiveCandidate(c: ArchiveCandidate): void {
  console.log(`[${c.verdict}] ${c.dir}`)
  console.log(`    ${c.title}`)
  console.log(`    status ${c.status}${c.reasons.length > 0 ? ` · ${c.reasons.join('；')}` : ''}`)
}

function printArchiveIssues(issues: ArchiveIssue[]): void {
  for (const i of issues) {
    console.log(`${i.severity === 'error' ? '✗' : '!'} ${i.code} ${i.path}`)
    console.log(`    ${i.message}`)
  }
}

program
  .command('archive')
  .description('归档巡检：扫描 docs/bug 的完成未销档/状态漂移（--worklist 生成交 AI 会话执行的工作单）')
  .option('--path <dir>', '项目根')
  .option('--worklist', '生成归档工作单（.aidp/worklists/<ts>-archive.md）')
  .option('--verify', '验收归档结果（error 时非零退出）')
  .option('--json', 'JSON 输出')
  .action(async (opts: ArchiveOpts) => {
    const rootPath = path.normalize(resolveProjectRoot(opts.path))
    if (opts.worklist) {
      const report = await scanArchive(rootPath)
      const wl = worklistPath(rootPath, 'archive')
      writeFileSync(wl, renderArchiveWorklist(report, { project: projectNameOf(rootPath), rootPath }), 'utf8')
      console.log(`✓ 归档工作单：${wl}`)
      console.log(
        `  待处理 ${report.summary.ready + report.summary.needsAnalysis + report.summary.drift} 个` +
          `（ready ${report.summary.ready} · needs-analysis ${report.summary.needsAnalysis} · drift ${report.summary.drift}）`,
      )
      console.log('')
      console.log(buildArchivePrompt(rootPath, wl))
      return
    }

    const result = opts.verify ? await verifyArchive(rootPath) : await scanArchive(rootPath)
    const verified = 'ok' in result ? result : null
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
      if (verified && !verified.ok) process.exitCode = 1
      return
    }

    const { summary } = result
    const tracked = 'docsTracked' in result ? result.docsTracked : false
    console.log(`归档巡检 · ${projectNameOf(rootPath)}`)
    console.log(`缺陷目录 ${summary.total}：done ${summary.done} · open ${summary.open} · blocked ${summary.blocked}`)
    console.log(
      `判定：ready ${summary.ready} · needs-analysis ${summary.needsAnalysis} · drift ${summary.drift} · active ${summary.active} · 已销档 ${summary.archived}`,
    )
    console.log(`docs：${tracked ? '已入库（删除可由 git 恢复）' : '本地维护未入库（删除不可逆）'}`)

    const todo = result.candidates.filter((c) => c.verdict !== 'active')
    if (todo.length > 0) {
      console.log('')
      for (const c of todo) printArchiveCandidate(c)
    }
    if (result.issues.length > 0) {
      console.log('')
      printArchiveIssues(result.issues)
    }
    if (verified) {
      console.log('')
      console.log(verified.ok ? `✓ 归档验收通过（error 0 · warning ${summary.warnings}）` : `✗ 归档验收未通过：${summary.errors} 个 error`)
      if (!verified.ok) process.exitCode = 1
    } else if (todo.length > 0) {
      console.log('')
      console.log(`下一步：aidp archive --worklist --path "${rootPath}" 生成归档工作单，交 AI 会话执行`)
    }
  })

/* ------------------------------- workspace ------------------------------- */

interface WorkspaceOpts {
  path?: string
  force?: boolean
  dryRun?: boolean
}

program
  .command('workspace')
  .description('多仓库工作区：识别目录下的独立仓库并生成/更新工作区路由 AGENTS.md（会话打开大目录时的总入口）')
  .option('--path <dir>', '工作区根（默认调用目录）')
  .option('--force', '覆盖人工写的工作区 AGENTS.md')
  .option('--dry-run', '只探测不落盘')
  .action(async (opts: WorkspaceOpts) => {
    const base = invocationCwd()
    const dir = opts.path ? (path.isAbsolute(opts.path) ? opts.path : path.resolve(base, opts.path)) : base
    if (!existsSync(dir)) die(`路径不存在：${dir}`)
    const report = await ensureWorkspaceAgents(dir, { force: opts.force, dryRun: opts.dryRun })
    if (!report) {
      die(`不是多仓库工作区（${dir} 自身是项目/仓库，或其下不足 2 个独立项目）`)
    }
    const { workspace, file, action } = report
    console.log(`✓ 工作区 ${workspace.name}：${workspace.projects.length} 个独立仓库（根级 kb 统管）`)
    for (const p of workspace.projects) {
      const area = (p.areas ?? []).join('+') || '?'
      const route = (p.areas ?? []).flatMap((a) => (a === 'fe' || a === 'be' ? [`kb/${a}/`] : [])).sort().join('+') || 'kb/'
      console.log(`    ${p.dir}/  [${area}${p.stack ? ' · ' + p.stack : ''}]  → ${route}`)
    }
    const label: Record<string, string> = {
      created: '已生成',
      updated: '已更新',
      unchanged: '内容无变化',
      protected: '人工文件未动（--force 可覆盖）',
    }
    console.log(`  AGENTS.md：${label[action]} → ${file}${opts.dryRun ? '（dry-run，未落盘）' : ''}`)
    if (report.git === 'initialized') console.log('  工作区仓库：git init 完成（只管 docs/ 与 AGENTS.md，代码子仓库已 gitignore）')
    if (report.docsSeeds.length > 0) console.log(`  共享 docs 种子：${report.docsSeeds.join('、')}`)
    const rootKb = loadManifest(dir)
    const kbState = rootKb.entries.length > 0 ? `根级 kb 已接入（${rootKb.entries.length} 条，区域分桶）` : '根级 kb 未接入'
    console.log(`  下一步：${kbState}${rootKb.entries.length > 0 ? '' : `——整体接入：aidp analyze --path "${dir}"（kb 落工作区根，自动按子仓库分 be/fe 区）`}；子仓库不放任何治理文件；在 ZCode 打开工作区根即可按路由开发`)
  })

/* -------------------------------- doctor -------------------------------- */

program
  .command('doctor')
  .description('环境自检')
  .action(async () => {
    loadEnv()
    console.log(`平台根（工具与 .env）：${platformRoot()}`)
    console.log(`node：${process.version}`)
    const { execFile } = await import('node:child_process')
    const gitOk = await new Promise<boolean>((resolve) => {
      execFile('git', ['--version'], (err) => resolve(!err))
    })
    console.log(`git：${gitOk ? '可用' : '不可用（writeback/check 需要）'}`)
    const sdkCfg = loadSdkConfig()
    console.log(`AI 配置：${sdkCfg ? `已配置（${sdkCfg.model} @ ${sdkCfg.baseUrl}）→ sdk 引擎可用` : '未配置（.env: AI_BASE_URL/AI_API_KEY/AI_MODEL）→ 默认走 agent 引擎'}`)
    const cwdRoot = resolveProjectRoot()
    const hasKb = existsSync(path.join(cwdRoot, 'kb', '.manifest.json'))
    console.log(`当前目录项目：${cwdRoot}${hasKb ? '（已有 kb）' : '（无 kb）'}`)
  })

program.parseAsync().catch((err: unknown) => {
  die(err instanceof Error ? err.message : String(err))
})
