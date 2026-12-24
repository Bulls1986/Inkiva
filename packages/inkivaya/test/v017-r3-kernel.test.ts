import { describe, expect, it } from 'vitest'
import { measureUtf8Range, sliceByteToUtf16, sliceUtf16ToByte } from '../src/core/buffer/utf8'
import { PieceBTree } from '../src/core/buffer/pieceTree'
import { captureSnapshot } from '../src/index'
import { ContiguousBufferSearch } from '../src/core/search/bufferSearch'
import { createPastePreprocessor } from '../src/core/paste/pastePreprocessor'
import { BlockKind } from '../src/core/index/blockTree'

describe('v0.17.0 R3 kernel hardening', () => {
  it('utf8 helpers do not overshoot end on truncated multi-byte sequences (R3-04)', () => {
    // 0xe4 0xb8 is a truncated 3-byte UTF-8 sequence (missing 3rd byte)
    const bytes = new Uint8Array([0x61, 0xe4, 0xb8])
    const out = measureUtf8Range(bytes, 0, bytes.length, new Uint32Array(2))
    expect(out[0]).toBe(3) // 'a' + 2 invalid bytes handled singly
    expect(sliceByteToUtf16(bytes, 0, bytes.length)).toBe(3)
    expect(sliceUtf16ToByte(bytes, 0, bytes.length, 10)).toBe(bytes.length)
  })

  it('measureUtf8Range counts standalone CR as line breaks without double-counting CRLF (R3-20)', () => {
    const encoder = new TextEncoder()
    const out = measureUtf8Range(encoder.encode('a\rb\r\nc\nd'), 0, 8, new Uint32Array(2))
    expect(out[1]).toBe(3)
  })

  it('bufferSearch respects Unicode word boundaries for wholeWord (R3-19)', () => {
    const tree = PieceBTree.fromText('café caf 世界caf')
    const snap = captureSnapshot(tree)
    const engine = new ContiguousBufferSearch()
    const hits = engine.searchImmediate(snap, {
      query: 'caf',
      wholeWord: true,
      caseSensitive: true
    })
    snap.release()
    expect(hits).toHaveLength(1)
    expect(hits[0].utf16Start).toBe(5)
  })

  it('bufferSearch rejects catastrophic backtracking regex quickly (A3-09)', () => {
    const tree = PieceBTree.fromText(`${'a'.repeat(24)}!`)
    const snap = captureSnapshot(tree)
    const engine = new ContiguousBufferSearch()
    const started = Date.now()
    const hits = engine.searchImmediate(snap, {
      query: '(a+)+$',
      regexp: true
    })
    snap.release()
    expect(hits).toEqual([])
    expect(Date.now() - started).toBeLessThan(200)
  })

  it('pastePreprocessor ignores lone UTF-16 surrogate numeric entities (R3-21)', () => {
    const pre = createPastePreprocessor()
    const res = pre.process({
      plainText: 'fallback',
      html: '<p>ok&#xD800;end&#56320;!</p>',
      lineEnding: '\n',
      targetBlockKind: BlockKind.Paragraph
    })
    expect(res.markdown).toContain('&#xD800;')
    expect(res.markdown).toContain('&#56320;')
    expect(/[\uD800-\uDFFF]/.test(res.markdown)).toBe(false)
  })
})
