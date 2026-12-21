export interface FleetProject {
  root: string
  name: string
  entries: number
  curated: number
  baselineHead: string
  head: string
  status: string
  staleFiles: number
}

export interface CandidateProject {
  root: string
  name: string
  markers: string[]
}

export interface WorkspaceGroup {
  root: string
  name: string
  projectRoots: string[]
}

export interface ProbeInfo {
  areas: string[]
  languages: { lang: string; files: number; share: number }[]
  manifests: { ecosystem: string; file: string; name: string }[]
  git: { isRepo: boolean; branch: string; head: string }
  fileCount: number
}

/** 工作区摘要（/api/project 返回：选中目录本身是多仓库工作区时非空） */
export interface WorkspaceSummary {
  root: string
  name: string
  projects: { dir: string; onboarded: boolean }[]
}

export interface ProjectDetail {
  root: string
  probe: ProbeInfo | null
  manifest: { project: string; updatedAt: string; entries: number; curated: number }
  check: {
    status: string
    relevant: { status: string; path: string }[]
    irrelevantCount: number
    anchor: string
    /** 漂移的提交归因（stale 时非空；hash '' 为未提交） */
    commits?: { hash: string; subject: string; date: string; files: string[] }[]
    /** 回溯漏判：曾判"无需沉淀"的豁免文件现被 kb 引用 */
    retroHits?: { path: string; date: string }[]
    /** 多仓库工作区：逐子仓判定明细（路径带 <dir>/ 前缀） */
    repos?: {
      dir: string
      head: string
      stale: boolean
      relevant: { status: string; path: string }[]
      commits?: { hash: string; subject: string; date: string; files: string[] }[]
    }[]
  }
  archive: {
    total: number
    ready: number
    needsAnalysis: number
    drift: number
    archived: number
    errors: number
    warnings: number
    docsTracked: boolean
  }
  kbFiles: { path: string; size: number }[]
  docsFiles: { path: string; size: number }[]
  worklists: string[]
  hasKb: boolean
  workspace: WorkspaceSummary | null
}

export type ArchiveVerdict = 'ready' | 'needs-analysis' | 'drift' | 'active'

export interface ArchiveCandidate {
  dir: string
  month: string
  slug: string
  title: string
  description: string
  status: string
  version: string
  date: string
  belongsTo: string
  lessonWritten: boolean
  oneOff: boolean
  pendingLesson: boolean
  lessonRefs: { file: string; title: string }[]
  inPanel: boolean
  fileCount: number
  verdict: ArchiveVerdict
  reasons: string[]
}

export interface ArchiveIssue {
  severity: 'error' | 'warning'
  code: string
  path: string
  message: string
}

export interface ArchiveSummary {
  total: number
  done: number
  open: number
  blocked: number
  ready: number
  needsAnalysis: number
  drift: number
  active: number
  archived: number
  errors: number
  warnings: number
}

export interface ArchiveReport {
  root: string
  docsDir: string
  docsTracked: boolean
  generatedAt: string
  candidates: ArchiveCandidate[]
  archived: { dir: string; month: string; slug: string; lessonRefs: { file: string; title: string }[] }[]
  issues: ArchiveIssue[]
  panel: { activeRows: number; tombstoneNote: string }
  summary: ArchiveSummary
}

export interface ArchiveVerifyResult {
  root: string
  generatedAt: string
  ok: boolean
  summary: ArchiveSummary
  candidates: ArchiveCandidate[]
  archived: ArchiveReport['archived']
  issues: ArchiveIssue[]
}

export interface ArchiveWorklistResponse {
  ok: boolean
  worklistPath: string
  prompt: string
  summary: ArchiveSummary
  candidates: ArchiveCandidate[]
  hint: string
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json' },
    ...init,
  })
  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
  return data
}

export const getRoots = () => api<{ roots: string[] }>('/api/roots')
export const getFleet = (root: string) =>
  api<{ root: string; fleet: FleetProject[]; candidates: CandidateProject[]; workspaces: WorkspaceGroup[] }>(`/api/fleet?root=${encodeURIComponent(root)}`)

export const postWorkspace = (path: string) =>
  api<{ ok: boolean; agents: string; message: string; file: string; workspace: { name: string; projects: { dir: string; onboarded: boolean }[] } }>('/api/workspace', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
export const getProject = (path: string) => api<ProjectDetail>(`/api/project?path=${encodeURIComponent(path)}`)
export const getFile = (path: string) => api<{ path: string; content: string }>(`/api/file?path=${encodeURIComponent(path)}`)
export const postInit = (path: string) =>
  api<{ ok: boolean; scaffold: Record<string, string>; workspace: { root: string; name: string; projects: number } | null }>('/api/init', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
export const postAnalyze = (path: string) =>
  api<{ ok: boolean; worklistPath: string; prompt: string; units: { id: string; evidenceFiles: number }[]; hint: string }>('/api/analyze', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
export const postMerge = (path: string) =>
  api<{ ok: boolean; valid: number; total: number; written: number; protected: number; removed?: number }>('/api/merge', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })

export const getArchive = (path: string) => api<ArchiveReport>(`/api/archive?path=${encodeURIComponent(path)}`)
export const postArchiveWorklist = (path: string) =>
  api<ArchiveWorklistResponse>('/api/archive/worklist', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
export const postArchiveVerify = (path: string) =>
  api<ArchiveVerifyResult>('/api/archive/verify', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
