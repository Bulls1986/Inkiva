import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

class MockText implements DomTextLike {
  nodeType = 3
  parentNode: MockEl | null = null
  constructor(public data: string) {}
  get length(): number { return this.data.length }
  get textContent(): string { return this.data }
  set textContent(v: string) { this.data = v }
  replaceData(offset: number, count: number, text: string): void {
    this.data = this.data.slice(0, offset) + text + this.data.slice(offset + count)
  }
}

class MockEl implements DomElementLike {
  nodeType = 1
  parentNode: MockEl | null = null
  parentElement: MockEl | null = null
  children: MockEl[] = []
  childNodes: Array<MockEl | MockText> = []
  attrs = new Map<string, string>()
  style: { height: string; display?: string; flexShrink?: string; overflowAnchor?: string } = { height: '' }
  scrollTop = 0
  clientHeight = 720
  scrollHeight = 5400

  constructor(
    public tagName: string,
    private _rectFn?: (el: MockEl) => { top: number; bottom: number; left: number; width: number; height: number }
  ) {}

  get firstChild(): MockEl | MockText | null { return this.childNodes[0] ?? null }
  get textContent(): string { return this.childNodes.map((c) => c.textContent).join('') }
  set textContent(v: string) {
    this.childNodes = v ? [new MockText(v)] : []
    this.children = []
  }

  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value) }
  removeAttribute(name: string): void { this.attrs.delete(name) }

  appendChild(child: DomElementLike | DomTextLike): void {
    const c = child as MockEl | MockText
    if (c.parentNode) c.parentNode.removeChild(c)
    c.parentNode = this
    if (c instanceof MockEl) c.parentElement = this
    this.childNodes.push(c)
    if (c instanceof MockEl) this.children.push(c)
  }

  insertBefore(child: DomElementLike | DomTextLike, ref: DomElementLike | DomTextLike | null): void {
    const c = child as MockEl | MockText
    if (c.parentNode) c.parentNode.removeChild(c)
    const idx = ref ? this.childNodes.indexOf(ref as MockEl | MockText) : -1
    c.parentNode = this
    if (c instanceof MockEl) c.parentElement = this
    if (idx === -1) {
      this.childNodes.push(c)
      if (c instanceof MockEl) this.children.push(c)
    } else {
      this.childNodes.splice(idx, 0, c)
      this.children = this.childNodes.filter((n): n is MockEl => n instanceof MockEl)
    }
  }

  removeChild(child: DomElementLike | DomTextLike): void {
    const idx = this.childNodes.indexOf(child as MockEl | MockText)
    if (idx !== -1) {
      this.childNodes.splice(idx, 1)
      this.children = this.childNodes.filter((n): n is MockEl => n instanceof MockEl)
      const c = child as MockEl | MockText
      c.parentNode = null
      if (c instanceof MockEl) c.parentElement = null
    }
  }

  getBoundingClientRect(): { top: number; bottom: number; left: number; width: number; height: number } {
    if (this._rectFn) return this._rectFn(this)
    return { top: 0, bottom: 0, left: 0, width: 0, height: 0 }
  }
}

function createMockFactory(
  rectFn?: (el: MockEl) => { top: number; bottom: number; left: number; width: number; height: number }
): DomFactoryLike {
  return {
    createElement: (tag: string) => new MockEl(tag.toUpperCase(), rectFn),
    createTextNode: (data: string) => new MockText(data)
  }
}

