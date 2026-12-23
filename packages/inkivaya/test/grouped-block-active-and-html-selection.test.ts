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

  const matchesSimple = (el: MockElement, token: string): boolean => {
    if (token.startsWith('.')) return hasClass(el, token.slice(1))
    const attrMatch = /^\[([a-zA-Z0-9-]+)="([^"]*)"\]$/.exec(token)
    if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2]
    return el.tagName === token.toUpperCase()
  }

  const matchesDescendant = (el: MockElement, parts: string[]): boolean => {
    if (!matchesSimple(el, parts[parts.length - 1])) return false
    let cur = el.parentElement
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !matchesSimple(cur, parts[i])) {
        cur = cur.parentElement
      }
      if (!cur) return false
      cur = cur.parentElement
    }
    return true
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
          cur = cur.parentNode
        }
        return false
      },
      querySelector(selector: string): MockElement | null {
        return el.querySelectorAll(selector)[0] ?? null
      },
      querySelectorAll(selector: string): MockElement[] {
        const parts = selector.trim().split(/\s+/).filter(Boolean)
        const results: MockElement[] = []
        const walk = (cur: MockElement): void => {
          for (const ch of cur.childNodes) {
            if ('replaceData' in ch) continue
            if (matchesDescendant(ch, parts)) results.push(ch)
            walk(ch)
          }
        }
        walk(el)
        return results
      }
    }
    return el
  }

  return {
    createElement,
    factory: {
      createElement: (tag: string) => createElement(tag),
      createTextNode: (data: string) => createTextNode(data)
    }
  }
}

function withMockDocument<T>(
  getSel: () => {
    isCollapsed: boolean
    anchorNode: unknown
    anchorOffset: number
    toString?: () => string
    removeAllRanges?: () => void
    addRange?: (r: unknown) => void
  } | null,
  run: (recordedRanges: Array<{ node: unknown; offset: number }>) => T
): T {
  const g = globalThis as {
    document?: unknown
    getSelection?: unknown
  }
  const prevDoc = g.document
  const prevGetSel = g.getSelection
  const recordedRanges: Array<{ node: unknown; offset: number }> = []
  g.document = {
    activeElement: null,
    createRange: () => {
      const rec = { node: null as unknown, offset: 0 }
      return {
        setStart(node: unknown, offset: number) {
          rec.node = node
          rec.offset = offset
        },
        setEnd() {},
        collapse() {},
        _rec: rec
      }
    },
    getSelection: () => null
  }
  g.getSelection = () => {
    const sel = getSel()
    if (!sel) return null
    return {
      ...sel,
      toString: sel.toString ?? (() => ''),
      removeAllRanges: sel.removeAllRanges ?? (() => {}),
      addRange: (r: { _rec: { node: unknown; offset: number } }) => {
        recordedRanges.push({ ...r._rec })
        sel.addRange?.(r)
      }
    }
  }
  try {
    return run(recordedRanges)
  } finally {
    g.document = prevDoc
    g.getSelection = prevGetSel
  }
}

