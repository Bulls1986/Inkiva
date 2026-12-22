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

describe('M4-Wave 15A: WYSIWYG syntax marker DOM wrapping & .mu-active contract', () => {
  it('wraps H1-H6 ATX heading prefixes in .mu-syntax-marker.mu-heading-marker while preserving textContent and inline code', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# Title One',
      '## Heading `two`',
      '### Heading Three',
      '#### Heading Four',
      '##### Heading Five',
      '###### Heading Six'
    ].join('\n')

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })

    const expected = [
      ['H1', '# ', '# Title One'],
      ['H2', '## ', '## Heading `two`'],
      ['H3', '### ', '### Heading Three'],
      ['H4', '#### ', '#### Heading Four'],
      ['H5', '##### ', '##### Heading Five'],
      ['H6', '###### ', '###### Heading Six']
    ] as const

    for (let i = 0; i < expected.length; i++) {
      const [tag, prefix, fullText] = expected[i]
      const el = container.querySelector(`[data-block-index="${i}"]`)
      expect(el, `missing block ${i}`).not.toBeNull()
      expect(el!.tagName).toBe(tag)
      expect(el!.textContent).toBe(fullText)
      const marker = el!.firstChild as MockElement
      expect(marker && !('replaceData' in marker)).toBe(true)
      expect(marker.tagName).toBe('SPAN')
      expect(hasClass(marker, 'mu-syntax-marker')).toBe(true)
      expect(hasClass(marker, 'mu-heading-marker')).toBe(true)
      expect(marker.textContent).toBe(prefix)
    }

    // Inline code inside H2 should also wrap backticks inside <code>
    const h2 = container.querySelector('[data-block-index="1"]')!
    const h2Code = h2.querySelector('CODE')!
    expect(h2Code).not.toBeNull()
    expect(h2Code.textContent).toBe('`two`')
    const h2CodeMarkers = h2Code.querySelectorAll('.mu-inline-code-marker')
    expect(h2CodeMarkers).toHaveLength(2)
    expect(hasClass(h2CodeMarkers[0], 'mu-syntax-marker')).toBe(true)
    expect(h2CodeMarkers[0].textContent).toBe('`')
    expect(h2CodeMarkers[1].textContent).toBe('`')

    editor.destroy()
  })

  it('wraps single and multi-backtick inline code markers across paragraph, blockquote, list, and table cells', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      'Use `alpha` and ``a `b` c`` plus **bold** and *em* and ~~del~~.',
      '',
      '> Quoted `beta` text',
      '',
      '- List `gamma` item',
      '',
      '| Surface | Token |',
      '| --- | --- |',
      '| Editor | `--surface-editor` |',
      '| Sidebar | `--surface-sidebar` |'
    ].join('\n')

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 1200, overscanBlocks: 2 })

    const codes = findAll(container, (el) => el.tagName === 'CODE' && !hasClass(el, 'mu-code'))
    expect(codes.map((c) => c.textContent)).toEqual([
      '`alpha`',
      '``a `b` c``',
      '`beta`',
      '`gamma`',
      '`--surface-editor`',
      '`--surface-sidebar`'
    ])

    for (const codeEl of codes) {
      const first = codeEl.childNodes[0] as MockElement
      const last = codeEl.childNodes[codeEl.childNodes.length - 1] as MockElement
      expect(hasClass(first, 'mu-syntax-marker')).toBe(true)
      expect(hasClass(first, 'mu-inline-code-marker')).toBe(true)
      expect(hasClass(last, 'mu-syntax-marker')).toBe(true)
      expect(hasClass(last, 'mu-inline-code-marker')).toBe(true)
    }

    // Multi-backtick markers retain exact backtick count
    expect((codes[1].childNodes[0] as MockElement).textContent).toBe('``')
    expect((codes[1].childNodes[codes[1].childNodes.length - 1] as MockElement).textContent).toBe('``')

    // Strong/em/del must NOT receive .mu-inline-code-marker
    for (const tag of ['STRONG', 'EM', 'DEL']) {
      const el = container.querySelector(tag)!
      expect(el).not.toBeNull()
      expect(el.querySelectorAll('.mu-inline-code-marker')).toHaveLength(0)
    }

    editor.destroy()
  })

  it('keeps logicalToDom offsets lossless across heading and inline code syntax markers', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = '## Subheading\n前 `code` 后'
    editor.mount(container, md, { factory: dom.factory, viewportHeight: 400, overscanBlocks: 2 })

    const mapper = editor.getSelectionMapper()!
    const h2 = container.querySelector('[data-block-index="0"]')!
    const h2MarkerText = (h2.firstChild as MockElement).firstChild as MockText
    const h2BodyText = h2.childNodes[1] as MockText
    expect(mapper.logicalToDom(0, 1, 'trailing')?.node).toBe(h2MarkerText)
    expect(mapper.logicalToDom(0, 1, 'trailing')?.offset).toBe(1)
    expect(mapper.logicalToDom(0, 5, 'trailing')?.node).toBe(h2BodyText)
    expect(mapper.logicalToDom(0, 5, 'trailing')?.offset).toBe(2)

    const p = container.querySelector('[data-block-index="1"]')!
    const preText = p.childNodes[0] as MockText
    const codeEl = p.querySelector('CODE')!
    const openTickText = (codeEl.childNodes[0] as MockElement).firstChild as MockText
    const innerCodeText = codeEl.childNodes[1] as MockText
    const closeTickText = (codeEl.childNodes[2] as MockElement).firstChild as MockText
    const codeOpenOff = '前 '.length
    // Boundary hit matches preceding segment end; interior offsets hit exact wrapped text nodes
    expect(mapper.logicalToDom(1, codeOpenOff, 'trailing')?.node).toBe(preText)
    expect(mapper.logicalToDom(1, codeOpenOff, 'trailing')?.offset).toBe(2)
    expect(mapper.logicalToDom(1, codeOpenOff + 2, 'trailing')?.node).toBe(innerCodeText)
    expect(mapper.logicalToDom(1, codeOpenOff + 2, 'trailing')?.offset).toBe(1)
    expect(mapper.logicalToDom(1, codeOpenOff + 6, 'trailing')?.node).toBe(closeTickText)
    expect(mapper.logicalToDom(1, codeOpenOff + 6, 'trailing')?.offset).toBe(1)
    expect(openTickText.data).toBe('`')
    expect(p.textContent).toBe('前 `code` 后')

    editor.destroy()
  })

  it('tracks .mu-active on heading, paragraph, blockquote, and table root blocks and clears on move/blur/destroy', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const outside = dom.createElement('button')
    const editor = new InkivayaEditor()
    const md = [
      '# H1 Title',
      '## H2 Title',
      'Plain paragraph',
      '> Blockquote line',
      '| A | B |',
      '| --- | --- |',
      '| 1 | `--tok` |'
    ].join('\n')

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })

    // Initially no selection -> no .mu-active block
    expect(container.querySelectorAll('.mu-active')).toHaveLength(0)

    const selectBlock = (idx: number): void => {
      editor.setSelection({
        anchor: { blockIndex: idx, utf16Offset: 0 },
        focus: { blockIndex: idx, utf16Offset: 0 },
        isCollapsed: true,
        affinity: 'trailing'
      })
    }

    selectBlock(0)
    expect(hasClass(container.querySelector('[data-block-index="0"]')!, 'mu-active')).toBe(true)

    selectBlock(1)
    expect(hasClass(container.querySelector('[data-block-index="0"]')!, 'mu-active')).toBe(false)
    expect(hasClass(container.querySelector('[data-block-index="1"]')!, 'mu-active')).toBe(true)

    selectBlock(2)
    expect(hasClass(container.querySelector('[data-block-index="1"]')!, 'mu-active')).toBe(false)
    expect(hasClass(container.querySelector('[data-block-index="2"]')!, 'mu-active')).toBe(true)

    selectBlock(3)
    expect(hasClass(container.querySelector('[data-block-index="2"]')!, 'mu-active')).toBe(false)
    expect(hasClass(container.querySelector('[data-block-index="3"]')!, 'mu-active')).toBe(true)

    // Table body row (block 6) activates the owning <table> root element
    selectBlock(6)
    const tableEl = container.querySelector('TABLE')!
    expect(hasClass(container.querySelector('[data-block-index="3"]')!, 'mu-active')).toBe(false)
    expect(hasClass(tableEl, 'mu-active')).toBe(true)

    // Blur outside container clears .mu-active; scroll while blurred keeps it cleared
    container.dispatch('blur', { relatedTarget: outside })
    expect(container.querySelectorAll('.mu-active')).toHaveLength(0)
    editor.scrollTo(10)
    expect(container.querySelectorAll('.mu-active')).toHaveLength(0)

    // Focus restores .mu-active
    container.dispatch('focus', {})
    expect(hasClass(tableEl, 'mu-active')).toBe(true)

    // setSelection(null) clears .mu-active
    editor.setSelection(null)
    expect(container.querySelectorAll('.mu-active')).toHaveLength(0)

    selectBlock(1)
    const h2El = container.querySelector('[data-block-index="1"]')!
    expect(hasClass(h2El, 'mu-active')).toBe(true)
    editor.destroy()
    expect(hasClass(h2El, 'mu-active')).toBe(false)
  })

  it('activates owning callout root element when caret is inside a callout body line', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# Before',
      '> [!NOTE] Important',
      '> First callout body line',
      '> Second callout body line',
      '',
      '> Standalone blockquote'
    ].join('\n')

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })

    const calloutEl = container.querySelector('.mu-alert')!
    expect(calloutEl).not.toBeNull()

    // Block 2 is "> First callout body line" (BlockKind.BlockQuote inside callout starting at block 1)
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 2 },
      focus: { blockIndex: 2, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(hasClass(calloutEl, 'mu-active')).toBe(true)

    // Block 3 is "> Second callout body line"
    editor.setSelection({
      anchor: { blockIndex: 3, utf16Offset: 0 },
      focus: { blockIndex: 3, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(hasClass(calloutEl, 'mu-active')).toBe(true)

    // Block 5 is standalone blockquote; callout should lose .mu-active
    editor.setSelection({
      anchor: { blockIndex: 5, utf16Offset: 2 },
      focus: { blockIndex: 5, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(hasClass(calloutEl, 'mu-active')).toBe(false)

    editor.destroy()
  })

  it('moves caret into math body on ArrowDown and preserves fences and following document when typing', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# Title',
      '',
      '$$',
      'a + b',
      'c + d',
      '$$',
      '',
      'After math paragraph'
    ].join('\n')

    const recordedRanges: Array<{ node: unknown; offset: number }> = []
    const g = globalThis as unknown as Record<string, unknown>
    const prevDoc = g.document
    const prevGetSel = g.getSelection
    g.document = {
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
    g.getSelection = () => ({
      isCollapsed: true,
      anchorNode: null,
      anchorOffset: 0,
      toString: () => '',
      removeAllRanges: () => {},
      addRange: (r: { _rec: { node: unknown; offset: number } }) => {
        recordedRanges.push({ ...r._rec })
      }
    })

    try {
      editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })
      const mathEl = container.querySelector('.mu-math-block')!
      const h1El = container.querySelector('[data-block-index="0"]')!
      expect(mathEl).not.toBeNull()

      container.dispatch('click', { target: mathEl })
      expect(hasClass(mathEl, 'mu-active')).toBe(true)

      // Pressing ArrowDown from opening $$ must advance into line 2 ("a + b", block 3)
      // instead of leaving caret on opening $$ where typing " + x" breaks the fence.
      const moved = editor.handleKeyDown({ key: 'ArrowDown' })
      expect(moved).toBe(true)
      const selAfterDown = editor.getSelection()
      expect(selAfterDown?.focus.blockIndex).toBe(3)

      // DOM selection must stay inside the math block (never fall back to H1)
      const lastRange = recordedRanges[recordedRanges.length - 1]
      expect(lastRange).toBeDefined()
      expect(mathEl.contains(lastRange.node)).toBe(true)
      expect(h1El.contains(lastRange.node)).toBe(false)

      editor.insertTextAtSelection(' + x')
      const snap = editor.captureSnapshot()
      const out = snap.toMarkdownString()
      snap.release()
      expect(out).toContain('$$\n')
      expect(out).toContain('\n$$\n')
      expect(out).toContain(' + x')
      expect(out).toContain('After math paragraph')
      // Closing $$ must not have flipped into an opening fence swallowing following text
      expect(editor.getBlockCount()).toBe(8)
    } finally {
      g.document = prevDoc
      g.getSelection = prevGetSel
      editor.destroy()
    }
  })

  it('keeps DOM selection and .mu-active on callout body line 2 without falling back to H1', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# Title',
      '',
      '> [!NOTE]',
      '> line 1',
      '> line 2'
    ].join('\n')

    const line2NodeRef: { node: unknown; offset: number } = { node: null, offset: 0 }
    const recordedRanges: Array<{ node: unknown; offset: number }> = []
    const g = globalThis as unknown as Record<string, unknown>
    const prevDoc = g.document
    const prevGetSel = g.getSelection
    g.document = {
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
    g.getSelection = () => ({
      isCollapsed: true,
      anchorNode: line2NodeRef.node,
      anchorOffset: line2NodeRef.offset,
      toString: () => '',
      removeAllRanges: () => {},
      addRange: (r: { _rec: { node: unknown; offset: number } }) => {
        recordedRanges.push({ ...r._rec })
      }
    })

    try {
      editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })
      const h1El = container.querySelector('[data-block-index="0"]')!
      const calloutEl = container.querySelector('.mu-alert')!
      const line2El = container.querySelector('[data-block-index="4"]')!
      expect(line2El).not.toBeNull()
      const line2Span = line2El.querySelector('.mu-paragraph-content')!
      line2NodeRef.node = line2Span.firstChild
      line2NodeRef.offset = 'line 2'.length

      container.dispatch('click', { target: line2Span })

      const sel = editor.getSelection()
      expect(sel?.focus.blockIndex).toBe(4)
      expect(sel?.focus.utf16Offset).toBe('> line 2'.length)
      expect(hasClass(calloutEl, 'mu-active')).toBe(true)
      expect(hasClass(h1El, 'mu-active')).toBe(false)

      // Critical: syncDomSelection must land inside callout line 2, NEVER fall back to H1!
      const lastRange = recordedRanges[recordedRanges.length - 1]
      expect(lastRange).toBeDefined()
      expect(line2El.contains(lastRange.node)).toBe(true)
      expect(h1El.contains(lastRange.node)).toBe(false)

      editor.insertTextAtSelection(' edited')
      const snap = editor.captureSnapshot()
      const out = snap.toMarkdownString()
      snap.release()
      expect(out).toBe('# Title\n\n> [!NOTE]\n> line 1\n> line 2 edited')
    } finally {
      g.document = prevDoc
      g.getSelection = prevGetSel
      editor.destroy()
    }
  })

  it('keeps caret at end of first list item and after "- " on Enter when selectionchange fires after syncDomSelection', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = '# Doc\n\n- one\n- two\n'

    const docListeners = new Map<string, Array<() => void>>()
    const currentSel: { rangeCount: number; anchorNode: unknown; anchorOffset: number; focusNode: unknown; focusOffset: number } = {
      rangeCount: 0,
      anchorNode: null,
      anchorOffset: 0,
      focusNode: null,
      focusOffset: 0
    }
    const recordedRanges: Array<{ node: unknown; offset: number }> = []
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
    const fireSelectionChange = (): void => {
      for (const fn of [...(docListeners.get('selectionchange') ?? [])]) fn()
    }
    g.getSelection = () => ({
      ...currentSel,
      isCollapsed: currentSel.anchorNode === currentSel.focusNode && currentSel.anchorOffset === currentSel.focusOffset,
      toString: () => '',
      removeAllRanges: () => {
        currentSel.rangeCount = 0
      },
      addRange: (r: { _rec: { node: unknown; offset: number } }) => {
        recordedRanges.push({ ...r._rec })
        currentSel.rangeCount = 1
        currentSel.anchorNode = r._rec.node
        currentSel.anchorOffset = r._rec.offset
        currentSel.focusNode = r._rec.node
        currentSel.focusOffset = r._rec.offset
      }
    })

    try {
      editor.mount(container, md, { factory: dom.factory, viewportHeight: 800, overscanBlocks: 2 })
      const liOne = container.querySelector('[data-block-index="2"] li') ??
        findAll(container, (el) => el.tagName === 'LI')[0]
      const spanOne = liOne.querySelector('.mu-paragraph-content')!
      expect(spanOne.textContent).toBe('one')

      // Mirror editor-regressions.spec.ts placeCaretInSpanContaining(page, 'one')
      currentSel.rangeCount = 1
      currentSel.anchorNode = spanOne
      currentSel.anchorOffset = spanOne.childNodes.length
      currentSel.focusNode = spanOne
      currentSel.focusOffset = spanOne.childNodes.length
      fireSelectionChange()

      expect(editor.getSelection()?.focus).toEqual({ blockIndex: 2, utf16Offset: 5 })

      // Simulate syncDomSelection firing (e.g. focus / render) on first list item
      editor.setSelection({
        anchor: { blockIndex: 2, utf16Offset: 5 },
        focus: { blockIndex: 2, utf16Offset: 5 },
        isCollapsed: true,
        affinity: 'trailing'
      })
      // Chromium delivers selectionchange asynchronously after _syncingDomSelection resets
      fireSelectionChange()

      const afterSyncSel = editor.getSelection()?.focus
      expect(afterSyncSel).toEqual({ blockIndex: 2, utf16Offset: 5 })

      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      // Chromium delivers async selectionchange after Enter's syncDomSelection too
      fireSelectionChange()

      editor.insertTextAtSelection('inserted')
      const snap = editor.captureSnapshot()
      const out = snap.toMarkdownString()
      snap.release()
      expect(out).toBe('# Doc\n\n- one\n- inserted\n- two\n')
      expect(findAll(container, (el) => el.tagName === 'LI').length).toBe(3)
    } finally {
      g.document = prevDoc
      g.getSelection = prevGetSel
      editor.destroy()
    }
  })
})
