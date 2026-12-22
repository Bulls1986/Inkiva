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
        return attrs.has(name) ? attrs.get(name)! : null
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
      insertBefore<T extends DomTextLike | DomElementLike>(newNode: T, refNode: DomTextLike | DomElementLike | null): T {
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

describe('PR-F3: inline ** markers, adjacent ****, ThematicBreak, and ordered list start', () => {
  it('wraps paired ** in span.mu-syntax-marker across heading, paragraph, list, and table while keeping lone * and _ as text', () => {
    const md = [
      '## **目标：构建AI中台能力**',
      '',
      '提升 **80%** 效率，聚焦 **Excel 领域（当前已破局）** 与 **“碎片化诅咒”**。孤立 2 * 3 = 6 与 a_b_c 保留原样。',
      '',
      '4.  **月度预估总支出：** **$219.52**',
      '',
      '| 部署配置 | 每月固定支出 |',
      '| :------- | :----------- |',
      '| **仅 1 个 Dev 环境** | **$0** |'
    ].join('\n')

    const container = mountMarkdown(md)
    const markers = findAll(container, (el) => hasClass(el, 'mu-syntax-marker') && el.textContent === '**')
    // 1 heading pair (2) + 3 paragraph pairs (6) + 2 list pairs (4) + 2 table pairs (4) = 16 markers
    expect(markers.length).toBe(16)

    const visibleText = collectNonMarkerText(container)
    expect(visibleText).not.toContain('**')
    expect(visibleText).toContain('2 * 3 = 6')
    expect(visibleText).toContain('a_b_c')
  })

  it('splits adjacent **** cleanly into two separate strong tokens with 4 hidden syntax markers', () => {
    const sample = '**当前阶段：Excel 高保真模板提取****核心功能**：'
    const buf = createFlatTokenBuffer(16)
    scanInlineTokens(sample, buf)

    const strongs: string[] = []
    const hiddenMarks: string[] = []
    for (let i = 0; i < buf.count; i++) {
      const off = i * TOKEN_STRIDE
      const meta = buf.data[off]
      const kind = unpackTokenKind(meta)
      const flags = unpackTokenFlags(meta)
      const slice = sample.slice(buf.data[off + 1], buf.data[off + 2])
      if (kind === TokenKind.Strong) strongs.push(slice)
      if (kind === TokenKind.SyntaxMark && (flags & TokenFlag.HiddenSyntax) !== 0) {
        hiddenMarks.push(slice)
      }
    }

    expect(strongs).toEqual(['当前阶段：Excel 高保真模板提取', '核心功能'])
    expect(hiddenMarks).toEqual(['**', '**', '**', '**'])

    const container = mountMarkdown(sample)
    const strongEls = findAll(container, (el) => el.tagName === 'STRONG')
    const markerEls = findAll(container, (el) => hasClass(el, 'mu-syntax-marker'))
    expect(strongEls.map((e) => e.textContent)).toEqual(['当前阶段：Excel 高保真模板提取', '核心功能'])
    expect(markerEls.map((e) => e.textContent)).toEqual(['**', '**', '**', '**'])
    expect(collectNonMarkerText(container)).not.toContain('*')
  })

  it('renders CRLF --- ThematicBreak as div.mu-thematic-break wrapping span.mu-thematic-break-content', () => {
    const md = '上一段\r\n\r\n---\r\n\r\n下一段\r\n'
    const container = mountMarkdown(md)
    const hrEls = findAll(container, (el) => el.tagName === 'HR')
    expect(hrEls.length).toBe(0)

    const tbEls = findAll(container, (el) => hasClass(el, 'mu-thematic-break'))
    expect(tbEls.length).toBe(1)
    expect(tbEls[0].tagName).toBe('DIV')
    const contentSpan = tbEls[0].children.find((c) => hasClass(c, 'mu-thematic-break-content'))
    expect(contentSpan).toBeDefined()
    expect(contentSpan?.textContent).toBe('---')
  })

  it('preserves start="4" on ordered list split by indented math continuation lines', () => {
    const md = [
      '1.  **席位费：** $39.00',
      '2.  **在线时长费 (Uptime)：**',
      '    $0.0036 \\times 60 \\times 24 \\times 30 = \\$155.52',
      '3.  **运行费 (Runs)：**',
      '    $5,000 \\times 0.005 = \\$25.00',
      '4.  **月度预估总支出：** **$219.52** (注：未计算 Trace 费用，前 10k 条 Trace 免费)'
    ].join('\n')

    const container = mountMarkdown(md)
    const ols = findAll(container, (el) => el.tagName === 'OL')
    const fourthOl = ols.find((ol) => ol.textContent?.includes('月度预估总支出'))
    expect(fourthOl).toBeDefined()
    expect(fourthOl?.getAttribute('start')).toBe('4')
  })
})
