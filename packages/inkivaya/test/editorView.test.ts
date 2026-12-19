import { describe, it, expect } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'

function createEditorMockDom(): DomFactoryLike {
  class T implements DomTextLike {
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

  class E implements DomElementLike {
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
      this.children = v ? [new T(v)] : []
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
    createElement: (tag) => new E(tag),
    createTextNode: (text) => new T(text)
  }
}

describe('InkivayaEditor (IDocumentSurface contracts, semantic attrs, cold/hot tab switching)', () => {
  it('mounts with required semantic DOM attributes and implements all four IDocumentSurface contracts', () => {
    const dom = createEditorMockDom()
    const container = dom.createElement('div')
    const lines: string[] = []
    for (let i = 0; i < 120; i++) {
      if (i % 10 === 0) lines.push(`## 标题 ${i / 10}`)
      else lines.push(`第 ${i} 行普通中文正文内容用于验证虚拟窗口与语义属性。`)
    }
    const md = lines.join('\n')

    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: dom, viewportHeight: 400, overscanBlocks: 2 })

    expect(container.getAttribute('data-inkiva-editor-root')).toBe('true')
    expect(container.getAttribute('data-inkiva-kernel')).toBe('inkivaya')
    expect(container.getAttribute('data-composing')).toBe('false')
    expect(container.getAttribute('data-virtual-window')).toMatch(/^mounted=\d+,total=120$/)

    expect(editor.surface.isWindowed()).toBe(true)
    expect(editor.mountedBlockCount).toBeLessThan(40)
    expect(editor.totalBlockCount).toBe(120)

    const firstChild = container.firstChild as DomElementLike
    expect(firstChild.getAttribute('data-block-kind')).toBe('heading')
    expect(firstChild.getAttribute('data-heading-level')).toBe('2')
    expect(firstChild.getAttribute('data-block-index')).toBe('0')
    expect(firstChild.getAttribute('data-block-id')).toBeTruthy()

    // IDocumentSurface: revealBlock / getBlockOffset / prepareForNavigation
    editor.surface.prepareForNavigation()
    const targetOffset = editor.surface.getBlockOffset(80)
    expect(targetOffset).not.toBeNull()
    expect(targetOffset as number).toBeGreaterThan(0)
    expect(editor.surface.revealBlock(80, { viewportOffset: 8 })).toBe(true)
    expect(editor.scrollTop).toBeCloseTo((targetOffset as number) - 8, 2)
    expect(editor.surface.revealBlock(9999)).toBe(false)

    // TOC extracts all headings accurately even when virtualized
    const toc = editor.getTOC()
    expect(toc).toHaveLength(12)
    expect(toc[0]).toMatchObject({ content: '标题 0', lvl: 2, blockIndex: 0 })
    expect(toc[11]).toMatchObject({ content: '标题 11', lvl: 2, blockIndex: 110 })

    editor.destroy()
  })

  it('detaches cold tab under 2MB, reuses DOM pool on attach, and supports snapshot/search/undo/redo', () => {
    const dom = createEditorMockDom()
    const container = dom.createElement('div')
    const docA = '# 文档 A\n' + '中文段落 A 内容。\n'.repeat(80)
    const docB = '# 文档 B\n' + '独特检索词_INKIVAYA_B\n'.repeat(30)

    const editor = new InkivayaEditor()
    editor.mount(container, docA, { factory: dom, viewportHeight: 320, overscanBlocks: 2 })
    const createdAfterA = editor.getPoolStats().createdTotal

    // Detach tab A -> cold handle < 2 MB
    const coldA = editor.detachTab('tab-a')
    expect(coldA.kernel).toBe('inkivaya')
    expect(coldA.estimatedBytes).toBeLessThan(2 * 1024 * 1024)
    expect(editor.getPoolStats().active).toBe(0)

    // Attach tab B -> reuses pooled slots
    editor.attachTab('tab-b', docB)
    expect(editor.getPoolStats().reusedTotal).toBeGreaterThan(0)
    expect(editor.getPoolStats().createdTotal).toBeLessThanOrEqual(createdAfterA + 5)

    // Search in tab B
    const search = editor.search('独特检索词_INKIVAYA_B')
    expect(search.total).toBe(30)
    expect(search.jumpTo(5)).toBe(true)
    search.clear()

    // Edit + undo + redo + O(1) snapshot
    editor.replaceBlockText(0, '# 文档 B 已修改')
    const snap1 = editor.captureSnapshot()
    expect(snap1.toMarkdownString().startsWith('# 文档 B 已修改')).toBe(true)
    snap1.release()

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString().startsWith('# 文档 B\n')).toBe(true)
    expect(editor.redo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString().startsWith('# 文档 B 已修改')).toBe(true)

    // Switch back to cold tab A
    editor.detachTab('tab-b')
    editor.attachTab('tab-a', coldA)
    expect(editor.getTOC()[0].content).toBe('文档 A')

    coldA.dispose()
    editor.destroy()
  })
})
