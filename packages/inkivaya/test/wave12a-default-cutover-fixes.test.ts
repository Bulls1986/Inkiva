import { afterEach, describe, expect, it } from 'vitest'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'
import { type StaticRangeLike, type VirtualHighlightDriver } from '../src/view/highlightLayer'

type Listener = (ev: unknown) => void

interface MockEl extends DomElementLike {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  style: Record<string, string>
  addEventListener: (type: string, fn: Listener, options?: AddEventListenerOptions) => void
  removeEventListener: (type: string, fn: Listener, options?: EventListenerOptions | boolean) => void
  dispatch: (type: string, ev?: unknown) => void
  getBoundingClientRect: () => { top: number; bottom: number; left: number; right: number; width: number; height: number }
  focus: () => void
  editContext?: MockEditContext | null
}

class MockEditContext {
  text = ''
  selectionStart = 0
  selectionEnd = 0
  private readonly listeners = new Map<string, Listener[]>()
  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type)
    if (!list) return
    const idx = list.indexOf(fn)
    if (idx >= 0) list.splice(idx, 1)
  }

  updateText(rangeStart: number, rangeEnd: number, text: string): void {
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
  }

  updateSelection(start: number, end: number): void {
    this.selectionStart = start
    this.selectionEnd = end
  }

  dispatchTextUpdate(rangeStart: number, rangeEnd: number, text: string): void {
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
    this.selectionStart = rangeStart + text.length
    this.selectionEnd = this.selectionStart
    for (const fn of this.listeners.get('textupdate') ?? []) {
      fn({
        updateRangeStart: rangeStart,
        updateRangeEnd: rangeEnd,
        text,
        selectionStart: this.selectionStart,
        selectionEnd: this.selectionEnd
      })
    }
  }
}

function createMockDomEnv(): {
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
    const listeners = new Map<string, Listener[]>()
    const el: MockEl = {
      tagName: tag.toUpperCase(),
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 400,
      style: {},
      editContext: null,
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
      addEventListener(type: string, fn: Listener) {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      removeEventListener(type: string, fn: Listener) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type: string, ev: unknown = {}) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn(ev)
      },
      getBoundingClientRect() {
        return { top: 0, bottom: 400, left: 0, right: 800, width: 800, height: 400 }
      },
      focus() {}
    }
    return el
  }

  return {
    factory: { createElement: makeEl, createTextNode: makeText },
    createContainer: () => makeEl('div')
  }
}

function createFakeHighlightEnv(): {
  driver: VirtualHighlightDriver
  store: Map<string, StaticRangeLike[]>
} {
  const store = new Map<string, StaticRangeLike[]>()
  return {
    driver: {
      registry: {
        set(name, highlight) {
          store.set(name, highlight as StaticRangeLike[])
        },
        delete(name) {
          store.delete(name)
        },
        clear() {
          store.clear()
        }
      },
      createHighlight: (ranges) => [...ranges],
      createStaticRange: (init) => init
    },
    store
  }
}

