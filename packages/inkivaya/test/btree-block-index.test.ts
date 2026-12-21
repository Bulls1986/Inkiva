import { describe, it, expect } from 'vitest'
import {
  BlockFlag,
  BlockIndexTree,
  BlockKind,
  OutlineIndex,
  PieceBTree,
  packBlockFlags,
  type RawBlockRecord
} from '../src/index'

interface RefBlock {
  id: number
  kind: BlockKind
  level: number
  rawFlags: number
  version: number
  entryState: number
  byteLen: number
  utf16Len: number
  height: number
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function buildLinearDoc(blocks: number): { tree: PieceBTree; index: BlockIndexTree; outline: OutlineIndex } {
  const index = new BlockIndexTree()
  const lines: string[] = []
  let bytePos = 0
  let utf16Pos = 0
  const enc = new TextEncoder()

  for (let i = 0; i < blocks; i++) {
    const isHeading = i % 50 === 0
    const line = isHeading ? `## Heading ${i}\n` : `Paragraph line ${i} text content\n`
    const byteLen = enc.encode(line).byteLength
    const utf16Len = line.length
    lines.push(line)
    index.appendBlock(
      isHeading ? BlockKind.Heading : BlockKind.Paragraph,
      isHeading ? 2 : 0,
      bytePos,
      bytePos + byteLen,
      utf16Pos,
      utf16Pos + utf16Len,
      isHeading ? 38 : 26,
      0
    )
    bytePos += byteLen
    utf16Pos += utf16Len
  }

  const tree = PieceBTree.fromText(lines.join(''))
  const outline = new OutlineIndex()
  outline.rebuild(index, tree, tree.version)
  return { tree, index, outline }
}

describe('PR-C: BlockIndexTree B-Tree + OutlineIndex.patchRange', () => {
  it('handles head insert/delete on 20,000-block doc in < 0.5ms per op with patchRange', () => {
    const { tree, index, outline } = buildLinearDoc(20_000)
    const enc = new TextEncoder()
    const insLine = '## Inserted Head Heading\n'
    const insBytes = enc.encode(insLine)

    const insertSamples: number[] = []
    const deleteSamples: number[] = []

    for (let r = 0; r < 10; r++) {
      // Insert 1 heading block at index 0
      tree.replaceBytes(0, 0, insBytes)
      const t0 = performance.now()
      index.replaceRange(
        0,
        0,
        [
          {
            kind: BlockKind.Heading,
            level: 2,
            rawFlags: 0,
            byteStart: 0,
            byteEnd: insBytes.byteLength,
            utf16Start: 0,
            utf16End: insLine.length,
            height: 38
          }
        ],
        insBytes.byteLength,
        insLine.length
      )
      outline.patchRange(index, tree, 0, 0, 1, tree.version)
      const t1 = performance.now()
      insertSamples.push(t1 - t0)

      // Delete that block at index 0
      tree.replaceBytes(0, insBytes.byteLength, new Uint8Array(0))
      const t2 = performance.now()
      index.replaceRange(0, 1, [], -insBytes.byteLength, -insLine.length)
      outline.patchRange(index, tree, 0, 1, 0, tree.version)
      const t3 = performance.now()
      deleteSamples.push(t3 - t2)
    }

    insertSamples.sort((a, b) => a - b)
    deleteSamples.sort((a, b) => a - b)
    const medInsert = insertSamples[Math.floor(insertSamples.length / 2)]
    const medDelete = deleteSamples[Math.floor(deleteSamples.length / 2)]

    expect(medInsert, `head insert+patchRange median=${medInsert.toFixed(4)}ms`).toBeLessThan(0.5)
    expect(medDelete, `head delete+patchRange median=${medDelete.toFixed(4)}ms`).toBeLessThan(0.5)

    // Verify outline equivalence against full rebuild
    const actual = outline.getSnapshot()
    const fresh = new OutlineIndex()
    fresh.rebuild(index, tree, tree.version)
    expect(actual).toEqual(fresh.getSnapshot())
  })

  it('matches linear reference model across 1,000 randomized fuzz operations (cross-leaf splits/merges)', () => {
    const rng = makeRng(0xc0ffee42)
    const index = new BlockIndexTree()
    const ref: RefBlock[] = []
    let nextId = 1

    const getRefOffsets = (idx: number) => {
      let byteStart = 0
      let utf16Start = 0
      let yStart = 0
      for (let i = 0; i < idx; i++) {
        byteStart += ref[i].byteLen
        utf16Start += ref[i].utf16Len
        yStart += ref[i].height
      }
      return { byteStart, utf16Start, yStart }
    }

    const totalRef = () => {
      let bytes = 0
      let utf16 = 0
      let height = 0
      let headings = 0
      for (let i = 0; i < ref.length; i++) {
        bytes += ref[i].byteLen
        utf16 += ref[i].utf16Len
        height += ref[i].height
        if (ref[i].kind === BlockKind.Heading) headings++
      }
      return { bytes, utf16, height, headings }
    }

    const assertMatchesRef = (step: number) => {
      expect(index.count, `step ${step}: count`).toBe(ref.length)
      const totals = totalRef()
      expect(index.scannedBytes, `step ${step}: scannedBytes`).toBe(totals.bytes)
      expect(index.totalHeight, `step ${step}: totalHeight`).toBeCloseTo(totals.height, 8)
      expect(index.getHeadingCount(), `step ${step}: headingCount`).toBe(totals.headings)

      let bytePos = 0
      let utf16Pos = 0
      for (let i = 0; i < ref.length; i++) {
        const r = ref[i]
        const b = index.getBlock(i)
        if (
          b.id !== r.id ||
          b.kind !== r.kind ||
          b.level !== r.level ||
          b.rawFlags !== r.rawFlags ||
          b.version !== r.version ||
          b.byteStart !== bytePos ||
          b.byteEnd !== bytePos + r.byteLen ||
          b.utf16Start !== utf16Pos ||
          b.utf16End !== utf16Pos + r.utf16Len ||
          Math.abs(b.height - r.height) > 1e-8
        ) {
          throw new Error(
            `step ${step}, block ${i} mismatch: got=${JSON.stringify(b)} expected=${JSON.stringify({
              ...r,
              byteStart: bytePos,
              byteEnd: bytePos + r.byteLen,
              utf16Start: utf16Pos,
              utf16End: utf16Pos + r.utf16Len
            })}`
          )
        }
        expect(index.getEntryState(i), `step ${step}, block ${i} entryState`).toBe(r.entryState)
        expect(index.getBlockId(i)).toBe(r.id)
        expect(index.getBlockKind(i)).toBe(r.kind)
        expect(index.getBlockLevel(i)).toBe(r.level)
        expect(index.getBlockHeight(i)).toBeCloseTo(r.height, 8)
        expect(index.getBlockByteStart(i)).toBe(bytePos)
        expect(index.getBlockByteEnd(i)).toBe(bytePos + r.byteLen)
        expect(index.getBlockUtf16Start(i)).toBe(utf16Pos)
        expect(index.getBlockUtf16End(i)).toBe(utf16Pos + r.utf16Len)
        bytePos += r.byteLen
        utf16Pos += r.utf16Len
      }

      if (ref.length > 0) {
        const probeY = rng() * totals.height
        let expectedYIdx = ref.length - 1
        let accY = 0
        for (let i = 0; i < ref.length; i++) {
          if (accY + ref[i].height > probeY) {
            expectedYIdx = i
            break
          }
          accY += ref[i].height
        }
        expect(index.findBlockAtY(probeY), `step ${step}: findBlockAtY(${probeY})`).toBe(expectedYIdx)

        const probeIdx = Math.floor(rng() * ref.length)
        const off = getRefOffsets(probeIdx)
        expect(index.getBlockOffsetY(probeIdx), `step ${step}: getBlockOffsetY(${probeIdx})`).toBeCloseTo(
          off.yStart,
          8
        )

        const probeByte = Math.floor(rng() * Math.max(1, totals.bytes))
        let expectedByteIdx = ref.length - 1
        let accB = 0
        for (let i = 0; i < ref.length; i++) {
          if (accB + ref[i].byteLen > probeByte) {
            expectedByteIdx = i
            break
          }
          accB += ref[i].byteLen
        }
        expect(index.findBlockAtByte(probeByte), `step ${step}: findBlockAtByte(${probeByte})`).toBe(
          expectedByteIdx
        )

        const probeU16 = Math.floor(rng() * Math.max(1, totals.utf16))
        let expectedU16Idx = ref.length - 1
        let accU = 0
        for (let i = 0; i < ref.length; i++) {
          if (accU + ref[i].utf16Len > probeU16) {
            expectedU16Idx = i
            break
          }
          accU += ref[i].utf16Len
        }
        expect(index.findBlockAtUtf16(probeU16), `step ${step}: findBlockAtUtf16(${probeU16})`).toBe(
          expectedU16Idx
        )
      }

      const s = Math.floor(rng() * (ref.length + 1))
      const e = s + Math.floor(rng() * (ref.length + 1 - s))
      const gotHeadings: number[] = []
      index.forEachHeadingInRange(s, e, (bi) => gotHeadings.push(bi))
      const expHeadings: number[] = []
      for (let i = s; i < e; i++) {
        if (ref[i].kind === BlockKind.Heading) expHeadings.push(i)
      }
      expect(gotHeadings, `step ${step}: forEachHeadingInRange(${s}, ${e})`).toEqual(expHeadings)
    }

    // Seed with 220 blocks to force multi-leaf B-Tree depth > 1 immediately
    for (let i = 0; i < 220; i++) {
      const kind = i % 7 === 0 ? BlockKind.Heading : BlockKind.Paragraph
      const level = kind === BlockKind.Heading ? (i % 6) + 1 : 0
      const byteLen = 10 + (i % 25)
      const utf16Len = 8 + (i % 18)
      const height = 24 + (i % 4) * 6.5
      const rawFlags = i % 5 === 0 ? packBlockFlags(BlockFlag.SetextHeading) : 0
      const off = getRefOffsets(ref.length)
      index.appendBlock(kind, level, off.byteStart, off.byteStart + byteLen, off.utf16Start, off.utf16Start + utf16Len, height, rawFlags)
      ref.push({
        id: nextId++,
        kind,
        level,
        rawFlags,
        version: 1,
        entryState: 0,
        byteLen,
        utf16Len,
        height
      })
    }

    for (let step = 0; step < 1000; step++) {
      const op = rng()
      if (op < 0.15) {
        const kind = rng() < 0.2 ? BlockKind.Heading : BlockKind.Paragraph
        const level = kind === BlockKind.Heading ? 1 + Math.floor(rng() * 6) : 0
        const byteLen = 1 + Math.floor(rng() * 40)
        const utf16Len = 1 + Math.floor(rng() * 30)
        const height = 20 + Math.floor(rng() * 40) * 0.5
        const rawFlags = rng() < 0.1 ? packBlockFlags(BlockFlag.TaskList) : 0
        const off = getRefOffsets(ref.length)
        index.appendBlock(kind, level, off.byteStart, off.byteStart + byteLen, off.utf16Start, off.utf16Start + utf16Len, height, rawFlags)
        ref.push({
          id: nextId++,
          kind,
          level,
          rawFlags,
          version: 1,
          entryState: 0,
          byteLen,
          utf16Len,
          height
        })
      } else if (op < 0.55) {
        const start = ref.length === 0 ? 0 : Math.floor(rng() * (ref.length + 1))
        const maxDel = ref.length - start
        const delCount = maxDel === 0 ? 0 : rng() < 0.15 ? Math.min(maxDel, 1 + Math.floor(rng() * 90)) : Math.min(maxDel, Math.floor(rng() * 6))
        const addCount = rng() < 0.15 ? 1 + Math.floor(rng() * 75) : Math.floor(rng() * 6)

        const off = getRefOffsets(start)
        let oldBytes = 0
        let oldUtf16 = 0
        for (let i = start; i < start + delCount; i++) {
          oldBytes += ref[i].byteLen
          oldUtf16 += ref[i].utf16Len
        }

        const replacements: RawBlockRecord[] = []
        const newRefSlice: RefBlock[] = []
        let curByte = off.byteStart
        let curUtf16 = off.utf16Start
        for (let i = 0; i < addCount; i++) {
          const kind = rng() < 0.25 ? BlockKind.Heading : BlockKind.Paragraph
          const level = kind === BlockKind.Heading ? 1 + Math.floor(rng() * 6) : 0
          const byteLen = 1 + Math.floor(rng() * 35)
          const utf16Len = 1 + Math.floor(rng() * 25)
          const height = 18 + Math.floor(rng() * 50) * 0.5
          const rawFlags = rng() < 0.1 ? packBlockFlags(BlockFlag.SetextHeading) : 0
          const entryState = Math.floor(rng() * 0xffff)
          replacements.push({
            kind,
            level,
            rawFlags,
            byteStart: curByte,
            byteEnd: curByte + byteLen,
            utf16Start: curUtf16,
            utf16End: curUtf16 + utf16Len,
            height,
            entryState
          })
          if (addCount === delCount) {
            newRefSlice.push({
              id: ref[start + i].id,
              kind,
              level,
              rawFlags,
              version: ref[start + i].version + 1,
              entryState,
              byteLen,
              utf16Len,
              height
            })
          } else {
            newRefSlice.push({
              id: nextId++,
              kind,
              level,
              rawFlags,
              version: 1,
              entryState,
              byteLen,
              utf16Len,
              height
            })
          }
          curByte += byteLen
          curUtf16 += utf16Len
        }

        const newBytes = curByte - off.byteStart
        const newUtf16 = curUtf16 - off.utf16Start
        index.replaceRange(start, delCount, replacements, newBytes - oldBytes, newUtf16 - oldUtf16)
        ref.splice(start, delCount, ...newRefSlice)
      } else if (op < 0.78 && ref.length > 0) {
        const i = Math.floor(rng() * ref.length)
        const minBd = 1 - ref[i].byteLen
        const minUd = 1 - ref[i].utf16Len
        const bd = Math.max(minBd, Math.floor(rng() * 21) - 10)
        const ud = Math.max(minUd, Math.floor(rng() * 17) - 8)
        if (bd !== 0 || ud !== 0) {
          index.applyEditDelta(i, bd, ud)
          ref[i].byteLen += bd
          ref[i].utf16Len += ud
          ref[i].version += 1
        }
      } else if (ref.length > 0) {
        const i = Math.floor(rng() * ref.length)
        const h = 12 + Math.floor(rng() * 120) * 0.5
        index.setBlockHeight(i, h)
        ref[i].height = h
      }

      if (step % 25 === 0 || step === 999) {
        assertMatchesRef(step)
      }
    }
  })

  it('keeps OutlineIndex.patchRange strictly equivalent to rebuild when Setext underline is added or removed', () => {
    const setextFlags = packBlockFlags(BlockFlag.SetextHeading)
    const enc = new TextEncoder()

    const initialLines = ['# Top\n', 'My Title\n', 'Paragraph body\n', '## Tail Heading\n']
    const tree = PieceBTree.fromText(initialLines.join(''))
    const index = new BlockIndexTree()
    let bp = 0
    let up = 0
    for (let i = 0; i < initialLines.length; i++) {
      const l = initialLines[i]
      const bl = enc.encode(l).byteLength
      const isHeading = i === 0 || i === 3
      index.appendBlock(
        isHeading ? BlockKind.Heading : BlockKind.Paragraph,
        i === 0 ? 1 : i === 3 ? 2 : 0,
        bp,
        bp + bl,
        up,
        up + l.length,
        28,
        0
      )
      bp += bl
      up += l.length
    }
    const outline = new OutlineIndex()
    outline.rebuild(index, tree, tree.version)
    expect(outline.getSnapshot().map((h) => [h.blockIndex, h.lvl, h.content])).toEqual([
      [0, 1, 'Top'],
      [3, 2, 'Tail Heading']
    ])

    // 1. Add Setext underline `===\n` after "My Title\n" (blockCount 4 -> 5)
    const titleStart = index.getBlockByteStart(1)
    const titleUtf16Start = index.getBlockUtf16Start(1)
    const underline = '===\n'
    const underlineBytes = enc.encode(underline)
    const titleBytes = enc.encode('My Title\n')
    tree.replaceBytes(titleStart + titleBytes.byteLength, 0, underlineBytes)

    index.replaceRange(
      1,
      1,
      [
        {
          kind: BlockKind.Heading,
          level: 1,
          rawFlags: setextFlags,
          byteStart: titleStart,
          byteEnd: titleStart + titleBytes.byteLength,
          utf16Start: titleUtf16Start,
          utf16End: titleUtf16Start + 'My Title\n'.length,
          height: 44
        },
        {
          kind: BlockKind.Heading,
          level: 1,
          rawFlags: setextFlags,
          byteStart: titleStart + titleBytes.byteLength,
          byteEnd: titleStart + titleBytes.byteLength + underlineBytes.byteLength,
          utf16Start: titleUtf16Start + 'My Title\n'.length,
          utf16End: titleUtf16Start + 'My Title\n'.length + underline.length,
          height: 24
        }
      ],
      underlineBytes.byteLength,
      underline.length
    )
    outline.patchRange(index, tree, 1, 1, 2, tree.version)

    const rebuildAfterAdd = new OutlineIndex()
    rebuildAfterAdd.rebuild(index, tree, tree.version)
    expect(outline.getSnapshot()).toEqual(rebuildAfterAdd.getSnapshot())
    expect(outline.getSnapshot().map((h) => [h.blockIndex, h.lvl, h.content])).toEqual([
      [0, 1, 'Top'],
      [1, 1, 'My Title'],
      [4, 2, 'Tail Heading']
    ])

    // 2. Remove Setext underline `===\n` (blockCount 5 -> 4)
    tree.replaceBytes(titleStart + titleBytes.byteLength, underlineBytes.byteLength, new Uint8Array(0))
    index.replaceRange(
      1,
      2,
      [
        {
          kind: BlockKind.Paragraph,
          level: 0,
          rawFlags: 0,
          byteStart: titleStart,
          byteEnd: titleStart + titleBytes.byteLength,
          utf16Start: titleUtf16Start,
          utf16End: titleUtf16Start + 'My Title\n'.length,
          height: 26
        }
      ],
      -underlineBytes.byteLength,
      -underline.length
    )
    outline.patchRange(index, tree, 1, 2, 1, tree.version)

    const rebuildAfterDel = new OutlineIndex()
    rebuildAfterDel.rebuild(index, tree, tree.version)
    expect(outline.getSnapshot()).toEqual(rebuildAfterDel.getSnapshot())
    expect(outline.getSnapshot().map((h) => [h.blockIndex, h.lvl, h.content])).toEqual([
      [0, 1, 'Top'],
      [3, 2, 'Tail Heading']
    ])
  })

  it('keeps cold-tab estimatedBytes < 1.2 MB for a 15,374-block (~1M) document', () => {
    const { tree, index } = buildLinearDoc(15_374)
    const snap = index.snapshot(tree.version, index.scannedBytes, true)
    expect(snap.count).toBe(15_374)
    expect(snap.estimatedBytes).toBeLessThan(1.2 * 1024 * 1024)
  })
})
