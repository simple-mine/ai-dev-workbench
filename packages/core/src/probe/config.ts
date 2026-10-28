import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ConfigHint } from './report.js'

interface RawHint {
  file: string
  kind: string
  envKeys: Set<string>
  urls: Set<string>
  signHeaders: Set<string>
}

const URL_RE = /https?:\/\/[^\s"'<>\\)\]]+/g
const SIGN_HEADER_RE = /\b(x-[a-z-]*(?:sign|signature|app-?key|timestamp|token|request-id)[a-z-]*)\b/gi
const AUTH_HEADER_RE = /\bauthorization\b/gi

const ENV_USAGE_RES: RegExp[] = [
  /process\.env\.([A-Z][A-Z0-9_]+)/g,
  /import\.meta\.env\.([A-Z][A-Z0-9_]+)/g,
  /os\.Getenv\(\s*"([^"]+)"\s*\)/g,
  /os\.getenv\(\s*"([^"]+)"\s*\)/g,
  /environ\.get\(\s*["']([^"']+)["']/g,
  /getenv\(\s*["']([^"']+)["']/g,
  /System\.getenv\(\s*"([^"]+)"\s*\)/g,
  /Environment\.GetEnvironmentVariable\(\s*"([^"]+)"\s*\)/g,
]

function readText(root: string, rel: string): string {
  try {
    return readFileSync(path.join(root, rel), 'utf8')
  } catch {
    return ''
  }
}

function hintOf(file: string, kind: string): RawHint {
  return { file, kind, envKeys: new Set(), urls: new Set(), signHeaders: new Set() }
}

function scanInto(hint: RawHint, text: string): void {
  for (const re of ENV_USAGE_RES) {
    re.lastIndex = 0
    for (const m of text.matchAll(re)) {
      const key = m[1] ?? ''
      if (/^[A-Z][A-Z0-9_]*$/.test(key)) hint.envKeys.add(key)
    }
  }
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0] ?? ''
    if (url.length > 200) continue
    hint.urls.add(url)
    if (hint.urls.size > 40) break
  }
  for (const m of text.matchAll(SIGN_HEADER_RE)) hint.signHeaders.add((m[1] ?? '').toLowerCase())
  for (const m of text.matchAll(AUTH_HEADER_RE)) hint.signHeaders.add('authorization')
}

/** 识别配置文件与接线线索：env 键、出站 URL、签名/鉴权头。栈无关，纯文本模式匹配。 */
export function collectConfigHints(root: string, files: string[], serviceDirs: string[]): ConfigHint[] {
  const hints = new Map<string, RawHint>()

  const get = (file: string, kind: string): RawHint => {
    let h = hints.get(file)
    if (!h) {
      h = hintOf(file, kind)
      hints.set(file, h)
    }
    return h
  }

  for (const f of files) {
    const base = f.split('/').pop() ?? f

    // .env*（只提取键名，不落值，避免泄露密钥）
    if (/^\.env/.test(base)) {
      const h = get(f, 'env')
      const text = readText(root, f)
      for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/gm)) h.envKeys.add(m[1] ?? '')
      continue
    }

    // 应用配置
    if (
      /^application[\w.\-]*\.(yml|yaml|properties)$/.test(base) ||
      /^(settings|config|conf)\.(py|json|ya?ml|toml|ini)$/.test(base) ||
      /^(config|conf)\/[^/]+$/.test(f)
    ) {
      const h = get(f, 'app-config')
      const text = readText(root, f)
      for (const m of text.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*[:=]/gm)) h.envKeys.add(m[1] ?? '')
      for (const m of text.matchAll(/\$\{([A-Z][A-Z0-9_]+)\}/g)) h.envKeys.add(m[1] ?? '')
      scanInto(h, text)
      continue
    }

    // 构建/风格配置
    if (
      /\.(config|rc)\.(js|ts|mjs|cjs|json)$/.test(base) ||
      /^\.?(eslint|prettier|editorconfig|stylelint)/.test(base) ||
      ['tsconfig.json', 'jsconfig.json', 'checkstyle.xml', 'setup.cfg', 'Makefile', 'Dockerfile', '.editorconfig'].includes(base)
    ) {
      const h = get(f, 'build-config')
      scanInto(h, readText(root, f))
      continue
    }
  }

  // 源码里的 env 使用与出站调用线索（限服务/客户端候选目录，避免全库噪音）
  let scanned = 0
  for (const f of files) {
    if (scanned >= 400) break
    const inServiceDir = serviceDirs.some((d) => f === d || f.startsWith(d + '/'))
    if (!inServiceDir) continue
    const abs = path.join(root, f)
    try {
      if (readFileSync(abs).length > 300 * 1024) continue
    } catch {
      continue
    }
    scanned += 1
    scanInto(get(f, 'source-scan'), readText(root, f))
  }

  return [...hints.values()]
    .filter((h) => h.envKeys.size + h.urls.size + h.signHeaders.size > 0)
    .map((h) => ({
      file: h.file,
      kind: h.kind,
      envKeys: [...h.envKeys].sort(),
      urls: [...h.urls].sort(),
      signHeaders: [...h.signHeaders].sort(),
    }))
}
