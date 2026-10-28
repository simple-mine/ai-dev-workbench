import { cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

export function exampleDir(name: 'pure-backend-go' | 'webapp-vue-python'): string {
  return path.join(REPO_ROOT, 'examples', name)
}

/** 把夹具复制到临时目录再操作（保证夹具本体零污染） */
export function copyFixtureToTmp(name: 'pure-backend-go' | 'webapp-vue-python'): string {
  const dst = mkdtempSync(path.join(tmpdir(), `aidp-${name}-`))
  cpSync(exampleDir(name), dst, { recursive: true })
  return dst
}
