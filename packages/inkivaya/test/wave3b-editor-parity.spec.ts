import { describe, expect, it } from 'vitest'
import { BlockKind } from '../src/core/index/blockTree'
import { InkivayaEditor } from '../src/view/editorView'

class FakeEl {
  tagName: string
  attrs = new Map<string, string>()
  children: Array<FakeEl | FakeText> = []
  parentElement: FakeEl | null = null
  style: Record<string, string> = {}
  dataset: Record<string, string> = {}
  scrollTop = 0
  clientHeight = 600
  scrollHeight = 1200

  constructor(tag: string) {
    this.tagName = tag.toUpperCase()
  }

  get firstChild(): FakeEl | FakeText | null {
    return this.children[0] ?? null
  }

  get textContent(): string {
    return this.children.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join('')
  }

  set textContent(v: string) {
    this.children = v ? [new FakeText(v)] : []
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v)
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null
  }

  removeAttribute(k: string): void {
    this.attrs.delete(k)
  }

  hasAttribute(k: string): boolean {
    return this.attrs.has(k)
  }

  appendChild<T extends FakeEl | FakeText>(node: T): T {
    if (node instanceof FakeEl) node.parentElement = this
    this.children.push(node)
    return node
  }

  insertBefore<T extends FakeEl | FakeText>(node: T, ref: FakeEl | FakeText | null): T {
    if (node instanceof FakeEl) node.parentElement = this
    const idx = ref ? this.children.indexOf(ref) : -1
    if (idx === -1) this.children.push(node)
    else this.children.splice(idx, 0, node)
    return node
  }

  replaceChildren(...nodes: Array<FakeEl | FakeText>): void {
    this.children = []
    for (const n of nodes) this.appendChild(n)
  }

  removeChild<T extends FakeEl | FakeText>(node: T): T {
    const i = this.children.indexOf(node)
    if (i >= 0) {
      this.children.splice(i, 1)
      if (node instanceof FakeEl) node.parentElement = null
    }
    return node
  }

  remove(): void {
    if (!this.parentElement) return
    const i = this.parentElement.children.indexOf(this)
    if (i >= 0) this.parentElement.children.splice(i, 1)
    this.parentElement = null
  }

  addEventListener(): void {}
  removeEventListener(): void {}
  focus(): void {}
  blur(): void {}
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = []
    const walk = (el: FakeEl): void => {
      for (const ch of el.children) {
        if (ch instanceof FakeEl) {
          if (matchesSimpleSelector(ch, sel)) out.push(ch)
          walk(ch)
        }
      }
    }
    walk(this)
    return out
  }
}

class FakeText {
  data: string
  constructor(data: string) {
    this.data = data
  }

  get length(): number {
    return this.data.length
  }

  replaceData(offset: number, count: number, replacement: string): void {
    this.data = this.data.slice(0, offset) + replacement + this.data.slice(offset + count)
  }
}

function matchesSimpleSelector(el: FakeEl, sel: string): boolean {
  if (sel === 'table.mu-table') {
    return el.tagName === 'TABLE' && (el.getAttribute('class') ?? '').split(/\s+/).includes('mu-table')
  }
  if (sel === 'a.mu-link') {
    return el.tagName === 'A' && (el.getAttribute('class') ?? '').split(/\s+/).includes('mu-link')
  }
  if (sel === '.mu-hide.mu-html-tag.mu-output-remove') {
    const cls = (el.getAttribute('class') ?? '').split(/\s+/)
    return cls.includes('mu-hide') && cls.includes('mu-html-tag') && cls.includes('mu-output-remove')
  }
  if (sel === 'br') return el.tagName === 'BR'
  return el.tagName.toLowerCase() === sel.toLowerCase()
}

const createFactory = () => ({
  createElement: (tag: string) => new FakeEl(tag) as unknown as HTMLElement,
  createTextNode: (data: string) => new FakeText(data) as unknown as Text
})

