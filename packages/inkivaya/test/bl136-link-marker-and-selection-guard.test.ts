import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

interface MockNode {
  parentElement: MockElement | null
  parentNode: MockElement | null
}

interface MockText extends DomTextLike, MockNode {
  readonly nodeType: 3
  readonly textContent: string
}

interface MockElement extends DomElementLike, MockNode {
  readonly nodeType: 1
  readonly childNodes: Array<MockText | MockElement>
  readonly children: MockElement[]
  readonly style: Record<string, string>
  listeners: Map<string, Array<(ev: unknown) => void>>
  addEventListener(type: string, handler: (ev: unknown) => void): void
  removeEventListener(type: string, handler: (ev: unknown) => void): void
  dispatch(type: string, ev?: unknown): void
  contains(node: unknown): boolean
  querySelector(selector: string): MockElement | null
  querySelectorAll(selector: string): MockElement[]
}

function hasClass(el: DomElementLike, cls: string): boolean {
  return (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).includes(cls)
}

function findAll(root: MockElement, pred: (el: MockElement) => boolean): MockElement[] {
  const out: MockElement[] = []
  const walk = (el: MockElement): void => {
    for (const ch of el.childNodes) {
      if ('replaceData' in ch) continue
      if (pred(ch)) out.push(ch)
      walk(ch)
    }
  }
  walk(root)
  return out
}

function createMockDom(): {
  factory: DomFactoryLike
  createElement(tag: string): MockElement
} {
  const createTextNode = (initial: string): MockText => {
    let data = initial
    return {
      nodeType: 3,
      parentElement: null,
      parentNode: null,
      get data() {
        return data
      },
      set data(v: string) {
        data = v
      },
      get textContent() {
        return data
      },
      get length() {
        return data.length
      },
      replaceData(offset: number, count: number, ins: string) {
        data = data.slice(0, offset) + ins + data.slice(offset + count)
      }
    }
  }

  const matchesSelector = (el: MockElement, selector: string): boolean => {
    if (selector.startsWith('.')) return hasClass(el, selector.slice(1))
    const attrMatch = /^\[([a-zA-Z0-9-]+)="([^"]*)"\]$/.exec(selector)
    if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2]
    return el.tagName === selector.toUpperCase()
  }

  const createElement = (tag: string): MockElement => {
    const attrs = new Map<string, string>()
    const childNodes: Array<MockText | MockElement> = []
    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const el: MockElement = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      parentElement: null,
      parentNode: null,
      childNodes,
      style: {},
      listeners,
      get children() {
        return childNodes.filter((n): n is MockElement => !('replaceData' in n))
      },
      get firstChild() {
        return childNodes[0] ?? null
      },
      get textContent() {
        return childNodes.map((n) => ('replaceData' in n ? n.data : n.textContent ?? '')).join('')
      },
      set textContent(v: string | null) {
        for (const c of childNodes) {
          c.parentElement = null
          c.parentNode = null
        }
        childNodes.length = 0
        if (v) el.appendChild(createTextNode(v))
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, String(value))
      },
      getAttribute(name: string) {
        return attrs.has(name) ? attrs.get(name)! : null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const node = child as unknown as MockText | MockElement
        if (node.parentElement) node.parentElement.removeChild(node)
        childNodes.push(node)
        node.parentElement = el
        node.parentNode = el
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(
        node: T,
        ref: DomTextLike | DomElementLike | null
      ): T {
        const typed = node as unknown as MockText | MockElement
        if (typed.parentElement) typed.parentElement.removeChild(typed)
        const idx = ref ? childNodes.indexOf(ref as unknown as MockText | MockElement) : -1
        if (idx === -1) childNodes.push(typed)
        else childNodes.splice(idx, 0, typed)
        typed.parentElement = el
        typed.parentNode = el
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const typed = child as unknown as MockText | MockElement
        const idx = childNodes.indexOf(typed)
        if (idx !== -1) childNodes.splice(idx, 1)
        typed.parentElement = null
        typed.parentNode = null
        return child
      },
      addEventListener(type: string, handler: (ev: unknown) => void) {
        const list = listeners.get(type) ?? []
        list.push(handler)
        listeners.set(type, list)
      },
      removeEventListener(type: string, handler: (ev: unknown) => void) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx !== -1) list.splice(idx, 1)
      },
      dispatch(type: string, ev?: unknown) {
        const list = listeners.get(type)
        if (!list) return
        for (const fn of [...list]) fn(ev)
      },
      contains(target: unknown): boolean {
        let cur = target as MockNode | null
        while (cur) {
          if (cur === el) return true
          cur = cur.parentElement ?? cur.parentNode ?? null
        }
        return false
      },
      querySelector(selector: string) {
        return findAll(el, (node) => matchesSelector(node, selector))[0] ?? null
      },
      querySelectorAll(selector: string) {
        return findAll(el, (node) => matchesSelector(node, selector))
      }
    }
    return el
  }

  return {
    factory: { createElement, createTextNode },
    createElement
  }
}

