import { describe, it, expect } from 'vitest'
import {
  createVirtualHighlightLayer,
  type HighlightLike,
  type HighlightRegistryLike,
  type StaticRangeLike,
  type VirtualHighlightDriver,
  type MountedBlockView
} from '../src/view/highlightLayer'
import { type DomElementLike, type DomTextLike } from '../src/view/domPool'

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

describe('VirtualHighlightLayer (CSS.highlights cross-window projection)', () => {
  it('gracefully degrades to no-op when CSS.highlights is unavailable', () => {
    const layer = createVirtualHighlightLayer(null)
    expect(layer.supported).toBe(false)

    const mounted = new Map<number, MountedBlockView>([[0, createFakeBlockView(0, 'hello world')]])
    const count = layer.syncSelection(
      {
        anchor: { blockIndex: 0, utf16Offset: 0 },
        focus: { blockIndex: 0, utf16Offset: 5 },
        isCollapsed: false,
        affinity: 'trailing'
      },
      mounted
    )
    expect(count).toBe(0)
    expect(() => layer.clearAll()).not.toThrow()
  })

  it('projects only mounted viewport blocks for cross-document selections (no extra DOM nodes)', () => {
    const { store, driver } = createFakeHighlightEnv()
    const layer = createVirtualHighlightLayer(driver)
    expect(layer.supported).toBe(true)

    const mounted = new Map<number, MountedBlockView>()
    for (let i = 100; i < 120; i++) {
      mounted.set(i, createFakeBlockView(i, `Line ${i} content`))
    }

    const t0 = performance.now()
    const projected = layer.syncSelection(
      {
        anchor: { blockIndex: 0, utf16Offset: 0 },
        focus: { blockIndex: 19999, utf16Offset: 10 },
        isCollapsed: false,
        affinity: 'trailing'
      },
      mounted
    )
    const dt = performance.now() - t0

    expect(projected).toBe(20)
    expect(dt).toBeLessThan(2)
    const ranges = store.get('inkivaya-selection') ?? []
    expect(ranges).toHaveLength(20)
    expect(ranges[0].startOffset).toBe(0)
    expect(ranges[0].endOffset).toBe('Line 100 content'.length)

    // Collapsed selection clears the highlight
    layer.syncSelection(
      {
        anchor: { blockIndex: 105, utf16Offset: 2 },
        focus: { blockIndex: 105, utf16Offset: 2 },
        isCollapsed: true,
        affinity: 'trailing'
      },
      mounted
    )
    expect(store.has('inkivaya-selection')).toBe(false)
  })

  it('handles backward selection, partial block boundaries, search hits, active hit, and IME preedit', () => {
    const { store, driver } = createFakeHighlightEnv()
    const layer = createVirtualHighlightLayer(driver)

    const mounted = new Map<number, MountedBlockView>([
      [2, createFakeBlockView(2, 'alpha beta gamma')],
      [3, createFakeBlockView(3, 'delta epsilon')],
      [4, createFakeBlockView(4, 'zeta eta')]
    ])

    // Backward selection from (4, 4) back to (2, 6)
    const n = layer.syncSelection(
      {
        anchor: { blockIndex: 4, utf16Offset: 4 },
        focus: { blockIndex: 2, utf16Offset: 6 },
        isCollapsed: false,
        affinity: 'leading'
      },
      mounted
    )
    expect(n).toBe(3)
    const selRanges = store.get('inkivaya-selection') ?? []
    expect(selRanges[0]).toMatchObject({ startOffset: 6, endOffset: 16 })
    expect(selRanges[1]).toMatchObject({ startOffset: 0, endOffset: 13 })
    expect(selRanges[2]).toMatchObject({ startOffset: 0, endOffset: 4 })

    // Search hits: one active, one inactive, one unmounted
    const hitCount = layer.syncSearchHits(
      [
        { blockIndex: 2, byteStart: 0, byteEnd: 5, utf16Start: 0, utf16End: 5 },
        { blockIndex: 3, byteStart: 20, byteEnd: 25, utf16Start: 6, utf16End: 11 },
        { blockIndex: 99, byteStart: 500, byteEnd: 505, utf16Start: 0, utf16End: 5 }
      ],
      1,
      mounted,
      (hit) => ({ blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End })
    )
    expect(hitCount).toBe(2)
    expect(store.get('inkivaya-search-match')).toHaveLength(1)
    expect(store.get('inkivaya-search-active')).toHaveLength(1)
    expect(store.get('inkivaya-search-active')?.[0]).toMatchObject({ startOffset: 6, endOffset: 11 })

    // IME preedit highlight
    const preeditCount = layer.syncImePreedit(2, 6, 11, mounted)
    expect(preeditCount).toBe(1)
    expect(store.get('inkivaya-ime-preedit')?.[0]).toMatchObject({ startOffset: 6, endOffset: 11 })

    // clearAll wipes all 4 registries
    layer.clearAll()
    expect(store.size).toBe(0)
  })
})
