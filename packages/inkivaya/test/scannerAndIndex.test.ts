import { describe, it, expect } from 'vitest'
import {
  PieceBTree,
  FenwickTree,
  BlockKind,
  LazyBlockScanner,
  DEFAULT_INITIAL_SCAN_BYTES
} from '../src/index'

describe('FenwickTree (Float64Array height prefix sums)', () => {
  it('supports push, pointAdd, pointSet, prefixSum, O(log N) findOffset, and immutable snapshot', () => {
    const ft = new FenwickTree(4)
    const vals = [24, 36.5, 48, 24, 120, 32]
    for (const v of vals) ft.push(v)

    expect(ft.length).toBe(6)
    expect(ft.totalHeight).toBeCloseTo(284.5, 6)
    expect(ft.prefixSum(0)).toBe(0)
    expect(ft.prefixSum(3)).toBeCloseTo(108.5, 6)

    // findOffset returns the block index containing targetY
    expect(ft.findOffset(0)).toBe(0)
    expect(ft.findOffset(23.9)).toBe(0)
    expect(ft.findOffset(24)).toBe(1)
    expect(ft.findOffset(60.5)).toBe(2)
    expect(ft.findOffset(200)).toBe(4)

    const snap = ft.snapshot()
    ft.pointAdd(1, 10)
    ft.pointSet(4, 50)
    expect(ft.totalHeight).toBeCloseTo(224.5, 6)
    expect(ft.getHeight(1)).toBeCloseTo(46.5, 6)

    // Snapshot remains isolated
    const restored = FenwickTree.fromSnapshot(snap)
    expect(restored.totalHeight).toBeCloseTo(284.5, 6)
    expect(restored.getHeight(1)).toBeCloseTo(36.5, 6)
    expect(restored.getHeight(4)).toBeCloseTo(120, 6)
  })
})

describe('LazyBlockScanner & BlockIndexTree (48KB initial sync + resumable tail)', () => {
  it('scans only first ~48KB synchronously and resumes fenced code blocks across slice boundaries', () => {
    const parts: string[] = ['# 第一章 开头\n\n']
    let approx = parts[0].length
    // Push content just past 48KB with an open fenced code block crossing the boundary
    while (approx < DEFAULT_INITIAL_SCAN_BYTES - 100) {
      const p = '这是一段用于测试 48KB 首屏同步懒扫描的中文段落内容。\n\n'
      parts.push(p)
      approx += p.length
    }
    parts.push('```ts\nconst crossBoundary = 1\n')
    for (let i = 0; i < 40; i++) {
      parts.push(`const line${i} = 'still inside fence ${i}'\n`)
    }
    parts.push('```\n\n## 尾章 标题\n\n尾部正文结束。\n')

    const tree = PieceBTree.fromText(parts.join(''))
    const scanner = new LazyBlockScanner()
    const first = scanner.scanInitialSync(tree, DEFAULT_INITIAL_SCAN_BYTES)

    expect(first.complete).toBe(false)
    expect(first.scannedBytes).toBeGreaterThanOrEqual(DEFAULT_INITIAL_SCAN_BYTES)
    expect(first.scannedBytes).toBeLessThan(tree.byteLength)
    expect(first.blockCount).toBeGreaterThan(10)
    expect(scanner.index.getBlock(0).kind).toBe(BlockKind.Heading)
    expect(scanner.index.getBlock(0).level).toBe(1)

    // Finish via resumable tail slices
    let guard = 0
    let state = first
    while (!state.complete && guard < 100) {
      state = scanner.scanTailSlice(tree, 5, 16 * 1024)
      guard++
    }
    expect(state.complete).toBe(true)
    expect(state.scannedBytes).toBe(tree.byteLength)

    // Verify last heading was recognized accurately (fence closed properly!)
    let foundTailHeading = false
    for (let i = 0; i < scanner.index.count; i++) {
      const blk = scanner.index.getBlock(i)
      if (blk.kind === BlockKind.Heading && blk.level === 2) {
        foundTailHeading = true
      }
    }
    expect(foundTailHeading).toBe(true)

    // Verify O(1) edit delta propagation & cold tab snapshot size
    const lastIdx = scanner.index.count - 1
    const prevByteStart = scanner.index.getBlock(lastIdx).byteStart
    scanner.index.applyEditDelta(0, 12, 4)
    expect(scanner.index.getBlock(lastIdx).byteStart).toBe(prevByteStart + 12)

    const snap = scanner.index.snapshot(tree.version, state.scannedBytes, true)
    expect(snap.estimatedBytes).toBeLessThan(2 * 1024 * 1024)
  })

  it('indexes headings, code blocks, quotes, lists, thematic breaks, and tables accurately', () => {
    const doc = [
      '## 二级标题',
      '> 引用段落',
      '- 列表项一',
      '---',
      '| A | B |',
      '| - | - |',
      '```js',
      'console.log(1)',
      '```',
      '普通段落'
    ].join('\n')
    const tree = PieceBTree.fromText(doc)
    const scanner = new LazyBlockScanner()
    const p = scanner.scanInitialSync(tree)
    expect(p.complete).toBe(true)

    const kinds: BlockKind[] = []
    for (let i = 0; i < scanner.index.count; i++) {
      kinds.push(scanner.index.getBlock(i).kind)
    }
    expect(kinds).toContain(BlockKind.Heading)
    expect(kinds).toContain(BlockKind.BlockQuote)
    expect(kinds).toContain(BlockKind.ListItem)
    expect(kinds).toContain(BlockKind.ThematicBreak)
    expect(kinds).toContain(BlockKind.Table)
    expect(kinds).toContain(BlockKind.Code)
    expect(kinds).toContain(BlockKind.Paragraph)
  })
})
