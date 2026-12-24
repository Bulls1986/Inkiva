import { describe, expect, it } from 'vitest'
import { PieceBTree } from '../src/core/buffer/pieceTree'
import { sharedTextEncoder } from '../src/core/buffer/utf8'
import { ContiguousBufferSearch } from '../src/core/search/bufferSearch'
import { captureSnapshot } from '../src/core/snapshot/handoff'

function makeSplitTree(parts: readonly string[]): PieceBTree {
  const tree = PieceBTree.fromText(parts[0])
  let byteOffset = sharedTextEncoder.encode(parts[0]).byteLength
  for (let i = 1; i < parts.length; i++) {
    const encoded = sharedTextEncoder.encode(parts[i])
    tree.insertBytes(byteOffset, encoded)
    byteOffset += encoded.byteLength
  }
  return tree
}

describe('B-3: ContiguousBufferSearch wholeWord across piece-tree chunk boundaries', () => {
  const engine = new ContiguousBufferSearch()

  it('rejects partial matches split across chunks (cat | egory, x | cat, ca | t | egory)', () => {
    const cases: Array<{ parts: string[]; query: string; caseSensitive: boolean }> = [
      { parts: ['cat', 'egory'], query: 'cat', caseSensitive: true },
      { parts: ['cat', 'egory'], query: 'cat', caseSensitive: false },
      { parts: ['x', 'cat '], query: 'cat', caseSensitive: true },
      { parts: ['x', 'cat '], query: 'cat', caseSensitive: false },
      { parts: ['ca', 't', 'egory'], query: 'cat', caseSensitive: true },
      { parts: ['x', 'ca', 't', 'y'], query: 'cat', caseSensitive: false },
      { parts: ['pre_', 'cat'], query: 'cat', caseSensitive: true },
      { parts: ['cat', '_post'], query: 'cat', caseSensitive: false }
    ]
    for (const c of cases) {
      const tree = makeSplitTree(c.parts)
      const snap = captureSnapshot(tree)
      try {
        const hits = engine.searchImmediate(snap, {
          query: c.query,
          caseSensitive: c.caseSensitive,
          wholeWord: true
        })
        expect(hits, `parts=${JSON.stringify(c.parts)} cs=${c.caseSensitive}`).toEqual([])
      } finally {
        snap.release()
      }
    }
  })

  it('matches genuine whole words split across chunks with non-word neighbors', () => {
    const cases: Array<{ parts: string[]; query: string; caseSensitive: boolean; expectedStart: number }> = [
      { parts: ['a ', 'ca', 't', ' b'], query: 'cat', caseSensitive: true, expectedStart: 2 },
      { parts: ['a ', 'Ca', 't', '!'], query: 'cat', caseSensitive: false, expectedStart: 2 },
      { parts: ['cat', ' sat'], query: 'cat', caseSensitive: true, expectedStart: 0 },
      { parts: ['the ', 'cat'], query: 'cat', caseSensitive: false, expectedStart: 4 }
    ]
    for (const c of cases) {
      const tree = makeSplitTree(c.parts)
      const snap = captureSnapshot(tree)
      try {
        const hits = engine.searchImmediate(snap, {
          query: c.query,
          caseSensitive: c.caseSensitive,
          wholeWord: true
        })
        expect(hits).toHaveLength(1)
        expect(hits[0].utf16Start).toBe(c.expectedStart)
        expect(hits[0].utf16End).toBe(c.expectedStart + c.query.length)
      } finally {
        snap.release()
      }
    }
  })
})
