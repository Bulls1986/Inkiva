import { describe, it, expect, vi } from 'vitest'
import {
  PieceBTree,
  ContiguousBufferSearch,
  captureSnapshot,
  type SearchHit
} from '../src/index'
import {
  createVirtualHighlightLayer,
  type HighlightLike,
  type HighlightRegistryLike,
  type MountedBlockView,
  type SearchHitBlockSpan,
  type StaticRangeLike,
  type VirtualHighlightDriver
} from '../src/view/highlightLayer'
import { type DomElementLike, type DomTextLike } from '../src/view/domPool'
import { renderCommonMarkToHtml } from '../src/core/parser/cmGfmParser'

function createFakeHighlightEnv() {
  const store = new Map<string, StaticRangeLike[]>()
  const registry: HighlightRegistryLike = {
    set(name, highlight) {
      store.set(name, [...(highlight as { ranges: StaticRangeLike[] }).ranges])
    },
    delete(name) {
      store.delete(name)
    },
    clear() {
      store.clear()
    }
  }
  const driver: VirtualHighlightDriver = {
    registry,
    createHighlight(ranges) {
      return { ranges } as unknown as HighlightLike
    },
    createStaticRange(init) {
      return { ...init }
    }
  }
  return { store, driver }
}

function createFakeBlockView(blockIndex: number, text: string): MountedBlockView {
  const textNode: DomTextLike = {
    data: text,
    get length() {
      return this.data.length
    },
    replaceData(offset, count, data) {
      this.data = this.data.slice(0, offset) + data + this.data.slice(offset + count)
    }
  }
  const attrs = new Map<string, string>()
  const rootEl: DomElementLike = {
    tagName: 'P',
    textContent: text,
    firstChild: textNode,
    childNodes: [textNode],
    setAttribute: (k, v) => attrs.set(k, v),
    getAttribute: (k) => attrs.get(k) ?? null,
    removeAttribute: (k) => attrs.delete(k),
    appendChild: (c) => c,
    insertBefore: (n) => n,
    removeChild: (c) => c
  }
  return {
    blockIndex,
    rootEl,
    textNode,
    getText: () => textNode.data
  }
}

function refOrderByPriority(
  hits: readonly SearchHit[],
  priorityByteRange: readonly [number, number]
): SearchHit[] {
  const [pStart, pEnd] = priorityByteRange
  return [...hits].sort((a, b) => {
    const aIn = a.byteStart >= pStart && a.byteStart <= pEnd ? 0 : 1
    const bIn = b.byteStart >= pStart && b.byteStart <= pEnd ? 0 : 1
    return aIn !== bIn ? aIn - bIn : a.byteStart - b.byteStart
  })
}

describe('PR-A: ContiguousBufferSearch priorityByteRange O(M) partition', () => {
  it('reorders hits identically to reference sort without calling Array.prototype.sort', () => {
    const line = 'foo bar target baz\n'
    const count = 600
    const doc = line.repeat(count)
    const tree = PieceBTree.fromText(doc)
    const snap = captureSnapshot(tree)
    const engine = new ContiguousBufferSearch()

    const baseline = engine.searchImmediate(snap, { query: 'target' })
    expect(baseline).toHaveLength(count)

    // Mid-document inclusive boundary range [hit[200].byteStart, hit[250].byteStart]
    const midRange: readonly [number, number] = [baseline[200].byteStart, baseline[250].byteStart]
    const expectedMid = refOrderByPriority(baseline, midRange)

    const sortSpy = vi.spyOn(Array.prototype, 'sort')
    let actualMid: SearchHit[]
    try {
      actualMid = engine.searchImmediate(snap, {
        query: 'target',
        priorityByteRange: midRange
      })
    } finally {
      const sortCalls = sortSpy.mock.calls.length
      sortSpy.mockRestore()
      expect(sortCalls).toBe(0)
    }

    expect(actualMid.map((h) => h.byteStart)).toEqual(expectedMid.map((h) => h.byteStart))

    // Edge cases: range before all hits, after all hits, at start, covering all, empty (pStart > pEnd)
    const cases: Array<readonly [number, number]> = [
      [0, 0],
      [baseline[count - 1].byteStart + 10, baseline[count - 1].byteStart + 100],
      [baseline[0].byteStart, baseline[10].byteStart],
      [0, baseline[count - 1].byteStart + 100],
      [baseline[300].byteStart, baseline[100].byteStart]
    ]
    for (const r of cases) {
      const got = engine.searchImmediate(snap, { query: 'target', priorityByteRange: r })
      const exp = refOrderByPriority(baseline, r)
      expect(got.map((h) => h.byteStart)).toEqual(exp.map((h) => h.byteStart))
    }

    // Regexp mode with priorityByteRange also avoids sort
    const rxBaseline = engine.searchImmediate(snap, { query: 'tar\\w+', regexp: true })
    const rxRange: readonly [number, number] = [rxBaseline[120].byteStart, rxBaseline[140].byteStart]
    const rxExpected = refOrderByPriority(rxBaseline, rxRange)
    const rxSortSpy = vi.spyOn(Array.prototype, 'sort')
    let rxActual: SearchHit[]
    try {
      rxActual = engine.searchImmediate(snap, {
        query: 'tar\\w+',
        regexp: true,
        priorityByteRange: rxRange
      })
    } finally {
      const calls = rxSortSpy.mock.calls.length
      rxSortSpy.mockRestore()
      expect(calls).toBe(0)
    }
    expect(rxActual.map((h) => h.byteStart)).toEqual(rxExpected.map((h) => h.byteStart))

    snap.release()
  })
})