function installSelectionHarness() {
  const docListeners = new Map<string, Array<() => void>>()
  const currentSel: {
    rangeCount: number
    anchorNode: unknown
    anchorOffset: number
    focusNode: unknown
    focusOffset: number
  } = {
    rangeCount: 0,
    anchorNode: null,
    anchorOffset: 0,
    focusNode: null,
    focusOffset: 0
  }
  const recordedRanges: Array<{
    startNode: unknown
    startOffset: number
    endNode: unknown
    endOffset: number
    collapsed: boolean
  }> = []

  const g = globalThis as unknown as Record<string, unknown>
  const prevDoc = g.document
  const prevGetSel = g.getSelection

  g.document = {
    addEventListener(type: string, fn: () => void) {
      const list = docListeners.get(type) ?? []
      list.push(fn)
      docListeners.set(type, list)
    },
    removeEventListener(type: string, fn: () => void) {
      const list = docListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx !== -1) list.splice(idx, 1)
    },
    createRange: () => {
      const rec = {
        startNode: null as unknown,
        startOffset: 0,
        endNode: null as unknown,
        endOffset: 0,
        collapsed: false
      }
      return {
        setStart(node: unknown, offset: number) {
          rec.startNode = node
          rec.startOffset = offset
        },
        setEnd(node: unknown, offset: number) {
          rec.endNode = node
          rec.endOffset = offset
        },
        collapse(toStart?: boolean) {
          rec.collapsed = true
          if (toStart) {
            rec.endNode = rec.startNode
            rec.endOffset = rec.startOffset
          }
        },
        _rec: rec
      }
    },
    getSelection: () => null
  }

  g.getSelection = () => ({
    ...currentSel,
    isCollapsed:
      currentSel.anchorNode === currentSel.focusNode &&
      currentSel.anchorOffset === currentSel.focusOffset,
    toString: () => '',
    removeAllRanges: () => {
      currentSel.rangeCount = 0
    },
    addRange: (r: { _rec: typeof recordedRanges[number] }) => {
      recordedRanges.push({ ...r._rec })
      currentSel.rangeCount = 1
      currentSel.anchorNode = r._rec.startNode
      currentSel.anchorOffset = r._rec.startOffset
      currentSel.focusNode = r._rec.endNode
      currentSel.focusOffset = r._rec.endOffset
    }
  })

  return {
    currentSel,
    recordedRanges,
    fireSelectionChange() {
      for (const fn of [...(docListeners.get('selectionchange') ?? [])]) fn()
    },
    restore() {
      g.document = prevDoc
      g.getSelection = prevGetSel
    }
  }
}

