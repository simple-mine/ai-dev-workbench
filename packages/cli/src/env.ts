import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let cachedRoot: string | null = null

/** 平台仓库根：从本文件向上找 pnpm-workspace.yaml（可用 AIDP_ROOT 覆盖） */
export function platformRoot(): string {
  if (cachedRoot) return cachedRoot
  const override = process.env.AIDP_ROOT?.trim()
  if (override) {
    cachedRoot = path.resolve(override)
    return cachedRoot
  }
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      cachedRoot = dir
      return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('未找到平台仓库根（pnpm-workspace.yaml）；请设置 AIDP_ROOT 环境变量')
}

/** 平台数据目录：注册表、facts、worklists */
export function dataDir(): string {
  return process.env.AIDP_DATA_DIR?.trim() || path.join(platformRoot(), 'data')
}

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let value = (m[2] ?? '').trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1)
    out[m[1] ?? ''] = value
  }
  return out
}

/** 加载平台根的 .env / .env.local（不覆盖已存在的环境变量） */
export function loadEnv(): void {
  const root = platformRoot()
  for (const name of ['.env', '.env.local']) {
    const file = path.join(root, name)
    if (!existsSync(file)) continue
    try {
      for (const [k, v] of Object.entries(parseEnvFile(readFileSync(file, 'utf8')))) {
        if (process.env[k] === undefined) process.env[k] = v
      }
    } catch {
      /* 忽略坏配置 */
    }
  }
}