describe('Wave 12A: default-cutover kernel fixes', () => {
  const g = globalThis as Record<string, unknown>
  const savedEditContext = g.EditContext
  const savedDocument = g.document
  const savedGetSelection = g.getSelection
  const savedResizeObserver = g.ResizeObserver

  afterEach(() => {
    if (savedEditContext === undefined) delete g.EditContext
    else g.EditContext = savedEditContext
    if (savedDocument === undefined) delete g.document
    else g.document = savedDocument
    if (savedGetSelection === undefined) delete g.getSelection
    else g.getSelection = savedGetSelection
    if (savedResizeObserver === undefined) delete g.ResizeObserver
    else g.ResizeObserver = savedResizeObserver
  })

  it('skips syncDomSelection onto fenced code <pre> in EditContext mode so typing ```js keeps caret at offset 3', () => {
    const addedRanges: Array<{ node: unknown; offset: number }> = []
    g.EditContext = MockEditContext
    g.document = {
      createRange: () => {
        let startNode: unknown = null
        let startOffset = 0
        return {
          setStart(node: unknown, offset: number) {
            startNode = node
            startOffset = offset
          },
          setEnd() {},
          collapse() {},
          get startNode() {
            return startNode
          },
          get startOffset() {
            return startOffset
          }
        }
      },
      getSelection: () => ({
        removeAllRanges() {},
        addRange(r: { startNode: unknown; startOffset: number }) {
          addedRanges.push({ node: r.startNode, offset: r.startOffset })
        }
      })
    }
    g.getSelection = (g.document as { getSelection: () => unknown }).getSelection

    const { factory, createContainer } = createMockDomEnv()
    const container = createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container, '\n', { factory, imeMode: 'edit-context' })
    const ec = container.editContext
    expect(ec).toBeTruthy()
    if (!ec) throw new Error('expected EditContext to be attached')

    // Type ``` one char at a time to convert block 0 from paragraph to fenced code block.
    ec.dispatchTextUpdate(0, 0, '`')
    ec.dispatchTextUpdate(1, 1, '`')
    addedRanges.length = 0
    ec.dispatchTextUpdate(2, 2, '`')

    // After the 3rd backtick creates <pre data-fenced-end="0">, syncDomSelection must NOT
    // place a DOM Range into the empty <span class="mu-language-input"> (which triggers a
    // Chromium selectionchange that resets caret to offset 0).
    expect(addedRanges).toHaveLength(0)
    expect(ec.selectionStart).toBe(3)
    expect(ec.selectionEnd).toBe(3)

    // Subsequent 'j', 's' must append at offset 3 -> ```js and render lang in .mu-language-input.
    ec.dispatchTextUpdate(3, 3, 'j')
    ec.dispatchTextUpdate(4, 4, 's')
    expect(editor.captureSnapshot().toMarkdownString()).toContain('```js')
    const pre = container.childNodes.find(
      (n) => !('replaceData' in n) && n.getAttribute('data-fenced-end') !== null
    ) as MockEl | undefined
    expect(pre).toBeDefined()
    const langInput = pre?.childNodes.find(
      (n) => !('replaceData' in n) && n.getAttribute('class') === 'mu-language-input'
    ) as MockEl | undefined
    expect(langInput?.textContent).toBe('js')

    editor.destroy()
  })

  it('allows explicit scroll to bottom during _resizeSettleUntil while still guarding mid-doc drift', () => {
    let containerResizeCb: ((entries: Array<{ contentRect: { width: number; height: number } }>) => void) | null = null
    g.ResizeObserver = class {
      private readonly cb: (entries: Array<{ contentRect: { width: number; height: number } }>) => void

      constructor(cb: (entries: Array<{ contentRect: { width: number; height: number } }>) => void) {
        this.cb = cb
      }

      observe(target: unknown): void {
        if (target === container) containerResizeCb = this.cb
      }

      unobserve(): void {}

      disconnect(): void {}
    }

    const { factory, createContainer } = createMockDomEnv()
    const container = createContainer()
    container.clientHeight = 500
    container.scrollHeight = 2500

    const blocks = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}`)
    blocks.push('FINAL_SENTINEL_LINE')
    const editor = new InkivayaEditor()
    editor.mount(container, blocks.join('\n\n'), {
      factory,
      viewportHeight: 500,
      overscanBlocks: 2
    })

    // Initialize observed width and scroll near bottom (not yet at maxScroll).
    containerResizeCb?.([{ contentRect: { width: 800, height: 500 } }])
    editor.scrollTo(1200)
    container.scrollTop = 1200

    // Simulate ResizeObserver firing after exitSourceMode width change, arming _resizeSettleUntil.
    containerResizeCb?.([{ contentRect: { width: 780, height: 500 } }])

    // Mid-document drift during settle window stays pinned to tab.scrollTop.
    const settledScrollTop = editor.scrollTop
    container.scrollTop = settledScrollTop + 20
    editor.scrollTo(settledScrollTop + 20)
    expect(editor.scrollTop).toBe(settledScrollTop)

    // Explicit scroll to bottom (container.scrollTop = container.scrollHeight) must NOT snap back.
    container.scrollHeight = 2500
    container.scrollTop = 2000
    editor.scrollTo(2000)
    expect(editor.scrollTop).toBe(2000)
    expect(container.scrollTop).toBe(2000)

    editor.destroy()
  })

  it('syncs spellcheck attribute on editor root via setOptions({ spellcheckEnabled })', () => {
    const { factory, createContainer } = createMockDomEnv()
    const container = createContainer()
    const editor = new InkivayaEditor()

    // Also verify option set before mount applies on mount.
    editor.setOptions({ spellcheckEnabled: true })
    editor.mount(container, 'hello world\n', { factory })
    expect(container.getAttribute('spellcheck')).toBe('true')

    editor.setOptions({ spellcheckEnabled: false })
    expect(container.getAttribute('spellcheck')).toBe('false')

    editor.setOptions({ spellcheckEnabled: true })
    expect(container.getAttribute('spellcheck')).toBe('true')

    editor.destroy()
  })

  it('clears search highlights on invalid regex and empty query without hanging on nullable regex', () => {
    const { factory, createContainer } = createMockDomEnv()
    const { driver, store } = createFakeHighlightEnv()
    const container = createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container, 'apple apricot banana\n', {
      factory,
      highlightDriver: driver
    })

    expect(editor.search('ap(ple|ricot)', { regexp: true }).total).toBe(2)
    expect(store.get('inkivaya-search-active') ?? []).toHaveLength(1)

    expect(editor.search('(', { regexp: true }).total).toBe(0)
    expect(store.get('inkivaya-search-active') ?? []).toHaveLength(0)
    expect(store.get('inkivaya-search-match') ?? []).toHaveLength(0)

    expect(editor.search('a*', { regexp: true }).total).toBeGreaterThanOrEqual(0)
    expect(editor.search('').total).toBe(0)
    expect(store.get('inkivaya-search-active') ?? []).toHaveLength(0)

    editor.destroy()
  })

  it('focusCodeBlockBody places caret on first fenced code body line without falling back to block 0 DOM selection, preserves .mu-diagram-editing across edits, and keeps empty fences safe', () => {
    const addedRanges: Array<{ node: unknown; offset: number }> = []
    g.EditContext = MockEditContext
    g.document = {
      createRange: () => {
        let startNode: unknown = null
        let startOffset = 0
        return {
          setStart(node: unknown, offset: number) {
            startNode = node
            startOffset = offset
          },
          setEnd() {},
          collapse() {},
          get startNode() {
            return startNode
          },
          get startOffset() {
            return startOffset
          }
        }
      },
      getSelection: () => ({
        removeAllRanges() {},
        addRange(r: { startNode: unknown; startOffset: number }) {
          addedRanges.push({ node: r.startNode, offset: r.startOffset })
        }
      })
    }
    g.getSelection = (g.document as { getSelection: () => unknown }).getSelection

    const { factory, createContainer } = createMockDomEnv()
    const container = createContainer()
    const editor = new InkivayaEditor()
    const md = [
      '<a id="sd-01"></a>',
      '',
      '```mermaid',
      'sequenceDiagram',
      '  A->>B: hi',
      '```',
      ''
    ].join('\n')
    editor.mount(container, md, { factory, imeMode: 'edit-context' })
    const ec = container.editContext
    expect(ec).toBeTruthy()
    if (!ec) throw new Error('expected EditContext to be attached')

    const pre = container.childNodes.find(
      (n) => !('replaceData' in n) && n.getAttribute('data-fenced-end') !== null
    ) as MockEl | undefined
    expect(pre).toBeDefined()
    const openBlockIndex = Number.parseInt(pre?.getAttribute('data-block-index') ?? '-1', 10)
    expect(openBlockIndex).toBeGreaterThan(0)
    pre?.setAttribute('class', `${pre.getAttribute('class') ?? ''} mu-diagram-block mu-diagram-editing`.trim())

    // Simulate click inside .mu-diagram-preview: handleContainerClick must ignore it
    // instead of moving caret to the opening fence line.
    editor.focusBlock(0, 0)
    const previewEl = factory.createElement('div')
    previewEl.setAttribute('class', 'mu-diagram-preview')
    const svgEl = factory.createElement('svg')
    previewEl.appendChild(svgEl)
    ;(svgEl as unknown as { parentElement?: unknown }).parentElement = previewEl
    ;(previewEl as unknown as { parentElement?: unknown }).parentElement = pre
    container.dispatch('click', { target: svgEl })
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 0 })

    // Now enter diagram edit mode via focusCodeBlockBody(openBlockIndex):
    addedRanges.length = 0
    const res = (
      editor as unknown as {
        focusCodeBlockBody: (idx: number) => { focused: boolean; blockId?: number; actualOffset?: number }
      }
    ).focusCodeBlockBody(openBlockIndex)
    expect(res.focused).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({
      blockIndex: openBlockIndex + 1,
      utf16Offset: 'sequenceDiagram'.length
    })
    expect(ec.text).toBe('sequenceDiagram')
    expect(ec.selectionStart).toBe('sequenceDiagram'.length)
    expect(addedRanges).toHaveLength(0)

    // Typing Enter + comment directly via EditContext must land strictly inside .mu-code
    // without touching <a id="sd-01"></a> or corrupting the opening ```mermaid fence.
    ec.dispatchTextUpdate(ec.selectionStart, ec.selectionEnd, '\n    %% VERIFIED_EDIT')
    const afterMd = editor.captureSnapshot().toMarkdownString()
    expect(afterMd).toContain('<a id="sd-01"></a>\n\n```mermaid\nsequenceDiagram\n    %% VERIFIED_EDIT\n  A->>B: hi\n```')
    expect(pre?.getAttribute('class') ?? '').toContain('mu-diagram-editing')

    // Empty bodyless fenced block inserts an empty body line and lands on block 1 offset 0
    // so subsequent typing never corrupts the opening ```mermaid fence.
    const emptyContainer = createContainer()
    const emptyEditor = new InkivayaEditor()
    emptyEditor.mount(emptyContainer, '```mermaid\n```\n', { factory, imeMode: 'edit-context' })
    const emptyEc = emptyContainer.editContext
    expect(emptyEc).toBeTruthy()
    const emptyRes = (
      emptyEditor as unknown as {
        focusCodeBlockBody: (idx: number) => { focused: boolean; actualOffset?: number }
      }
    ).focusCodeBlockBody(0)
    expect(emptyRes.focused).toBe(true)
    expect(emptyEditor.getSelection()?.focus).toEqual({ blockIndex: 1, utf16Offset: 0 })
    expect(emptyEc?.selectionStart).toBe(0)

    emptyEditor.destroy()
    editor.destroy()
  })

  it('syncDomSelection places collapsed caret inside .mu-codeblock-content for fenced code body lines instead of skipping DOM selection', () => {
    const addedRanges: Array<{ node: unknown; offset: number }> = []
    g.EditContext = MockEditContext
    g.document = {
      createRange: () => {
        let startNode: unknown = null
        let startOffset = 0
        return {
          setStart(node: unknown, offset: number) {
            startNode = node
            startOffset = offset
          },
          setEnd() {},
          collapse() {},
          get startNode() {
            return startNode
          },
          get startOffset() {
            return startOffset
          }
        }
      },
      getSelection: () => ({
        removeAllRanges() {},
        addRange(r: { startNode: unknown; startOffset: number }) {
          addedRanges.push({ node: r.startNode, offset: r.startOffset })
        }
      })
    }
    g.getSelection = (g.document as { getSelection: () => unknown }).getSelection

    const { factory, createContainer } = createMockDomEnv()
    const container = createContainer()
    const editor = new InkivayaEditor()
    const md = [
      'before code paragraph 0',
      '',
      '```ts',
      'const virtualCode = 1',
      'const secondLine = 2',
      '```',
      ''
    ].join('\n')
    editor.mount(container, md, { factory, imeMode: 'edit-context' })

    const pre = container.childNodes.find(
      (n) => !('replaceData' in n) && n.getAttribute('data-fenced-end') !== null
    ) as (MockEl & { querySelector?: (sel: string) => unknown }) | undefined
    expect(pre).toBeDefined()
    const openBlockIndex = Number.parseInt(pre?.getAttribute('data-block-index') ?? '-1', 10)
    expect(openBlockIndex).toBeGreaterThan(0)

    const findByClass = (node: MockEl, cls: string): MockEl | null => {
      for (const child of node.childNodes) {
        if ('replaceData' in child) continue
        if ((child.getAttribute('class') ?? '').split(/\s+/).includes(cls)) return child
        const nested = findByClass(child, cls)
        if (nested) return nested
      }
      return null
    }
    if (pre) {
      pre.querySelector = (sel: string) => {
        if (sel === '.mu-codeblock-content') return findByClass(pre, 'mu-codeblock-content')
        return null
      }
    }
    const contentSpan = pre ? findByClass(pre, 'mu-codeblock-content') : null
    expect(contentSpan).not.toBeNull()
    const bodyTextNode = contentSpan?.firstChild as { data?: string } | null
    expect(bodyTextNode?.data).toBe('const virtualCode = 1\nconst secondLine = 2')

    // Setting selection onto line 1 of the fenced code body must place DOM range
    // inside .mu-codeblock-content (not skip it, not hit .mu-language-input, not block 0).
    addedRanges.length = 0
    editor.setSelection({
      anchor: { blockIndex: openBlockIndex + 1, utf16Offset: 5 },
      focus: { blockIndex: openBlockIndex + 1, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(addedRanges).toHaveLength(1)
    expect(addedRanges[0]).toEqual({ node: bodyTextNode, offset: 5 })

    // Line 2 of the fenced code body must offset past line 1 + '\n'.
    addedRanges.length = 0
    editor.setSelection({
      anchor: { blockIndex: openBlockIndex + 2, utf16Offset: 6 },
      focus: { blockIndex: openBlockIndex + 2, utf16Offset: 6 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(addedRanges).toHaveLength(1)
    expect(addedRanges[0]).toEqual({
      node: bodyTextNode,
      offset: 'const virtualCode = 1\n'.length + 6
    })

    // Opening fence line must still skip syncDomSelection in EditContext mode so typing ```js stays safe.
    addedRanges.length = 0
    editor.setSelection({
      anchor: { blockIndex: openBlockIndex, utf16Offset: 3 },
      focus: { blockIndex: openBlockIndex, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(addedRanges).toHaveLength(0)

    editor.destroy()
  })
})
