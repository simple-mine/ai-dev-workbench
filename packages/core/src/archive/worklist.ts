import path from 'node:path'
import type { ArchiveCandidate, ArchiveReport } from './types.js'

export interface ArchiveWorklistMeta {
  project: string
  rootPath: string
}

function evidenceLabel(c: ArchiveCandidate): string {
  const parts: string[] = []
  if (c.lessonWritten) parts.push('bug.md 已记「教训已回写」')
  if (c.lessonRefs.length > 0) parts.push(`lessons 回链：${c.lessonRefs.map((r) => r.file).join('、')}`)
  if (c.oneOff) parts.push('bug.md 明确一次性/已回滚')
  if (c.pendingLesson) parts.push('bug.md 标「待转正/教训候选」')
  return parts.length > 0 ? parts.join('；') : '无'
}

function candidateBlock(c: ArchiveCandidate): string {
  const lines: string[] = []
  lines.push(`### [${c.verdict}] ${c.dir}`, '')
  lines.push(`- 标题：${c.title}`)
  lines.push(`- status：${c.status}　date：${c.date || '—'}　belongs-to：${c.belongsTo || '—'}　文件数：${c.fileCount}`)
  lines.push(`- 教训证据：${evidenceLabel(c)}`)
  lines.push(`- 活跃表：${c.inPanel ? '有行' : '已移出'}`)
  if (c.reasons.length > 0) lines.push(`- 判定原因：${c.reasons.join('；')}`)
  if (c.verdict === 'ready') {
    lines.push('- 动作：核对证据 → 确认 README 已移行 → 写墓碑 → **用户确认后删除目录**')
  } else if (c.verdict === 'needs-analysis') {
    lines.push('- 动作：读 bug.md 全文判断根因是否模式级 → 模式级写 lessons + 索引并回写标记；一次性则在 bug.md 记「教训：无（一次性失误，无需 lessons）」')
  } else if (c.verdict === 'drift') {
    lines.push('- 动作：先核实是否已闭环/漏改状态；确认闭环后置 status=done，再按 ready 流程销档')
  }
  lines.push('')
  return lines.join('\n')
}

/** 归档工作单：交给 AI 会话执行语义判断与写回（工作台不写 docs/kb） */
export function renderArchiveWorklist(report: ArchiveReport, meta: ArchiveWorklistMeta): string {
  const todo = report.candidates.filter((c) => c.verdict !== 'active')
  const ready = todo.filter((c) => c.verdict === 'ready')
  const head: string[] = []
  head.push(`# AIDP 归档工作单 · ${meta.project}`, '')
  head.push(`- 项目根：${meta.rootPath}`)
  head.push(`- 生成时间：${report.generatedAt}`)
  head.push(`- docs 模式：${report.docsTracked ? '已入库（删除可由 git 恢复）' : '本地维护未入库（删除不可逆）'}`)
  head.push(`- 扫描：${report.summary.total} 个缺陷目录（ready ${report.summary.ready} · needs-analysis ${report.summary.needsAnalysis} · drift ${report.summary.drift} · active ${report.summary.active} · 已销档 ${report.summary.archived}）`)
  head.push(`- 待处理候选：${todo.length}`, '')
  head.push('## 执行说明（给 AI 会话操作者）', '')
  head.push('1. 只处理下方列出的 ready / needs-analysis / drift 候选；`active` 保持不动')
  head.push('2. 逐候选读 bug.md 全文（现象/根因/方案/验证），判断根因是否模式级（并发/契约/状态同步/落库时序等会复发）')
  head.push('3. 模式级 → 写 `kb/<区域>/tech/lessons.md`（标题 + 规则 + `→ 教训来源：docs/bug/<月>/<目录>`），并同步 `kb/lessons-index.md`（若项目有）')
  head.push('4. 一次性 → 在 bug.md 记「教训：无（一次性失误，无需 lessons）」')
  head.push('5. 更新 `docs/README.md`：把 done 的目录移出活跃表行，并在已办结注记追加墓碑（完整路径 + 一句根因 + 教训路径）')
  head.push('6. bug.md 记「教训已回写：<kb 路径>」或一次性标记，`status` 置 done')
  head.push('7. **删除目录前必须把拟删清单交给用户确认**（docs 未入库时不可逆；用户确认后才删）')
  head.push('8. **清理临时产物**：随删除清单一并清理该票的 `.tmp/<票号或主题>/` 临时目录（工作区/项目根；不入库）——只保留最新可复用工具，其余清除')
  head.push('9. 完成后运行验收命令并把报告贴回来；bug.md 证据不足时标「需人工复核」，不要臆造教训', '')
  head.push('## 待处理候选', '')
  head.push(todo.length > 0 ? todo.map(candidateBlock).join('\n') : '（没有待处理候选）', '')
  head.push('## 拟删清单（用户确认后删除）', '')
  if (ready.length > 0) {
    for (const c of ready) head.push(`- ${c.dir}（${c.title}）`)
  } else {
    head.push('（本轮无 ready 候选；needs-analysis / drift 候选完成教训转正后再销档）')
  }
  head.push('')
  head.push('## 验收', '')
  head.push('```bash')
  head.push(`aidp archive --verify --path "${meta.rootPath}"`)
  head.push('```', '')
  return head.join('\n')
}

/** 给工作台弹窗复制的提示词（与 analyze 的可复制提示词同构） */
export function buildArchivePrompt(root: string, worklistPath: string): string {
  const project = path.basename(root)
  return [
    `请执行 AIDP 归档工作单（项目 ${project}）。在 ZCode 会话中打开工作目录 \`${root}\`，按以下步骤执行：`,
    ``,
    `1. 读取工作单：${worklistPath}`,
    `2. 逐候选读 bug.md 全文，判断根因是否模式级；模式级教训写 kb/<区域>/tech/lessons.md 并同步 kb/lessons-index.md（若存在），一次性则在 bug.md 记「教训：无（一次性失误，无需 lessons）」`,
    `3. 更新 docs/README.md：done 目录移出活跃表行，追加墓碑（完整路径 + 一句根因 + 教训路径）；bug.md 记「教训已回写」/一次性标记并置 status: done`,
    `4. 删除目录前把拟删清单交给用户确认（docs 未入库时不可逆）；同步清理该票临时产物 \`.tmp/<票号或主题>/\`（只留最新可复用工具）`,
    `5. 完成后运行 \`aidp archive --verify --path "${root}"\`，把验收报告贴回`,
  ].join('\n')
}