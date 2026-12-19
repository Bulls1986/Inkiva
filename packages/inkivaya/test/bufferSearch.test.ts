import { describe, it, expect } from 'vitest'
import { PieceBTree, ContiguousBufferSearch, captureSnapshot } from '../src/index'

describe('ContiguousBufferSearch (zero-copy piece chunk scan)', () => {
  it('finds exact UTF-8 and CJK hits spanning across piece boundaries', () => {
    const tree = PieceBTree.fromText('头部内容 目标词')
    // Insert right inside boundary between pieces so query spans original and add buffers
    tree.insertText(tree.utf16Length, '汇 尾部内容\n第二处 目标词汇')

    const snap = captureSnapshot(tree)
    const engine = new ContiguousBufferSearch()
    const hits = engine.searchImmediate(snap, { query: '目标词汇', maxHits: 10 })

    expect(hits).toHaveLength(2)
    expect(hits[0].utf16Start).toBe(5)
    expect(hits[0].utf16End).toBe(9)
    expect(hits[1].blockIndex).toBe(1)

    const full = tree.toText()
    for (const h of hits) {
      expect(full.slice(h.utf16Start, h.utf16End)).toBe('目标词汇')
    }
    snap.release()
  })

  it('supports ASCII case-insensitive search and priorityByteRange early stop', () => {
    const filler = '普通中文内容填充一行数据。\n'.repeat(200)
    const doc = filler + 'Needle target one\n' + filler + 'NEEDLE target two\n'
    const tree = PieceBTree.fromText(doc)
    const snap = captureSnapshot(tree)
    const engine = new ContiguousBufferSearch()

    const firstStart = new TextEncoder().encode(filler).byteLength
    const priorityHits = engine.searchImmediate(snap, {
      query: 'needle',
      caseSensitive: false,
      maxHits: 1,
      priorityByteRange: [firstStart, firstStart + 64]
    })

    expect(priorityHits).toHaveLength(1)
    expect(doc.slice(priorityHits[0].utf16Start, priorityHits[0].utf16End)).toBe('Needle')
    expect(priorityHits[0].byteStart).toBe(firstStart)

    // Streaming scanner finds all hits across full document
    const scanner = engine.createScanner(snap, { query: 'needle', caseSensitive: false })
    let done = false
    let total = 0
    const collected = []
    while (!done) {
      const step = scanner.step(5)
      collected.push(...step.hits)
      total = step.totalMatched
      done = step.done
    }
    expect(total).toBe(2)
    expect(collected).toHaveLength(2)
    snap.release()
  })
})
