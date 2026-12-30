import { afterEach, describe, expect, it } from 'vitest'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'

interface MockEl extends DomElementLike {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  style: Record<string, string>
  getBoundingClientRect: () => { top: number; bottom: number; left: number; right: number; width: number; height: number }
}

function createDomEnv(): {
  factory: DomFactoryLike
  createContainer: () => MockEl
} {
  const makeText = (initial: string): DomTextLike => {
    const node: DomTextLike = {
      data: initial,
      get length() {
        return node.data.length
      },
      replaceData(offset: number, count: number, data: string) {
        node.data = node.data.slice(0, offset) + data + node.data.slice(offset + count)
      }
    }
    return node
  }

  const makeEl = (tag: string): MockEl => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const el: MockEl = {
      tagName: tag.toUpperCase(),
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 500,
      style: {},
      get firstChild() {
        return children[0] ?? null
      },
      childNodes: children,
      get textContent() {
        return children.map((c) => ('replaceData' in c ? c.data : (c.textContent ?? ''))).join('')
      },
      set textContent(val: string | null) {
        children.length = 0
        if (val) children.push(makeText(val))
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value)
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
        children.push(child)
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(node: T, ref: DomTextLike | DomElementLike | null): T {
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx >= 0) children.splice(idx, 1)
        return child
      },
      getBoundingClientRect() {
        return { top: 0, bottom: 500, left: 0, right: 800, width: 800, height: 500 }
      }
    }
    return el
  }

  return {
    factory: { createElement: makeEl, createTextNode: makeText },
    createContainer: () => makeEl('div')
  }
}

