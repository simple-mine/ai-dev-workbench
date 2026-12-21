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

/** 解析 ref 为提交号（不可解析返回 ''） */
export async function gitResolveRef(root: string, ref: string): Promise<string> {
  if (!ref) return ''
  return (await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) ?? ''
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

/** 提交归属组：漂移文件的提交归因（新→旧；hash '' 为未提交的工作区改动） */
export interface TouchGroup {
  hash: string
  subject: string
  /** 作者时间（ISO）；worktree 组为 '' */
  date: string
  /** 相对仓库根的路径（同一文件多次触碰会出现在多个组里） */
  files: string[]
}

/**
 * 自 since..HEAD（含工作区未提交改动）内，一组路径的变更按提交聚合。
 * paths 同时作 pathspec 收敛扫描面；merge 提交（--name-only 无文件输出）自然落空并被剔除。
 */
export async function gitTouchGroups(root: string, since: string, paths: string[]): Promise<TouchGroup[]> {
  if (!since || paths.length === 0) return []
  const groups: TouchGroup[] = []
  const wt = await git(root, ['diff', '--name-only', 'HEAD', '--', ...paths])
  if (wt !== null) {
    const files = wt.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && paths.includes(l))
    if (files.length > 0) groups.push({ hash: '', subject: '未提交变更', date: '', files })
  }
  const log = await git(root, ['log', '--format=%H%x09%s%x09%aI', '--name-only', `${since}..HEAD`, '--', ...paths])
  if (log !== null) {
    let cur: TouchGroup | null = null
    for (const line of log.split(/\r?\n/)) {
      const cols = line.split('\t')
      if (cols.length >= 3 && /^[0-9a-f]{40,64}$/.test(cols[0] ?? '')) {
        cur = { hash: cols[0] ?? '', subject: cols[1] ?? '', date: cols[2] ?? '', files: [] }
        groups.push(cur)
      } else if (cur !== null && line.trim() !== '') {
        cur.files.push(line.trim())
      }
    }
  }
  return groups.filter((g) => g.files.length > 0)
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
