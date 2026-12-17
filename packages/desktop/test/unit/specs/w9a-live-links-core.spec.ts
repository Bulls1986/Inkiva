import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import { LIVE_LINKS_CHANNELS } from '@shared/types/liveLinks'
import {
  aggregateTableColumns,
  generateLightweightSvgChart,
  parseCsvSafe
} from '@shared/liveLinks/tableStatsAndSvg'
import {
  extractSourceLines,
  parseSourceLineLinks
} from '@shared/liveLinks/sourceSnippet'
import {
  annotateCodeFenceLines,
  parseCodeFenceMetadata
} from '@shared/liveLinks/codeFenceMeta'
import {
  parseMetricPointerLinks,
  queryCsvMetric,
  queryJsonMetricSafe,
  solidifyMetricBindingsForExport
} from '@shared/liveLinks/metricBinding'
import {
  createLiveLinkRegistry,
  LIVE_LINKS_SERVICE_NAME,
  liveLinksPlugin
} from '@shared/liveLinks/liveLinksPlugin'

describe('Wave 9A Engine 2: Live Links Core (BL-085/087/089/104 + Security & Kernel)', () => {
  const tempDirs: string[] = []

  afterEach(async() => {
    vi.restoreAllMocks()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('BL-085: aggregates numeric columns, parses quoted CSV with truncation guard, and generates XSS-escaped lightweight SVGs', () => {
    const csvRaw = [
      'Quarter,"Revenue, USD",Notes',
      'Q1,120.5,"Growth ""top"""',
      'Q2,180.5,"Line 1"',
      'Q3,invalid,skip'
    ].join('\n')

    const parsed = parseCsvSafe(csvRaw, { maxRows: 2 })
    expect(parsed.headers).toEqual(['Quarter', 'Revenue, USD', 'Notes'])
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.truncated).toBe(true)
    expect(parsed.rows[0]).toEqual(['Q1', '120.5', 'Growth "top"'])

    const stats = aggregateTableColumns(parsed.headers, parsed.rows)
    expect(stats[1]).toMatchObject({
      colIndex: 1,
      header: 'Revenue, USD',
      numericCount: 2,
      sum: 301,
      avg: 150.5,
      count: 2
    })

    for (const kind of ['bar', 'line', 'pie'] as const) {
      const svg = generateLightweightSvgChart({
        kind,
        title: '<script>alert(1)</script> Revenue & Growth',
        labels: ['<b>Q1</b>', 'Q2'],
        values: [120, 180]
      })
      expect(svg).toContain('<svg')
      expect(svg).not.toContain('<script>')
      expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(svg).toContain('&lt;b&gt;Q1&lt;/b&gt;')
    }
  })

  it('BL-087: parses standard source line links (ignoring non-standard embeds) and extracts bounded line slices cleanly', () => {
    const md = [
      'See [server](./src/app.ts#L2-L4) and ignore ![[nonstandard.ts#L1-L2]].',
      'Single line [entry](./main.ts#L1).'
    ].join('\n')

    const refs = parseSourceLineLinks(md)
    expect(refs).toHaveLength(2)
    expect(refs[0]).toMatchObject({
      label: 'server',
      relativePath: './src/app.ts',
      startLine: 2,
      endLine: 4
    })
    expect(refs[1]).toMatchObject({
      relativePath: './main.ts',
      startLine: 1,
      endLine: 1
    })

    const sourceCode = ['line 1', 'const a = 1', 'const b = 2', 'return a + b', 'line 5'].join('\n')
    const extracted = extractSourceLines(sourceCode, refs[0]!)
    expect(extracted.ok).toBe(true)
    if (extracted.ok) {
      expect(extracted.language).toBe('ts')
      expect(extracted.lines).toEqual([
        { lineNumber: 2, text: 'const a = 1' },
        { lineNumber: 3, text: 'const b = 2' },
        { lineNumber: 4, text: 'return a + b' }
      ])
    }

    const oob = extractSourceLines(sourceCode, { ...refs[0]!, startLine: 10, endLine: 20 })
    expect(oob.ok).toBe(false)
    if (!oob.ok) {
      expect(oob.degraded).toBe(true)
      expect(oob.code).toBe('RANGE_OUT_OF_BOUNDS')
    }
  })

  it('BL-089: parses VitePress/Pandoc code fence metadata (title, {2,4-6}, diff, showLineNumbers) and annotates lines', () => {
    const meta = parseCodeFenceMetadata('ts diff title="src/app.ts" {2,4-5} showLineNumbers=3')
    expect(meta).toMatchObject({
      language: 'ts',
      title: 'src/app.ts',
      diffMode: true,
      highlightedLines: [2, 4, 5],
      showLineNumbers: true,
      startLineNumber: 3
    })

    const annotated = annotateCodeFenceLines([' const x = 1', '-const old = 0', '+const next = 2'], {
      ...meta,
      highlightedLines: [4],
      startLineNumber: 3
    })
    expect(annotated).toEqual([
      { lineNumber: 3, text: ' const x = 1', highlighted: false, diffKind: 'neutral' },
      { lineNumber: 4, text: 'const old = 0', highlighted: true, diffKind: 'del' },
      { lineNumber: 5, text: 'const next = 2', highlighted: false, diffKind: 'add' }
    ])
  })

  it('BL-104: binds .json dot-paths and .csv cell pointers safely, blocks prototype pollution, and solidifies plaintext on export', () => {
    const md = 'Latency p95 is [p95](./bench.json#metrics.p95_ms) and score [s](./metrics.csv#row=2,col=2).'
    const refs = parseMetricPointerLinks(md)
    expect(refs).toHaveLength(2)

    const jsonRaw = JSON.stringify({ metrics: { p95_ms: 42.5 } })
    expect(queryJsonMetricSafe(jsonRaw, 'metrics.p95_ms')).toEqual({
      ok: true,
      degraded: false,
      kind: 'json',
      rawValue: 42.5,
      formattedValue: '42.5'
    })

    for (const evil of ['__proto__.polluted', 'metrics.constructor.prototype', 'prototype.x']) {
      const blocked = queryJsonMetricSafe(jsonRaw, evil)
      expect(blocked.ok).toBe(false)
      if (!blocked.ok) expect(blocked.code).toBe('FORBIDDEN_KEY')
    }

    const csvRaw = ['Name,Score', 'Alice,98', 'Bob,91'].join('\n')
    expect(queryCsvMetric(csvRaw, 'row=2,col=2')).toEqual({
      ok: true,
      degraded: false,
      kind: 'csv',
      rawValue: '91',
      formattedValue: '91'
    })

    const exported = solidifyMetricBindingsForExport(md, (ref) =>
      ref.kind === 'json' ? '42.5' : '91'
    )
    expect(exported).toBe('Latency p95 is 42.5 and score 91.')
  })

  it('registers liveLinksPlugin in @inkiva/kernel and blocks path escapes, symlinks, forged workspaceRoot, and encrypted BL-075 docs', async() => {
    // 1. Kernel optional plugin registration & clean disposal
    const registry = createLiveLinkRegistry()
    const ctx = new Context()
    const handle = ctx.plugin(liveLinksPlugin, { registry })
    expect(ctx.has(LIVE_LINKS_SERVICE_NAME)).toBe(true)
    expect(registry.list().length).toBeGreaterThanOrEqual(4)
    handle.dispose()
    expect(registry.list()).toHaveLength(0)

    // 2. Main process security boundary: escape, symlink outside root, BL-075 encrypted doc, IPC forged root ignored
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-w9a-livelinks-'))
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-w9a-outside-'))
    tempDirs.push(root, outside)

    const wsDir = path.join(root, 'workspace')
    await fs.mkdir(path.join(wsDir, 'src'), { recursive: true })
    const docPath = path.join(wsDir, 'doc.md')
    const safeTarget = path.join(wsDir, 'src', 'app.ts')
    const secretOutside = path.join(outside, 'secret.txt')
    const symlinkEscape = path.join(wsDir, 'src', 'escape.txt')
    const encryptedDoc = path.join(wsDir, 'locked.md')

    await fs.writeFile(docPath, '# Doc\n', 'utf8')
    await fs.writeFile(safeTarget, 'export const ok = true\n', 'utf8')
    await fs.writeFile(secretOutside, 'TOP_SECRET\n', 'utf8')
    await fs.symlink(secretOutside, symlinkEscape)
    await fs.writeFile(
      encryptedDoc,
      '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----\nVersion: INKIVA-ENC-v1\n',
      'utf8'
    )

    const { readLiveLinkTarget } = await import('main_renderer/liveLinks/liveLinkReadService')

    // Valid read inside workspace
    const okRes = await readLiveLinkTarget(wsDir, {
      sourceFilePath: docPath,
      relativePath: './src/app.ts'
    })
    expect(okRes.ok).toBe(true)
    if (okRes.ok) expect(okRes.content).toContain('export const ok = true')

    // Traversal '../' blocked
    const escapeRes = await readLiveLinkTarget(wsDir, {
      sourceFilePath: docPath,
      relativePath: '../../etc/passwd'
    })
    expect(escapeRes.ok).toBe(false)
    if (!escapeRes.ok) expect(escapeRes.code).toBe('PATH_ESCAPED')

    // Symlink pointing outside workspace blocked
    const symRes = await readLiveLinkTarget(wsDir, {
      sourceFilePath: docPath,
      relativePath: './src/escape.txt'
    })
    expect(symRes.ok).toBe(false)
    if (!symRes.ok) expect(['PATH_ESCAPED', 'SYMLINK_BLOCKED']).toContain(symRes.code)

    // BL-075 encrypted target blocked
    const encRes = await readLiveLinkTarget(wsDir, {
      sourceFilePath: docPath,
      relativePath: './locked.md'
    })
    expect(encRes.ok).toBe(false)
    if (!encRes.ok) expect(encRes.code).toBe('ENCRYPTED_BLOCKED')

    // IPC handler strictly resolves workspaceRoot from event and ignores forged renderer payload root
    const ipcHandlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (channel: string, handler: (event: unknown, req: unknown) => Promise<unknown>) => {
          ipcHandlers.set(channel, handler)
        }
      },
      BrowserWindow: {
        fromWebContents: () => null
      }
    }))
    const { registerLiveLinksHandlers } = await import('main_renderer/ipc/liveLinks')
    registerLiveLinksHandlers(() => wsDir)

    const ipcHandler = ipcHandlers.get(LIVE_LINKS_CHANNELS.readTarget)
    expect(ipcHandler).toBeDefined()

    // Malicious payload tries to inject `workspaceRoot: outside` to read outside file
    const maliciousRes = (await ipcHandler!(
      { sender: {} },
      {
        workspaceRoot: outside,
        sourceFilePath: path.join(outside, 'fake.md'),
        relativePath: './secret.txt'
      }
    )) as { ok: boolean; code?: string }
    expect(maliciousRes.ok).toBe(false)
    expect(['PATH_ESCAPED', 'INVALID_PATH']).toContain(maliciousRes.code)

    // Typed IPC contract closure + maxBytes + .git guard + structuredClone sanitizer
    type ReadArgs = IpcInvokeChannels[typeof LIVE_LINKS_CHANNELS.readTarget]['args']
    const validArgs: ReadArgs = [{ sourceFilePath: docPath, relativePath: './src/app.ts' }]
    expect(validArgs[0].relativePath).toBe('./src/app.ts')

    const { toPlainLiveLinkReadTargetRequest } = await import('@shared/types/liveLinks')
    const sanitized = toPlainLiveLinkReadTargetRequest({
      sourceFilePath: docPath,
      relativePath: './src/app.ts',
      maxBytes: 1024
    })
    expect(() => structuredClone(sanitized)).not.toThrow()

    await fs.mkdir(path.join(wsDir, '.git'), { recursive: true })
    await fs.writeFile(path.join(wsDir, '.git', 'HEAD'), 'ref: refs/heads/develop\n', 'utf8')
    const gitBlocked = await readLiveLinkTarget(wsDir, {
      sourceFilePath: docPath,
      relativePath: './.git/HEAD'
    })
    expect(gitBlocked.ok).toBe(false)
    if (!gitBlocked.ok) expect(gitBlocked.code).toBe('PATH_ESCAPED')

    const hugeFile = path.join(wsDir, 'src', 'huge.txt')
    await fs.writeFile(hugeFile, 'x'.repeat(2048), 'utf8')
    const sizeBlocked = await readLiveLinkTarget(wsDir, {
      sourceFilePath: docPath,
      relativePath: './src/huge.txt',
      maxBytes: 512
    })
    expect(sizeBlocked.ok).toBe(false)
    if (!sizeBlocked.ok) expect(sizeBlocked.code).toBe('FILE_TOO_LARGE')

    const byHeaderCsv = queryCsvMetric('Name,Score\nAlice,98\n', 'row=1,col=Score')
    expect(byHeaderCsv.ok && byHeaderCsv.formattedValue).toBe('98')
  })
})
