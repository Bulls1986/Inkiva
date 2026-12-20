import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

function createMockDom(): DomFactoryLike {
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

  const makeEl = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const el: DomElementLike = {
      tagName: tag.toUpperCase(),
      get firstChild() {
        return children[0] ?? null
      },
      childNodes: children,
      get textContent() {
        return children
          .map((c) => ('replaceData' in c ? c.data : (c.textContent ?? '')))
          .join('')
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
      insertBefore<T extends DomTextLike | DomElementLike>(
        node: T,
        ref: DomTextLike | DomElementLike | null
      ): T {
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx >= 0) children.splice(idx, 1)
        return child
      }
    }
    return el
  }

  return { createElement: makeEl, createTextNode: makeText }
}

function hasClass(el: DomElementLike, token: string): boolean {
  const raw = el.getAttribute('class') ?? ''
  return raw.split(/\s+/).filter(Boolean).includes(token)
}

function findAll(root: DomElementLike, pred: (el: DomElementLike) => boolean): DomElementLike[] {
  const out: DomElementLike[] = []
  const walk = (el: DomElementLike): void => {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i]
      if (!('replaceData' in child)) {
        if (pred(child)) out.push(child)
        walk(child)
      }
    }
  }
  walk(root)
  return out
}

function findNestedListItems(root: DomElementLike, listTag: 'UL' | 'OL'): DomElementLike[] {
  const out: DomElementLike[] = []
  const walk = (el: DomElementLike, insideLi: boolean): void => {
    const isTargetList = el.tagName === listTag
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i]
      if ('replaceData' in child) continue
      if (isTargetList && insideLi && child.tagName === 'LI') {
        out.push(child)
      }
      walk(child, insideLi || child.tagName === 'LI')
    }
  }
  walk(root, false)
  return out
}

describe('B-3u: Structured DOM (nested lists & blockquotes) + Tab/Shift-Tab/Backspace keyboard parity', () => {
  it('renders bullet list items inside ul > li with nested ul > li > ul > li and span.mu-paragraph-content', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- parent\n  - child\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    const topUls = findAll(container, (el) => el.tagName === 'UL')
    expect(topUls).toHaveLength(2)
    expect(findAll(container, (el) => el.tagName === 'LI')).toHaveLength(2)
    expect(findNestedListItems(container, 'UL')).toHaveLength(1)
    const contentSpans = findAll(container, (el) => hasClass(el, 'mu-paragraph-content'))
    expect(contentSpans.map((s) => s.textContent)).toEqual(['parent', 'child'])

    editor.destroy()
  })

  it('indents/unindents bullet list with Tab/Shift+Tab (2 spaces), keeps first item flat, and supports undo', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- item one\n- item two\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    // First item stays flat on Tab
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    let snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('- item one\n- item two')
    snap.release()

    // Second item nests on Tab
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 10 },
      focus: { blockIndex: 1, utf16Offset: 10 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(findNestedListItems(container, 'UL')).toHaveLength(1)
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('- item one\n  - item two')
    snap.release()

    // Undo reverts atomically
    expect(editor.undo()).toBe(true)
    expect(findNestedListItems(container, 'UL')).toHaveLength(0)
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('- item one\n- item two')
    snap.release()

    // Redo re-applies, then Shift+Tab flattens
    expect(editor.redo()).toBe(true)
    expect(findNestedListItems(container, 'UL')).toHaveLength(1)
    expect(editor.handleKeyDown({ key: 'Tab', shiftKey: true })).toBe(true)
    expect(findNestedListItems(container, 'UL')).toHaveLength(0)
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('- item one\n- item two')
    snap.release()

    editor.destroy()
  })

  it('nests ordered list on Tab with marker-width indent (3 spaces) and restarts numbering at 1', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '1. alpha\n2. beta\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    expect(findAll(container, (el) => el.tagName === 'OL')).toHaveLength(1)
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 7 },
      focus: { blockIndex: 1, utf16Offset: 7 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(findNestedListItems(container, 'OL')).toHaveLength(1)
    const snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('1. alpha\n   1. beta')
    snap.release()

    editor.destroy()
  })

  it('promotes a nested list item on Backspace at start without dropping text (AC-48)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- parent\n  - child\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    expect(findNestedListItems(container, 'UL')).toHaveLength(1)
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 0 },
      focus: { blockIndex: 1, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Backspace' })).toBe(true)
    expect(findNestedListItems(container, 'UL')).toHaveLength(0)
    const snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toContain('- parent\n- child')
    snap.release()

    editor.destroy()
  })

  it('renders nested blockquotes with span.mu-paragraph-content (omitting empty > separators) and updates depth on Tab/Shift+Tab (AC-49)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '> first\n>\n> second\n\noutside\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    const quoteSpans = findAll(container, (el) => {
      return el.tagName === 'BLOCKQUOTE'
    }).flatMap((bq) => findAll(bq, (el) => hasClass(el, 'mu-paragraph-content')))
    expect(quoteSpans.map((s) => s.textContent)).toEqual(['first', 'second'])

    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 0 },
      focus: { blockIndex: 2, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    const nestedQuotes = findAll(container, (el) => el.tagName === 'BLOCKQUOTE').filter((bq) =>
      findAll(bq, (c) => c.tagName === 'BLOCKQUOTE').length > 0
    )
    expect(nestedQuotes).toHaveLength(1)
    let snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toContain('> > second')
    snap.release()

    expect(editor.handleKeyDown({ key: 'Tab', shiftKey: true })).toBe(true)
    const nestedAfter = findAll(container, (el) => el.tagName === 'BLOCKQUOTE').filter((bq) =>
      findAll(bq, (c) => c.tagName === 'BLOCKQUOTE').length > 0
    )
    expect(nestedAfter).toHaveLength(0)
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toContain('> second')
    expect(snap.toMarkdownString()).toContain('outside')
    expect(snap.toMarkdownString()).not.toContain('> > second')
    snap.release()

    // Cleanup on content replacement
    editor.setContent('plain\n')
    expect(findAll(container, (el) => el.tagName === 'BLOCKQUOTE')).toHaveLength(0)
    expect(findAll(container, (el) => el.tagName === 'UL')).toHaveLength(0)

    editor.destroy()
  })
})