describe('PR-F1: InkivayaEditor collapsed ranges, CJK estimate & diagram-pending anchor guards', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('exposes O(1) getBlockCount() and zeroes/skips/evicts/restores collapsed ranges in BlockIndexTree', () => {
    const lines = [
      '# Title',
      '',
      '## Section 1',
      '',
      'Paragraph A',
      'Paragraph B',
      'Paragraph C',
      '## Section 2',
      '',
      'Paragraph D',
      ''
    ]
    const md = lines.join('\r\n')
    const factory = createMockFactory()
    const container = new MockEl('DIV', () => ({ top: 0, bottom: 720, left: 0, width: 720, height: 720 }))
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 720 })

    expect((editor as unknown as { getBlockCount: () => number }).getBlockCount()).toBe(10)

    const internal = editor as unknown as {
      _activeTab: {
        scanner: {
          index: {
            getBlockHeight: (i: number) => number
            totalHeight: number
          }
        }
      }
      _mountedByIndex: Map<number, unknown>
      reestimateHeightsForWidth: (tab: unknown, width: number) => void
      setCollapsedRanges: (ranges: ReadonlyArray<{ start: number; end: number }>) => void
    }
    const idx = internal._activeTab.scanner.index
    const heightBefore = idx.totalHeight

    // Collapse overlapping/unsorted ranges covering blocks [3, 7)
    internal.setCollapsedRanges([
      { start: 5, end: 7 },
      { start: 3, end: 6 }
    ])

    for (let i = 3; i < 7; i++) {
      expect(idx.getBlockHeight(i)).toBe(0)
      expect(internal._mountedByIndex.has(i)).toBe(false)
    }
    expect(idx.totalHeight).toBeLessThan(heightBefore)

    // Re-estimating width must NOT overwrite collapsed block heights back to non-zero
    internal.reestimateHeightsForWidth(internal._activeTab, 600)
    for (let i = 3; i < 7; i++) {
      expect(idx.getBlockHeight(i)).toBe(0)
    }

    // Expanding restores estimated heights and mounts visible blocks
    internal.setCollapsedRanges([])
    expect(idx.getBlockHeight(4)).toBeGreaterThan(0)
    expect(internal._mountedByIndex.has(4)).toBe(true)

    editor.destroy()
  })

  it('skips data-diagram-pending="true" blocks in syncMountedBlockHeights() without overwriting BlockIndexTree', () => {
    const md = [
      'Block 0',
      'Block 1',
      'Block 2',
      'Block 3',
      'Block 4',
      'Block 5',
      ''
    ].join('\n')

    const heightsByBlock = new Map<number, number>([
      [0, 900],
      [1, 900],
      [2, 900],
      [3, 900],
      [4, 900],
      [5, 900]
    ])
    const rectFn = (el: MockEl) => {
      const idx = Number(el.getAttribute('data-block-index') ?? -1)
      let top = 0
      for (let k = 0; k < idx; k++) top += heightsByBlock.get(k) ?? 0
      const h = heightsByBlock.get(idx) ?? 0
      return { top, bottom: top + h, left: 0, width: 720, height: h }
    }
    const factory = createMockFactory(rectFn)
    const container = new MockEl('DIV', () => ({ top: 0, bottom: 900, left: 0, width: 720, height: 900 }))
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 900 })

    const internal = editor as unknown as {
      _activeTab: {
        scanner: {
          index: {
            getBlockHeight: (i: number) => number
            setBlockHeight: (i: number, h: number) => void
          }
        }
      }
      _mountedByIndex: Map<number, { slot: { rootEl: MockEl }; groupEl?: MockEl }>
      syncMountedBlockHeights: (tab: unknown, anchorIndex?: number) => { changed: boolean; deltaAbove: number }
    }

    const idx = internal._activeTab.scanner.index
    for (let i = 0; i < 6; i++) idx.setBlockHeight(i, 900)

    // Mark block 1 as diagram-pending with transient collapsed DOM height (40px instead of 900px)
    const entry1 = internal._mountedByIndex.get(1)!
    entry1.slot.rootEl.setAttribute('data-diagram-pending', 'true')
    heightsByBlock.set(1, 40)

    internal.syncMountedBlockHeights(internal._activeTab, 2)
    expect(idx.getBlockHeight(1)).toBe(900)

    editor.destroy()
  })

  it('skips undecorated mermaid blocks before MutationObserver mounts .mu-diagram-preview when data-diagram-renderer="active"', () => {
    const md = [
      'Block 0',
      '```mermaid',
      'sequenceDiagram',
      '  A->>B: hello',
      '```',
      'Block 5',
      ''
    ].join('\n')

    const heightsByBlock = new Map<number, number>([
      [0, 900],
      [1, 1200],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 900]
    ])
    const rectFn = (el: MockEl) => {
      const idx = Number(el.getAttribute('data-block-index') ?? -1)
      let top = 0
      for (let k = 0; k < idx; k++) top += heightsByBlock.get(k) ?? 0
      const h = heightsByBlock.get(idx) ?? 0
      return { top, bottom: top + h, left: 0, width: 720, height: h }
    }
    const factory = createMockFactory(rectFn)
    const container = new MockEl('DIV', () => ({ top: 0, bottom: 900, left: 0, width: 720, height: 900 }))
    container.setAttribute('data-diagram-renderer', 'active')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 900 })

    const internal = editor as unknown as {
      _activeTab: {
        scrollTop: number
        scanner: {
          index: {
            getBlockHeight: (i: number) => number
            setBlockHeight: (i: number, h: number) => void
          }
        }
      }
      _mountedByIndex: Map<number, { slot: { rootEl: MockEl } }>
      syncMountedBlockHeights: (tab: unknown, anchorIndex?: number) => { changed: boolean; deltaAbove: number }
    }

    const idx = internal._activeTab.scanner.index
    idx.setBlockHeight(0, 900)
    idx.setBlockHeight(1, 1200)
    idx.setBlockHeight(2, 0)
    idx.setBlockHeight(3, 0)
    idx.setBlockHeight(4, 0)
    idx.setBlockHeight(5, 900)

    // Bare remounted <pre data-code-lang="mermaid"> before MutationObserver runs:
    // no data-diagram-pending attribute and no .mu-diagram-preview child yet (source-only 520px).
    heightsByBlock.set(1, 520)
    const result = internal.syncMountedBlockHeights(internal._activeTab, 5)
    expect(idx.getBlockHeight(1)).toBe(1200)
    expect(result.deltaAbove).toBe(0)

    // Once .mu-diagram-preview is mounted and settled, height updates normally.
    const entry1 = internal._mountedByIndex.get(1)!
    const preview = factory.createElement('DIV')
    preview.setAttribute('class', 'mu-diagram-preview')
    entry1.slot.rootEl.appendChild(preview)
    heightsByBlock.set(1, 1180)
    const settled = internal.syncMountedBlockHeights(internal._activeTab, 5)
    expect(idx.getBlockHeight(1)).toBe(1180)
    expect(settled.changed).toBe(true)

    editor.destroy()
  })

  it('does not skip height writeback for empty or whitespace-only mermaid blocks when data-diagram-renderer="active"', () => {
    const md = [
      'Block 0',
      '```mermaid',
      '```',
      '```mermaid',
      '   ',
      '```',
      'Block 6',
      ''
    ].join('\n')

    const heightsByBlock = new Map<number, number>([
      [0, 900],
      [1, 180],
      [2, 0],
      [3, 210],
      [4, 0],
      [5, 0],
      [6, 900]
    ])
    const rectFn = (el: MockEl) => {
      const idx = Number(el.getAttribute('data-block-index') ?? -1)
      let top = 0
      for (let k = 0; k < idx; k++) top += heightsByBlock.get(k) ?? 0
      const h = heightsByBlock.get(idx) ?? 0
      return { top, bottom: top + h, left: 0, width: 720, height: h }
    }
    const factory = createMockFactory(rectFn)
    const container = new MockEl('DIV', () => ({ top: 0, bottom: 1800, left: 0, width: 720, height: 1800 }))
    container.setAttribute('data-diagram-renderer', 'active')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 1800 })

    const internal = editor as unknown as {
      _activeTab: {
        scanner: {
          index: {
            getBlockHeight: (i: number) => number
            setBlockHeight: (i: number, h: number) => void
          }
        }
      }
      syncMountedBlockHeights: (tab: unknown, anchorIndex?: number) => { changed: boolean; deltaAbove: number }
    }

    const idx = internal._activeTab.scanner.index
    idx.setBlockHeight(0, 900)
    idx.setBlockHeight(1, 60)
    idx.setBlockHeight(2, 0)
    idx.setBlockHeight(3, 72)
    idx.setBlockHeight(4, 0)
    idx.setBlockHeight(5, 0)
    idx.setBlockHeight(6, 900)

    const result = internal.syncMountedBlockHeights(internal._activeTab, 6)
    expect(idx.getBlockHeight(1)).toBe(180)
    expect(idx.getBlockHeight(3)).toBe(210)
    expect(result.changed).toBe(true)

    editor.destroy()
  })

  it('uses live captureViewportAnchor() in flushPendingBlockResizes() rather than stale _lastViewportAnchorIndex', () => {
    const md = Array.from({ length: 6 }, (_, i) => `Large block ${i}`).join('\n') + '\n'
    const rectFn = (el: MockEl) => {
      const idx = Number(el.getAttribute('data-block-index') ?? -1)
      if (idx < 0) return { top: 0, bottom: 0, left: 0, width: 720, height: 0 }
      const h = idx === 1 ? 1140 : 900
      return { top: idx * 900 - 1800, bottom: idx * 900 - 1800 + h, left: 0, width: 720, height: h }
    }
    const factory = createMockFactory(rectFn)
    const container = new MockEl('DIV', () => ({ top: 0, bottom: 900, left: 0, width: 720, height: 900 }))
    container.scrollTop = 1800
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 900 })

    const internal = editor as unknown as {
      _activeTab: {
        scrollTop: number
        scanner: {
          index: {
            setBlockHeight: (i: number, h: number) => void
          }
        }
      }
      _mountedByIndex: Map<number, { slot: { rootEl: MockEl } }>
      _lastViewportAnchorIndex: number
      flushPendingBlockResizes: (tab: unknown, container: unknown) => void
      captureViewportAnchor: (tab: unknown, container: unknown) => { blockIndex: number; offsetPx: number } | null
    }

    for (let i = 0; i < 6; i++) internal._activeTab.scanner.index.setBlockHeight(i, 900)
    internal._activeTab.scrollTop = 1800
    // Stale anchor still mounted in overscan points at block 4 (below viewport!)
    internal._lastViewportAnchorIndex = 4
    expect(internal._mountedByIndex.has(4)).toBe(true)

    // Live viewport anchor is block 1 (top = -900, bottom = 240 > viewportTop=0), NOT block 4!
    // If stale block 4 were reused, block 1's +240px growth would be wrongly counted as deltaAbove!
    const anchorSpy = vi.spyOn(internal, 'captureViewportAnchor').mockReturnValue({ blockIndex: 1, offsetPx: 0 })

    internal.flushPendingBlockResizes(internal._activeTab, container)
    expect(anchorSpy).toHaveBeenCalled()
    // Block 1 IS the anchor (not above it), so scrollTop must NOT shift by +240
    expect(internal._activeTab.scrollTop).toBe(1800)

    editor.destroy()
  })

  it('applies O(1) CJK visual width discount in estimateBlockHeightForWidth()', async() => {
    const { estimateBlockHeightForWidth } = await import('../src/view/editorView')
    // 100 ASCII chars vs 100 CJK chars (300 UTF-8 bytes, 100 UTF-16 code units)
    const asciiH = estimateBlockHeightForWidth(1, 0, 100, 720, 100)
    const cjkH = estimateBlockHeightForWidth(1, 0, 300, 720, 100)
    const rawNoDiscountH = estimateBlockHeightForWidth(1, 0, 300, 720)
    expect(cjkH).toBeGreaterThan(asciiH)
    expect(cjkH).toBeLessThan(rawNoDiscountH)
  })

  it('compensates tab.scrollTop and container.scrollTop when renderViewport() measures deltaAbove !== 0', () => {
    const md = Array.from({ length: 6 }, (_, i) => `Section block ${i}`).join('\n') + '\n'
    const heightsByBlock = new Map<number, number>([
      [0, 900],
      [1, 900],
      [2, 900],
      [3, 900],
      [4, 900],
      [5, 900]
    ])
    const rectFn = (el: MockEl) => {
      const idx = Number(el.getAttribute('data-block-index') ?? -1)
      let top = 0
      for (let k = 0; k < idx; k++) top += heightsByBlock.get(k) ?? 0
      const h = heightsByBlock.get(idx) ?? 0
      return { top: top - 1800, bottom: top - 1800 + h, left: 0, width: 720, height: h }
    }
    const factory = createMockFactory(rectFn)
    const container = new MockEl('DIV', () => ({ top: 0, bottom: 900, left: 0, width: 720, height: 900 }))
    container.scrollTop = 1800
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 900 })

    const internal = editor as unknown as {
      _activeTab: {
        scrollTop: number
        scanner: {
          index: {
            setBlockHeight: (i: number, h: number) => void
          }
        }
      }
      _mountedByIndex: Map<number, { blockId: number; version: number; scanEpoch: number }>
      renderViewport: () => void
      captureViewportAnchor: (tab: unknown, container: unknown) => { blockIndex: number; offsetPx: number } | null
    }
    for (let i = 0; i < 6; i++) internal._activeTab.scanner.index.setBlockHeight(i, 900)
    internal._activeTab.scrollTop = 1800

    // Block 1 (above anchor block 2) grows by +240px; force domChanged via block 5 not yet mounted or version bump
    heightsByBlock.set(1, 1140)
    const entry0 = internal._mountedByIndex.get(0)
    if (entry0) entry0.version = -1
    vi.spyOn(internal, 'captureViewportAnchor').mockReturnValue({ blockIndex: 2, offsetPx: 0 })

    internal.renderViewport()
    expect(internal._activeTab.scrollTop).toBe(2040)
    expect(container.scrollTop).toBe(2040)

    editor.destroy()
  })
})
