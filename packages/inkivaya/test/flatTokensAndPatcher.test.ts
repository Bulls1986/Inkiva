import { describe, it, expect } from 'vitest'
import {
  TokenKind,
  TOKEN_STRIDE,
  createFlatTokenBuffer,
  unpackTokenKind,
  scanInlineTokens,
  rescanInlineRegion,
  createViewportDomPool,
  patchPlainTextInPlace,
  patchBlockTokens,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '../src/index'

function createMockDomFactory() {
  let createdElements = 0
  let createdTexts = 0
  let replaceDataCalls = 0
  let innerHtmlWrites = 0

  class MockText implements DomTextLike {
    data: string

    constructor(text: string) {
      this.data = text
    }

    get length(): number {
      return this.data.length
    }

    replaceData(offset: number, count: number, data: string): void {
      replaceDataCalls++
      this.data = this.data.slice(0, offset) + data + this.data.slice(offset + count)
    }
  }

  class MockElement implements DomElementLike {
    readonly tagName: string
    private attrs = new Map<string, string>()
    private children: Array<DomTextLike | DomElementLike> = []

    constructor(tag: string) {
      this.tagName = tag.toUpperCase()
    }

    get textContent(): string {
      return this.children.map((c) => ('data' in c ? c.data : (c.textContent ?? ''))).join('')
    }

    set textContent(val: string | null) {
      this.children = val ? [new MockText(val)] : []
    }

    get innerHTML(): string {
      throw new Error('innerHTML read is forbidden in inkivaya')
    }

    set innerHTML(_val: string) {
      innerHtmlWrites++
      throw new Error('innerHTML write is forbidden in inkivaya')
    }

    get firstChild(): DomTextLike | DomElementLike | null {
      return this.children[0] ?? null
    }

    get childNodes(): ArrayLike<DomTextLike | DomElementLike> {
      return this.children
    }

    setAttribute(name: string, value: string): void {
      this.attrs.set(name, value)
    }

    getAttribute(name: string): string | null {
      return this.attrs.get(name) ?? null
    }

    removeAttribute(name: string): void {
      this.attrs.delete(name)
    }

    appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
      const idx = this.children.indexOf(child)
      if (idx >= 0) this.children.splice(idx, 1)
      this.children.push(child)
      return child
    }

    insertBefore<T extends DomTextLike | DomElementLike>(
      node: T,
      ref: DomTextLike | DomElementLike | null
    ): T {
      const oldIdx = this.children.indexOf(node)
      if (oldIdx >= 0) this.children.splice(oldIdx, 1)
      if (!ref) {
        this.children.push(node)
      } else {
        const refIdx = this.children.indexOf(ref)
        if (refIdx >= 0) this.children.splice(refIdx, 0, node)
        else this.children.push(node)
      }
      return node
    }

    removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
      const idx = this.children.indexOf(child)
      if (idx >= 0) this.children.splice(idx, 1)
      return child
    }
  }

  const factory: DomFactoryLike = {
    createElement(tag: string) {
      createdElements++
      return new MockElement(tag)
    },
    createTextNode(text: string) {
      createdTexts++
      return new MockText(text)
    }
  }

  return {
    factory,
    getStats: () => ({ createdElements, createdTexts, replaceDataCalls, innerHtmlWrites }),
    resetCounters: () => {
      replaceDataCalls = 0
    }
  }
}

describe('FlatTokenBuffer & linear inlineScanner', () => {
  it('tokenizes rich Markdown into Uint32Array stride-4 tuples without object arrays', () => {
    const buf = createFlatTokenBuffer(32)
    const text = '普通 **粗体** 和 *斜体* 以及 `code` 与 ~~删除~~ [链接](https://inkiva.net) $x^2$'
    scanInlineTokens(text, buf)

    expect(buf.count).toBeGreaterThan(5)
    const kinds: TokenKind[] = []
    for (let i = 0; i < buf.count; i++) {
      const off = i * TOKEN_STRIDE
      const meta = buf.data[off]
      const start = buf.data[off + 1]
      const end = buf.data[off + 2]
      expect(end).toBeGreaterThanOrEqual(start)
      expect(end).toBeLessThanOrEqual(text.length)
      kinds.push(unpackTokenKind(meta))
    }

    expect(kinds).toContain(TokenKind.Strong)
    expect(kinds).toContain(TokenKind.Em)
    expect(kinds).toContain(TokenKind.Code)
    expect(kinds).toContain(TokenKind.Strike)
    expect(kinds).toContain(TokenKind.Link)
    expect(kinds).toContain(TokenKind.Math)
  })

  it('handles 4,000-char rich CJK paragraph with unclosed delimiters linearly (no backtracking)', () => {
    const base =
      '这是包含 **加粗** *斜体* `行内代码` [链接](https://example.com) 的长中文句子，还有未闭合 * _ ` [ 符号。'
    let paragraph = ''
    while (paragraph.length < 4000) paragraph += base
    paragraph = paragraph.slice(0, 4000)

    const buf = createFlatTokenBuffer(256)
    const t0 = performance.now()
    scanInlineTokens(paragraph, buf)
    const dt = performance.now() - t0
    expect(dt).toBeLessThan(20)
    expect(buf.count).toBeGreaterThan(50)

    // Local dirty region edit inside the middle of the 4,000-char paragraph
    const editPos = 2000
    const nextParagraph = paragraph.slice(0, editPos) + '新' + paragraph.slice(editPos)
    const range = rescanInlineRegion(paragraph, nextParagraph, editPos, editPos, editPos + 1, buf)
    expect(range.reparsedEnd - range.reparsedStart).toBeLessThan(nextParagraph.length)
  })
})

