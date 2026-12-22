import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import {
  TOKEN_STRIDE,
  TokenFlag,
  TokenKind,
  createFlatTokenBuffer,
  scanInlineTokens,
  unpackTokenFlags,
  unpackTokenKind
} from '../src/index'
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
}

function hasClass(el: DomElementLike, cls: string): boolean {
  return (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).includes(cls)
}

function findAll(root: MockElement, pred: (el: MockElement) => boolean): MockElement[] {
  const out: MockElement[] = []
  const walk = (el: MockElement): void => {
    if (pred(el)) out.push(el)
    for (const ch of el.childNodes) {
      if ('replaceData' in ch) continue
      walk(ch)
    }
  }
  walk(root)
  return out
}

function collectNonMarkerText(root: MockElement): string {
  let out = ''
  const walk = (el: MockElement): void => {
    if (hasClass(el, 'mu-syntax-marker')) return
    for (const ch of el.childNodes) {
      if ('replaceData' in ch) {
        out += ch.data
      } else {
        walk(ch)
      }
    }
  }
  walk(root)
  return out
}

function createMockDom(): { factory: DomFactoryLike; createElement(tag: string): MockElement } {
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

  const createElement = (tag: string): MockElement => {
    const attrs = new Map<string, string>()
    const childNodes: Array<MockText | MockElement> = []
    const el: MockElement = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      parentElement: null,
      parentNode: null,
      childNodes,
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
        childNodes.length = 0
        if (v) el.appendChild(createTextNode(v))
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, String(value))
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const node = child as unknown as MockText | MockElement
        node.parentElement = el
        node.parentNode = el
        childNodes.push(node)
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(
        newNode: T,
        refNode: DomTextLike | DomElementLike | null
      ): T {
        const node = newNode as unknown as MockText | MockElement
        node.parentElement = el
        node.parentNode = el
        const idx = refNode ? childNodes.indexOf(refNode as unknown as MockText | MockElement) : -1
        if (idx >= 0) childNodes.splice(idx, 0, node)
        else childNodes.push(node)
        return newNode
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = childNodes.indexOf(child as unknown as MockText | MockElement)
        if (idx >= 0) {
          childNodes.splice(idx, 1)
          const node = child as unknown as MockText | MockElement
          node.parentElement = null
          node.parentNode = null
        }
        return child
      }
    }
    return el
  }

  return { factory: { createElement, createTextNode }, createElement }
}

function mountMarkdown(markdown: string): MockElement {
  const { factory, createElement } = createMockDom()
  const container = createElement('div')
  const editor = new InkivayaEditor()
  editor.mount(container, markdown, { factory, viewportHeight: 1600, overscanBlocks: 4 })
  return container
}

