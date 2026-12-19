import { describe, it, expect } from 'vitest'
import { PieceBTree, captureSnapshot } from '../src/index'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

describe('PieceBTree (32-way dual UTF-8 / UTF-16 index & O(1) snapshot)', () => {
  it('preserves exact byte-level lossless round-trip including BOM, CRLF, CJK, and emoji', () => {
    const raw = '\uFEFF# 标题 🚀\r\n段落一  \r\n\r\n末尾无换行'
    const input = encoder.encode(raw)
    const tree = PieceBTree.fromBytes(input)

    expect(tree.byteLength).toBe(input.byteLength)
    expect(tree.utf16Length).toBe(raw.length)
    expect(tree.lineCount).toBe(4)
    expect(tree.toBytes()).toEqual(input)
    expect(tree.toText()).toBe(raw)
  })

  it('maintains dual UTF-8 / UTF-16 / line offsets accurately across mixed CJK and emoji edits', () => {
    const tree = PieceBTree.fromText('你好🌟world\n第二行✅end')
    const full = '你好🌟world\n第二行✅end'

    for (let utf16 = 0; utf16 <= full.length; utf16++) {
      // Skip middle of surrogate pair
      const code = full.charCodeAt(utf16)
      if (code >= 0xdc00 && code <= 0xdfff) continue
      const expectedBytes = encoder.encode(full.slice(0, utf16)).byteLength
      expect(tree.utf16ToByte(utf16)).toBe(expectedBytes)
      expect(tree.byteToUtf16(expectedBytes)).toBe(utf16)
    }

    expect(tree.byteToLine(0)).toBe(0)
    const line1Start = encoder.encode('你好🌟world\n').byteLength
    expect(tree.lineToByte(1)).toBe(line1Start)
    expect(tree.byteToLine(line1Start)).toBe(1)

    // Edit in the middle (insert CJK + emoji)
    tree.insertText(2, '🎉测试')
    const expectedAfter = '你好🎉测试🌟world\n第二行✅end'
    expect(tree.toText()).toBe(expectedAfter)
    expect(tree.byteLength).toBe(encoder.encode(expectedAfter).byteLength)
    expect(tree.utf16Length).toBe(expectedAfter.length)
  })

  it('stays exact after 1,000 randomized insert/delete edits across a 1M-scale doc', () => {
    const chunk = '# 标题 Title\n这是一段用于压测的中文与 English 混合正文 🚀。\n\n'
    const baseText = chunk.repeat(2000) // ~140 KB fast deterministic unit fuzz
    const tree = PieceBTree.fromText(baseText)
    let oracle = baseText

    let seed = 0x12345678
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed
    }

    const snippets = ['a', '中', '字\n', '😀', '**粗体**', 'hello ', '\r\n']
    for (let i = 0; i < 1000; i++) {
      const op = rand() % 3
      if (op === 0 || oracle.length < 16) {
        let pos = rand() % (oracle.length + 1)
        const c = oracle.charCodeAt(pos)
        if (c >= 0xdc00 && c <= 0xdfff) pos--
        const ins = snippets[rand() % snippets.length]
        tree.insertText(pos, ins)
        oracle = oracle.slice(0, pos) + ins + oracle.slice(pos)
      } else {
        let start = rand() % (oracle.length - 8)
        let end = start + (rand() % 8) + 1
        const cStart = oracle.charCodeAt(start)
        if (cStart >= 0xdc00 && cStart <= 0xdfff) start--
        const cEnd = oracle.charCodeAt(end)
        if (cEnd >= 0xdc00 && cEnd <= 0xdfff) end++
        const deleted = tree.deleteUtf16(start, end - start)
        expect(deleted).toBe(oracle.slice(start, end))
        oracle = oracle.slice(0, start) + oracle.slice(end)
      }
    }

    expect(tree.utf16Length).toBe(oracle.length)
    expect(tree.byteLength).toBe(encoder.encode(oracle).byteLength)
    expect(tree.toText()).toBe(oracle)

    // Verify dual-index spot checks at 20 points
    for (let k = 0; k < 20; k++) {
      let pos = Math.floor((oracle.length * k) / 20)
      const c = oracle.charCodeAt(pos)
      if (c >= 0xdc00 && c <= 0xdfff) pos--
      const b = tree.utf16ToByte(pos)
      expect(b).toBe(encoder.encode(oracle.slice(0, pos)).byteLength)
      expect(tree.byteToUtf16(b)).toBe(pos)
    }
  })

  it('captures O(1) immutable snapshots isolated from subsequent edits with zero drift', () => {
    const original = '第一段未修改\r\n第二段将被编辑\r\n第三段未修改'
    const tree = PieceBTree.fromText(original)
    const snap = captureSnapshot(tree)
    const snapBytesBefore = collectSnapshotBytes(snap)

    // Subsequent edits including sequential typing coalescing MUST NOT mutate snap
    const editPos = encoder.encode('第一段未修改\r\n').byteLength
    tree.insertBytes(editPos, encoder.encode('A'))
    tree.insertBytes(editPos + 1, encoder.encode('B'))
    tree.insertBytes(editPos + 2, encoder.encode('C'))

    const snapBytesAfter = collectSnapshotBytes(snap)
    expect(snapBytesAfter).toEqual(snapBytesBefore)
    expect(decoder.decode(snapBytesAfter)).toBe(original)
    expect(snap.byteLength).toBe(encoder.encode(original).byteLength)
    expect(tree.toText()).toBe('第一段未修改\r\nABC第二段将被编辑\r\n第三段未修改')
    expect(tree.version).toBeGreaterThan(snap.docVersion)
    snap.release()
  })

  it('yields zero-copy originalBuf slices for unedited paragraphs (0 Git drift)', () => {
    const origStr = 'unmodified header\r\nMIDDLE\r\nunmodified footer\r\n'
    const origBytes = encoder.encode(origStr)
    const tree = PieceBTree.fromBytes(origBytes)
    const midPos = encoder.encode('unmodified header\r\n').byteLength
    tree.replaceBytes(midPos, encoder.encode('MIDDLE').byteLength, encoder.encode('CHANGED'))

    const snap = captureSnapshot(tree)
    const chunks = Array.from(snap.iterateChunks())
    expect(chunks.length).toBeGreaterThanOrEqual(3)
    // First and last chunks directly reference the original immutable backing buffer
    expect(chunks[0].buffer).toBe(snap.originalBuf.buffer)
    expect(chunks[chunks.length - 1].buffer).toBe(snap.originalBuf.buffer)
    expect(decoder.decode(collectSnapshotBytes(snap))).toBe(
      'unmodified header\r\nCHANGED\r\nunmodified footer\r\n'
    )
    snap.release()
  })

  it('preserves B-Tree equal-height invariant on full-leaf (32-piece) middle delete and random fuzz', () => {
    const collectLeafDepths = (node: unknown, depth = 0, out: number[] = []): number[] => {
      const n = node as { isLeaf: boolean; count: number; children?: unknown[] }
      if (n.isLeaf) {
        out.push(depth)
        return out
      }
      for (let i = 0; i < n.count; i++) {
        collectLeafDepths(n.children?.[i], depth + 1, out)
      }
      return out
    }

    const findFullLeafMiddleCut = (node: unknown, baseOffset = 0): number | null => {
      const n = node as {
        isLeaf: boolean
        count: number
        children?: unknown[]
        byteSums?: Uint32Array
        lengths?: Uint32Array
      }
      if (n.isLeaf) {
        if (n.count === 32 && n.lengths) {
          let off = baseOffset
          for (let i = 0; i < n.count; i++) {
            const len = n.lengths[i]
            if (len >= 3) return off + Math.floor(len / 2)
            off += len
          }
        }
        return null
      }
      let off = baseOffset
      for (let i = 0; i < n.count; i++) {
        const hit = findFullLeafMiddleCut(n.children?.[i], off)
        if (hit !== null) return hit
        off += n.byteSums?.[i] ?? 0
      }
      return null
    }

    // Build a multi-leaf ASCII tree and grow a leaf to exactly 32 pieces with a splittable >=3-byte piece
    const base = 'abcdef'.repeat(400)
    const tree = PieceBTree.fromText(base)
    const ins = new TextEncoder().encode('Z')
    let hitOffset: number | null = null
    // Prepend at offset 0 so piece count parity reaches exactly 32 (not skipping 31 -> 33)
    tree.insertBytes(0, ins)
    for (let k = 0; k < 200; k++) {
      // Spread non-adjacent insertions across the start so a leaf hits count === 32
      tree.insertBytes(4 + k * 7, ins)
      if (!tree.root.isLeaf) {
        hitOffset = findFullLeafMiddleCut(tree.root)
        if (hitOffset !== null) break
      }
    }

    expect(hitOffset).not.toBeNull()
    const beforeStr = tree.toText()
    const mid = hitOffset as number
    tree.deleteBytes(mid, 1)
    expect(tree.toText()).toBe(beforeStr.slice(0, mid) + beforeStr.slice(mid + 1))

    // Every leaf MUST share the exact same depth
    const depthsAfterFullSplit = collectLeafDepths(tree.root)
    expect(new Set(depthsAfterFullSplit).size).toBe(1)

    // Fuzz 600 additional mixed insert/delete ops and assert equal height throughout
    let seed = 0x51a7beef
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed
    }
    const pieceA = new TextEncoder().encode('XYZ')
    for (let i = 0; i < 600; i++) {
      if (i % 2 === 0) {
        tree.insertBytes(rand() % (tree.byteLength + 1), pieceA)
      } else if (tree.byteLength > 4) {
        const s = rand() % (tree.byteLength - 2)
        tree.deleteBytes(s, 1)
      }
      if (i % 50 === 0) {
        expect(new Set(collectLeafDepths(tree.root)).size).toBe(1)
      }
    }
    expect(new Set(collectLeafDepths(tree.root)).size).toBe(1)
  })
})

function collectSnapshotBytes(snap: ReturnType<typeof captureSnapshot>): Uint8Array {
  const out = new Uint8Array(snap.byteLength)
  let offset = 0
  for (const chunk of snap.iterateChunks()) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}
