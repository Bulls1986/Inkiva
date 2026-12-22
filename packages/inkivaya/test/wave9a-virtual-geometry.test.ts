import { afterEach, describe, expect, it, vi } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

interface FakeStyle {
  height: string
  flexShrink?: string
  overflowAnchor?: string
  paddingBottom?: string
  minHeight?: string
}

class FakeText implements DomTextLike {
  nodeType = 3
  parentNode: FakeElement | null = null
  constructor(public data: string) {}
  get length(): number {
    return this.data.length
  }

  get textContent(): string {
    return this.data
  }

  set textContent(v: string) {
    this.data = v
  }

  replaceData(offset: number, count: number, text: string): void {
    this.data = this.data.slice(0, offset) + text + this.data.slice(offset + count)
  }
}

class FakeElement implements DomElementLike {
  nodeType = 1
  parentNode: FakeElement | null = null
  parentElement: FakeElement | null = null
  children: FakeElement[] = []
  childNodes: Array<FakeElement | FakeText> = []
  attrs = new Map<string, string>()
  style: FakeStyle = { height: '' }
  scrollTop = 0
  clientHeight = 400
  private _listeners = new Map<string, Array<(ev: unknown) => void>>()
  private _extraHeight = 0
  private _measureWidth = () => 1200

  constructor(
    public tagName: string,
    private _getLayoutWidth?: () => number
  ) {
    if (_getLayoutWidth) this._measureWidth = _getLayoutWidth
  }

  get firstChild(): FakeElement | FakeText | null {
    return this.childNodes[0] ?? null
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('')
  }

  set textContent(v: string) {
    this.childNodes = v ? [new FakeText(v)] : []
    this.children = []
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  appendChild(child: DomElementLike | DomTextLike): void {
    const c = child as FakeElement | FakeText
    if (c.parentNode) {
      c.parentNode.removeChild(c)
    }
    c.parentNode = this
    if (c instanceof FakeElement) c.parentElement = this
    this.childNodes.push(c)
    if (c instanceof FakeElement) this.children.push(c)
  }

  insertBefore(child: DomElementLike | DomTextLike, ref: DomElementLike | DomTextLike | null): void {
    const c = child as FakeElement | FakeText
    if (c.parentNode) c.parentNode.removeChild(c)
    const idx = ref ? this.childNodes.indexOf(ref as FakeElement | FakeText) : -1
    c.parentNode = this
    if (c instanceof FakeElement) c.parentElement = this
    if (idx === -1) {
      this.childNodes.push(c)
      if (c instanceof FakeElement) this.children.push(c)
    } else {
      this.childNodes.splice(idx, 0, c)
      this.children = this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement)
    }
  }

  removeChild(child: DomElementLike | DomTextLike): void {
    const idx = this.childNodes.indexOf(child as FakeElement | FakeText)
    if (idx !== -1) {
      this.childNodes.splice(idx, 1)
      this.children = this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement)
      const c = child as FakeElement | FakeText
      c.parentNode = null
      if (c instanceof FakeElement) c.parentElement = null
    }
  }

  addEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this._listeners.get(type) ?? []
    list.push(handler)
    this._listeners.set(type, list)
  }

  removeEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.indexOf(handler)
    if (idx !== -1) list.splice(idx, 1)
  }

  dispatchEvent(ev: { type: string }): void {
    const list = this._listeners.get(ev.type) ?? []
    for (const h of [...list]) h(ev)
  }

  setExtraHeight(px: number): void {
    this._extraHeight = px
  }

  ownHeight(): number {
    if (this.attrs.get('data-inkiva-spacer')) {
      return Number.parseFloat(this.style.height) || 0
    }
    const text = this.textContent
    if (text.length === 0) return 0
    const width = Math.max(200, this._measureWidth())
    const charsPerLine = Math.max(18, Math.floor(width / 8.5))
    const lines = Math.max(1, Math.ceil(text.length / charsPerLine))
    return lines * 30 + this._extraHeight
  }

  get scrollHeight(): number {
    return this.children.reduce((acc, ch) => acc + ch.ownHeight(), 0)
  }

  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number; width: number; height: number } {
    if (!this.parentElement) {
      return { top: 0, bottom: this.clientHeight, left: 0, right: this._measureWidth(), width: this._measureWidth(), height: this.clientHeight }
    }
    if (this.parentElement.attrs.get('data-inkiva-root') === 'true') {
      const parent = this.parentElement
      let y = -parent.scrollTop
      for (const ch of parent.children) {
        const h = ch.ownHeight()
        if (ch === this) {
          return { top: y, bottom: y + h, left: 0, right: this._measureWidth(), width: this._measureWidth(), height: h }
        }
        y += h
      }
    }
    return { top: 0, bottom: this.clientHeight, left: 0, right: this._measureWidth(), width: this._measureWidth(), height: this.clientHeight }
  }
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  observed = new Set<object>()
  disconnected = false
  constructor(public callback: (entries: Array<{ target: object; contentRect: { width: number; height: number } }>) => void) {
    FakeResizeObserver.instances.push(this)
  }

  observe(target: object): void {
    this.observed.add(target)
  }

  unobserve(target: object): void {
    this.observed.delete(target)
  }

  disconnect(): void {
    this.disconnected = true
    this.observed.clear()
  }

  fire(target: object, width: number, height: number): void {
    if (this.disconnected || !this.observed.has(target)) return
    this.callback([{ target, contentRect: { width, height } }])
  }
}