describe('ViewportDomPool & zero-innerHTML patchRenderer', () => {
  it('reuses pooled slots across tab switches with zero new createElement after warm-up', () => {
    const dom = createMockDomFactory()
    const pool = createViewportDomPool(dom.factory)

    // Initial mount of 25 blocks
    for (let i = 0; i < 25; i++) {
      pool.acquire('paragraph', i + 1, i)
    }
    const afterMount = pool.stats()
    expect(afterMount.active).toBe(25)
    expect(afterMount.createdTotal).toBe(25)

    // Switch tab: releaseAll + acquire 25 blocks for new tab
    pool.releaseAll()
    for (let i = 0; i < 25; i++) {
      const slot = pool.acquire('paragraph', 1000 + i, i)
      expect(slot.rootEl.getAttribute('data-block-id')).toBe(String(1000 + i))
      expect(slot.rootEl.getAttribute('data-block-index')).toBe(String(i))
      expect(slot.rootEl.getAttribute('data-block-kind')).toBe('paragraph')
    }
    const afterSwitch = pool.stats()
    expect(afterSwitch.createdTotal).toBe(25)
    expect(afterSwitch.reusedTotal).toBe(25)
  })

  it('uses Text.replaceData in place without innerHTML or extra node allocations', () => {
    const dom = createMockDomFactory()
    const pool = createViewportDomPool(dom.factory)
    const slot = pool.acquire('paragraph', 1, 0)

    const initial = '你好，世界！这是一个用于测试原位补丁的长段落。'
    patchPlainTextInPlace(slot, '', initial, dom.factory)
    expect(slot.rootEl.textContent).toBe(initial)

    const beforeNode = slot.rootEl.firstChild
    const beforeCreated = dom.getStats().createdElements + dom.getStats().createdTexts
    dom.resetCounters()

    const updated = '你好，Inkivaya！这是一个用于测试原位补丁的长段落。'
    const metrics = patchPlainTextInPlace(slot, initial, updated, dom.factory)

    expect(metrics.usedReplaceData).toBe(true)
    expect(metrics.replaceDataCalls).toBe(1)
    expect(slot.rootEl.firstChild).toBe(beforeNode)
    expect(slot.rootEl.textContent).toBe(updated)
    expect(dom.getStats().createdElements + dom.getStats().createdTexts).toBe(beforeCreated)
    expect(dom.getStats().innerHtmlWrites).toBe(0)
  })

  it('micro-patches only changed token spans while preserving sibling DOM node identity', () => {
    const dom = createMockDomFactory()
    const pool = createViewportDomPool(dom.factory)
    const slot = pool.acquire('paragraph', 2, 1)

    const prevText = '前导 **加粗** 尾部不变'
    const prevTokens = scanInlineTokens(prevText, createFlatTokenBuffer(16))
    const emptyTokens = createFlatTokenBuffer(4)
    patchBlockTokens(slot, '', prevText, emptyTokens, prevTokens, dom.factory)
    expect(slot.rootEl.textContent).toBe(prevText)

    const firstChildBefore = slot.rootEl.childNodes[0]
    const lastChildBefore = slot.rootEl.childNodes[slot.rootEl.childNodes.length - 1]
    dom.resetCounters()

    const nextText = '前导 **加粗改** 尾部不变'
    const nextTokens = scanInlineTokens(nextText, createFlatTokenBuffer(16))
    const metrics = patchBlockTokens(slot, prevText, nextText, prevTokens, nextTokens, dom.factory)

    expect(slot.rootEl.textContent).toBe(nextText)
    expect(slot.rootEl.childNodes[0]).toBe(firstChildBefore)
    expect(slot.rootEl.childNodes[slot.rootEl.childNodes.length - 1]).toBe(lastChildBefore)
    expect(metrics.spanCreated).toBe(0)
    expect(dom.getStats().innerHtmlWrites).toBe(0)
  })

  it('clears hidden attribute when releasing pooled slots so recycled blocks stay visible', () => {
    const dom = createMockDomFactory()
    const pool = createViewportDomPool(dom.factory)

    const slot = pool.acquire('paragraph', 1, 0)
    slot.rootEl.setAttribute('hidden', '')
    slot.rootEl.setAttribute('style', 'display: none')
    pool.release(slot)

    const reused = pool.acquire('paragraph', 2, 1)
    expect(reused).toBe(slot)
    expect(reused.rootEl.getAttribute('hidden')).toBeNull()
    expect(reused.rootEl.getAttribute('style')).toBeNull()

    reused.rootEl.setAttribute('hidden', '')
    pool.releaseAll()
    const reusedAll = pool.acquire('paragraph', 3, 2)
    expect(reusedAll).toBe(slot)
    expect(reusedAll.rootEl.getAttribute('hidden')).toBeNull()
  })
})