describe('PR-F5: inline syntax isolation, ***, ==, math, and frontmatter', () => {
  it('parses mixed italic, bold-italic, strike, highlight, and code spans without penetrating backticks', () => {
    const sample =
      '*斜体文字*、***粗斜体强调***、~~删除线内容~~、==高亮重点==、`inline_code()`，`2 * 3 = 6`'
    const container = mountMarkdown(sample)

    const ems = findAll(container, (el) => el.tagName === 'EM')
    const strongs = findAll(container, (el) => el.tagName === 'STRONG')
    const dels = findAll(container, (el) => el.tagName === 'DEL')
    const marks = findAll(container, (el) => el.tagName === 'MARK')
    const codes = findAll(container, (el) => el.tagName === 'CODE')

    expect(strongs.length).toBe(1)
    expect(strongs[0].children.map((c) => c.tagName)).toEqual(['EM'])
    expect(strongs[0].textContent).toBe('粗斜体强调')
    expect(ems.map((e) => e.textContent)).toEqual(['斜体文字', '粗斜体强调'])
    expect(dels.map((e) => e.textContent)).toEqual(['删除线内容'])
    expect(marks.map((e) => e.textContent)).toEqual(['高亮重点'])
    expect(codes.map((e) => collectNonMarkerText(e))).toEqual(['inline_code()', '2 * 3 = 6'])

    const visible = collectNonMarkerText(container)
    expect(visible).toBe('斜体文字、粗斜体强调、删除线内容、高亮重点、inline_code()，2 * 3 = 6')
  })

  it('does not let an unclosed * or $ penetrate backtick code spans', () => {
    const unclosedStar = '未闭合 *星号 和 `2 * 3 = 6` 结尾'
    const buf = createFlatTokenBuffer(32)
    scanInlineTokens(unclosedStar, buf)
    const kinds: Array<{ kind: TokenKind; text: string }> = []
    for (let i = 0; i < buf.count; i++) {
      const off = i * TOKEN_STRIDE
      const kind = unpackTokenKind(buf.data[off])
      if (kind !== TokenKind.Text && kind !== TokenKind.SyntaxMark) {
        kinds.push({ kind, text: unclosedStar.slice(buf.data[off + 1], buf.data[off + 2]) })
      }
    }
    expect(kinds).toEqual([{ kind: TokenKind.Code, text: '2 * 3 = 6' }])

    const unclosedDollar = '价格 $39.00 与 `$10` 折扣'
    scanInlineTokens(unclosedDollar, buf)
    const dollarKinds: Array<{ kind: TokenKind; text: string }> = []
    for (let i = 0; i < buf.count; i++) {
      const off = i * TOKEN_STRIDE
      const kind = unpackTokenKind(buf.data[off])
      if (kind !== TokenKind.Text && kind !== TokenKind.SyntaxMark) {
        dollarKinds.push({ kind, text: unclosedDollar.slice(buf.data[off + 1], buf.data[off + 2]) })
      }
    }
    expect(dollarKinds).toEqual([{ kind: TokenKind.Code, text: '$10' }])

    const nestedEm = '***粗斜体***'
    scanInlineTokens(nestedEm, buf)
    let foundNestedStrong = false
    for (let i = 0; i < buf.count; i++) {
      const off = i * TOKEN_STRIDE
      const kind = unpackTokenKind(buf.data[off])
      const flags = unpackTokenFlags(buf.data[off])
      if (kind === TokenKind.Strong && (flags & TokenFlag.NestedEm) !== 0) {
        foundNestedStrong = true
      }
    }
    expect(foundNestedStrong).toBe(true)
  })

  it('renders inline math $E = mc^2$ as .mu-math preserving exact source text for OffsetMap', () => {
    const md = '质能方程 $E = mc^2$ 非常经典。'
    const container = mountMarkdown(md)
    const mathEls = findAll(container, (el) => hasClass(el, 'mu-math'))
    expect(mathEls.length).toBe(1)
    expect(mathEls[0].getAttribute('data-math-tex')).toBe('E = mc^2')
    const sourceSpan = mathEls[0].children.find((c) => hasClass(c, 'mu-math-source'))
    expect(sourceSpan?.textContent).toBe('E = mc^2')
    expect(mathEls[0].textContent).toBe('$E = mc^2$')
    const p = container.children.find((c) => c.tagName === 'P')
    expect(p?.textContent).toBe(md)
  })

  it('aggregates multi-line and single-line $$ math blocks into single figure.mu-math-block containers', () => {
    const md = [
      '前文',
      '',
      '$$',
      'C_{total} = \\sum_{i=1}^{n} x_i',
      '$$',
      '',
      '$$a^2 + b^2 = c^2$$',
      '',
      '后文'
    ].join('\n')

    const container = mountMarkdown(md)
    const mathBlocks = findAll(container, (el) => hasClass(el, 'mu-math-block'))
    expect(mathBlocks.length).toBe(2)
    expect(mathBlocks[0].tagName).toBe('FIGURE')
    expect(mathBlocks[0].getAttribute('data-block-kind')).toBe('math-block')
    expect(mathBlocks[0].getAttribute('data-math-tex')).toBe('C_{total} = \\sum_{i=1}^{n} x_i')
    expect(mathBlocks[1].getAttribute('data-math-tex')).toBe('a^2 + b^2 = c^2')
  })

  it('tags YAML frontmatter blocks with data-block-kind="frontmatter"', () => {
    const md = ['---', 'title: 测试文档', 'date: 2026-12-22', 'tags: [a, b]', '---', '', '# 正文'].join('\n')
    const container = mountMarkdown(md)
    const fmBlocks = findAll(container, (el) => el.getAttribute('data-block-kind') === 'frontmatter')
    expect(fmBlocks.length).toBeGreaterThanOrEqual(5)
    const paragraphs = findAll(container, (el) => el.getAttribute('data-block-kind') === 'paragraph')
    expect(paragraphs.some((p) => p.textContent?.includes('title: 测试文档'))).toBe(false)
  })

  it('leaves inline math inside table cells as raw $...$ text so inkivayaTableTools owns table KaTeX rendering', () => {
    const md = [
      '| Col1 | Col2 |',
      '| --- | --- |',
      '| $x\\|y$ | **bold** $a + b$ |'
    ].join('\n')
    const container = mountMarkdown(md)
    const cells = findAll(container, (el) => hasClass(el, 'mu-table-cell-content'))
    const mathInTable = findAll(container, (el) => hasClass(el, 'mu-math'))
    expect(mathInTable.length).toBe(0)
    const cell2 = cells.find((c) => c.getAttribute('data-table-row') === '1' && c.getAttribute('data-table-col') === '0')
    const cell3 = cells.find((c) => c.getAttribute('data-table-row') === '1' && c.getAttribute('data-table-col') === '1')
    expect(cell2?.textContent).toBe('$x|y$')
    expect(cell3?.children.some((c) => c.tagName === 'STRONG' && c.textContent === 'bold')).toBe(true)
    expect(cell3?.textContent).toContain('$a + b$')
    expect(cell3?.childNodes.some((n) => n.nodeType === 3 && n.textContent?.includes('$a + b$'))).toBe(true)
  })

  it('stays O(L) on 4000-char pathological unclosed *, backtick, ==, and $ input', () => {
    const payload = '甲*乙`丙==丁$戊'.repeat(500)
    const buf = createFlatTokenBuffer(64)
    const start = performance.now()
    scanInlineTokens(payload, buf)
    const elapsed = performance.now() - start
    expect(elapsed).toBeLessThan(100)
  })
})