function makeFactory(getWidth: () => number): DomFactoryLike {
  return {
    createElement: (tag: string) => new FakeElement(tag, getWidth),
    createTextNode: (data: string) => new FakeText(data)
  }
}

function parseSpacerPx(container: FakeElement, which: 'top' | 'bottom'): number {
  const spacer = container.children.find((ch) => ch.getAttribute('data-inkiva-spacer') === which)
  return spacer ? Number.parseFloat(spacer.style.height) || 0 : 0
}

describe('M4-Wave 9A virtual geometry & ResizeObserver reflow', () => {
  const originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver

  afterEach(() => {
    FakeResizeObserver.instances = []
    if (originalRO === undefined) {
      delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
    } else {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO
    }
    vi.useRealTimers()
  })

  it('syncs measured 0px Blank block heights into Fenwick so scrolling past blanks does not drift topSpacer', () => {
    const width = 1200
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
    const parent = new FakeElement('div', () => width)
    parent.clientHeight = 400
    const container = new FakeElement('div', () => width)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 400
    parent.appendChild(container)

    const md = Array.from({ length: 240 }, (_, i) => `paragraph ${i} short line`).join('\n\n') + '\n'
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(() => width), viewportHeight: 400, overscanBlocks: 4 })

    // Initially mounted blocks include Blank blocks between paragraphs; real DOM height of Blank is 0px.
    // Scrolling down so paragraph 0..10 are evicted should produce topSpacer matching the real DOM height
    // of those evicted blocks (~30px per paragraph, 0px per blank), NOT 12px per blank.
    const beforeScroll = container.children
      .filter((ch) => !ch.getAttribute('data-inkiva-spacer') && Number(ch.getAttribute('data-block-index')) < 12)
      .reduce((sum, ch) => sum + ch.ownHeight(), 0)

    const targetTop = Math.max(0, beforeScroll)
    container.scrollTop = targetTop
    editor.scrollTo(targetTop)

    const firstMountedIdx = Math.min(
      ...container.children
        .filter((ch) => !ch.getAttribute('data-inkiva-spacer') && ch.getAttribute('data-block-index') !== null)
        .map((ch) => Number(ch.getAttribute('data-block-index')))
    )
    const expectedTopSpacer = container.children.find(() => false) ? 0 : Math.ceil(firstMountedIdx / 2) * 30
    const actualTopSpacer = parseSpacerPx(container, 'top')
    expect(Math.abs(actualTopSpacer - expectedTopSpacer)).toBeLessThanOrEqual(4)
    editor.destroy()
  })

  it('compensates scrollTop when a mounted block above the viewport grows asynchronously via ResizeObserver', () => {
    const width = 1200
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
    vi.useFakeTimers()
    try {
      const parent = new FakeElement('div', () => width)
      parent.clientHeight = 400
      const container = new FakeElement('div', () => width)
      container.setAttribute('data-inkiva-root', 'true')
      container.clientHeight = 400
      parent.appendChild(container)

      const md = Array.from({ length: 240 }, (_, i) => `paragraph ${i} body text`).join('\n\n') + '\n'
      const editor = new InkivayaEditor()
      editor.mount(container, md, { factory: makeFactory(() => width), viewportHeight: 400, overscanBlocks: 6 })

      // Scroll so block 20 (paragraph 10) sits just above the viewport top
      container.scrollTop = 340
      editor.scrollTo(340)

      const targetEl = container.children.find((ch) => ch.textContent.startsWith('paragraph 10 '))
      expect(targetEl).toBeTruthy()
      const anchorEl = container.children.find((ch) => {
        if (ch.getAttribute('data-inkiva-spacer')) return false
        const r = ch.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= 400 && ch.textContent.length > 0
      })
      expect(anchorEl).toBeTruthy()
      if (!targetEl || !anchorEl) throw new Error('Expected mounted target and anchor elements')
      const anchorTopBefore = anchorEl.getBoundingClientRect().top

      // Grow target asynchronously by +320px and fire the ResizeObserver observing it
      targetEl.setExtraHeight(320)
      const blockRO = FakeResizeObserver.instances.find((ro) => ro.observed.has(targetEl))
      expect(blockRO).toBeTruthy()
      if (!blockRO) throw new Error('Expected block ResizeObserver')
      blockRO.fire(targetEl, width, targetEl.ownHeight())

      // Wait for the 120ms scroll-idle debounce gate to flush atomically
      vi.advanceTimersByTime(120)

      const anchorTopAfter = anchorEl.getBoundingClientRect().top
      expect(Math.abs(anchorTopAfter - anchorTopBefore)).toBeLessThanOrEqual(4)
      editor.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-estimates unmounted wrapping blocks on width reflow, preserves anchor, and ignores late scrollTop=0 until user wheel', () => {
    vi.useFakeTimers()
    let width = 1200
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
    const parent = new FakeElement('div', () => width)
    parent.clientHeight = 400
    const container = new FakeElement('div', () => width)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 400
    parent.appendChild(container)

    const md = Array.from({ length: 240 }, (_, i) => `paragraph ${i} ${'wrapping-content '.repeat(36)}`).join('\n\n') + '\n'
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(() => width), viewportHeight: 400, overscanBlocks: 4 })

    const containerRO = FakeResizeObserver.instances.find((ro) => ro.observed.has(container))
    expect(containerRO).toBeTruthy()
    if (!containerRO) throw new Error('Expected container ResizeObserver')
    containerRO.fire(container, 1200, 400)
    const wideHeight = container.scrollHeight

    // Move to ~55% of document
    const midScroll = Math.round(wideHeight * 0.55)
    container.scrollTop = midScroll
    editor.scrollTo(midScroll)
    const anchorBefore = container.children
      .filter((ch) => !ch.getAttribute('data-inkiva-spacer') && ch.textContent.startsWith('paragraph '))
      .sort((a, b) => Math.abs(a.getBoundingClientRect().top) - Math.abs(b.getBoundingClientRect().top))[0]
    expect(anchorBefore).toBeTruthy()
    if (!anchorBefore) throw new Error('Expected anchorBefore')
    const anchorIndexBefore = Number(anchorBefore.getAttribute('data-block-index'))

    // Narrow container width (1200 -> 600)
    width = 600
    containerRO.fire(container, 600, 400)
    const narrowHeight = container.scrollHeight
    expect(narrowHeight / wideHeight).toBeGreaterThan(1.35)

    // Late programmatic scrollTop=0 within settle window must be ignored
    vi.advanceTimersByTime(220)
    container.scrollTop = 0
    editor.scrollTo(0)

    const anchorAfter = container.children
      .filter((ch) => !ch.getAttribute('data-inkiva-spacer') && ch.textContent.startsWith('paragraph '))
      .sort((a, b) => Math.abs(a.getBoundingClientRect().top) - Math.abs(b.getBoundingClientRect().top))[0]
    expect(anchorAfter).toBeTruthy()
    if (!anchorAfter) throw new Error('Expected anchorAfter')
    expect(Math.abs(Number(anchorAfter.getAttribute('data-block-index')) - anchorIndexBefore)).toBeLessThanOrEqual(4)

    // Real wheel event immediately yields anchor guard
    container.dispatchEvent({ type: 'wheel' })
    container.scrollTop = 0
    editor.scrollTo(0)
    expect(container.scrollTop).toBe(0)

    editor.destroy()
    expect(FakeResizeObserver.instances.every((ro) => ro.disconnected)).toBe(true)
  })

  it('clears stale inline styles when evicted slots are reused from the pool', () => {
    const width = 1200
    const parent = new FakeElement('div', () => width)
    parent.clientHeight = 400
    const container = new FakeElement('div', () => width)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 400
    parent.appendChild(container)

    const md = Array.from({ length: 120 }, (_, i) => `paragraph ${i} body`).join('\n\n') + '\n'
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(() => width), viewportHeight: 400, overscanBlocks: 2 })

    const firstP = container.children.find((ch) => ch.textContent.startsWith('paragraph 0 '))
    expect(firstP).toBeTruthy()
    if (!firstP) throw new Error('Expected paragraph 0')
    firstP.setAttribute('style', 'padding-bottom: 320px;')

    container.scrollTop = 2400
    editor.scrollTo(2400)

    expect(firstP.getAttribute('style')).toBeNull()
    editor.destroy()
  })

  it('ignores content-height-only minHeight growth beyond parentElement.clientHeight', () => {
    const width = 1200
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
    const parent = new FakeElement('div', () => width)
    parent.clientHeight = 400
    const container = new FakeElement('div', () => width)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 400
    parent.appendChild(container)

    const md = Array.from({ length: 240 }, (_, i) => `paragraph ${i} line`).join('\n\n') + '\n'
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(() => width), viewportHeight: 400, overscanBlocks: 4 })

    const endBefore = container.getAttribute('data-virtual-window-end')
    container.clientHeight = 424 // simulates root.style.minHeight += 24px
    editor.setViewportHeight(424)
    const endAfter = container.getAttribute('data-virtual-window-end')
    expect(endAfter).toBe(endBefore)
    editor.destroy()
  })

  it('keeps Fenwick estimates and outline lookups intact and skips internal ResizeObservers when getBoundingClientRect returns all zeros (jsdom)', () => {
    const createZeroRectEl = (tag: string): FakeElement => {
      const el = new FakeElement(tag, () => 0)
      el.clientHeight = 0
      el.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
      return el
    }
    const zeroFactory: DomFactoryLike = {
      createElement: (tag: string) => createZeroRectEl(tag),
      createTextNode: (data: string) => new FakeText(data)
    }
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver

    const container = createZeroRectEl('div')
    container.setAttribute('data-inkiva-root', 'true')
    const md = Array.from({ length: 40 }, (_, i) => `# Heading ${i}\n\nParagraph ${i} body text.`).join('\n\n')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: zeroFactory, viewportHeight: 600, overscanBlocks: 4 })

    const outline = editor.getOutlineSnapshot()
    expect(outline.length).toBe(40)
    expect(editor.getActiveHeadingAtY(0)?.blockIndex).toBe(outline[0].blockIndex)
    const h5Offset = editor.surface.getBlockOffset(outline[5].blockIndex) ?? 0
    expect(h5Offset).toBeGreaterThan(0)
    expect(editor.getActiveHeadingAtY(h5Offset)?.slug).toBe(outline[5].slug)
    expect(FakeResizeObserver.instances.length).toBe(0)

    editor.destroy()
  })

  it('defers synchronous block-height reads during cold-tab attachTab and skips unchanged initial ResizeObserver notifications', () => {
    const width = 1200
    const g = globalThis as {
      ResizeObserver?: unknown
      requestAnimationFrame?: (cb: () => void) => number
      cancelAnimationFrame?: (id: number) => void
    }
    const savedRaf = g.requestAnimationFrame
    const savedCancelRaf = g.cancelAnimationFrame
    const rafQueue: Array<() => void> = []
    g.ResizeObserver = FakeResizeObserver
    g.requestAnimationFrame = (cb: () => void) => {
      rafQueue.push(cb)
      return rafQueue.length
    }
    g.cancelAnimationFrame = () => {}

    try {
      let gbcrCalls = 0
      const countingFactory: DomFactoryLike = {
        createElement: (tag: string) => {
          const el = new FakeElement(tag, () => width)
          const orig = el.getBoundingClientRect.bind(el)
          el.getBoundingClientRect = () => {
            gbcrCalls += 1
            return orig()
          }
          return el
        },
        createTextNode: (data: string) => new FakeText(data)
      }
      const container = new FakeElement('div', () => width)
      container.setAttribute('data-inkiva-root', 'true')
      container.clientHeight = 400
      const mdA = Array.from({ length: 80 }, (_, i) => `Tab A paragraph ${i} body text`).join('\n\n') + '\n'
      const mdB = Array.from({ length: 80 }, (_, i) => `Tab B paragraph ${i} body text`).join('\n\n') + '\n'

      const editor = new InkivayaEditor()
      editor.mount(container, mdA, { factory: countingFactory, viewportHeight: 400, overscanBlocks: 4 })
      const coldA = editor.detachTab('tab-a')
      editor.attachTab('tab-b', mdB)
      const coldB = editor.detachTab('tab-b')
      rafQueue.length = 0

      // Cold-tab switch back to tab-a must defer block height reads to the rAF flush.
      gbcrCalls = 0
      editor.attachTab('tab-a', coldA)
      expect(gbcrCalls).toBe(0)

      // Flush deferred rAF; initial ResizeObserver delivery with identical borderBoxSize must not re-read layout.
      const pending = rafQueue.splice(0)
      for (const cb of pending) cb()
      const afterFlushCalls = gbcrCalls
      expect(afterFlushCalls).toBeGreaterThan(0)

      const firstEl = container.children.find((ch) => ch.getAttribute('data-inkiva-spacer') === null)
      const blockRO = FakeResizeObserver.instances.find((ro) =>
        firstEl ? ro.observed.has(firstEl) : ro.observed.size > 0
      )
      expect(blockRO).toBeTruthy()
      if (firstEl && blockRO) {
        const rect = firstEl.getBoundingClientRect()
        gbcrCalls = 0
        blockRO.callback([
          {
            target: firstEl,
            contentRect: { width: rect.width, height: rect.height },
            borderBoxSize: [{ inlineSize: rect.width, blockSize: rect.height }]
          } as { target: object; contentRect: { width: number; height: number } }
        ])
        expect(gbcrCalls).toBe(0)
      }

      coldB.dispose()
      editor.destroy()
    } finally {
      if (savedRaf === undefined) delete g.requestAnimationFrame
      else g.requestAnimationFrame = savedRaf
      if (savedCancelRaf === undefined) delete g.cancelAnimationFrame
      else g.cancelAnimationFrame = savedCancelRaf
    }
  })

  it('backfills newly exposed trailing blocks when mounted blocks shrink below viewportHeight', () => {
    const g = globalThis as {
      requestAnimationFrame?: (cb: () => void) => unknown
      cancelAnimationFrame?: (id: unknown) => void
    }
    const savedRaf = g.requestAnimationFrame
    const savedCancelRaf = g.cancelAnimationFrame
    const rafQueue: Array<() => void> = []
    g.requestAnimationFrame = (cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    }
    g.cancelAnimationFrame = () => {}

    try {
      const container = new FakeElement('div', () => 800)
      container.setAttribute('data-inkiva-root', 'true')
      container.clientHeight = 400

      // Each image line initially estimates tall (~44px), pushing the trailing mermaid
      // block outside the initial mount window with overscanBlocks: 0.
      // Actual layout height is tiny (8px), exposing the trailing mermaid block inside
      // the 400px viewport even though scrollTop stays at 0.
      const shrinkFactory: DomFactoryLike = {
        createElement(tag) {
          const el = new FakeElement(tag, () => 800)
          el.getBoundingClientRect = () => {
            const idxAttr = el.getAttribute('data-block-index')
            const idxNum = idxAttr ? Number.parseInt(idxAttr, 10) : 0
            const h = el.getAttribute('data-inkiva-spacer') ? Number.parseFloat(el.style.height || '0') : 8
            return {
              x: 0,
              y: idxNum * 8,
              top: idxNum * 8,
              left: 0,
              right: 800,
              bottom: idxNum * 8 + h,
              width: 800,
              height: h
            }
          }
          return el
        },
        createTextNode(data) {
          return new FakeText(data)
        }
      }

      const md = [
        '# Fixture',
        '',
        ...Array.from({ length: 12 }, (_, i) => `![img${i}](./img${i}.png)`),
        '',
        '```mermaid',
        'graph TD;',
        '  Start-->Finish;',
        '```'
      ].join('\n\n')

      const editor = new InkivayaEditor()
      editor.mount(container, md, { factory: shrinkFactory, viewportHeight: 400, overscanBlocks: 0 })

      // Flush deferred rAF geometry pass (or ResizeObserver flush)
      const pending = rafQueue.splice(0)
      for (const cb of pending) cb()

      const hasMermaid = container.children.some(
        (el) => el.getAttribute('data-code-lang') === 'mermaid'
      )
      expect(hasMermaid).toBe(true)

      editor.destroy()
    } finally {
      if (savedRaf === undefined) delete g.requestAnimationFrame
      else g.requestAnimationFrame = savedRaf
      if (savedCancelRaf === undefined) delete g.cancelAnimationFrame
      else g.cancelAnimationFrame = savedCancelRaf
    }
  })

  it('counts full multi-line MathBlock group span in resolveMountedEndIndex so needsViewportBackfill does not misfire', () => {
    const container = new FakeElement('div', () => 800)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 200

    const md = [
      'Intro',
      '',
      '$$',
      'a = 1',
      'b = 2',
      'c = 3',
      '$$'
    ].join('\n')

    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(() => 800), viewportHeight: 200, overscanBlocks: 0 })

    const internal = editor as unknown as {
      _activeTab: { scanner: { index: { count: number; findBlockAtY: (y: number) => number; getBlockOffsetY: (i: number) => number } } }
      resolveMountedEndIndex: (tab: unknown, blockIndex: number) => number
      needsViewportBackfill: (tab: unknown) => boolean
    }
    const tab = internal._activeTab
    const idx = tab.scanner.index
    const mathStart = 2
    const mathEnd = idx.count - 1
    expect(mathEnd).toBeGreaterThan(mathStart)

    expect(internal.resolveMountedEndIndex(tab, mathStart)).toBe(mathEnd)

    // Simulate viewBottomY landing inside the tail lines of the multi-line MathBlock group
    const origFind = idx.findBlockAtY.bind(idx)
    idx.findBlockAtY = (y: number) => (y > 0 ? mathEnd : origFind(y))
    expect(internal.needsViewportBackfill(tab)).toBe(false)

    editor.destroy()
  })

  it('still runs outer renderViewport tail sync when backfillViewport performs no DOM changes', () => {
    const container = new FakeElement('div', () => 800)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 200

    const measureFactory: DomFactoryLike = {
      createElement(tag) {
        const el = new FakeElement(tag, () => 800)
        el.getBoundingClientRect = () => {
          const idxAttr = el.getAttribute('data-block-index')
          const idxNum = idxAttr ? Number.parseInt(idxAttr, 10) : 0
          const h = el.getAttribute('data-inkiva-spacer') ? Number.parseFloat(el.style.height || '0') : 24
          return {
            x: 0,
            y: idxNum * 24,
            top: idxNum * 24,
            left: 0,
            right: 800,
            bottom: idxNum * 24 + h,
            width: 800,
            height: h
          }
        }
        return el
      },
      createTextNode(data) {
        return new FakeText(data)
      }
    }

    const md = Array.from({ length: 12 }, (_, i) => `Line ${i}`).join('\n')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: measureFactory, viewportHeight: 100, overscanBlocks: 0 })

    const internal = editor as unknown as {
      _activeTab: {
        blockVersions: Map<number, number>
        scanner: { index: { getBlock: (i: number) => { id: number } } }
      }
      syncMountedBlockHeights: () => { changed: boolean; deltaAbove: number; anchorIndex: number }
      needsViewportBackfill: () => boolean
      syncObservedBlockElements: () => void
      updateVirtualWindowAttr: (first?: number, last?: number) => void
      renderViewport: () => void
    }
    const observedSpy = vi.spyOn(internal, 'syncObservedBlockElements')
    const winAttrSpy = vi.spyOn(internal, 'updateVirtualWindowAttr')
    // Force outer renderViewport down the measured.changed + needsViewportBackfill path
    // while the inner backfill renderViewport produces zero DOM changes.
    let backfillCheckCount = 0
    vi.spyOn(internal, 'syncMountedBlockHeights').mockReturnValueOnce({
      changed: true,
      deltaAbove: 0,
      anchorIndex: 0
    })
    vi.spyOn(internal, 'needsViewportBackfill').mockImplementation(() => {
      backfillCheckCount += 1
      return backfillCheckCount === 1
    })

    // Bump block 0 version so outer renderViewport enters domChanged === true
    const block0Id = internal._activeTab.scanner.index.getBlock(0).id
    internal._activeTab.blockVersions.set(block0Id, (internal._activeTab.blockVersions.get(block0Id) ?? 0) + 1)
    internal.renderViewport()

    expect(backfillCheckCount).toBeGreaterThanOrEqual(1)
    expect(observedSpy).toHaveBeenCalled()
    expect(winAttrSpy).toHaveBeenCalled()

    editor.destroy()
  })

  it('backfills only up to visible viewBottomY without mounting offscreen overscan blocks', () => {
    const g = globalThis as {
      requestAnimationFrame?: (cb: () => void) => unknown
      cancelAnimationFrame?: (id: unknown) => void
    }
    const savedRaf = g.requestAnimationFrame
    const savedCancelRaf = g.cancelAnimationFrame
    const rafQueue: Array<() => void> = []
    g.requestAnimationFrame = (cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    }
    g.cancelAnimationFrame = () => {}

    try {
      const container = new FakeElement('div', () => 800)
      container.setAttribute('data-inkiva-root', 'true')
      container.clientHeight = 400

      // Each block initially estimates ~26px, while actual measured height shrinks to 20px.
      // After measuring blocks 0..19 (max Y = 400), block 20 is at y=400 (exposed boundary),
      // while blocks 21..24 are strictly offscreen below viewBottomY=400 (inside overscan=4).
      const shrinkFactory: DomFactoryLike = {
        createElement(tag) {
          const el = new FakeElement(tag, () => 800)
          el.getBoundingClientRect = () => {
            const idxAttr = el.getAttribute('data-block-index')
            const idxNum = idxAttr ? Number.parseInt(idxAttr, 10) : 0
            const h = el.getAttribute('data-inkiva-spacer') ? Number.parseFloat(el.style.height || '0') : 16
            return {
              x: 0,
              y: idxNum * 16,
              top: idxNum * 16,
              left: 0,
              right: 800,
              bottom: idxNum * 16 + h,
              width: 800,
              height: h
            }
          }
          return el
        },
        createTextNode(data) {
          return new FakeText(data)
        }
      }

      const md = Array.from({ length: 40 }, (_, i) =>
        i === 28 ? `![Offscreen ${i}](./fixture-image.png)` : `Paragraph ${i}`
      ).join('\n')

      const editor = new InkivayaEditor()
      editor.mount(container, md, { factory: shrinkFactory, viewportHeight: 400, overscanBlocks: 4 })

      const mountedBefore = container.children
        .map((el) => el.getAttribute('data-block-index'))
        .filter((v): v is string => v !== null)
        .map((v) => Number.parseInt(v, 10))
      const maxBefore = Math.max(...mountedBefore)

      const pending = rafQueue.splice(0)
      for (const cb of pending) cb()

      const mountedAfter = container.children
        .map((el) => el.getAttribute('data-block-index'))
        .filter((v): v is string => v !== null)
        .map((v) => Number.parseInt(v, 10))
      const maxAfter = Math.max(...mountedAfter)

      // Backfill must mount the newly exposed in-viewport block(s) beyond maxBefore...
      expect(maxAfter).toBeGreaterThan(maxBefore)
      // ...but must NOT mount extra overscan blocks beyond the visible viewBottomY.
      const internal = editor as unknown as {
        _activeTab: { scanner: { index: { findBlockAtY: (y: number) => number } } }
      }
      const visibleLast = internal._activeTab.scanner.index.findBlockAtY(400)
      expect(maxAfter).toBeLessThanOrEqual(visibleLast)
      expect(mountedAfter).not.toContain(28)

      editor.destroy()
    } finally {
      if (savedRaf === undefined) delete g.requestAnimationFrame
      else g.requestAnimationFrame = savedRaf
      if (savedCancelRaf === undefined) delete g.cancelAnimationFrame
      else g.cancelAnimationFrame = savedCancelRaf
    }
  })

  it('bounds backfill by actual DOM trailing gap so skipped pending diagrams never mount offscreen images', () => {
    const g = globalThis as {
      requestAnimationFrame?: (cb: () => void) => unknown
      cancelAnimationFrame?: (id: unknown) => void
    }
    const savedRaf = g.requestAnimationFrame
    const savedCancelRaf = g.cancelAnimationFrame
    const rafQueue: Array<() => void> = []
    g.requestAnimationFrame = (cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    }
    g.cancelAnimationFrame = () => {}

    try {
      // Simulate real Electron geometry of diagram-image.md:
      // container viewport is bottom=774 (height=698, top=76).
      // Initial mounted blocks 0..19 contain two pending diagrams (8 and 19) whose
      // actual heights are 130px each, leaving only a 60px gap below block 19 (bottom=714).
      // Because BlockIndex underestimates the pending diagrams, idx.findBlockAtY(viewBottomY)
      // overshoots all the way past the offscreen image at block 28 (real top=840).
      const realTops = new Map<number, { top: number; height: number }>([
        [0, { top: 143, height: 47 }],
        [2, { top: 217, height: 35 }],
        [4, { top: 272, height: 31 }],
        [6, { top: 323, height: 3 }],
        [8, { top: 346, height: 109 }],
        [13, { top: 476, height: 35 }],
        [15, { top: 531, height: 31 }],
        [17, { top: 582, height: 3 }],
        [19, { top: 605, height: 109 }],
        [24, { top: 734, height: 35 }],
        [26, { top: 790, height: 31 }],
        [28, { top: 840, height: 3 }]
      ])

      const container = new FakeElement('div', () => 800)
      container.setAttribute('data-inkiva-root', 'true')
      container.clientHeight = 698
      container.getBoundingClientRect = () => ({
        x: 0,
        y: 76,
        top: 76,
        left: 0,
        right: 800,
        bottom: 774,
        width: 800,
        height: 698
      })

      const realFactory: DomFactoryLike = {
        createElement(tag) {
          const el = new FakeElement(tag, () => 800)
          el.getBoundingClientRect = () => {
            if (el.getAttribute('data-inkiva-spacer')) {
              const h = Number.parseFloat(el.style.height || '0')
              return { x: 0, y: 0, top: 0, left: 0, right: 800, bottom: h, width: 800, height: h }
            }
            const idxAttr = el.getAttribute('data-block-index')
            const idxNum = idxAttr ? Number.parseInt(idxAttr, 10) : -1
            const geom = realTops.get(idxNum)
            if (geom) {
              return {
                x: 0,
                y: geom.top,
                top: geom.top,
                left: 0,
                right: 800,
                bottom: geom.top + geom.height,
                width: 800,
                height: geom.height
              }
            }
            const blankSet = new Set([1, 3, 5, 7, 12, 14, 16, 18, 23, 25, 27, 29, 34, 36, 38])
            if (blankSet.has(idxNum)) {
              return { x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 0, width: 800, height: 0 }
            }
            return { x: 0, y: 860, top: 860, left: 0, right: 800, bottom: 890, width: 800, height: 30 }
          }
          return el
        },
        createTextNode(data) {
          return new FakeText(data)
        }
      }

      const fence = '```'
      const sections = Array.from({ length: 6 }, (_, i) => [
        `## Diagram ${i}`,
        '',
        'This section keeps the image below the initial viewport.',
        '',
        `![Image ${i}](fixture-image.png)`,
        '',
        `${fence}mermaid`,
        'flowchart LR',
        `  Start${i} --> End${i}`,
        fence,
        ''
      ].join('\n')).join('\n')
      const md = '# Fast diagram and image gate\n\n' + sections

      const editor = new InkivayaEditor()
      editor.mount(container, md, { factory: realFactory, viewportHeight: 698, overscanBlocks: 0 })

      // Keep only initial blocks 0..19 (matching Electron cold-open before backfill)
      // and mark mermaid blocks 8 and 19 as pending so syncMountedBlockHeights skips their writes.
      const internal = editor as unknown as {
        _activeTab: { scanner: { index: { count: number; getBlockKind: (i: number) => number; getBlockOffsetY: (i: number) => number; setBlockHeight: (i: number, h: number) => void } } }
        _mountedByIndex: Map<number, { groupEl?: FakeElement; slot: { rootEl: FakeElement } }>
        syncMountedBlockHeights: (tab: unknown) => { changed: boolean; deltaAbove: number; anchorIndex: number }
        needsViewportBackfill: (tab: unknown) => boolean
        backfillViewport: () => boolean
      }
      const idxTree = internal._activeTab.scanner.index
      for (const [idx, entry] of [...internal._mountedByIndex.entries()]) {
        if (idx > 19) {
          const el = entry.groupEl ?? entry.slot.rootEl
          container.removeChild(el)
          internal._mountedByIndex.delete(idx)
        }
      }
      // Reset trailing blocks to unmeasured initial estimates (H2=38, P=26, Code=22, Blank=0)
      for (let i = 20; i < idxTree.count; i++) {
        const k = idxTree.getBlockKind(i)
        idxTree.setBlockHeight(i, k === 0 ? 0 : k === 1 ? 38 : k === 3 ? 22 : 26)
      }
      for (const el of container.children) {
        const idx = el.getAttribute('data-block-index')
        if (idx === '8' || idx === '19') {
          el.setAttribute('data-diagram-pending', 'true')
        }
      }

      const measured = internal.syncMountedBlockHeights(internal._activeTab)
      expect(measured.changed).toBe(true)
      expect(internal.needsViewportBackfill(internal._activeTab)).toBe(true)
      internal.backfillViewport()

      const mountedAfter = container.children
        .map((el) => el.getAttribute('data-block-index'))
        .filter((v): v is string => v !== null)
        .map((v) => Number.parseInt(v, 10))

      // Block 24 (top 734..769) fills the 60px gap, block 28 (top 840 > 774) MUST NOT be mounted.
      expect(mountedAfter).toContain(24)
      expect(mountedAfter).not.toContain(28)

      editor.destroy()
    } finally {
      if (savedRaf === undefined) delete g.requestAnimationFrame
      else g.requestAnimationFrame = savedRaf
      if (savedCancelRaf === undefined) delete g.cancelAnimationFrame
      else g.cancelAnimationFrame = savedCancelRaf
    }
  })

  it('uses resolveMountedEndIndex + 1 for bottomSpacerPx in refreshVirtualSpacersFromIndex so trailing multi-line fenced blocks are not double-counted', () => {
    const width = 900
    const parent = new FakeElement('div', () => width)
    parent.clientHeight = 300
    const container = new FakeElement('div', () => width)
    container.setAttribute('data-inkiva-root', 'true')
    container.clientHeight = 300
    parent.appendChild(container)

    const fence = '```'
    const md = [
      `${fence}mermaid`,
      'flowchart TD',
      '  A --> B',
      '  B --> C',
      '  C --> D',
      '  D --> E',
      fence,
      '',
      'Trailing paragraph after diagram'
    ].join('\n')

    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(() => width), viewportHeight: 300, overscanBlocks: 0 })

    const internal = editor as unknown as {
      _activeTab: { scanner: { index: { count: number; totalHeight: number; getBlockOffsetY: (i: number) => number; setBlockHeight: (i: number, h: number) => void } } }
      _mountedByIndex: Map<number, { groupEl?: FakeElement; slot: { rootEl: FakeElement } }>
      resolveMountedEndIndex: (tab: unknown, blockIndex: number) => number
      refreshVirtualSpacersFromIndex: (tab: unknown) => void
    }

    const idxTree = internal._activeTab.scanner.index
    // Keep only the opening block 0 mounted (representing a multi-line fenced code block covering 0..6)
    for (const [idx, entry] of [...internal._mountedByIndex.entries()]) {
      if (idx > 0) {
        container.removeChild(entry.groupEl ?? entry.slot.rootEl)
        internal._mountedByIndex.delete(idx)
      }
    }
    const endIdx = internal.resolveMountedEndIndex(internal._activeTab, 0)
    expect(endIdx).toBeGreaterThan(0)
    // Assign distinct heights so double-counting lines 1..endIdx produces a clear discrepancy
    for (let i = 1; i < idxTree.count; i++) {
      idxTree.setBlockHeight(i, 40)
    }

    internal.refreshVirtualSpacersFromIndex(internal._activeTab)
    const bottomSpacer = container.children.find(
      (el) => el.getAttribute('data-inkiva-spacer') === 'bottom'
    )
    const expectedBottom = Math.max(
      0,
      idxTree.totalHeight - idxTree.getBlockOffsetY(endIdx + 1)
    )
    const actualBottom = Number.parseFloat(bottomSpacer?.style.height ?? '-1')
    expect(actualBottom).toBeCloseTo(expectedBottom, 1)

    editor.destroy()
  })
})
