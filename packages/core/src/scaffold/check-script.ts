/**
 * 保鲜门禁（单文件版，随项目 .githooks/ 走，零依赖，仅要求 node + git）。
 * 与 packages/core/src/writeback/check.ts 同算法——改这里必须同步改那边。
 *
 * 双模式（按 kb/ 是否已 git 跟踪自动判定）：
 * - git 模式（kb 已入库）：自「kb/docs 侧最后一次知识提交」以来，知识相关源码变更未同步 → 非零退出。
 * - 本地模式（kb 不入库）：锚点取 kb/.manifest.json 的 head（生成/回写时推进）；相关源码已提交且
 *   不晚于该基线 → 放行。
 * 知识无关变更直接放行；AIDP_CHECK=warn 显式跳过。
 */
export const CHECK_MJS = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const KB_PATHS = ['kb', 'AGENTS.md', 'AGENTS-kb-append.md', 'docs']
const HEURISTIC = /(^|\\/)(components?|ui|widgets|pages?|views|screens|common|commons|utils?|shared|libs?|helpers|base|core|kit|services?|apis?|clients?|gateway|adapters|integrations|remote|rpc)(\\/|$)/i
const quiet = process.argv.includes('--quiet')
const root = process.cwd()

function git(args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}
function lastTouch(paths) {
  const wt = git(['diff', '--name-only', 'HEAD', '--', ...paths])
  if (wt !== null && wt !== '') return 'worktree'
  return git(['log', '-1', '--format=%H', '--', ...paths]) || ''
}
function isNewer(oldRef, newRef) {
  if (!oldRef || !newRef || oldRef === newRef) return false
  return spawnSync('git', ['merge-base', '--is-ancestor', oldRef, newRef], { cwd: root }).status === 0
}
function referenced(p) {
  const r = git(['grep', '--untracked', '-l', '-F', '--', p, '--', 'kb', 'docs', 'AGENTS.md'])
  return r !== null && r !== ''
}

if (process.env.AIDP_CHECK === 'warn') {
  if (!quiet) console.log('[aidp] AIDP_CHECK=warn，跳过 kb 门禁')
  process.exit(0)
}
if (!fs.existsSync(path.join(root, 'kb'))) process.exit(0)
const head = git(['rev-parse', 'HEAD'])
if (head === null) process.exit(0)
const kbTracked = (git(['ls-files', '--', 'kb']) || '') !== ''
let manifestHead = ''
if (!kbTracked) {
  try {
    manifestHead = String(JSON.parse(fs.readFileSync(path.join(root, 'kb', '.manifest.json'), 'utf8')).head || '')
  } catch {}
}
const anchor = manifestHead || git(['log', '-1', '--format=%H', '--', ...KB_PATHS])
if (!anchor) {
  if (!quiet) console.log('[aidp] 无知识基线（本地模式先跑一次 aidp analyze/回写），跳过门禁')
  process.exit(0)
}

const raw = git(['diff', '--name-status', '--no-renames', anchor]) || ''
const source = raw.split(/\\r?\\n/).filter(Boolean).map((l) => {
  const parts = l.split('\\t')
  return { st: parts[0], p: parts[parts.length - 1] }
}).filter((c) => c.p && !KB_PATHS.some((k) => c.p === k || c.p.startsWith(k + '/')))

if (source.length === 0) process.exit(0)
const relevant = source.filter((c) => referenced(c.p) || HEURISTIC.test(c.p))
if (relevant.length === 0) {
  if (!quiet) console.log('[aidp] ' + source.length + ' 个知识无关变更，放行')
  process.exit(0)
}

let ok
if (!kbTracked && manifestHead) {
  const srcRef = lastTouch(relevant.map((c) => c.p))
  ok = srcRef !== 'worktree' && (srcRef === manifestHead || isNewer(srcRef, manifestHead))
} else {
  const kbRef = lastTouch(KB_PATHS)
  const srcRef = lastTouch(relevant.map((c) => c.p))
  ok = kbRef === 'worktree' ? true : srcRef === 'worktree' ? false : !isNewer(kbRef, srcRef)
}
if (ok) process.exit(0)

if (quiet) {
  console.error('[aidp] kb 已过期：' + relevant.length + ' 个知识相关变更未回写')
} else {
  console.error('[aidp] kb 已过期（自知识基线 ' + anchor.slice(0, 8) + ' 起）：')
  relevant.slice(0, 20).forEach((c) => console.error('    ' + (String(c.st).startsWith('D') ? 'D' : 'M') + ' ' + c.p))
  if (relevant.length > 20) console.error('    … 共 ' + relevant.length + ' 个')
  console.error('  回写：更新 kb/docs 对应文档（本地模式跑 aidp writeback 推进基线）；确属无需沉淀用 AIDP_CHECK=warn 放行')
}
process.exit(1)
`

export const PRE_COMMIT = `#!/bin/sh
# aidp kb 保鲜门禁（无状态版：本仓库 .githooks/check.mjs，仅需 node）
# - 触发回写：让 AI 更新受影响的 kb/docs 后与代码同 commit
# - 临时降级：AIDP_CHECK=warn git commit ...
# 启用（仓库内执行一次）：git config core.hooksPath .githooks
if [ "$AIDP_CHECK" = "warn" ]; then
  echo "[aidp] AIDP_CHECK=warn，跳过 kb 门禁"
  exit 0
fi
if command -v node >/dev/null 2>&1; then
  node .githooks/check.mjs --quiet
  status=$?
  if [ $status -ne 0 ]; then
    echo "[aidp] kb 已过期：知识相关源码变更未回写。更新 kb/docs 后重试；"
    echo "[aidp] 或本次确属无需沉淀，用 AIDP_CHECK=warn git commit ... 放行。"
    exit 1
  fi
  exit 0
fi
echo "[aidp] 未找到 node，跳过 kb 门禁"
exit 0
`
