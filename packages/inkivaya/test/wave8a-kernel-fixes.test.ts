import { describe, expect, it } from 'vitest'
import {
  TOKEN_STRIDE,
  TokenKind,
  createFlatTokenBuffer
} from '../src/core/parser/flatTokens'
import { scanInlineTokens } from '../src/core/parser/inlineScanner'
import { InkivayaEditor } from '../src/view/editorView'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'

function decodeTokens(text: string): Array<{ kind: TokenKind; slice: string }> {
  const buf = createFlatTokenBuffer(Math.max(32, text.length))
  scanInlineTokens(text, buf)
  const out: Array<{ kind: TokenKind; slice: string }> = []
  for (let i = 0; i < buf.count; i++) {
    const off = i * TOKEN_STRIDE
    const kind = (buf.data[off] & 0xff) as TokenKind
    const start = buf.data[off + 1]
    const end = buf.data[off + 2]
    out.push({ kind, slice: text.slice(start, end) })
  }
  return out
}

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

describe('Wave 8A — nested bracket links, table search highlights, and composition caret', () => {
  it('matches nested brackets in linked images [![alt](img.png)](https://example.com)', () => {
    const line = '[![外链图](linked.png)](https://example.com/chart-detail)'
    const tokens = decodeTokens(line)
    const linkToken = tokens.find((t) => t.kind === TokenKind.Link)
    expect(linkToken).toBeDefined()
    expect(linkToken?.slice).toBe('![外链图](linked.png)')
  })

  it('handles escaped brackets and unclosed outer bracket without skipping valid inner link', () => {
    const escaped = '[a \\] b](https://example.com/esc)'
    const escLink = decodeTokens(escaped).find((t) => t.kind === TokenKind.Link)
    expect(escLink?.slice).toBe('a \\] b')

    const unclosedOuter = '[[inner](https://example.com/in)'
    const innerLink = decodeTokens(unclosedOuter).find((t) => t.kind === TokenKind.Link)
    expect(innerLink?.slice).toBe('inner')

    // Adversarial deeply nested unclosed brackets finish linearly
    const t0 = performance.now()
    const spam = '['.repeat(4000) + 'x' + ']'.repeat(1)
    decodeTokens(spam)
    expect(performance.now() - t0).toBeLessThan(100)
  })

  it('registers mounted table body rows in highlight layer when searching inside a virtualized table', () => {
    const factory = createMockDom()
    const container = factory.createElement('div')
    const md = [
      '| Col A | Col B |',
      '| --- | --- |',
      '| row1 | TABLE_CELL_TARGET |',
      '| row2 | other |'
    ].join('\n')

    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory, viewportHeight: 400, overscanBlocks: 5 })

    // Verify search finds TABLE_CELL_TARGET at row block index 2 (not header index 0)
    const handle = editor.search('TABLE_CELL_TARGET')
    expect(handle.total).toBe(1)

    const viewsCache = (
      editor as unknown as {
        _mountedViewsCache: Map<number, { blockIndex: number; getText: () => string }>
      }
    )._mountedViewsCache
    // Populate via syncHighlightLayer when highlight layer is active
    const prevHl = (editor as unknown as { _highlightLayer: { supported: boolean } })._highlightLayer
    const wasSupported = prevHl.supported
    Object.defineProperty(prevHl, 'supported', { value: true, configurable: true })
    try {
      ;(editor as unknown as { syncHighlightLayer: () => void }).syncHighlightLayer()
      expect(viewsCache.has(2)).toBe(true)
      expect(viewsCache.get(2)?.getText()).toContain('TABLE_CELL_TARGET')
    } finally {
      Object.defineProperty(prevHl, 'supported', { value: wasSupported, configurable: true })
    }

    editor.destroy()
  })
})
