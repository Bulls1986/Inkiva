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

describe('B-3v: Semantic H1-H6 tags, GFM tables, safe inline links (XSS), and list Enter continuation', () => {
  it('renders H1-H6 as semantic h1..h6 elements and cleans up when demoted to paragraph', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = ['# H1', '## H2', '### H3', '#### H4', '##### H5', '###### H6'].join('\n\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 1200 })

    for (let lvl = 1; lvl <= 6; lvl++) {
      const hits = findAll(container, (el) => el.tagName === `H${lvl}`)
      expect(hits).toHaveLength(1)
      expect(hits[0].getAttribute('data-heading-level')).toBe(String(lvl))
      expect(hits[0].getAttribute('aria-level')).toBe(String(lvl))
    }

    // Demote H2 (blockIndex 2) to plain paragraph
    editor.replaceBlockText(2, 'Demoted text')
    expect(findAll(container, (el) => el.tagName === 'H2')).toHaveLength(0)
    const p = findAll(container, (el) => el.tagName === 'P' && el.textContent === 'Demoted text')
    expect(p).toHaveLength(1)

    editor.destroy()
  })

  it('renders GFM pipe tables as <table><tr><td class="mu-table-cell"> skipping delimiter row and honoring alignments', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '| Name | Role | Score |',
      '| :--- | :--: | ----: |',
      '| Ada  | Eng  |    97 |',
      '| Bob  | A\\|B |    88 |'
    ].join('\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 600 })

    const tables = findAll(container, (el) => el.tagName === 'TABLE')
    expect(tables).toHaveLength(1)
    const rows = findAll(tables[0], (el) => el.tagName === 'TR')
    expect(rows).toHaveLength(3)
    const cells = findAll(tables[0], (el) => el.tagName === 'TD' && hasClass(el, 'mu-table-cell'))
    expect(cells).toHaveLength(9)
    expect(cells[0].getAttribute('data-align')).toBe('left')
    expect(cells[1].getAttribute('data-align')).toBe('center')
    expect(cells[2].getAttribute('data-align')).toBe('right')
    expect(cells[7].textContent).toBe('A|B')

    editor.setContent('plain only\n')
    expect(findAll(container, (el) => el.tagName === 'TABLE')).toHaveLength(0)

    editor.destroy()
  })

  it('renders safe inline links as <a class="mu-link" href> and blocks dangerous XSS protocols', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      'Visit [example](https://example.com) and [top](#top) and [mail](mailto:a@b.com).',
      '',
      'Block [evil](javascript:alert(1)) and [data](data:text/html,<script>x</script>) and [vb](vbscript:msgbox(1)).'
    ].join('\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 600 })

    const anchors = findAll(container, (el) => el.tagName === 'A' && hasClass(el, 'mu-link'))
    expect(anchors.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['example', 'https://example.com'],
      ['top', '#top'],
      ['mail', 'mailto:a@b.com']
    ])

    // Dangerous schemes must never produce <a href>
    const allHrefs = findAll(container, (el) => el.getAttribute('href') !== null).map((el) =>
      el.getAttribute('href')
    )
    expect(allHrefs.some((h) => /javascript|vbscript|data:/i.test(h ?? ''))).toBe(false)

    editor.destroy()
  })

  it('continues bullet and ordered list items on Enter atomically and supports undo', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- one\n- two\n', { factory: dom, viewportHeight: 600 })

    expect(findAll(container, (el) => el.tagName === 'LI')).toHaveLength(2)
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    editor.insertTextAtSelection('inserted')
    expect(findAll(container, (el) => el.tagName === 'LI')).toHaveLength(3)
    let snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('- one\n- inserted\n- two')
    snap.release()

    expect(editor.undo()).toBe(true)
    expect(editor.undo()).toBe(true)
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('- one\n- two')
    snap.release()

    // Ordered list increments marker number
    editor.setContent('1. alpha\n')
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 8 },
      focus: { blockIndex: 0, utf16Offset: 8 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    editor.insertTextAtSelection('beta')
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString().replace(/\n+$/, '')).toBe('1. alpha\n2. beta')
    snap.release()

    editor.destroy()
  })

  it('exposes data-content-offset on grouped list items for accurate caret mapping', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- one\n  - nested\n', { factory: dom, viewportHeight: 600 })

    const lis = findAll(container, (el) => el.tagName === 'LI')
    expect(lis).toHaveLength(2)
    expect(lis[0].getAttribute('data-content-offset')).toBe('2')
    expect(lis[1].getAttribute('data-content-offset')).toBe('4')

    editor.destroy()
  })
})
