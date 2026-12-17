import { describe, expect, it } from 'vitest'
import { Context } from '@inkiva/kernel'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import { sha256HexPure } from '@shared/inlineReviewExt/sha256Pure'
import { computeSemanticMarkdownDiff } from '@shared/inlineReviewExt/semanticDiff'
import {
  exportReviewBundle,
  importReviewBundle,
  serializeReviewBundle
} from '@shared/inlineReviewExt/reviewBundle'
import { inspectAiRulesDrift } from '@shared/inlineReviewExt/aiRulesDrift'
import {
  createReviewSignoffSeal,
  formatSignoffAuditReceipt,
  verifyReviewSignoff
} from '@shared/inlineReviewExt/reviewSignoff'
import {
  INLINE_REVIEW_EXT_SERVICE_NAME,
  inlineReviewExtPlugin,
  type InlineReviewExtService
} from '@shared/plugins/inlineReviewExt'

describe('Wave 8E Engine 1 Extended Core (BL-112 / BL-113 / BL-114 / BL-115 + @inkiva/kernel)', () => {
  it('computes NIST FIPS 180-4 SHA-256 deterministically without external dependencies', () => {
    expect(sha256HexPure('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
    expect(sha256HexPure('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    )
  })

  it('BL-112: detects moved sections, renamed headings, and table-cell diffs while suppressing move noise', () => {
    const oldDoc = [
      '# Architecture Overview',
      'Core engine overview paragraph.',
      '',
      '## Benchmarks',
      '| Metric | Target | Observed |',
      '| --- | --- | --- |',
      '| coldBoot | 800ms | 720ms |',
      '| p99Switch | 120ms | 98ms |',
      '',
      '## Security Model',
      'First security invariant line.',
      'Second security invariant line.',
      'Third security invariant line.'
    ].join('\n')

    const newDoc = [
      '# Architecture Guide',
      'Core engine overview paragraph.',
      '',
      '## Security Model',
      'First security invariant line.',
      'Second security invariant line.',
      'Third security invariant line.',
      '',
      '## Benchmarks',
      '| Metric | Target | Observed |',
      '| --- | --- | --- |',
      '| coldBoot | 800ms | 690ms |',
      '| p99Switch | 120ms | 98ms |'
    ].join('\n')

    const diff = computeSemanticMarkdownDiff(oldDoc, newDoc)
    expect(diff.renamedHeadingCount).toBe(1)
    expect(diff.movedCount).toBeGreaterThanOrEqual(1)
    expect(diff.suppressedMoveNoiseLines).toBeGreaterThanOrEqual(3)
    expect(diff.entries.some((e) => e.kind === 'renamed-heading' && e.previousHeadingTitle === 'Architecture Overview')).toBe(true)
    expect(diff.entries.some((e) => e.kind === 'moved-section' && e.headingTitle === 'Security Model')).toBe(true)

    expect(diff.tableCellDiffCount).toBe(1)
    expect(diff.tableCellDiffs[0]).toMatchObject({
      header: 'Observed',
      changeType: 'modified',
      oldValue: '720ms',
      newValue: '690ms'
    })
  })

  it('BL-113: exports and imports .inkiva-review.json bundles safely, blocks prototype pollution, and refuses BL-075 encrypted docs', () => {
    const docText = '# Draft\nHello Inkiva reviewer.\n'
    const exported = exportReviewBundle({
      documentPath: 'docs/draft.md',
      documentMarkdown: docText,
      items: [
        {
          id: 'rev-1',
          author: 'Reviewer-A',
          colorSemantic: 'edit-amber',
          lineStart: 2,
          lineEnd: 2,
          quote: 'Hello Inkiva reviewer.',
          comment: 'Tighten intro.',
          suggestionText: 'Hello Inkiva!',
          status: 'open',
          createdAt: 1000
        }
      ],
      exportedAt: 2000
    })

    expect(exported.ok).toBe(true)
    if (!exported.ok) throw new Error('Expected export ok')
    expect(exported.value.schemaVersion).toBe(1)
    expect(exported.value.authors).toEqual(['Reviewer-A'])

    const jsonText = serializeReviewBundle(exported.value)
    const imported = importReviewBundle(jsonText, { currentMarkdown: docText })
    expect(imported.ok).toBe(true)
    if (imported.ok) {
      expect(imported.baselineMatched).toBe(true)
      expect(imported.value.items).toHaveLength(1)
    }

    // Prototype pollution blocked
    const evilJson = '{"schemaVersion":1,"documentPath":"a.md","baselineSha256":"x","exportedAt":1,"authors":[],"items":[],"__proto__":{"polluted":true}}'
    const protoBlocked = importReviewBundle(evilJson)
    expect(protoBlocked.ok).toBe(false)
    if (!protoBlocked.ok) expect(protoBlocked.code).toBe('PROTOTYPE_POLLUTION_BLOCKED')

    // Encrypted BL-075 document blocked on both export & import
    const encDoc = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('secret')
    })
    const encExport = exportReviewBundle({
      documentPath: 'vault.md',
      documentMarkdown: encDoc,
      items: []
    })
    expect(encExport.ok).toBe(false)
    if (!encExport.ok) expect(encExport.code).toBe('ENCRYPTED_BLOCKED')

    const encImport = importReviewBundle(jsonText, { currentMarkdown: encDoc, isEncrypted: true })
    expect(encImport.ok).toBe(false)
    if (!encImport.ok) expect(encImport.code).toBe('ENCRYPTED_BLOCKED')
  })

  it('BL-114: analyzes cross-tool AI rule files (AGENTS/CLAUDE/Cursor/Copilot) in strict read-only mode and reports drift accurately', () => {
    const agentsContent = [
      '# Team Rules',
      '- Run lint and typecheck before PR.',
      '- Keep doc-core zero-dependency.',
      '- Never push without verification.'
    ].join('\n')

    const claudeAligned = agentsContent.replace(/\n/g, '\r\n')
    const cursorDrifted = [
      '# Cursor Rules',
      '- Run lint and typecheck before PR.',
      '- Use extra shortcut.'
    ].join('\n')

    const report = inspectAiRulesDrift([
      { path: 'AGENTS.md', content: agentsContent },
      { path: 'CLAUDE.md', content: claudeAligned },
      { path: '.cursorrules', content: cursorDrifted },
      { path: '.github/copilot-instructions.md', content: agentsContent }
    ])

    expect(report.readOnlyVerified).toBe(true)
    expect(report.canonicalPath).toBe('AGENTS.md')
    expect(report.hasDrift).toBe(true)
    expect(report.driftedFiles).toEqual(['.cursorrules'])

    const cursorEntry = report.entries.find((e) => e.kind === 'cursor')
    expect(cursorEntry?.matchesCanonical).toBe(false)
    expect(cursorEntry?.missingDirectives).toContain('Keep doc-core zero-dependency.')
    expect(cursorEntry?.extraDirectives).toContain('Use extra shortcut.')
  })

  it('BL-115: creates SHA-256 review signoff seals, verifies signed-valid/drifted/unsigned states, emits audit receipts, and blocks BL-075 encrypted plaintext', () => {
    const doc = '# Release Notes\nReady for release.\n'
    const sealRes = createReviewSignoffSeal({
      markdown: doc,
      reviewer: 'TechLead',
      note: 'All CI gates green',
      signedAt: 1700000000000
    })
    expect(sealRes.ok).toBe(true)
    if (!sealRes.ok) throw new Error('Expected signoff ok')

    expect(verifyReviewSignoff(doc, sealRes.seal)).toMatchObject({
      ok: true,
      status: 'signed-valid'
    })
    expect(verifyReviewSignoff(doc.replace('\n', '\r\n'), sealRes.seal)).toMatchObject({
      ok: true,
      status: 'signed-valid'
    })
    expect(verifyReviewSignoff(doc + 'Tampered line\n', sealRes.seal)).toMatchObject({
      ok: true,
      status: 'drifted'
    })
    expect(verifyReviewSignoff(doc, null)).toMatchObject({
      ok: true,
      status: 'unsigned',
      expectedSha256: null
    })

    const mdReceipt = formatSignoffAuditReceipt(doc, sealRes.seal, 'markdown')
    expect(mdReceipt).toContain('signed-valid')
    expect(mdReceipt).toContain('TechLead')

    const jsonReceipt = JSON.parse(formatSignoffAuditReceipt(doc, sealRes.seal, 'json')) as {
      status: string
      seal: { reviewer: string }
    }
    expect(jsonReceipt.status).toBe('signed-valid')
    expect(jsonReceipt.seal.reviewer).toBe('TechLead')

    const encDoc = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('cipher')
    })
    expect(createReviewSignoffSeal({ markdown: encDoc, reviewer: 'User' })).toMatchObject({
      ok: false,
      code: 'ENCRYPTED_BLOCKED'
    })

    // @inkiva/kernel plugin wiring & clean disposal
    const ctx = new Context()
    const handle = ctx.plugin(inlineReviewExtPlugin)
    expect(ctx.has(INLINE_REVIEW_EXT_SERVICE_NAME)).toBe(true)
    const svc = ctx.get<InlineReviewExtService>(INLINE_REVIEW_EXT_SERVICE_NAME)
    expect(svc?.sha256('abc')).toBe(sha256HexPure('abc'))
    handle.dispose()
    expect(ctx.has(INLINE_REVIEW_EXT_SERVICE_NAME)).toBe(false)
  })
})
