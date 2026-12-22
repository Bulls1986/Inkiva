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

  it('renders inline links inside mixed formatted paragraphs as <a class="mu-link" href> and blocks XSS (UI-P1-1)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md =
      '样式：*斜体*、**粗体**、~~删除~~、`code`；点击链接：[Inkiva GitHub](https://github.com/Bulls1986/Inkiva) 与 [evil](javascript:alert(1))。'
    editor.mount(container, md, { factory: dom, viewportHeight: 600 })

    const anchors = findAll(container, (el) => el.tagName === 'A' && hasClass(el, 'mu-link'))
    expect(anchors.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Inkiva GitHub', 'https://github.com/Bulls1986/Inkiva']
    ])
    expect(anchors[0].getAttribute('data-raw')).toBe('[Inkiva GitHub](https://github.com/Bulls1986/Inkiva)')
    expect(anchors[0].getAttribute('data-logical-start')).not.toBeNull()
    expect(anchors[0].getAttribute('data-logical-end')).not.toBeNull()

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

  it('updates h2-h6 in place on typing/replaceBlockText and switches tags across h1 <-> h2 <-> h3', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '## H2\n', { factory: dom, viewportHeight: 600 })

    // 1. In-place typing inside h2
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection(' typed')
    let h2s = findAll(container, (el) => el.tagName === 'H2')
    expect(h2s).toHaveLength(1)
    expect(h2s[0].textContent).toBe('## H2 typed')
    expect(h2s[0].getAttribute('data-heading-level')).toBe('2')
    expect(h2s[0].getAttribute('aria-level')).toBe('2')

    // 2. replaceBlockText in-place edit on h2
    editor.replaceBlockText(0, '## H2 edited')
    h2s = findAll(container, (el) => el.tagName === 'H2')
    expect(h2s).toHaveLength(1)
    expect(h2s[0].textContent).toBe('## H2 edited')

    // 3. ## -> ###
    editor.replaceBlockText(0, '### H3')
    expect(findAll(container, (el) => el.tagName === 'H2')).toHaveLength(0)
    let h3s = findAll(container, (el) => el.tagName === 'H3')
    expect(h3s).toHaveLength(1)
    expect(h3s[0].textContent).toBe('### H3')
    expect(h3s[0].getAttribute('data-heading-level')).toBe('3')
    expect(h3s[0].getAttribute('aria-level')).toBe('3')

    // 4. ### -> # (groupEl -> slot.rootEl)
    editor.replaceBlockText(0, '# H1')
    expect(findAll(container, (el) => el.tagName === 'H3')).toHaveLength(0)
    let h1s = findAll(container, (el) => el.tagName === 'H1')
    expect(h1s).toHaveLength(1)
    expect(h1s[0].textContent).toBe('# H1')
    expect(h1s[0].getAttribute('data-heading-level')).toBe('1')
    expect(h1s[0].getAttribute('aria-level')).toBe('1')

    // 5. # -> ## (slot.rootEl -> groupEl), edit in place, then back to # (must not show stale '# H1')
    editor.replaceBlockText(0, '## H2 again')
    expect(findAll(container, (el) => el.tagName === 'H1')).toHaveLength(0)
    h2s = findAll(container, (el) => el.tagName === 'H2')
    expect(h2s).toHaveLength(1)
    expect(h2s[0].textContent).toBe('## H2 again')
    expect(h2s[0].getAttribute('data-heading-level')).toBe('2')
    expect(h2s[0].getAttribute('aria-level')).toBe('2')

    editor.replaceBlockText(0, '## H2 again edited')
    editor.replaceBlockText(0, '# H1 fresh')
    expect(findAll(container, (el) => el.tagName === 'H2')).toHaveLength(0)
    h1s = findAll(container, (el) => el.tagName === 'H1')
    expect(h1s).toHaveLength(1)
    expect(h1s[0].textContent).toBe('# H1 fresh')
    expect(h1s[0].getAttribute('data-heading-level')).toBe('1')

    // 6. Undo restores h2 cleanly
    expect(editor.undo()).toBe(true)
    expect(findAll(container, (el) => el.tagName === 'H1')).toHaveLength(0)
    h2s = findAll(container, (el) => el.tagName === 'H2')
    expect(h2s).toHaveLength(1)
    expect(h2s[0].textContent).toBe('## H2 again edited')

    // 7. Undo back to ###
    expect(editor.undo()).toBe(true)
    expect(editor.undo()).toBe(true)
    expect(editor.undo()).toBe(true)
    h3s = findAll(container, (el) => el.tagName === 'H3')
    expect(h3s).toHaveLength(1)
    expect(h3s[0].textContent).toBe('### H3')

    editor.destroy()
  })

  it('syncs heading groupEl on renderViewport same-kind rescan path (h2 edit, h2 <-> h3, h2 <-> h1)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '## H2\n\nbody\n', { factory: dom, viewportHeight: 600 })

    // Multi-line edit forces scanEpoch++ -> renderViewport() same-kind update on index 0
    editor.replaceBlockText(0, '## H2 rescanned\n\nextra')
    const h2s = findAll(container, (el) => el.tagName === 'H2')
    expect(h2s).toHaveLength(1)
    expect(h2s[0].textContent).toBe('## H2 rescanned')

    editor.replaceBlockText(0, '### H3 rescanned\n\nextra2')
    expect(findAll(container, (el) => el.tagName === 'H2')).toHaveLength(0)
    const h3s = findAll(container, (el) => el.tagName === 'H3')
    expect(h3s).toHaveLength(1)
    expect(h3s[0].textContent).toBe('### H3 rescanned')
    expect(h3s[0].getAttribute('data-heading-level')).toBe('3')

    editor.replaceBlockText(0, '# H1 rescanned\n\nextra3')
    expect(findAll(container, (el) => el.tagName === 'H3')).toHaveLength(0)
    const h1s = findAll(container, (el) => el.tagName === 'H1')
    expect(h1s).toHaveLength(1)
    expect(h1s[0].textContent).toBe('# H1 rescanned')
    expect(h1s[0].getAttribute('data-heading-level')).toBe('1')

    editor.replaceBlockText(0, '#### H4 rescanned\n\nextra4')
    expect(findAll(container, (el) => el.tagName === 'H1')).toHaveLength(0)
    const h4s = findAll(container, (el) => el.tagName === 'H4')
    expect(h4s).toHaveLength(1)
    expect(h4s[0].textContent).toBe('#### H4 rescanned')
    expect(h4s[0].getAttribute('data-heading-level')).toBe('4')

    editor.destroy()
  })
})
