import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ManifestInfo, ProbeReport } from './report.js'

export interface GateItem {
  label: string
  commands: string[]
}

export interface GatesReport {
  /** 按「区域/构建体系」归组的门禁命令（提交前必须全绿） */
  items: GateItem[]
  /** 数据库结构迁移工具（代码底线条款引用） */
  migrationTool?: string
}

function existsAt(root: string, ...rels: string[]): boolean {
  return rels.some((r) => existsSync(path.join(root, r)))
}

function readTextAt(root: string, rel: string): string {
  try {
    return readFileSync(path.join(root, rel), 'utf8')
  } catch {
    return ''
  }
}

/** 同一生态多模块（maven 多 pom 等）取最浅清单作为门禁入口 */
function shallowest(manifests: ManifestInfo[], ecosystem: string): ManifestInfo | undefined {
  const list = manifests.filter((m) => m.ecosystem === ecosystem)
  if (list.length === 0) return undefined
  return [...list].sort(
    (a, b) => a.subdir.split('/').length - b.subdir.split('/').length || a.subdir.localeCompare(b.subdir),
  )[0]
}

/**
 * 门禁命令探测（栈无关、确定性）：
 * 按项目实情生成「提交前必须全绿」的构建/测试命令——Maven/Gradle 看_wrapper，
 * npm 读 package.json scripts 并按 lockfile 识别包管理器，Go/Cargo/.NET/Python 各按惯例，
 * 另探测 Playwright E2E、Makefile 目标、数据库迁移工具。
 */
export function detectGates(root: string, probe: ProbeReport): GatesReport {
  const items: GateItem[] = []
  const scope = (m: ManifestInfo): string => (m.subdir ? `（${m.subdir}）` : '')

  const maven = shallowest(probe.manifests, 'maven')
  if (maven) {
    const base = maven.subdir ? `${maven.subdir}/` : ''
    const wrapper = existsAt(root, `${base}mvnw`, `${base}mvnw.cmd`)
    items.push({ label: `后端 · Maven${scope(maven)}`, commands: [`${wrapper ? './mvnw' : 'mvn'} clean verify`] })
  }

  const gradle = shallowest(probe.manifests, 'gradle')
  if (gradle) {
    const base = gradle.subdir ? `${gradle.subdir}/` : ''
    const wrapper = existsAt(root, `${base}gradlew`, `${base}gradlew.bat`)
    items.push({ label: `后端 · Gradle${scope(gradle)}`, commands: [`${wrapper ? './gradlew' : 'gradle'} check`] })
  }

  const go = shallowest(probe.manifests, 'go')
  if (go) items.push({ label: `Go${scope(go)}`, commands: ['go build ./...', 'go test ./...'] })

  const cargo = shallowest(probe.manifests, 'cargo')
  if (cargo) items.push({ label: `Rust${scope(cargo)}`, commands: ['cargo build', 'cargo test'] })

  const dotnet = shallowest(probe.manifests, 'dotnet')
  if (dotnet) items.push({ label: `.NET${scope(dotnet)}`, commands: ['dotnet build', 'dotnet test'] })

  const pip = shallowest(probe.manifests, 'pip')
  if (pip) {
    const base = pip.subdir ? `${pip.subdir}/` : ''
    const hasPytest = pip.deps.some((d) => d.name === 'pytest')
    const hasDjango = existsAt(root, `${base}manage.py`) || pip.deps.some((d) => /^django/.test(d.name))
    if (hasDjango) {
      items.push({ label: `后端 · Django${scope(pip)}`, commands: ['python manage.py test'] })
    } else if (hasPytest) {
      items.push({ label: `后端 · pytest${scope(pip)}`, commands: ['pytest'] })
    } else {
      items.push({ label: `后端 · Python${scope(pip)}`, commands: ['（未识别测试框架，请人工补充，如 python -m pytest）'] })
    }
  }

  // npm：逐子目录读 package.json scripts（fe/be 各自的门禁），按 lockfile 定包管理器
  for (const m of probe.manifests.filter((x) => x.ecosystem === 'npm')) {
    const base = m.subdir ? `${m.subdir}/` : ''
    let scripts: Record<string, string> = {}
    try {
      const pkg = JSON.parse(readTextAt(root, m.file)) as { scripts?: Record<string, string> }
      scripts = pkg.scripts ?? {}
    } catch {
      continue
    }
    const pm = existsAt(root, `${base}pnpm-lock.yaml`)
      ? 'pnpm'
      : existsAt(root, `${base}yarn.lock`)
        ? 'yarn'
        : 'npm'
    const cmds: string[] = []
    if (scripts.typecheck) cmds.push(`${pm} run typecheck`)
    if (scripts.lint) cmds.push(`${pm} run lint`)
    if (scripts.test) cmds.push(`${pm} run test`)
    if (scripts.build) cmds.push(`${pm} run build`)
    if (cmds.length > 0) {
      const label = m.subdir ? `${m.subdir} · ${pm}` : pm
      items.push({ label, commands: cmds })
    }
  }

  if (existsAt(root, 'playwright.config.ts', 'playwright.config.js', 'e2e/playwright.config.ts')) {
    items.push({ label: 'E2E', commands: ['npx playwright test'] })
  }

  if (existsAt(root, 'Makefile')) {
    const text = readTextAt(root, 'Makefile')
    const cmds: string[] = []
    if (/^build:/m.test(text)) cmds.push('make build')
    if (/^test:/m.test(text)) cmds.push('make test')
    if (cmds.length > 0) items.push({ label: 'Make', commands: cmds })
  }

  let migrationTool: string | undefined
  if (existsAt(root, 'db/changelog', 'src/main/resources/db/changelog', 'be/db/changelog', 'be/src/main/resources/db/changelog')) {
    migrationTool = 'Liquibase'
  } else if (existsAt(root, 'db/migration', 'src/main/resources/db/migration', 'be/db/migration', 'be/src/main/resources/db/migration')) {
    migrationTool = 'Flyway'
  } else if (existsAt(root, 'prisma', 'fe/prisma', 'be/prisma')) {
    migrationTool = 'Prisma Migrate'
  } else if (existsAt(root, 'migrations', 'be/migrations', 'be/app/migrations')) {
    migrationTool = '框架内建迁移目录 migrations/'
  }

  return { items, migrationTool }
}
