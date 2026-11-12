/**
 * 保鲜门禁（单文件版，随项目 .githooks/ 走，零依赖，仅要求 node + git）。
 * 与 packages/core/src/writeback/check.ts 同算法——改这里必须同步改那边。
 *
 * 三种模式（按 kb/ 是否已 git 跟踪与 manifest.repos 自动判定）：
 * - 多仓库工作区（本地模式 + manifest.repos 非空，根级 kb 统管）：逐子仓库按各自基线判定，
 *   代码子仓库的变更用 git -C <子目录> 检查；引用 grep 以「<子目录>/<路径>」在根上执行。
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

function gitIn(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}
function git(args) {
  return gitIn(root, args)
}
function lastTouchIn(cwd, paths) {
  const wt = gitIn(cwd, ['diff', '--name-only', 'HEAD', '--', ...paths])
  if (wt !== null && wt !== '') return 'worktree'
  return gitIn(cwd, ['log', '-1', '--format=%H', '--', ...paths]) || ''
}
function lastTouch(paths) {
  return lastTouchIn(root, paths)
}
function isNewerIn(cwd, oldRef, newRef) {
  if (!oldRef || !newRef || oldRef === newRef) return false
  return spawnSync('git', ['merge-base', '--is-ancestor', oldRef, newRef], { cwd }).status === 0
}
function isNewer(oldRef, newRef) {
  return isNewerIn(root, oldRef, newRef)
}
function referenced(p) {
  const r = git(['grep', '--untracked', '-l', '-F', '--', p, '--', 'kb', 'docs', 'AGENTS.md'])
  return r !== null && r !== ''
}
function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'kb', '.manifest.json'), 'utf8')) || {}
  } catch {
    return {}
  }
}

if (process.env.AIDP_CHECK === 'warn') {
  if (!quiet) console.log('[aidp] AIDP_CHECK=warn，跳过 kb 门禁')
  process.exit(0)
}
if (!fs.existsSync(path.join(root, 'kb'))) process.exit(0)

// MEMORY.md 记忆体检（与 core 版 checkMemoryHygiene 同算法——改这里必须同步改那边）：
// 臃肿（总行数 >100 或存在条目 >300 字）→ 提示巩固铁律后拦截
{
  const mem = path.join(root, 'MEMORY.md')
  if (fs.existsSync(mem)) {
    const lines = fs.readFileSync(mem, 'utf8').split(/\\r?\\n/)
    const oversized = []
    lines.forEach((l, i) => {
      if (/^\\s*-\\s*\\[\\d{4}-\\d{2}-\\d{2}\\]/.test(l) && l.length > 300) oversized.push({ n: i + 1, len: l.length, head: l.slice(0, 60) })
    })
    if (lines.length > 100 || oversized.length > 0) {
      if (quiet) {
        console.error('[aidp] MEMORY.md 记忆臃肿：' + lines.length + ' 行，' + oversized.length + ' 条超长')
      } else {
        console.error('[aidp] MEMORY.md 记忆臃肿（' + lines.length + ' 行' + (oversized.length > 0 ? '，' + oversized.length + ' 条超长' : '') + '）——按巩固铁律整理：')
        console.error('    同主题多条合并为最新态（演进写「曾 A 后定 B」）；done 主题收敛成一行指针；单条超 300 字压缩（细节归 docs 主题目录）')
        oversized.slice(0, 5).forEach((e) => console.error('    L' + e.n + '（' + e.len + ' 字）：' + e.head + '…'))
      }
      process.exit(1)
    }
  }
}
const head = git(['rev-parse', 'HEAD'])
const kbTracked = head !== null && (git(['ls-files', '--', 'kb']) || '') !== ''
const manifest = readManifest()

// 多仓库工作区（根级 kb 统管）：本地模式 + manifest.repos 非空 → 逐子仓库按各自基线判定
const repoDirs = Object.keys(manifest.repos || {}).filter((d) => fs.existsSync(path.join(root, d, '.git')))
if (!kbTracked && repoDirs.length > 0) {
  const staleFiles = []
  for (const dir of repoDirs) {
    const anchor = String((manifest.repos[dir] || {}).head || '')
    if (!anchor) continue
    const cwd = path.join(root, dir)
    const raw = gitIn(cwd, ['diff', '--name-status', '--no-renames', anchor]) || ''
    const source = raw.split(/\\r?\\n/).filter(Boolean).map((l) => {
      const parts = l.split('\\t')
      return { st: parts[0], p: parts[parts.length - 1] }
    }).filter((c) => c.p && !KB_PATHS.some((k) => c.p === k || c.p.startsWith(k + '/')))
    if (source.length === 0) continue
    const relevant = source.filter((c) => referenced(dir + '/' + c.p) || HEURISTIC.test(c.p))
    if (relevant.length === 0) continue
    const srcRef = lastTouchIn(cwd, relevant.map((c) => c.p))
    const fresh = srcRef !== 'worktree' && (srcRef === anchor || isNewerIn(cwd, srcRef, anchor))
    if (!fresh) staleFiles.push(...relevant.map((c) => ({ st: c.st, p: dir + '/' + c.p })))
  }
  if (staleFiles.length === 0) process.exit(0)
  if (quiet) {
    console.error('[aidp] kb 已过期：' + staleFiles.length + ' 个知识相关变更未回写（多仓库）')
  } else {
    console.error('[aidp] kb 已过期（多仓库工作区，逐仓基线 ' + repoDirs.map((d) => d + '@' + String((manifest.repos[d] || {}).head || '').slice(0, 8)).join(' ') + '）：')
    staleFiles.slice(0, 20).forEach((c) => console.error('    ' + (String(c.st).startsWith('D') ? 'D' : 'M') + ' ' + c.p))
    if (staleFiles.length > 20) console.error('    … 共 ' + staleFiles.length + ' 个')
    console.error('  回写：aidp writeback --path "<工作区根>"（推进逐仓基线）；确属无需沉淀用 AIDP_CHECK=warn 放行')
  }
  process.exit(1)
}

if (head === null) process.exit(0)
let manifestHead = ''
if (!kbTracked) manifestHead = String(manifest.head || '')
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