describe('PR-A: VirtualHighlightLayer.syncSearchHits O(log M + K) viewport culling', () => {
  it('matches linear scan for 1-segment, 2-segment priorityByteRange, cross-block remap, and disordered fallback', () => {
    const { store, driver } = createFakeHighlightEnv()
    const layer = createVirtualHighlightLayer(driver)

    const mounted = new Map<number, MountedBlockView>()
    for (let b = 200; b < 220; b++) {
      mounted.set(b, createFakeBlockView(b, `line ${b} match word`))
    }

    // Build sorted hits across blocks 0..499
    const sorted: SearchHit[] = []
    for (let b = 0; b < 500; b++) {
      sorted.push({
        blockIndex: b,
        byteStart: b * 20,
        byteEnd: b * 20 + 5,
        utf16Start: 8,
        utf16End: 13
      })
    }

    // 1. Single sorted segment with explicit prioritySegmentEnd: 0
    const count1 = layer.syncSearchHits(
      sorted,
      205,
      mounted,
      (hit) => ({ blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }),
      { prioritySegmentEnd: 0 }
    )
    expect(count1).toBe(20)
    expect(store.get('inkivaya-search-match')).toHaveLength(19)
    expect(store.get('inkivaya-search-active')).toHaveLength(1)
    const active1 = store.get('inkivaya-search-active')?.[0]
    expect(active1?.startContainer).toBe(mounted.get(205)?.textNode)

    // 2. Two-segment priorityByteRange: priority covers [205..215] (inside viewport), rest is [0..204, 216..499]
    const priorityHits = sorted.slice(205, 216)
    const restHits = [...sorted.slice(0, 205), ...sorted.slice(216)]
    const twoSeg = [...priorityHits, ...restHits]
    const count2 = layer.syncSearchHits(
      twoSeg,
      2, // points to block 207 in priority segment
      mounted,
      (hit) => ({ blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }),
      { prioritySegmentEnd: priorityHits.length }
    )
    expect(count2).toBe(20)
    expect(store.get('inkivaya-search-match')).toHaveLength(19)
    expect(store.get('inkivaya-search-active')?.[0]?.startContainer).toBe(mounted.get(207)?.textNode)

    // 3. Disordered hits with omitted options -> linear scan fallback renders all mounted matches
    const disordered = [
      sorted[210],
      sorted[5],
      sorted[202],
      sorted[400],
      sorted[200],
      sorted[219]
    ]
    const count3 = layer.syncSearchHits(
      disordered,
      4, // block 200
      mounted,
      (hit) => ({ blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End })
    )
    expect(count3).toBe(4)
    expect(store.get('inkivaya-search-active')?.[0]?.startContainer).toBe(mounted.get(200)?.textNode)

    // 4. Disordered hits even WITH options passed -> detects inversion and falls back cleanly
    const count4 = layer.syncSearchHits(
      disordered,
      4,
      mounted,
      (hit) => ({ blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }),
      { prioritySegmentEnd: 0 }
    )
    expect(count4).toBe(4)
    expect(store.get('inkivaya-search-active')?.[0]?.startContainer).toBe(mounted.get(200)?.textNode)

    // 5. Cross-block remap: hit.blockIndex is source line (offset +10), resolveBlockSpan maps back to true blockIndex
    const remapped = sorted.map((h) => ({ ...h, blockIndex: h.blockIndex + 10 }))
    const count5 = layer.syncSearchHits(
      remapped,
      208,
      mounted,
      (hit) => ({
        blockIndex: hit.blockIndex - 10,
        utf16Start: hit.utf16Start,
        utf16End: hit.utf16End
      }),
      { prioritySegmentEnd: 0 }
    )
    expect(count5).toBe(20)
    expect(store.get('inkivaya-search-active')?.[0]?.startContainer).toBe(mounted.get(208)?.textNode)
  })

  it('culls 50,000 hits with O(log M + K) resolver probes', () => {
    const { store, driver } = createFakeHighlightEnv()
    const layer = createVirtualHighlightLayer(driver)

    const TOTAL = 50_000
    const hits: SearchHit[] = new Array(TOTAL)
    for (let i = 0; i < TOTAL; i++) {
      hits[i] = {
        blockIndex: i,
        byteStart: i * 16,
        byteEnd: i * 16 + 5,
        utf16Start: 0,
        utf16End: 5
      }
    }

    const mounted = new Map<number, MountedBlockView>()
    for (let b = 25_000; b < 25_020; b++) {
      mounted.set(b, createFakeBlockView(b, 'match text here'))
    }

    let resolverCalls = 0
    const resolve = (hit: SearchHit): SearchHitBlockSpan => {
      resolverCalls++
      return { blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }
    }

    // Warm up once
    layer.syncSearchHits(hits, 25_005, mounted, resolve, { prioritySegmentEnd: 0 })

    resolverCalls = 0
    const runs = 5
    const samples: number[] = []
    let lastCount = 0
    for (let r = 0; r < runs; r++) {
      resolverCalls = 0
      const t0 = performance.now()
      lastCount = layer.syncSearchHits(hits, 25_005, mounted, resolve, { prioritySegmentEnd: 0 })
      samples.push(performance.now() - t0)
    }
    samples.sort((a, b) => a - b)
    const medianMs = samples[Math.floor(samples.length / 2)]

    expect(lastCount).toBe(20)
    expect(store.get('inkivaya-search-match')).toHaveLength(19)
    expect(store.get('inkivaya-search-active')).toHaveLength(1)
    expect(resolverCalls).toBeLessThan(200)
    // Deterministic complexity is guarded by resolverCalls above; keep wall-clock
    // generous so parallel Vitest CPU contention does not cause sub-ms flakes.
    expect(medianMs).toBeLessThan(50)

    // Two-segment 50,000-hit benchmark (priority slice covers viewport tail + earlier blocks)
    const pSlice = hits.slice(24_995, 25_010) // 15 hits (10 in viewport)
    const restSlice = [...hits.slice(0, 24_995), ...hits.slice(25_010)]
    const twoSeg50k = [...pSlice, ...restSlice]
    resolverCalls = 0
    const t0Two = performance.now()
    const twoCount = layer.syncSearchHits(twoSeg50k, 7, mounted, resolve, {
      prioritySegmentEnd: pSlice.length
    })
    const twoMs = performance.now() - t0Two
    expect(twoCount).toBe(20)
    expect(resolverCalls).toBeLessThan(250)
    expect(twoMs).toBeLessThan(50)
  })
})

