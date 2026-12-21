import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { checkKbFreshness } from './check.js'
import { detectRetroHits, EXEMPTIONS_REL, loadExemptions, recordExemptions } from './exemptions.js'

const exec = promisify(execFile)

async function git(root: string, ...args: string[]): Promise<void> {
  await exec('git', args, { cwd: root })
}

const root = mkdtempSync(path.join(tmpdir(), 'aidp-exemptions-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('豁免登记与回溯检测（漏判事后发现）', () => {
  it('登记 → 未被引用不报；kb 新增引用 → 报漏判；再次登记时漏判出清且已引用候选不入册', async () => {
    mkdirSync(path.join(root, 'kb'), { recursive: true })
    mkdirSync(path.join(root, 'src/misc'), { recursive: true })
    mkdirSync(path.join(root, 'src/other'), { recursive: true })
    writeFileSync(path.join(root, 'src/misc/helper.ts'), 'export const x = 1\n')
    writeFileSync(path.join(root, 'src/other/util.ts'), 'export const y = 2\n')
    await git(root, 'init', '-b', 'main')
    await git(root, 'config', 'user.email', 't@t.local')
    await git(root, 'config', 'user.name', 't')
    await git(root, 'config', 'core.autocrlf', 'false')
    await git(root, 'add', '-A')
    await git(root, 'commit', '-m', 'init')

    // 登记：helper.ts 未被 kb 引用 → 入册；util.ts 已被引用 → 不入册（已是知识）
    writeFileSync(path.join(root, 'kb', 'overview.md'), '# 概览\n\n覆盖 util 的说明：src/other/util.ts\n', 'utf8')
    const r1 = await recordExemptions(root, ['src/misc/helper.ts', 'src/other/util.ts'], 'abc11111')
    expect(r1.recorded).toBe(1)
    expect(loadExemptions(root).items.map((i) => i.path)).toEqual(['src/misc/helper.ts'])
    expect((await detectRetroHits(root))).toEqual([])

    // check：有登记无引用 → 无 retroHits（fresh 路径也不受影响）
    expect((await checkKbFreshness(root)).retroHits).toBeUndefined()

    // kb 新增引用 → check 报漏判
    writeFileSync(path.join(root, 'kb', 'overview.md'), '# 概览\n\n覆盖 util 与 helper：src/other/util.ts src/misc/helper.ts\n', 'utf8')
    const hits = await detectRetroHits(root)
    expect(hits.map((h) => h.path)).toEqual(['src/misc/helper.ts'])
    const checked = await checkKbFreshness(root)
    expect(checked.retroHits?.map((h) => h.path)).toEqual(['src/misc/helper.ts'])

    // 再次登记：漏判出清（kb 已引用=知识声称覆盖），已引用候选不再入册
    const r2 = await recordExemptions(root, ['src/misc/helper.ts'], 'abc22222')
    expect(r2.hits.map((h) => h.path)).toEqual(['src/misc/helper.ts'])
    expect(r2.recorded).toBe(0)
    expect(loadExemptions(root).items).toEqual([])
    expect((await checkKbFreshness(root)).retroHits).toBeUndefined()
  })

  it('登记文件随 kb 入 git（EXEMPTIONS_REL 在 kb/ 下）', () => {
    expect(EXEMPTIONS_REL.startsWith('kb/')).toBe(true)
  })
})
