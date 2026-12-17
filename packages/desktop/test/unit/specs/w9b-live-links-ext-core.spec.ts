import { describe, expect, it } from 'vitest'
import { Context } from '@inkiva/kernel'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import {
  extractMarkdownMediaAnchors,
  parseMediaAnchorHref
} from '@shared/plugins/liveLinksExt/mediaAnchor'
import {
  extractPromptVariables,
  renderPromptTemplate
} from '@shared/plugins/liveLinksExt/promptRunner'
import {
  evaluateCellFormula,
  evaluateSpreadsheetGrid
} from '@shared/plugins/liveLinksExt/tableFormula'
import {
  generateLlmsTxt,
  sliceDocumentChunks
} from '@shared/plugins/liveLinksExt/aiChunksAndLlmsTxt'
import {
  LIVE_LINKS_EXT_SERVICE_NAME,
  liveLinksExtPlugin,
  type LiveLinksExtService
} from '@shared/plugins/liveLinksExt'

describe('Wave 9B Engine 2 Extensions Core (BL-086 / BL-088 / BL-116 / BL-119 + @inkiva/kernel)', () => {
  it('BL-086: parses PDF #page=N and audio/video #t= timestamps while rejecting external URLs, escapes, and bad anchors', () => {
    const pdfRes = parseMediaAnchorHref('./doc.assets/Architecture%20Spec.pdf#page=12', 'Spec PDF')
    expect(pdfRes).toMatchObject({
      ok: true,
      degraded: false,
      resourceType: 'pdf',
      normalizedPath: 'doc.assets/Architecture Spec.pdf',
      pageNumber: 12,
      startSeconds: null
    })

    const audioRes = parseMediaAnchorHref('./doc.assets/meeting.mp3#t=01:20', 'Meeting')
    expect(audioRes).toMatchObject({
      ok: true,
      resourceType: 'audio',
      startSeconds: 80,
      pageNumber: null
    })

    const videoSecRes = parseMediaAnchorHref('doc.assets/demo.mp4#t=45', 'Demo')
    expect(videoSecRes).toMatchObject({
      ok: true,
      resourceType: 'video',
      startSeconds: 45
    })

    expect(parseMediaAnchorHref('../secret.pdf#page=1')).toMatchObject({
      ok: false,
      degraded: true,
      code: 'PATH_ESCAPED'
    })
    expect(parseMediaAnchorHref('https://evil.test/a.pdf#page=1')).toMatchObject({
      ok: false,
      degraded: true,
      code: 'EXTERNAL_URL'
    })
    expect(parseMediaAnchorHref('./doc.assets/file.pdf#page=0')).toMatchObject({
      ok: false,
      degraded: true,
      code: 'INVALID_ANCHOR'
    })
    expect(parseMediaAnchorHref('./doc.assets/clip.webm#t=bad')).toMatchObject({
      ok: false,
      degraded: true,
      code: 'INVALID_ANCHOR'
    })

    const md = [
      'Check [Paper](./doc.assets/paper.pdf#page=4) and ![Demo](./doc.assets/demo.mp4#t=02:05).',
      '```md',
      '[Ignored](./doc.assets/fake.pdf#page=9)',
      '```'
    ].join('\n')
    const list = extractMarkdownMediaAnchors(md)
    expect(list).toHaveLength(2)
  })

  it('BL-088: extracts {{var}} / {{var|default}} descriptors and renders templates offline with block outputs and token estimation', () => {
    const template = [
      '# Review Prompt',
      'Target: {{service|api-gateway}}',
      'Author: {{author}}',
      'Bench Output:',
      '{{block:bench_run}}'
    ].join('\n')

    const vars = extractPromptVariables(template)
    expect(vars.map((v) => v.name)).toEqual(['service', 'author', 'block:bench_run'])
    expect(vars[0]?.defaultValue).toBe('api-gateway')
    expect(vars[2]).toMatchObject({ isBlockRef: true, blockId: 'bench_run' })

    const rendered = renderPromptTemplate(
      template,
      { author: 'Alice' },
      { bench_run: 'p95 = 14ms' }
    )
    expect(rendered.renderedText).toContain('Target: api-gateway')
    expect(rendered.renderedText).toContain('Author: Alice')
    expect(rendered.renderedText).toContain('p95 = 14ms')
    expect(rendered.unresolvedVariables).toEqual([])
    expect(rendered.estimatedTokens).toBeGreaterThan(5)

    // No eval / no prototype injection
    const safeMissing = renderPromptTemplate(
      'Check {{__proto__}} and {{missing_key}}',
      {}
    )
    expect(safeMissing.renderedText).toContain('Check {{__proto__}} and {{missing_key}}')
    expect(safeMissing.unresolvedVariables).toContain('missing_key')
  })

  it('BL-116: evaluates spreadsheet formulas with SUM/AVG/COUNT/MIN/MAX/ROUND and rejects cycles, division by zero, depth overflow, and code injection', () => {
    const grid = [
      ['10', '20', '=A1+B1'],
      ['30', '40', '=ROUND(AVG(A1:B2), 1)'],
      ['=SUM(A1:A2)', '=MIN(A1:B2)', '=MAX(A1:B2)'],
      ['=COUNT(A1:B2)', '=10/0', '=eval("1+1")']
    ]

    const result = evaluateSpreadsheetGrid(grid)
    expect(result.rows[0]?.[2]).toMatchObject({ ok: true, value: 30, formatted: '30' })
    expect(result.rows[1]?.[2]).toMatchObject({ ok: true, value: 25, formatted: '25' })
    expect(result.rows[2]?.[0]).toMatchObject({ ok: true, value: 40 })
    expect(result.rows[2]?.[1]).toMatchObject({ ok: true, value: 10 })
    expect(result.rows[2]?.[2]).toMatchObject({ ok: true, value: 40 })
    expect(result.rows[3]?.[0]).toMatchObject({ ok: true, value: 4 })
    expect(result.rows[3]?.[1]).toMatchObject({ ok: false, code: 'DIV_ZERO' })
    expect(result.rows[3]?.[2]).toMatchObject({ ok: false, code: 'SYNTAX_ERROR' })
    expect(result.hasErrors).toBe(true)

    // Cycle detection (A1 -> B1 -> A1)
    const cycleRes = evaluateSpreadsheetGrid([['=B1+1', '=A1+1']])
    expect(cycleRes.rows[0]?.[0]).toMatchObject({ ok: false, code: 'CYCLE_ERROR' })
    expect(cycleRes.cycleCells).toContain('A1')

    // Excessive parenthesis nesting depth blocked safely
    const deepExpr = '=' + '('.repeat(40) + '1+1' + ')'.repeat(40)
    const deepRes = evaluateCellFormula(deepExpr, [['1']], { row: 0, col: 0 })
    expect(deepRes).toMatchObject({ ok: false, code: 'DEPTH_LIMIT_EXCEEDED' })
  })

  it('BL-119: slices semantic AI chunks using @inkiva/doc-core tokens, builds llms.txt deterministically, and blocks/skips BL-075 encrypted docs', () => {
    const md = [
      '# Intro',
      'Short overview sentence.',
      '',
      '## Deep Dive',
      Array.from({ length: 80 }, () => 'Detailed benchmark analysis word sequence.').join(' '),
      '',
      'Second paragraph in deep dive section.'
    ].join('\n')

    const sliced = sliceDocumentChunks(md, { maxTokensPerChunk: 60, warnTokenLimit: 40 })
    expect(sliced.ok).toBe(true)
    if (!sliced.ok) throw new Error('expected ok')
    expect(sliced.chunks.length).toBeGreaterThanOrEqual(2)
    expect(sliced.chunks[0]?.headingTitle).toBe('Intro')
    expect(sliced.chunks.some((c) => c.overBudget)).toBe(true)

    const encryptedEnvelope = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('cipher')
    })

    const encBlocked = sliceDocumentChunks(encryptedEnvelope)
    expect(encBlocked).toEqual({
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      reason: expect.any(String)
    })

    const llms = generateLlmsTxt('Inkiva Docs', 'Offline-first local Markdown workspace.', [
      {
        relativePath: './guide/intro.md',
        title: 'Introduction',
        description: 'Quick start guide',
        section: 'Docs',
        content: '# Introduction\nWelcome.'
      },
      {
        relativePath: './secrets/vault.md',
        title: 'Private Keys',
        content: encryptedEnvelope,
        isEncrypted: true
      },
      {
        relativePath: '../outside.md',
        title: 'Escaped',
        content: '# Outside'
      }
    ])

    expect(llms.includedCount).toBe(1)
    expect(llms.skippedEncryptedPaths).toEqual(['./secrets/vault.md'])
    expect(llms.skippedInvalidPaths).toEqual(['../outside.md'])
    expect(llms.content).toContain('# Inkiva Docs')
    expect(llms.content).toContain('> Offline-first local Markdown workspace.')
    expect(llms.content).toContain('- [Introduction](guide/intro.md): Quick start guide')
    expect(llms.content).not.toContain('Private Keys')
    expect(llms.content).not.toContain('outside.md')
  })

  it('registers liveLinksExtPlugin cleanly inside @inkiva/kernel with zero startup side effects and clean disposal', () => {
    const ctx = new Context()
    const handle = ctx.plugin(liveLinksExtPlugin)
    expect(ctx.has(LIVE_LINKS_EXT_SERVICE_NAME)).toBe(true)

    const svc = ctx.get<LiveLinksExtService>(LIVE_LINKS_EXT_SERVICE_NAME)!
    expect(svc.parseMediaAnchor('./doc.assets/a.pdf#page=3')).toMatchObject({
      ok: true,
      pageNumber: 3
    })
    expect(svc.renderPrompt('Hi {{name|World}}', {})).toMatchObject({
      renderedText: 'Hi World'
    })
    expect(svc.evaluateFormulaGrid([['2', '3', '=A1*B1']]).rows[0]?.[2]).toMatchObject({
      ok: true,
      value: 6
    })

    handle.dispose()
    expect(ctx.has(LIVE_LINKS_EXT_SERVICE_NAME)).toBe(false)
  })
})
