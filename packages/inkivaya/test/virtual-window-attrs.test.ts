import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'

function createMockDom(): DomFactoryLike {
  class MockText implements DomTextLike {
    data: string
    constructor(text: string) {
      this.data = text
    }

    get length(): number {
      return this.data.length
    }

    replaceData(offset: number, count: number, data: string): void {
      this.data = this.data.slice(0, offset) + data + this.data.slice(offset + count)
    }
  }

  class MockEl implements DomElementLike {
    readonly tagName: string
    private attrs = new Map<string, string>()
    private children: Array<DomTextLike | DomElementLike> = []

    constructor(tag: string) {
      this.tagName = tag.toUpperCase()
    }

    get textContent(): string {
      return this.children.map((c) => ('data' in c ? c.data : (c.textContent ?? ''))).join('')
    }

    set textContent(v: string | null) {
      this.children = v ? [new MockText(v)] : []
    }

    get firstChild(): DomTextLike | DomElementLike | null {
      return this.children[0] ?? null
    }

    get childNodes(): ArrayLike<DomTextLike | DomElementLike> {
      return this.children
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

    appendChild<X extends DomTextLike | DomElementLike>(c: X): X {
      const idx = this.children.indexOf(c)
      if (idx >= 0) this.children.splice(idx, 1)
      this.children.push(c)
      return c
    }

    insertBefore<X extends DomTextLike | DomElementLike>(
      n: X,
      ref: DomTextLike | DomElementLike | null
    ): X {
      const old = this.children.indexOf(n)
      if (old >= 0) this.children.splice(old, 1)
      const i = ref ? this.children.indexOf(ref) : -1
      if (i >= 0) this.children.splice(i, 0, n)
      else this.children.push(n)
      return n
    }

    removeChild<X extends DomTextLike | DomElementLike>(c: X): X {
      const i = this.children.indexOf(c)
      if (i >= 0) this.children.splice(i, 1)
      return c
    }
  }

  return {
    createElement: (tag: string) => new MockEl(tag),
    createTextNode: (data: string) => new MockText(data)
  }
}

const ALL_VIRTUAL_ATTRS = [
  'data-virtualization-enabled',
  'data-virtual-total-blocks',
  'data-virtual-mounted-blocks',
  'data-virtual-materialized-blocks',
  'data-virtual-window-start',
  'data-virtual-window-end'
] as const

describe('InkivayaEditor data-virtual* root attributes', () => {
  it('syncs all 6 data-virtual* attributes for documents > 200 blocks and updates window on scroll', () => {
    const factory = createMockDom()
    const container = factory.createElement('div')
    const longMd = Array.from({ length: 260 }, (_, i) => `paragraph ${i}`).join('\n')
    const editor = new InkivayaEditor()
    editor.mount(container, longMd, { factory, viewportHeight: 400, overscanBlocks: 5 })

    expect(container.getAttribute('data-virtualization-enabled')).toBe('true')
    const total = Number(container.getAttribute('data-virtual-total-blocks'))
    const mounted = Number(container.getAttribute('data-virtual-mounted-blocks'))
    const materialized = Number(container.getAttribute('data-virtual-materialized-blocks'))
    const start0 = Number(container.getAttribute('data-virtual-window-start'))
    const end0 = Number(container.getAttribute('data-virtual-window-end'))

    expect(total).toBeGreaterThan(200)
    expect(mounted).toBeGreaterThan(0)
    expect(mounted).toBeLessThan(total / 2)
    expect(materialized).toBe(mounted)
    expect(start0).toBe(0)
    expect(end0).toBeGreaterThan(start0)

    editor.scrollTo(3000)
    const start1 = Number(container.getAttribute('data-virtual-window-start'))
    const end1 = Number(container.getAttribute('data-virtual-window-end'))
    expect(start1).toBeGreaterThan(start0)
    expect(end1).toBeGreaterThan(end0)
    expect(end1).toBeLessThan(total)

    editor.destroy()
  })

  it('removes all 6 data-virtual* attributes when switching to a short or empty document', () => {
    const factory = createMockDom()
    const container = factory.createElement('div')
    const longMd = Array.from({ length: 260 }, (_, i) => `paragraph ${i}`).join('\n')
    const editor = new InkivayaEditor()
    editor.mount(container, longMd, { factory, viewportHeight: 400, overscanBlocks: 5 })
    expect(container.getAttribute('data-virtualization-enabled')).toBe('true')

    editor.setContent('short line 1\nshort line 2')
    for (const attr of ALL_VIRTUAL_ATTRS) {
      expect(container.getAttribute(attr), `${attr} removed for short doc`).toBeNull()
    }

    editor.setContent(longMd)
    expect(container.getAttribute('data-virtualization-enabled')).toBe('true')

    editor.setContent('')
    for (const attr of ALL_VIRTUAL_ATTRS) {
      expect(container.getAttribute(attr), `${attr} removed for empty doc`).toBeNull()
    }

    editor.destroy()
  })

  it('jumps caret and virtual window to document boundaries on Mod+End and Mod+Home', () => {
    const factory = createMockDom()
    const container = factory.createElement('div')
    const longMd = Array.from({ length: 260 }, (_, i) => `paragraph ${i}`).join('\n\n') + '\n'
    const editor = new InkivayaEditor()
    editor.mount(container, longMd, { factory, viewportHeight: 400, overscanBlocks: 5 })

    const endHandled = editor.handleKeyDown({ key: 'End', metaKey: true })
    expect(endHandled).toBe(true)
    const endWindowEnd = Number(container.getAttribute('data-virtual-window-end'))
    expect(endWindowEnd).toBeGreaterThanOrEqual(260)

    const homeHandled = editor.handleKeyDown({ key: 'Home', metaKey: true })
    expect(homeHandled).toBe(true)
    expect(Number(container.getAttribute('data-virtual-window-start'))).toBe(0)

    editor.destroy()
  })

  it('cuts non-collapsed selection via Mod+X and restores on undo', () => {
    const factory = createMockDom()
    const container = factory.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'hello world\nsecond line\n', { factory, viewportHeight: 400, overscanBlocks: 5 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: false,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'x', metaKey: true })).toBe(true)
    const afterCut = editor.captureSnapshot()
    expect(afterCut.toMarkdownString()).toBe(' world\nsecond line\n')
    afterCut.release()

    expect(editor.undo()).toBe(true)
    const afterUndo = editor.captureSnapshot()
    expect(afterUndo.toMarkdownString()).toBe('hello world\nsecond line\n')
    afterUndo.release()

    editor.destroy()
  })
})
