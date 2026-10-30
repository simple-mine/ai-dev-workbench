import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import {
  checkKbFreshness,
  ensureScaffold,
  ensureWorkspaceAgents,
  groupWorkspaces,
  generateKb,
  loadBundle,
  loadManifest,
  loadProbe,
  loadUnitOutputs,
  mergeUnitOutput,
  planUnitsWithFiles,
  probeProject,
  renderWorklist,
  sanitizeDomainEvidence,
  saveProbe,
  scanFleet,
  findCandidates,
  unitOutputAbsPath,
  walkFiles,
  worklistPath,
} from '@aidp/core'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

/** 平台仓库根：从本文件向上找 pnpm-workspace.yaml */
function platformRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return ''
}

/**
 * 管理台扫描根（管理员视角的"在哪里找项目"，不是注册表）。
 * 默认取平台仓库的上级目录：个人工作区布局里平台与项目并排放置。
 * 不用 '.'——pnpm 启动时 cwd 是 packages/server，相对路径会扫错地方。
 */
function projectsRoots(): string[] {
  const raw = process.env.AIDP_PROJECTS_ROOTS?.trim()
  if (raw) {
    return raw.split(';').map((s) => s.trim()).filter(Boolean).map((r) => path.resolve(r))
  }
  const root = platformRoot()
  return root ? [path.dirname(root)] : ['.']
}

const TEXT_EXT = new Set(['.md', '.json', '.txt', '.yml', '.yaml', '.xml', '.csv', '.mjs', '.ts', '.js', '.py', '.go', '.java'])

function textTree(root: string, dir: string, base = ''): { path: string; size: number }[] {
  const abs = path.join(root, dir)
  if (!existsSync(abs)) return []
  const out: { path: string; size: number }[] = []
  for (const name of readdirSync(abs).sort()) {
    const rel = base ? `${base}/${name}` : name
    const childAbs = path.join(abs, name)
    const st = statSync(childAbs)
    if (st.isDirectory()) out.push(...textTree(root, path.join(dir, name), rel))
    else if (st.isFile() && st.size < 2 * 1024 * 1024) out.push({ path: rel, size: st.size })
  }
  return out
}

