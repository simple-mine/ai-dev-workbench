import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

async function git(root: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await exec('git', args, { cwd: root, timeout: 15000, maxBuffer: 16 * 1024 * 1024 })
    return stdout.trim()
  } catch {
    return null
  }
}

export interface GitSummary {
  isRepo: boolean
  branch: string
  head: string
}

export async function gitSummary(root: string): Promise<GitSummary> {
  const toplevel = await git(root, ['rev-parse', '--show-toplevel'])
  if (toplevel === null) return { isRepo: false, branch: '', head: '' }
  const [branch, head] = await Promise.all([
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(root, ['rev-parse', 'HEAD']),
  ])
  return { isRepo: true, branch: branch ?? '', head: head ?? '' }
}

export type ChangeStatus = 'A' | 'M' | 'D'

export interface ChangedFile {
  status: ChangeStatus
  path: string
}

/** since..until 的提交区间变更（--no-renames，简化解析）；paths 为可选 pathspec 过滤 */
export async function gitChangedFiles(
  root: string,
  since: string,
  until = 'HEAD',
  paths?: string[],
): Promise<ChangedFile[]> {
  const args = ['diff', '--name-status', '--no-renames', `${since}..${until}`]
  if (paths && paths.length > 0) args.push('--', ...paths)
  const out = await git(root, args)
  if (out === null) return []
  const changed: ChangedFile[] = []
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [st, p] = line.split('\t')
    if (!st || !p) continue
    const status: ChangeStatus | undefined = st.startsWith('A') ? 'A' : st.startsWith('D') ? 'D' : st.startsWith('M') ? 'M' : undefined
    if (status) changed.push({ status, path: p.trim() })
  }
  return changed
}

export async function gitUncommittedCount(root: string): Promise<number> {
  const out = await git(root, ['status', '--porcelain'])
  if (out === null) return 0
  return out.split(/\r?\n/).filter((l) => l.trim()).length
}

export async function gitHead(root: string): Promise<string> {
  return (await git(root, ['rev-parse', 'HEAD'])) ?? ''
}

/** since..工作区 的变更（含已提交+暂存+未暂存；门禁/巡检用） */
export async function gitChangedSince(root: string, since: string): Promise<ChangedFile[]> {
  const out = await git(root, ['diff', '--name-status', '--no-renames', since])
  if (out === null) return []
  const changed: ChangedFile[] = []
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [st, p] = line.split('\t')
    if (!st || !p) continue
    const status: ChangeStatus | undefined = st.startsWith('A') ? 'A' : st.startsWith('D') ? 'D' : st.startsWith('M') ? 'M' : undefined
    if (status) changed.push({ status, path: p.trim() })
  }
  return changed
}

/** 一组路径的最后变更参照：'worktree'（有未提交变更）> 提交号 > ''（从未变更） */
export async function gitLastTouch(root: string, paths: string[]): Promise<string> {
  if (paths.length === 0) return ''
  const worktree = await git(root, ['diff', '--name-only', 'HEAD', '--', ...paths])
  if (worktree !== null && worktree.trim() !== '') return 'worktree'
  const commit = await git(root, ['log', '-1', '--format=%H', '--', ...paths])
  return (commit ?? '').trim()
}

/** 这批路径的最后一次提交（知识锚点；无历史返回 ''） */
export async function gitAnchorCommit(root: string, paths: string[]): Promise<string> {
  if (paths.length === 0) return ''
  return (await git(root, ['log', '-1', '--format=%H', '--', ...paths])) ?? ''
}

/** 这批路径下 git 已跟踪的文件列表（判断知识资产是否入库用） */
export async function gitLsFiles(root: string, paths: string[]): Promise<string[]> {
  if (paths.length === 0) return []
  const out = await git(root, ['ls-files', '--', ...paths])
  if (out === null || out.trim() === '') return []
  return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0)
}

/** git grep：pattern（固定字符串）在这批路径下命中的文件列表（含未跟踪文件——本地模式 kb 不入库也要能被搜到） */
export async function gitGrepFiles(root: string, pattern: string, paths: string[]): Promise<string[]> {
  const out = await git(root, ['grep', '--untracked', '-l', '-F', '--', pattern, '--', ...paths])
  if (out === null || out.trim() === '') return []
  return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0)
}

/** newer 是否比 old 新（old 是 newer 的祖先 → newer 更新；相等或无法判定 → false） */
export async function gitIsNewer(root: string, oldRef: string, newRef: string): Promise<boolean> {
  if (oldRef === newRef) return false
  try {
    await exec('git', ['merge-base', '--is-ancestor', oldRef, newRef], { cwd: root, timeout: 15000 })
    return true
  } catch {
    return false
  }
}
