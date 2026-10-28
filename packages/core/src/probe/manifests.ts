import { readFileSync } from 'node:fs'
import path from 'node:path'

export interface ManifestDep {
  name: string
  version: string
}

export interface ParsedManifest {
  file: string
  ecosystem: string
  name: string
  subdir: string
  deps: ManifestDep[]
}

function readText(root: string, rel: string): string {
  try {
    return readFileSync(path.join(root, rel), 'utf8')
  } catch {
    return ''
  }
}

function subdirOf(rel: string): string {
  const i = rel.lastIndexOf('/')
  return i < 0 ? '' : rel.slice(0, i)
}

function dedupeDeps(deps: ManifestDep[]): ManifestDep[] {
  const seen = new Set<string>()
  const out: ManifestDep[] = []
  for (const d of deps) {
    if (!d.name || seen.has(d.name)) continue
    seen.add(d.name)
    out.push(d)
  }
  return out
}

/** 多生态包清单解析：不依赖任何语言工具链，纯文本/JSON 提取依赖名与版本 */
export function findManifests(root: string, files: string[]): ParsedManifest[] {
  const out: ParsedManifest[] = []
  for (const f of files) {
    const base = f.split('/').pop() ?? f
    const text = () => readText(root, f)

    if (base === 'package.json') {
      try {
        const pkg = JSON.parse(text()) as {
          name?: string
          dependencies?: Record<string, string>
          devDependencies?: Record<string, string>
          peerDependencies?: Record<string, string>
        }
        const deps: ManifestDep[] = []
        for (const section of [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies]) {
          if (!section) continue
          for (const [name, version] of Object.entries(section)) deps.push({ name, version: String(version) })
        }
        out.push({ file: f, ecosystem: 'npm', name: pkg.name ?? '', subdir: subdirOf(f), deps: dedupeDeps(deps) })
      } catch {
        /* 非法 JSON 跳过 */
      }
      continue
    }

    if (base === 'pom.xml') {
      const raw = text()
      const stripped = raw.replace(/<dependency>[\s\S]*?<\/dependency>/g, '')
      const nameMatch = stripped.match(/<artifactId>([^<]+)<\/artifactId>/)
      const deps: ManifestDep[] = []
      for (const m of raw.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
        const block = m[1] ?? ''
        const g = block.match(/<groupId>([^<]+)<\/groupId>/)
        const a = block.match(/<artifactId>([^<]+)<\/artifactId>/)
        const v = block.match(/<version>([^<]+)<\/version>/)
        if (g && a) deps.push({ name: `${g[1]}:${a[1]}`, version: v?.[1] ?? '' })
      }
      out.push({ file: f, ecosystem: 'maven', name: nameMatch?.[1] ?? '', subdir: subdirOf(f), deps })
      continue
    }

    if (base === 'build.gradle' || base === 'build.gradle.kts') {
      const raw = text()
      const deps: ManifestDep[] = []
      for (const m of raw.matchAll(/(?:implementation|api|compileOnly|runtimeOnly|testImplementation)\s*\(?\s*["']([^"']+)["']/g)) {
        deps.push({ name: m[1] ?? '', version: '' })
      }
      out.push({ file: f, ecosystem: 'gradle', name: '', subdir: subdirOf(f), deps })
      continue
    }

    if (base === 'go.mod') {
      const raw = text()
      const nameMatch = raw.match(/^module\s+(\S+)/m)
      const deps: ManifestDep[] = []
      let inRequire = false
      for (const line of raw.split(/\r?\n/)) {
        const t = line.trim()
        if (t.startsWith('require (')) { inRequire = true; continue }
        if (inRequire && t === ')') { inRequire = false; continue }
        const m = t.match(/^(?:require\s+)?(\S+)\s+(v[\w.\-]+)/)
        if (m && !t.startsWith('//')) deps.push({ name: m[1] ?? '', version: m[2] ?? '' })
      }
      out.push({ file: f, ecosystem: 'go', name: nameMatch?.[1] ?? '', subdir: subdirOf(f), deps })
      continue
    }

    if (base === 'Cargo.toml') {
      const raw = text()
      const deps: ManifestDep[] = []
      let section = ''
      for (const line of raw.split(/\r?\n/)) {
        const sec = line.match(/^\[([^\]]+)\]/)
        if (sec) { section = sec[1] ?? ''; continue }
        if (section === 'dependencies' || section === 'dev-dependencies') {
          const m = line.match(/^([\w\-]+)\s*=\s*"([^"]*)"/)
          if (m) deps.push({ name: m[1] ?? '', version: m[2] ?? '' })
        }
      }
      out.push({ file: f, ecosystem: 'cargo', name: '', subdir: subdirOf(f), deps })
      continue
    }

    if (base === 'pyproject.toml') {
      const raw = text()
      const nameMatch = raw.match(/^\s*name\s*=\s*"([^"]+)"/m)
      const deps: ManifestDep[] = []
      // PEP 621 dependencies 数组
      for (const m of raw.matchAll(/"([A-Za-z0-9_.\-]+)(?:[<>=!~][^"]*)?"/g)) {
        deps.push({ name: m[1] ?? '', version: '' })
      }
      out.push({ file: f, ecosystem: 'pip', name: nameMatch?.[1] ?? '', subdir: subdirOf(f), deps: dedupeDeps(deps) })
      continue
    }

    if (/^requirements[\w.\-]*\.txt$/.test(base)) {
      const deps: ManifestDep[] = []
      for (const line of text().split(/\r?\n/)) {
        const t = line.trim()
        if (!t || t.startsWith('#') || t.startsWith('-')) continue
        const m = t.match(/^([A-Za-z0-9_.\-]+)/)
        if (m) deps.push({ name: m[1] ?? '', version: t.includes('==') ? (t.split('==')[1] ?? '').trim() : '' })
      }
      out.push({ file: f, ecosystem: 'pip', name: '', subdir: subdirOf(f), deps })
      continue
    }

    if (base === 'composer.json') {
      try {
        const pkg = JSON.parse(text()) as { name?: string; require?: Record<string, string>; 'require-dev'?: Record<string, string> }
        const deps: ManifestDep[] = []
        for (const section of [pkg.require, pkg['require-dev']]) {
          if (!section) continue
          for (const [name, version] of Object.entries(section)) deps.push({ name, version: String(version) })
        }
        out.push({ file: f, ecosystem: 'composer', name: pkg.name ?? '', subdir: subdirOf(f), deps })
      } catch {
        /* 跳过 */
      }
      continue
    }

    if (base === 'Gemfile') {
      const deps: ManifestDep[] = []
      for (const m of text().matchAll(/^\s*gem\s+['"]([^'"]+)['"][^,]*(?:,\s*['"]([^'"]+)['"])?/gm)) {
        deps.push({ name: m[1] ?? '', version: m[2] ?? '' })
      }
      out.push({ file: f, ecosystem: 'rubygem', name: '', subdir: subdirOf(f), deps })
      continue
    }

    if (base.endsWith('.csproj')) {
      const deps: ManifestDep[] = []
      for (const m of text().matchAll(/<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]+)")?/g)) {
        deps.push({ name: m[1] ?? '', version: m[2] ?? '' })
      }
      out.push({ file: f, ecosystem: 'dotnet', name: '', subdir: subdirOf(f), deps })
      continue
    }
  }
  return out
}

/** 服务端生态（出现即认为存在后端区） */
export const SERVER_ECOSYSTEMS = new Set(['maven', 'gradle', 'go', 'cargo', 'pip', 'composer', 'rubygem', 'dotnet'])

const FE_DEP_RE = /^(react|react-dom|vue|@angular\/core|svelte|solid-js|preact|next|nuxt)$/
const NPM_SERVER_DEP_RE = /^(express|fastify|koa|@nestjs\/core|hono|socket\.io|egg|midway)$/

export function isNpmFeManifest(m: ParsedManifest): boolean {
  return m.deps.some((d) => FE_DEP_RE.test(d.name))
}

export function isNpmServerManifest(m: ParsedManifest): boolean {
  return m.deps.some((d) => NPM_SERVER_DEP_RE.test(d.name))
}
