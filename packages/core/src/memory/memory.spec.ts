import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { harvestHostMemory, parseMemoryFile, renderHarvestDraft } from './index.js'

const fromDir = mkdtempSync(path.join(tmpdir(), 'aidp-harvest-'))
afterAll(() => rmSync(fromDir, { recursive: true, force: true }))

function entry(name: string, type: string, description: string, body = ''): string {
  return `---
name: ${name}
description: ${description}
metadata:
  node_type: memory
  type: ${type}
  originSessionId: sess_test
---

${body || description}
`
}

describe('记忆收割（宿主私有记忆 → 仓库 MEMORY.md 工作单）', () => {
  it('解析宿主记忆 frontmatter：折行 description + metadata 嵌套 type', () => {
    const parsed = parseMemoryFile(
      `---
name: chinese-comments
description: 2026-09-28 用户定版：代码注释一律用中文（覆盖原约定）
  折行续写的后半句
metadata:
  node_type: memory
  type: feedback
---

正文第一行。
`,
    )
    expect(parsed).not.toBeNull()
    expect(parsed?.name).toBe('chinese-comments')
    expect(parsed?.type).toBe('feedback')
    expect(parsed?.description).toContain('折行续写的后半句')
  })

  it('分类：风格/踩坑/调用/偏好/机器环境/时效各归其位，MEMORY.md 索引跳过', () => {
    writeFileSync(
      path.join(fromDir, 'MEMORY.md'),
      '# Memory Index\n\n- [x](x.md)\n',
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'chinese-comments.md'),
      entry('chinese-comments', 'feedback', '2026-09-28 用户定版：代码注释一律用中文，标识符仍英文'),
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'kingbase-schema.md'),
      entry('kingbase-schema-search-path', 'project', '金仓库表存在仍报 relation does not exist 的根因与修复'),
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'portal-jwt.md'),
      entry('portal-jwt-auth-consumer', 'project', '门户 JWT 的消费端接线方式与 token 传递契约'),
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'give-plan.md'),
      entry('give-plan', 'feedback', '用户问「如何改造」类问题=要方案不是派工，出方案后停笔等确认'),
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'win-gitbash.md'),
      entry('win-gitbash-quirks', 'user', 'Git Bash 相对路径随 cwd 漂移，一律用绝对路径'),
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'branch-divergence.md'),
      entry('branch-divergence', 'project', '本地 ny-main 与远端已分叉，下次 pull 会撞合并'),
      'utf8',
    )
    writeFileSync(
      path.join(fromDir, 'expert-uum.md'),
      entry('expert-uum-account', 'project', '专家库的 UUM 账号与业务账号绑定关系说明', '正文提到 2026-09-12 的结论。'),
    )
    // 回归：「会话进行中」是进行体不是工作状态，不得误判时效丢弃
    writeFileSync(
      path.join(fromDir, 'live-edits.md'),
      entry('user-live-edits-workspace', 'feedback', '用户会在会话进行中直接改工作区文件——Edit 报冲突先重读以其改动为准'),
      'utf8',
    )
    // 回归：用户纠正的交付口径归协作偏好，不落术语
    writeFileSync(
      path.join(fromDir, 'fe-correction.md'),
      entry('fe-correction', 'feedback', '2026-10-04 用户纠正「我是要可点击查看附件列表，不是改后端」——撤销 BE 改动改纯 FE 组合'),
      'utf8',
    )

    const report = harvestHostMemory(fromDir)
    expect(report.total).toBe(9)
    const cat = (name: string) => report.entries.find((e) => e.name === name)?.category
    expect(cat('chinese-comments')).toBe('style')
    expect(cat('kingbase-schema-search-path')).toBe('pitfall')
    expect(cat('portal-jwt-auth-consumer')).toBe('invocation')
    expect(cat('give-plan')).toBe('preference')
    expect(cat('win-gitbash-quirks')).toBe('environment')
    expect(cat('branch-divergence')).toBe('stale')
    expect(cat('expert-uum-account')).toBe('terminology')
    expect(cat('user-live-edits-workspace')).toBe('preference')
    expect(cat('fe-correction')).toBe('preference')
    // 日期提取：description 优先，正文兜底
    expect(report.entries.find((e) => e.name === 'expert-uum-account')?.date).toBe('2026-09-12')
  })

  it('工作单：五类并入节 + 机器环境/时效处置建议，含源指针', () => {
    const report = harvestHostMemory(fromDir)
    const draft = renderHarvestDraft(report, 'asset-web')
    expect(draft).toContain('记忆收割工作单 · asset-web')
    expect(draft).toContain('建议并入 MEMORY.md · 风格裁决（1 条）')
    expect(draft).toContain('建议并入 MEMORY.md · 踩坑（1 条）')
    expect(draft).toContain('建议并入 MEMORY.md · 调用方式（1 条）')
    expect(draft).toContain('建议并入 MEMORY.md · 协作偏好（3 条）')
    expect(draft).toContain('机器环境 · 默认留在宿主记忆')
    expect(draft).toContain('疑似时效性 · 默认丢弃')
    expect(draft).toContain('← 源 `kingbase-schema.md`')
    expect(draft).toContain('[2026-09-28]')
  })
})
