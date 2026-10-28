import { z } from 'zod'
import type { Area } from '../model/version.js'

/** 包清单识别结果（多生态，栈无关） */
export const ManifestInfo = z.object({
  file: z.string(),
  ecosystem: z.string(),
  name: z.string().default(''),
  /** 清单所在子目录（相对项目根，'' 表示根；monorepo 里用于区分 fe/be 区） */
  subdir: z.string().default(''),
  deps: z.array(z.object({ name: z.string(), version: z.string().default('') })).default([]),
})

/** 配置与接线线索 */
export const ConfigHint = z.object({
  file: z.string(),
  kind: z.string().default('app-config'),
  envKeys: z.array(z.string()).default([]),
  urls: z.array(z.string()).default([]),
  signHeaders: z.array(z.string()).default([]),
})

export const GitInfo = z.object({
  isRepo: z.boolean(),
  branch: z.string().default(''),
  head: z.string().default(''),
})

export const ProbeReportSchema = z.object({
  rootPath: z.string(),
  probedAt: z.string(),
  fileCount: z.number(),
  /** 语言构成（按扩展名统计），按文件数降序 */
  languages: z.array(z.object({ lang: z.string(), files: z.number(), share: z.number() })).default([]),
  manifests: z.array(ManifestInfo).default([]),
  configHints: z.array(ConfigHint).default([]),
  envKeys: z.array(z.string()).default([]),
  /** 探测到的区域：fe=前端/浏览器侧，be=服务端，code=无法归类 */
  areas: z.array(z.enum(['fe', 'be', 'code'])).default(['code']),
  feRoot: z.string().default(''),
  beRoot: z.string().default(''),
  candidates: z
    .object({
      componentDirs: z.array(z.string()).default([]),
      pageDirs: z.array(z.string()).default([]),
      commonDirs: z.array(z.string()).default([]),
      serviceDirs: z.array(z.string()).default([]),
      entryPoints: z.array(z.string()).default([]),
    })
    .default({ componentDirs: [], pageDirs: [], commonDirs: [], serviceDirs: [], entryPoints: [] }),
  dirProfile: z.array(z.object({ dir: z.string(), files: z.number() })).default([]),
  git: GitInfo.default({ isRepo: false, branch: '', head: '' }),
})

export type ProbeReport = z.infer<typeof ProbeReportSchema>
export type ManifestInfo = z.infer<typeof ManifestInfo>
export type ConfigHint = z.infer<typeof ConfigHint>
export type GitInfo = z.infer<typeof GitInfo>
export type { Area }

export interface AreaContext {
  feRoot: string
  beRoot: string
  /** beRoot === '' 且 areas 含 'be'：项目根本身就是后端（如 maven 单根工程） */
  areas: string[]
}

/** 候选目录 → 所属区域（按 fe/be 根前缀判断；后端在项目根时，非前端目录归 be） */
export function areaOfDir(dir: string, ctx: AreaContext | string, beRootFallback?: string): Area {
  const c: AreaContext = typeof ctx === 'string' ? { feRoot: ctx, beRoot: beRootFallback ?? '', areas: ['fe', 'be'] } : ctx
  const beAtRoot = c.beRoot === '' && c.areas.includes('be')
  const underFe = c.feRoot !== '' && (dir === c.feRoot || dir.startsWith(c.feRoot + '/'))
  const underBe = c.beRoot !== '' && (dir === c.beRoot || dir.startsWith(c.beRoot + '/'))
  if (underFe) return 'fe'
  if (underBe) return 'be'
  if (beAtRoot) return 'be'
  if (c.feRoot !== '' && !beAtRoot) return 'fe'
  return 'code'
}
