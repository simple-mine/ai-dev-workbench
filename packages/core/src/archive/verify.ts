import { scanArchive } from './scan.js'
import type { ArchiveVerifyResult } from './types.js'

export function verifyArchive(root: string): Promise<ArchiveVerifyResult> {
  return scanArchive(root).then((report) => ({
    root,
    generatedAt: new Date().toISOString(),
    ok: report.summary.errors === 0,
    summary: report.summary,
    candidates: report.candidates,
    archived: report.archived,
    issues: report.issues,
  }))
}