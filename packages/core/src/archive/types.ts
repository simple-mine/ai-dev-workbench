/** 缺陷单状态（bug.md frontmatter；缺失时为 unknown） */
export type BugStatus = 'open' | 'done' | 'blocked' | 'unknown'

/** 归档候选判定：ready（证据齐全可销档）/ needs-analysis（done 但缺教训证据）/ drift（状态与活跃表不一致）/ active（处理中） */
export type ArchiveVerdict = 'ready' | 'needs-analysis' | 'drift' | 'active'

/** lessons.md 中指向某缺陷目录的回链 */
export interface LessonRef {
  /** lessons 文档相对项目根路径，如 kb/be/tech/lessons.md */
  file: string
  /** 回链所在条目的标题（最近一个 `## ` 标题） */
  title: string
}

/** docs/bug 下的一个缺陷目录 */
export interface BugDoc {
  /** 目录相对项目根（posix），如 docs/bug/2026-11/11-yijian-banjie-heshi-riqi */
  dir: string
  /** 月桶 YYYY-MM */
  month: string
  /** 目录名 DD-slug */
  slug: string
  title: string
  description: string
  status: BugStatus
  version: string
  date: string
  belongsTo: string
  /** bug.md 显式记「教训已回写」 */
  lessonWritten: boolean
  /** bug.md 显式一次性/无需教训/已回滚 */
  oneOff: boolean
  /** bug.md 仍标「待转正/教训候选」 */
  pendingLesson: boolean
  /** lessons 回链 */
  lessonRefs: LessonRef[]
  /** docs/README.md 活跃表仍有该目录行 */
  inPanel: boolean
  /** 目录内文件数 */
  fileCount: number
}

export interface ArchiveCandidate extends BugDoc {
  verdict: ArchiveVerdict
  reasons: string[]
}

/** 已销档目录（目录已删，但有 lessons 回链） */
export interface ArchivedDoc {
  dir: string
  month: string
  slug: string
  lessonRefs: LessonRef[]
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
  /** docs 是否已被 git 跟踪（true = 删除可恢复；false = 本地维护，删除不可逆） */
  docsTracked: boolean
  generatedAt: string
  candidates: ArchiveCandidate[]
  archived: ArchivedDoc[]
  issues: ArchiveIssue[]
  /** 活跃面板与已办结注记的解析结果 */
  panel: { activeRows: number; tombstoneNote: string }
  summary: ArchiveSummary
}

export interface ArchiveVerifyResult {
  root: string
  generatedAt: string
  ok: boolean
  summary: ArchiveSummary
  candidates: ArchiveCandidate[]
  archived: ArchivedDoc[]
  issues: ArchiveIssue[]
}