describe('BL-136: non-exploding link markers and cross-syntax selection guards', () => {
  it('tags inline link open/close syntax markers with .mu-link-marker while preserving textContent and XSS blocking', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = 'Read **bold** [Inkiva](https://inkiva.net/docs/very/long/path) and [bad](javascript:alert(1)).'

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 400, overscanBlocks: 2 })

    const p = container.querySelector('[data-block-index="0"]')!
    expect(p.textContent).toBe(md)

    const linkMarkers = p.querySelectorAll('.mu-link-marker')
    expect(linkMarkers.length).toBe(2)
    expect(hasClass(linkMarkers[0], 'mu-syntax-marker')).toBe(true)
    expect(linkMarkers[0].textContent).toBe('[')
    expect(hasClass(linkMarkers[1], 'mu-syntax-marker')).toBe(true)
    expect(linkMarkers[1].textContent).toBe('](https://inkiva.net/docs/very/long/path)')

    const anchors = p.querySelectorAll('a')
    expect(anchors.length).toBe(1)
    expect(anchors[0].getAttribute('href')).toBe('https://inkiva.net/docs/very/long/path')
    expect(anchors[0].getAttribute('data-raw')).toBe('[Inkiva](https://inkiva.net/docs/very/long/path)')

    editor.destroy()
  })

  it('emits block-relative data-logical-start/end on links inside headings and after inline HTML', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '## Title [docs](https://inkiva.net)',
      'Press <kbd>K</kbd> [help](https://inkiva.net/help)'
    ].join('\n')

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 400, overscanBlocks: 2 })

    const h2 = container.querySelector('[data-block-index="0"]')!
    const h2Link = h2.querySelector('A')!
    const h2Line = '## Title [docs](https://inkiva.net)'
    const h2ExpectedStart = h2Line.indexOf('docs')
    expect(h2Link.getAttribute('data-logical-start')).toBe(String(h2ExpectedStart))
    expect(h2Link.getAttribute('data-logical-end')).toBe(String(h2ExpectedStart + 'docs'.length))

    const p = container.querySelector('[data-block-index="1"]')!
    const pLink = p.querySelector('A')!
    const pLine = 'Press <kbd>K</kbd> [help](https://inkiva.net/help)'
    const pExpectedStart = pLine.indexOf('help')
    expect(pLink.getAttribute('data-logical-start')).toBe(String(pExpectedStart))
    expect(pLink.getAttribute('data-logical-end')).toBe(String(pExpectedStart + 'help'.length))

    editor.destroy()
  })

  it('preserves data-content-offset when selectionchange drags across a link inside a list item or blockquote', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = '- See [docs](https://inkiva.net) end\n\n> Read [guide](https://inkiva.net/g) now'
    const harness = installSelectionHarness()

    try {
      editor.mount(container, md, { factory: dom.factory, viewportHeight: 400, overscanBlocks: 2 })

      const li = findAll(container, (el) => el.tagName === 'LI')[0]
      const liLink = li.querySelector('A')!
      const liText = liLink.firstChild as MockText
      const liContentSpan = li.querySelector('.mu-paragraph-content')!
      const liLeadText = liContentSpan.firstChild as MockText

      // Drag from "See" offset 0 (logical 2) to end of "docs" (logical 11)
      harness.currentSel.rangeCount = 1
      harness.currentSel.anchorNode = liLeadText
      harness.currentSel.anchorOffset = 0
      harness.currentSel.focusNode = liText
      harness.currentSel.focusOffset = 4
      harness.fireSelectionChange()

      expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 11 })
      expect(editor.getSelectedText()).toBe('See [docs')

      // Blockquote link
      const bq = container.querySelector('[data-block-index="2"]')!
      const bqLink = bq.querySelector('A')!
      const bqLinkText = bqLink.firstChild as MockText
      harness.currentSel.anchorNode = bqLinkText
      harness.currentSel.anchorOffset = 0
      harness.currentSel.focusNode = bqLinkText
      harness.currentSel.focusOffset = 5
      harness.fireSelectionChange()

      expect(editor.getSelectedText()).toBe('guide')
    } finally {
      harness.restore()
      editor.destroy()
    }
  })

  it('snaps DOM selection boundary out of always-collapsed .mu-link-marker spans', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = 'Before **bold** [label](https://inkiva.net/very/long/url) after'
    const harness = installSelectionHarness()

    try {
      editor.mount(container, md, { factory: dom.factory, viewportHeight: 400, overscanBlocks: 2 })

      // Place caret strictly inside hidden `](https://inkiva.net/very/long/url)` marker
      const insideUrlOffset = md.indexOf('inkiva.net')
      editor.setSelection({
        anchor: { blockIndex: 0, utf16Offset: insideUrlOffset },
        focus: { blockIndex: 0, utf16Offset: insideUrlOffset },
        isCollapsed: true,
        affinity: 'trailing'
      })

      const lastRange = harness.recordedRanges[harness.recordedRanges.length - 1]
      expect(lastRange).toBeDefined()
      const startEl =
        (lastRange.startNode as MockNode).parentElement ?? (lastRange.startNode as MockElement)
      let insideLinkMarker = false
      let cur: MockNode | null = startEl
      while (cur) {
        if (cur !== container && 'getAttribute' in cur && hasClass(cur as MockElement, 'mu-link-marker')) {
          insideLinkMarker = true
          break
        }
        cur = cur.parentElement
      }
      expect(insideLinkMarker).toBe(false)
    } finally {
      harness.restore()
      editor.destroy()
    }
  })

  it('writes exact Markdown selection to clipboardData on copy across inline syntax boundaries', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = 'Start **bold** *em* `code` ~~del~~ [link](https://inkiva.net) end'

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 400, overscanBlocks: 2 })
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: md.length },
      isCollapsed: false,
      affinity: 'trailing'
    })

    const copied = new Map<string, string>()
    let prevented = false
    container.dispatch('copy', {
      clipboardData: {
        setData(type: string, value: string) {
          copied.set(type, value)
        }
      },
      preventDefault() {
        prevented = true
      }
    })

    expect(prevented).toBe(true)
    expect(copied.get('text/plain')).toBe(md)

    editor.destroy()
  })
})
