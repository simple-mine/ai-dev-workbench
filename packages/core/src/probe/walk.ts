import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/** 这些目录名在任何生态里都视为非源码目录，探测时整目录跳过 */
export const IGNORED_DIR_NAMES = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', 'bin', 'obj',
  'vendor', '.venv', 'venv', '__pycache__', '.idea', '.vscode', 'coverage', 'node_modules',
  '.next', '.nuxt', '.output', '.turbo', '.cache', '.runtime', '.zcode', '.claude', '.cursor',
  'logs', 'log', 'tmp', 'temp', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'playwright-report',
  'test-results', '.terraform', '.gradle', '.mvn', '__MACOSX',
])

export interface WalkedFile {
  /** 相对项目根的 posix 路径 */
  path: string
  size: number
}

export function toPosix(p: string): string {
  return p.includes('\\') ? p.split('\\').join('/') : p
}

export function walkFiles(root: string, maxFiles = 30000): WalkedFile[] {
  const out: WalkedFile[] = []
  const stack: string[] = ['']
  while (stack.length > 0) {
    if (out.length >= maxFiles) break
    const rel = stack.pop()
    if (rel === undefined) break
    const abs = path.join(root, rel)
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.isDirectory()) {
        if (IGNORED_DIR_NAMES.has(e.name)) continue
        // 点开头目录只有 .github（CI 配置）有参考价值，其余跳过
        if (e.name.startsWith('.') && e.name !== '.github') continue
        stack.push(childRel)
      } else if (e.isFile()) {
        let size = 0
        try {
          size = statSync(path.join(root, childRel)).size
        } catch {
          size = 0
        }
        out.push({ path: childRel, size })
      }
    }
  }
  out.sort((a, b) => a.path.localeCompare(b.path))
  return out
}

/** 文件内容指纹（sha1）；二进制/超大文件退化为 size 指纹 */
export function fingerprintFile(root: string, relPath: string): string {
  const abs = path.join(root, relPath)
  try {
    const stat = statSync(abs)
    if (stat.size > 2 * 1024 * 1024) return `size:${stat.size}`
    const buf = readFileSync(abs)
    return createHash('sha1').update(buf).digest('hex')
  } catch {
    return 'missing'
  }
}

const LANG_BY_EXT: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  vue: 'vue', svelte: 'svelte', astro: 'astro',
  py: 'python', java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala',
  go: 'go', rs: 'rust', rb: 'ruby', php: 'php', cs: 'csharp',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', hh: 'cpp',
  swift: 'swift', dart: 'dart', lua: 'lua', groovy: 'groovy',
  sql: 'sql', sh: 'shell', bash: 'shell', ps1: 'powershell',
  bat: 'batch', html: 'html', css: 'css', scss: 'scss', less: 'less',
  json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml', md: 'markdown',
}

export function langOf(file: string): string | undefined {
  const base = file.split('/').pop() ?? file
  const ext = base.includes('.') ? (base.split('.').pop() ?? '') : ''
  return LANG_BY_EXT[ext]
}

export const SOURCE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro',
  'py', 'java', 'kt', 'scala', 'go', 'rs', 'rb', 'php', 'cs', 'c', 'cpp', 'cc', 'swift', 'dart', 'groovy',
])

export function isSourceFile(file: string): boolean {
  const base = file.split('/').pop() ?? file
  const ext = base.includes('.') ? (base.split('.').pop() ?? '') : ''
  return SOURCE_EXTS.has(ext)
}
