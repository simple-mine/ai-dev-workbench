import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectSageWikiArticles, loadSageWikiConfig, sageWikiConcept, syncKbToSageWiki } from './index.js'

function makeKbProject(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'aidp-sagewiki-'))
  const files: Record<string, string> = {
    'kb/standards.md': '# standards\n',
    'kb/be/tech/common.md': '# common be\n',
    'kb/be/tech/apis/pay-manage-client/README.md': '# pay-manage-client\n',
    'kb/be/biz/domains/dom-account-check.md': '# dom-account-check\n',
    'kb/be/biz/flows/flow-payment-voucher-send.md': '# flow-payment-voucher-send\n',
    'kb/.manifest.json': '{}',
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf8')
  }
  return root
}

const servers: Array<() => Promise<void>> = []

afterEach(async () => {
  while (servers.length > 0) {
    const close = servers.pop()
    if (close) await close()
  }
})

describe('sage-wiki 知识库模式', () => {
  it('配置读取：SAGE_WIKI_URL 必填、去尾斜杠、token 可选', () => {
    expect(loadSageWikiConfig({})).toBeNull()
    expect(loadSageWikiConfig({ SAGE_WIKI_URL: '  ' })).toBeNull()
    expect(loadSageWikiConfig({ SAGE_WIKI_URL: 'http://127.0.0.1:8484/' })).toEqual({ url: 'http://127.0.0.1:8484', token: '' })
    expect(loadSageWikiConfig({ SAGE_WIKI_URL: 'http://wiki:8484//', SAGE_WIKI_TOKEN: ' tok ' })).toEqual({
      url: 'http://wiki:8484',
      token: 'tok',
    })
  })

  it('concept 规范化：小写连字符，非法字符折叠', () => {
    expect(sageWikiConcept('Dom_Account Check')).toBe('dom-account-check')
    expect(sageWikiConcept('pay-manage-client')).toBe('pay-manage-client')
  })

  it('收集 kb 文章：standards / common / apis / domains / flows 映射到稳定 concept', () => {
    const root = makeKbProject()
    const articles = collectSageWikiArticles(root)
    expect(articles).toEqual([
      { concept: 'standards', path: 'kb/standards.md' },
      { concept: 'common-be', path: 'kb/be/tech/common.md' },
      { concept: 'pay-manage-client', path: 'kb/be/tech/apis/pay-manage-client/README.md' },
      { concept: 'dom-account-check', path: 'kb/be/biz/domains/dom-account-check.md' },
      { concept: 'flow-payment-voucher-send', path: 'kb/be/biz/flows/flow-payment-voucher-send.md' },
    ])
  })

  it('无 kb 目录时返回空列表', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'aidp-sagewiki-empty-'))
    expect(collectSageWikiArticles(root)).toEqual([])
  })

  it('同步：逐篇 PUT /v1/articles/{concept}，带 Bearer token 与原文内容', async () => {
    const root = makeKbProject()
    const seen: { method?: string; url?: string; auth?: string; body?: string }[] = []
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('{"result":"Article written"}')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    const url = `http://127.0.0.1:${address.port}`

    const report = await syncKbToSageWiki(root, { url, token: 'secret' })
    expect(report).toMatchObject({ total: 5, synced: 5, skipped: 0, failed: 0, dryRun: false })
    expect(seen).toHaveLength(5)
    expect(seen.map((s) => s.url).sort()).toEqual([
      '/v1/articles/common-be',
      '/v1/articles/dom-account-check',
      '/v1/articles/flow-payment-voucher-send',
      '/v1/articles/pay-manage-client',
      '/v1/articles/standards',
    ])
    for (const req of seen) {
      expect(req.method).toBe('PUT')
      expect(req.auth).toBe('Bearer secret')
      const parsed = JSON.parse(req.body ?? '{}') as { content?: string }
      expect(parsed.content).toContain('#')
    }
  })

  it('单篇失败不中断：失败项记录 error，其余继续同步', async () => {
    const root = makeKbProject()
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      req.resume()
      if (req.url?.includes('standards')) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end('{"error":"boom"}')
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('{"result":"ok"}')
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    const url = `http://127.0.0.1:${address.port}`

    const report = await syncKbToSageWiki(root, { url, token: '' })
    expect(report).toMatchObject({ total: 5, synced: 4, skipped: 0, failed: 1 })
    const failed = report.items.find((i) => !i.ok)
    expect(failed?.concept).toBe('standards')
    expect(failed?.error).toContain('HTTP 500')
  })

  it('dry-run：只列计划，不发请求', async () => {
    const root = makeKbProject()
    let calls = 0
    const report = await syncKbToSageWiki(root, { url: 'http://127.0.0.1:1', token: '' }, {
      dryRun: true,
      fetchImpl: (async () => {
        calls += 1
        throw new Error('should not fetch')
      }) as typeof fetch,
    })
    expect(calls).toBe(0)
    expect(report).toMatchObject({ total: 5, synced: 5, skipped: 0, failed: 0, dryRun: true })
  })

  it('增量同步：内容未变跳过 PUT，改动一篇只同步一篇；force 强制全量；换服务地址缓存失效', async () => {
    const root = makeKbProject()
    const pushed: string[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      pushed.push(String(input))
      return new Response('{"result":"ok"}', { status: 200 })
    }) as typeof fetch
    const cfg = { url: 'http://wiki:8484', token: '' }

    const r1 = await syncKbToSageWiki(root, cfg, { fetchImpl })
    expect(r1).toMatchObject({ total: 5, synced: 5, skipped: 0, failed: 0 })
    expect(pushed).toHaveLength(5)

    pushed.length = 0
    const r2 = await syncKbToSageWiki(root, cfg, { fetchImpl })
    expect(r2).toMatchObject({ total: 5, synced: 0, skipped: 5, failed: 0 })
    expect(pushed).toHaveLength(0)

    writeFileSync(path.join(root, 'kb/standards.md'), '# standards v2\n', 'utf8')
    const r3 = await syncKbToSageWiki(root, cfg, { fetchImpl })
    expect(r3).toMatchObject({ total: 5, synced: 1, skipped: 4, failed: 0 })
    expect(pushed).toHaveLength(1)
    expect(pushed[0]).toContain('/v1/articles/standards')

    pushed.length = 0
    const r4 = await syncKbToSageWiki(root, cfg, { fetchImpl, force: true })
    expect(r4).toMatchObject({ total: 5, synced: 5, skipped: 0, failed: 0 })
    expect(pushed).toHaveLength(5)

    pushed.length = 0
    const r5 = await syncKbToSageWiki(root, { ...cfg, url: 'http://wiki2:8484' }, { fetchImpl })
    expect(r5).toMatchObject({ total: 5, synced: 5, skipped: 0, failed: 0 })
    expect(pushed).toHaveLength(5)
  })
})
