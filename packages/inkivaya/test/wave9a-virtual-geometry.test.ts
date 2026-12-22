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
})
