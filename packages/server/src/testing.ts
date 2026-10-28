import { cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

export function copyFixtureToTmp(name: 'pure-backend-go' | 'webapp-vue-python'): string {
  const dst = mkdtempSync(path.join(tmpdir(), `aidp-server-${name}-`))
  cpSync(path.join(REPO_ROOT, 'examples', name), dst, { recursive: true })
  return dst
}