describe('Wave 13A: typewriter container paddingTop virtualization offset', () => {
  const g = globalThis as Record<string, unknown>
  const savedGetComputedStyle = g.getComputedStyle
  const savedDocument = g.document
  const savedGetSelection = g.getSelection
  const savedElement = g.Element
  const savedResizeObserver = g.ResizeObserver

  afterEach(() => {
    if (savedGetComputedStyle === undefined) delete g.getComputedStyle
    else g.getComputedStyle = savedGetComputedStyle
    if (savedDocument === undefined) delete g.document
    else g.document = savedDocument
    if (savedGetSelection === undefined) delete g.getSelection
    else g.getSelection = savedGetSelection
    if (savedElement === undefined) delete g.Element
    else g.Element = savedElement
    if (savedResizeObserver === undefined) delete g.ResizeObserver
    else g.ResizeObserver = savedResizeObserver
  })

  it('subtracts computed paddingTop when computing the visible block window so blocks just above viewport stay mounted', () => {
    const { factory, createContainer } = createDomEnv()
    const container = createContainer()
    const paddingTop = 240
    g.getComputedStyle = (el: unknown) =>
      el === container ? { paddingTop: `${paddingTop}px` } : { paddingTop: '0px' }

    const lines: string[] = []
    for (let i = 0; i < 60; i++) {
      lines.push(`Paragraph line ${i}`)
    }
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 500,
      overscanBlocks: 2
    })

    // Scroll so block 40 (y = offset40) sits right near viewport top accounting for paddingTop.
    const targetIdx = 40
    const offsetY = editor.surface.getBlockOffset(targetIdx) ?? 0
    expect(offsetY).toBeGreaterThan(0)
    const scrollTopWithPadding = offsetY + paddingTop
    container.scrollTop = scrollTopWithPadding
    editor.scrollTo(scrollTopWithPadding)

    const mountedIndices = container.childNodes
      .filter((n): n is DomElementLike => !('replaceData' in n))
      .map((n) => n.getAttribute('data-block-index'))
      .filter((v): v is string => v !== null)
      .map((v) => Number(v))

    // Without subtracting paddingTop, first block shifts ~240px too far down and evicts targetIdx.
    expect(mountedIndices).toContain(targetIdx)

    editor.destroy()
  })

  it('accounts for computed paddingTop in revealBlock scrollTop calculation', () => {
    const { factory, createContainer } = createDomEnv()
    const container = createContainer()
    const paddingTop = 240
    g.getComputedStyle = (el: unknown) =>
      el === container ? { paddingTop: `${paddingTop}px` } : { paddingTop: '0px' }

    const lines = Array.from({ length: 60 }, (_, i) => `Paragraph line ${i}`)
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 500,
      overscanBlocks: 2
    })

    const targetIdx = 40
    const offsetY = editor.surface.getBlockOffset(targetIdx) ?? 0
    expect(editor.surface.revealBlock(targetIdx, { viewportOffset: 100 })).toBe(true)
    expect(editor.scrollTop).toBe(Math.max(0, paddingTop + offsetY - 100))

    editor.destroy()
  })

  it('restores DOM selection when the selected block is evicted and re-mounted while container is focused', () => {
    const { factory, createContainer } = createDomEnv()
    const container = createContainer()
    let currentFocusNode: unknown = null
    const mockSel = {
      get focusNode() {
        return currentFocusNode
      },
      removeAllRanges() {
        currentFocusNode = null
      },
      addRange(r: { startNode: unknown }) {
        currentFocusNode = r.startNode
      }
    }
    g.document = {
      activeElement: container,
      createRange: () => {
        let startNode: unknown = null
        return {
          setStart(n: unknown) {
            startNode = n
          },
          setEnd() {},
          collapse() {},
          get startNode() {
            return startNode
          }
        }
      },
      getSelection: () => mockSel
    }
    g.getSelection = () => mockSel

    const lines = Array.from({ length: 80 }, (_, i) => `Paragraph line ${i}`)
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 300,
      overscanBlocks: 2
    })

    // Select block 10 (mounted initially)
    editor.setSelection({
      anchor: { blockIndex: 10, utf16Offset: 2 },
      focus: { blockIndex: 10, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(currentFocusNode).not.toBeNull()

    // Scroll far away so block 10 is evicted and simulate Chromium detaching focusNode
    container.scrollTop = 5000
    editor.scrollTo(5000)
    currentFocusNode = null

    // Scroll back so block 10 is re-mounted into the viewport
    const offset10 = editor.surface.getBlockOffset(10) ?? 0
    container.scrollTop = offset10
    editor.scrollTo(offset10)

    expect(currentFocusNode).not.toBeNull()

    editor.destroy()
  })

  it('returns 0 paddingTop safely when container is not a DOM Element or getComputedStyle throws TypeError', () => {
    const { factory, createContainer } = createDomEnv()
    const container = createContainer()
    g.getComputedStyle = () => {
      throw new TypeError("The provided value is not of type 'Element'.")
    }

    const lines = Array.from({ length: 40 }, (_, i) => `Paragraph line ${i}`)
    const editor = new InkivayaEditor()
    expect(() => {
      editor.mount(container, lines.join('\n\n'), {
        factory,
        viewportHeight: 500,
        overscanBlocks: 2
      })
    }).not.toThrow()

    const targetIdx = 20
    const offsetY = editor.surface.getBlockOffset(targetIdx) ?? 0
    expect(editor.surface.revealBlock(targetIdx, { viewportOffset: 100 })).toBe(true)
    expect(editor.scrollTop).toBe(Math.max(0, offsetY - 100))

    editor.destroy()

    // Also guard non-Element containers before calling getComputedStyle when Element is defined.
    class FakeElement {}
    let computedStyleCalls = 0
    g.Element = FakeElement
    g.getComputedStyle = () => {
      computedStyleCalls += 1
      return { paddingTop: '240px' }
    }
    const editor2 = new InkivayaEditor()
    editor2.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 500,
      overscanBlocks: 2
    })
    expect(editor2.surface.revealBlock(targetIdx, { viewportOffset: 100 })).toBe(true)
    expect(editor2.scrollTop).toBe(Math.max(0, offsetY - 100))
    expect(computedStyleCalls).toBe(0)

    editor2.destroy()
  })

  it('caches container paddingTop across renderViewport calls and invalidates on container ResizeObserver', () => {
    const { factory, createContainer } = createDomEnv()
    const container = createContainer()
    let paddingTop = 240
    let computedStyleCalls = 0
    g.getComputedStyle = (el: unknown) => {
      if (el === container) computedStyleCalls += 1
      return el === container ? { paddingTop: `${paddingTop}px` } : { paddingTop: '0px' }
    }

    const observerCallbacks: Array<(entries: Array<{ contentRect?: { width?: number; height?: number } }>) => void> = []
    class MockResizeObserver {
      private _cb: (entries: Array<{ contentRect?: { width?: number; height?: number } }>) => void

      constructor(cb: (entries: Array<{ contentRect?: { width?: number; height?: number } }>) => void) {
        this._cb = cb
        observerCallbacks.push(cb)
      }

      observe() {}
      unobserve() {}
      disconnect() {}
    }
    g.ResizeObserver = MockResizeObserver

    const lines = Array.from({ length: 60 }, (_, i) => `Paragraph line ${i}`)
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 500,
      overscanBlocks: 2
    })

    const callsAfterMount = computedStyleCalls
    expect(callsAfterMount).toBe(1)

    // Repeated scrollTo -> renderViewport calls must reuse cached paddingTop.
    editor.scrollTo(120)
    editor.scrollTo(240)
    editor.scrollTo(360)
    const targetIdx = 40
    const offsetY = editor.surface.getBlockOffset(targetIdx) ?? 0
    expect(editor.surface.revealBlock(targetIdx, { viewportOffset: 100 })).toBe(true)
    expect(editor.scrollTop).toBe(Math.max(0, 240 + offsetY - 100))
    expect(computedStyleCalls).toBe(1)

    // Container ResizeObserver invalidates cache so updated paddingTop is read on next render.
    paddingTop = 320
    expect(observerCallbacks.length).toBeGreaterThanOrEqual(1)
    observerCallbacks[0]([{ contentRect: { width: 800, height: 500 } }])
    expect(computedStyleCalls).toBeGreaterThan(1)
    const updatedOffsetY = editor.surface.getBlockOffset(targetIdx) ?? 0
    expect(editor.surface.revealBlock(targetIdx, { viewportOffset: 100 })).toBe(true)
    expect(editor.scrollTop).toBe(Math.max(0, 320 + updatedOffsetY - 100))

    editor.destroy()
  })

  it('clamps revealBlock scrollTop to 0 and keeps block 0 mounted on short documents', () => {
    const { factory, createContainer } = createDomEnv()
    const container = createContainer()
    let realScrollTop = 0
    Object.defineProperty(container, 'scrollTop', {
      configurable: true,
      get: () => realScrollTop,
      set: (value: number) => {
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
        realScrollTop = Math.max(0, Math.min(value, maxScroll))
      }
    })
    container.clientHeight = 720
    container.scrollHeight = 500
    g.getComputedStyle = () => ({ paddingTop: '0px' })

    const lines = Array.from({ length: 60 }, (_, i) => `Short paragraph ${i}`)
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 720,
      overscanBlocks: 2
    })

    // In this mock, scrollEl.scrollHeight (500) < clientHeight (720) so browser clamps scrollTop to 0.
    expect(editor.surface.getBlockOffset(40) ?? 0).toBeGreaterThan(24)
    expect(editor.surface.revealBlock(40, { viewportOffset: 24 })).toBe(true)
    expect(realScrollTop).toBe(0)
    expect(editor.scrollTop).toBe(0)

    const mountedIndices = container.childNodes
      .filter((n): n is DomElementLike => !('replaceData' in n))
      .map((n) => n.getAttribute('data-block-index'))
      .filter((v): v is string => v !== null)
      .map((v) => Number(v))
    expect(mountedIndices).toContain(0)

    const topSpacer = container.childNodes
      .filter((n): n is DomElementLike => !('replaceData' in n))
      .find((n) => n.getAttribute('data-inkiva-spacer') === 'top') as MockEl | undefined
    expect(topSpacer?.style.height ?? '0px').toBe('0px')

    editor.destroy()
  })
})