describe('Grouped block .mu-active, multi-line HTML selection, and math preview overlay', () => {
  it('P0-1: keeps .mu-active on replaced MathBlock, HtmlBlock, and List DOM after in-place edit', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '$$',
      'a = 1',
      '$$',
      '',
      '<div>',
      '<span>hi</span>',
      '</div>',
      '',
      '- item one',
      '- item two'
    ].join('\n')

    withMockDocument(
      () => ({ isCollapsed: true, anchorNode: null, anchorOffset: 0 }),
      () => {
        try {
          editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })

          // MathBlock edit
          const mathBefore = container.querySelector('.mu-math-block')!
          expect(mathBefore).not.toBeNull()
          container.dispatch('click', { target: mathBefore })
          expect(hasClass(mathBefore, 'mu-active')).toBe(true)
          editor.setSelection({
            anchor: { blockIndex: 1, utf16Offset: 5 },
            focus: { blockIndex: 1, utf16Offset: 5 },
            isCollapsed: true,
            affinity: 'trailing'
          })
          editor.insertTextAtSelection(' + 2')
          const mathAfter = container.querySelector('.mu-math-block')!
          expect(hasClass(mathAfter, 'mu-active')).toBe(true)

          // HtmlBlock edit
          const htmlBefore = container.querySelector('.mu-html-block')!
          expect(htmlBefore).not.toBeNull()
          container.dispatch('click', { target: htmlBefore })
          expect(hasClass(htmlBefore, 'mu-active')).toBe(true)
          editor.setSelection({
            anchor: { blockIndex: 5, utf16Offset: 8 },
            focus: { blockIndex: 5, utf16Offset: 8 },
            isCollapsed: true,
            affinity: 'trailing'
          })
          editor.insertTextAtSelection('!')
          const htmlAfter = container.querySelector('.mu-html-block')!
          expect(hasClass(htmlAfter, 'mu-active')).toBe(true)

          // List edit
          const listBefore = container.querySelector('ul')!
          expect(listBefore).not.toBeNull()
          container.dispatch('click', { target: listBefore })
          expect(hasClass(listBefore, 'mu-active')).toBe(true)
          editor.setSelection({
            anchor: { blockIndex: 8, utf16Offset: 10 },
            focus: { blockIndex: 8, utf16Offset: 10 },
            isCollapsed: true,
            affinity: 'trailing'
          })
          editor.insertTextAtSelection('!')
          const listAfter = container.querySelector('ul')!
          expect(hasClass(listAfter, 'mu-active')).toBe(true)
        } finally {
          editor.destroy()
        }
      }
    )
  })

  it('P0-2: maps DOM selection and clicks on line 2+ of multi-line HtmlBlock without jumping to top', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# First Heading',
      '',
      '<div>',
      '<span>hello</span>',
      '</div>',
      '',
      'Tail paragraph'
    ].join('\n')

    let activeDomSel: { isCollapsed: boolean; anchorNode: unknown; anchorOffset: number } = {
      isCollapsed: true,
      anchorNode: null,
      anchorOffset: 0
    }

    withMockDocument(
      () => activeDomSel,
      (recordedRanges) => {
        try {
          editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })
          const h1El = container.querySelector('[data-block-index="0"]')!
          const htmlEl = container.querySelector('.mu-html-block')!
          const codeEl = htmlEl.querySelector('.mu-html-preview code')!
          expect(codeEl).not.toBeNull()
          const textNode = codeEl.firstChild!

          // 1) Programmatic setSelection on HTML line 2 (blockIndex 3, offset 2 -> inside "<span>hello</span>")
          editor.setSelection({
            anchor: { blockIndex: 3, utf16Offset: 2 },
            focus: { blockIndex: 3, utf16Offset: 2 },
            isCollapsed: true,
            affinity: 'trailing'
          })
          const lastRange = recordedRanges[recordedRanges.length - 1]
          expect(lastRange).toBeDefined()
          expect(htmlEl.contains(lastRange.node)).toBe(true)
          expect(h1El.contains(lastRange.node)).toBe(false)
          // "<div>\n" is length 6, plus offset 2 => 8
          expect(lastRange.offset).toBe(8)

          // 2) Clicking inside line 2 (offset 8 in rawText "<div>\n<span>hello</span>\n</div>")
          activeDomSel = { isCollapsed: true, anchorNode: textNode, anchorOffset: 8 }
          container.dispatch('click', { target: codeEl })
          const clickedSel = editor.getSelection()
          expect(clickedSel?.focus.blockIndex).toBe(3)
          expect(clickedSel?.focus.utf16Offset).toBe(2)

          // 3) Clicking inside line 3 (offset 25 -> start of "</div>")
          activeDomSel = { isCollapsed: true, anchorNode: textNode, anchorOffset: 25 }
          container.dispatch('click', { target: codeEl })
          const clickedLine3 = editor.getSelection()
          expect(clickedLine3?.focus.blockIndex).toBe(4)
          expect(clickedLine3?.focus.utf16Offset).toBe(0)
        } finally {
          editor.destroy()
        }
      }
    )
  })

  it('P1-4: ignores clicks on .mu-math-preview while MathBlock is active, enters edit mode when inactive', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# Title',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      'After math'
    ].join('\n')

    withMockDocument(
      () => ({ isCollapsed: true, anchorNode: null, anchorOffset: 0 }),
      () => {
        try {
          editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })
          const mathEl = container.querySelector('.mu-math-block')!
          const preview = dom.createElement('div')
          preview.setAttribute('class', 'mu-math-preview')
          preview.setAttribute('contenteditable', 'false')
          const inner = dom.createElement('span')
          inner.appendChild(dom.factory.createTextNode('rendered'))
          preview.appendChild(inner)
          mathEl.appendChild(preview)

          // Inactive: clicking .mu-math-preview activates the math block for editing
          container.dispatch('click', { target: inner })
          expect(hasClass(mathEl, 'mu-active')).toBe(true)

          // Move caret to line 2 ("E = mc^2", block 3, offset 3)
          editor.setSelection({
            anchor: { blockIndex: 3, utf16Offset: 3 },
            focus: { blockIndex: 3, utf16Offset: 3 },
            isCollapsed: true,
            affinity: 'trailing'
          })

          // Active: clicking the floating .mu-math-preview overlay must NOT clobber caret or deactivate
          container.dispatch('click', { target: inner })
          const selAfter = editor.getSelection()
          expect(hasClass(mathEl, 'mu-active')).toBe(true)
          expect(selAfter?.focus.blockIndex).toBe(3)
          expect(selAfter?.focus.utf16Offset).toBe(3)
        } finally {
          editor.destroy()
        }
      }
    )
  })
})