describe('PR-A: cmGfmParser processEmphasis O(N) doubly-linked list', () => {
  it('preserves emphasis, strong, strikethrough, rule-of-3, and link nesting semantics', () => {
    expect(renderCommonMarkToHtml('*a* **b** ***c*** __d__ ~~e~~', { gfm: true }).trim()).toBe(
      '<p><em>a</em> <strong>b</strong> <em><strong>c</strong></em> <strong>d</strong> <del>e</del></p>'
    )
    expect(renderCommonMarkToHtml('[x *y* **z**](https://example.com)', { gfm: true }).trim()).toBe(
      '<p><a href="https://example.com">x <em>y</em> <strong>z</strong></a></p>'
    )
    expect(renderCommonMarkToHtml('*foo **bar** baz*', { gfm: true }).trim()).toBe(
      '<p><em>foo <strong>bar</strong> baz</em></p>'
    )
    expect(renderCommonMarkToHtml('****quad****', { gfm: true }).trim()).toBe(
      '<p><strong><strong>quad</strong></strong></p>'
    )
    expect(renderCommonMarkToHtml('foo *a*b*c* bar', { gfm: true }).trim()).toBe(
      '<p>foo <em>a</em>b<em>c</em> bar</p>'
    )
    expect(renderCommonMarkToHtml('*a __b__ ~~c~~*', { gfm: true }).trim()).toBe(
      '<p><em>a <strong>b</strong> <del>c</del></em></p>'
    )
  })

  it('parses 10,000 consecutive emphasis/strong/strike pairs in linear time', { timeout: 15_000 }, () => {
    const build = (n: number) => '*a* __b__ ~~c~~ '.repeat(n)
    const smallN = 1000
    const largeN = 10_000
    const smallInput = build(smallN)
    const largeInput = build(largeN)

    // Warm up
    renderCommonMarkToHtml(build(100), { gfm: true })

    const t0Small = performance.now()
    const htmlSmall = renderCommonMarkToHtml(smallInput, { gfm: true })
    const dtSmall = performance.now() - t0Small

    const t0Large = performance.now()
    const htmlLarge = renderCommonMarkToHtml(largeInput, { gfm: true })
    const dtLarge = performance.now() - t0Large

    expect(htmlSmall.startsWith('<p><em>a</em> <strong>b</strong> <del>c</del>')).toBe(true)
    expect(htmlLarge.startsWith('<p><em>a</em> <strong>b</strong> <del>c</del>')).toBe(true)
    // 10x input must scale near-linearly (O(N^2) produces ~100x slowdown and multi-second wall time).
    // Leave headroom for CPU contention during concurrent Vitest runs.
    const ratio = dtLarge / Math.max(dtSmall, 1)
    expect(ratio).toBeLessThan(60)
    expect(dtLarge).toBeLessThan(2000)
  })
})