export function createApp(): Hono {
  const app = new Hono()

  app.get('/api/roots', (c) => c.json({ roots: projectsRoots() }))

  app.get('/api/fleet', async (c) => {
    const root = c.req.query('root') || projectsRoots()[0] || ''
    if (!root || !existsSync(root)) return c.json({ error: `路径不存在：${root}` }, 400)
    const fleet = await scanFleet(root, { maxDepth: 2 })
    const candidates = findCandidates(root, { maxDepth: 2 })
    const workspaces = groupWorkspaces(root, [...fleet.map((p) => p.root), ...candidates.map((p) => p.root)])
    return c.json({ root, fleet, candidates, workspaces })
  })

  app.get('/api/project', async (c) => {
    const root = c.req.query('path') || ''
    if (!root || !existsSync(root)) return c.json({ error: `路径不存在：${root}` }, 400)
    const [probe, manifest, check] = await Promise.all([
      Promise.resolve(loadProbe(root)),
      Promise.resolve(loadManifest(root)),
      checkKbFreshness(root),
    ])
    return c.json({
      root,
      probe,
      manifest: { project: manifest.project, updatedAt: manifest.updatedAt, entries: manifest.entries.length, curated: manifest.entries.filter((e) => e.curated).length },
      check,
      kbFiles: textTree(root, 'kb'),
      docsFiles: textTree(root, 'docs'),
      worklists: existsSync(path.join(root, '.aidp', 'worklists'))
        ? readdirSync(path.join(root, '.aidp', 'worklists')).sort()
        : [],
      hasKb: existsSync(path.join(root, 'kb')),
    })
  })

  app.get('/api/file', (c) => {
    const file = c.req.query('path') || ''
    if (!existsSync(file)) return c.json({ error: '文件不存在' }, 404)
    if (!TEXT_EXT.has(path.extname(file).toLowerCase())) return c.json({ error: '仅支持文本文件' }, 400)
    return c.json({ path: file, content: readFileSync(file, 'utf8') })
  })

  app.post('/api/init', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: string }
    const root = body.path?.trim() || ''
    if (!root || !existsSync(root)) return c.json({ error: `路径不存在：${root}` }, 400)
    const probe = await probeProject(root)
    saveProbe(root, probe)
    const scaffold = ensureScaffold(root)
    return c.json({ ok: true, probe: { areas: probe.areas, languages: probe.languages, manifests: probe.manifests, git: probe.git }, scaffold })
  })

  app.post('/api/analyze', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: string }
    const root = body.path?.trim() || ''
    if (!root || !existsSync(root)) return c.json({ error: `路径不存在：${root}` }, 400)
    const probe = await probeProject(root)
    const files = walkFiles(root)
    const units = planUnitsWithFiles(probe, files)
    saveProbe(root, probe)
    ensureScaffold(root)
    const project = path.basename(root).toLowerCase()
    const wl = worklistPath(root, 'analyze')
    const worklist = renderWorklist(units, {
      project,
      rootPath: root,
      reason: 'analyze',
      pendingUnits: units.length,
      mergeCommand: `aidp analyze --merge --path "${root}"`,
      unitOutputPath: (unitId: string) => unitOutputAbsPath(root, unitId),
    })
    writeFileSync(wl, worklist, 'utf8')
    const prompt = [
      `请接入此项目到 AIDP 知识库。分析工作单已生成，按以下步骤执行：`,
      ``,
      `1. 读取工作单：${wl}`,
      `2. 逐单元执行：读取该单元任务书列出的全部取证文件，按其输出要求把事实 JSON 写入对应 .aidp/units/<单元ID>.json（每条事实必须带 file/lines 证据，只依据取证文件，宁少报不错报，无事实可提取写 {}）`,
      `3. 全部单元完成后，运行工作单末尾的合并命令，生成 kb/ 与 AGENTS.md`,
      `4. 汇报：有效单元数、写入与受保护的 kb 文件数`,
    ].join('\n')
    return c.json({
      ok: true,
      worklistPath: wl,
      prompt,
      units: units.map((u) => ({ id: u.id, kind: u.kind, area: u.area, evidenceFiles: u.evidenceFiles.length })),
      pendingUnits: loadUnitOutputs(root, units.map((u) => u.id)).filter((l) => l.output !== null && Object.keys(l.output).length > 0).length,
      hint: '在 ZCode（或其他 AI 会话）中打开该项目，粘贴上面的提示词执行；完成后回工作台点「③ 合并」',
    })
  })

  app.post('/api/merge', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: string }
    const root = body.path?.trim() || ''
    if (!root || !existsSync(root)) return c.json({ error: `路径不存在：${root}` }, 400)
    const probe = loadProbe(root)
    if (!probe) return c.json({ error: '无探测缓存，先执行分析' }, 400)
    const files = walkFiles(root)
    const units = planUnitsWithFiles(probe, files)
    const loaded = loadUnitOutputs(root, units.map((u) => u.id))
    const valid = loaded.filter((l) => l.output !== null && Object.keys(l.output ?? {}).length > 0)
    if (valid.length === 0) return c.json({ error: '没有任何有效单元产出；先把工作单执行完（.aidp/units/*.json）' }, 400)
    const project = path.basename(root).toLowerCase()
    let merged = loadBundle(root, project)
    const evidenceDropped: { id: string; name: string; reason: string }[] = []
    for (const l of valid) {
      if (!l.output) continue
      let output = l.output
      if (output.domains && output.domains.length > 0) {
        const { domains, dropped } = sanitizeDomainEvidence(root, output.domains)
        evidenceDropped.push(...dropped)
        output = { ...output, domains }
      }
      merged = mergeUnitOutput(merged, output)
    }
    const report = generateKb(root, project, merged, probe, {})
    return c.json({
      ok: true,
      valid: valid.length,
      total: units.length,
      written: report.written.length,
      unchanged: report.unchanged.length,
      protected: report.protected.length,
      evidenceDropped,
    })
  })

  app.post('/api/workspace', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: string }
    const root = body.path?.trim() || ''
    if (!root || !existsSync(root)) return c.json({ error: `路径不存在：${root}` }, 400)
    const report = await ensureWorkspaceAgents(root)
    if (!report) return c.json({ error: '不是多仓库工作区（自身是项目/仓库，或其下不足 2 个独立项目）' }, 400)
    const label: Record<string, string> = {
      created: '已生成工作区路由',
      updated: '已更新工作区路由',
      unchanged: '路由内容无变化',
      protected: '存在人工写的 AGENTS.md，未覆盖（可用 CLI --force）',
    }
    const extra =
      (report.git === 'initialized' ? '；工作区仓库 git init（代码子仓库已 gitignore）' : '') +
      (report.docsSeeds.length > 0 ? `；共享 docs 种子 ${report.docsSeeds.length} 篇` : '')
    return c.json({
      ok: true,
      agents: report.action,
      message: label[report.action] + extra,
      file: report.file,
      workspace: {
        root: report.workspace.root,
        name: report.workspace.name,
        projects: report.workspace.projects.map((p) => ({
          dir: p.dir,
          onboarded: p.onboarded,
          areas: p.areas ?? [],
          stack: p.stack ?? '',
        })),
      },
    })
  })

  return app
}

const isMain = process.argv[1]?.replace(/\\/g, '/').endsWith('packages/server/src/index.ts')
if (isMain) {
  const port = Number(process.env.AIDP_PORT || 8791)
  serve({ fetch: createApp().fetch, port }, (info) => {
    console.log(`AIDP 管理台服务端：http://127.0.0.1:${info.port}（扫描根：${projectsRoots().join('；')}）`)
  })
}