const getMarkdown = (editor: InkivayaEditor): string => {
  const snap = editor.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('M4-Wave 3B: Inkivaya HTML block, quick-insert, link logical range, and table parity', () => {
  it('Enter on lone opening HTML tag <div> converts to <div>\\n\\n</div> with caret between tags', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '<div>', { factory: createFactory() })
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const handled = editor.handleKeyDown({ key: 'Enter' })
    expect(handled).toBe(true)
    expect(getMarkdown(editor)).toBe('<div>\n\n</div>')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 1, utf16Offset: 0 })
    editor.destroy()
  })

  it('single-line lone <img src=x> lowers as Paragraph rather than HtmlBlock', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '<img src=x>\n', { factory: createFactory() })
    const tab = (editor as unknown as {
      _activeTab: { scanner: { index: { getBlock: (i: number) => { kind: BlockKind } } } }
    })._activeTab
    expect(tab.scanner.index.getBlock(0).kind).toBe(BlockKind.Paragraph)
    editor.destroy()
  })

  it('⌥⌘C and ⌥⌘Q convert an empty paragraph into a fenced code block or blockquote', () => {
    const c1 = new FakeEl('div')
    const e1 = new InkivayaEditor()
    e1.mount(c1 as unknown as HTMLElement, '', { factory: createFactory() })
    e1.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(e1.handleKeyDown({ key: 'ç', code: 'KeyC', metaKey: true, altKey: true })).toBe(true)
    expect(getMarkdown(e1)).toBe('```\n\n```')
    e1.destroy()

    const c2 = new FakeEl('div')
    const e2 = new InkivayaEditor()
    e2.mount(c2 as unknown as HTMLElement, '', { factory: createFactory() })
    e2.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(e2.handleKeyDown({ key: 'œ', code: 'KeyQ', metaKey: true, altKey: true })).toBe(true)
    expect(getMarkdown(e2)).toBe('> ')
    e2.destroy()
  })

  it('emits data-logical-start and data-logical-end on rendered <a class="mu-link"> elements', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '[seed](https://example.com)', { factory: createFactory() })
    const links = container.querySelectorAll('a.mu-link')
    expect(links.length).toBe(1)
    expect(links[0].getAttribute('data-logical-start')).toBe('1')
    expect(links[0].getAttribute('data-logical-end')).toBe('5')
    editor.destroy()
  })

  it('End key inside a table cell clamps to the cell innerEnd rather than past the trailing pipe', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '| head |\n| --- |\n| seed |\n', { factory: createFactory() })
    expect(editor.focusTableCell(0, 1, 0, false)).toBe(true)
    editor.handleKeyDown({ key: 'End' })
    editor.insertTextAtSelection(' ')
    editor.insertTextAtSelection('*')
    const md = getMarkdown(editor)
    expect(md).toContain('| seed * |')
    expect(md.split('\n').filter((l) => l.trim().startsWith('|'))).toHaveLength(3)
    editor.destroy()
  })

  it('renders a hidden zero-size syntax marker alongside <br> inside table cells', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '| alpha<br>beta | b |\n| --- | --- |\n| c | d |\n', { factory: createFactory() })
    expect(container.querySelectorAll('br').length).toBe(1)
    const markers = container.querySelectorAll('.mu-hide.mu-html-tag.mu-output-remove')
    expect(markers.length).toBe(1)
    editor.destroy()
  })

  it('tracks data-active-table-row and data-active-table-col on table.mu-table across final-cell Tab growth', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '|  |  |\n| --- | --- |\n|  |  |\n', { factory: createFactory() })
    expect(editor.focusTableCell(0, 1, 1, true)).toBe(true)
    const tableBefore = container.querySelectorAll('table.mu-table')[0]
    expect(tableBefore?.getAttribute('data-active-table-row')).toBe('1')
    expect(tableBefore?.getAttribute('data-active-table-col')).toBe('1')

    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    const tableAfter = container.querySelectorAll('table.mu-table')[0]
    expect(tableAfter?.getAttribute('data-active-table-row')).toBe('2')
    expect(tableAfter?.getAttribute('data-active-table-col')).toBe('0')
    editor.destroy()
  })
})
