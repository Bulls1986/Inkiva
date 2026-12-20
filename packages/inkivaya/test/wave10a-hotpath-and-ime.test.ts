import { afterEach, describe, expect, it, vi } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import { LazyBlockScanner } from '../src/core/parser/blockScanner'
import { PieceBTree } from '../src/core/buffer/pieceTree'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

class FakeText implements DomTextLike {
  nodeType = 3

  parentNode: FakeElement | null = null

  constructor(public data: string) {}

  get length(): number {
    return this.data.length
  }

  get textContent(): string {
    return this.data
  }

  set textContent(v: string) {
    this.data = v
  }

  replaceData(offset: number, count: number, text: string): void {
    this.data = this.data.slice(0, offset) + text + this.data.slice(offset + count)
  }
}

class FakeElement implements DomElementLike {
  nodeType = 1

  parentNode: FakeElement | null = null

  parentElement: FakeElement | null = null

  children: FakeElement[] = []

  childNodes: Array<FakeElement | FakeText> = []

  attrs = new Map<string, string>()

  style: Record<string, string> = { height: '' }

  scrollTop = 0

  clientHeight = 400

  editContext: unknown = null

  rectCalls = 0

  private _listeners = new Map<string, Array<(ev: unknown) => void>>()

  constructor(public tagName: string) {}

  get firstChild(): FakeElement | FakeText | null {
    return this.childNodes[0] ?? null
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('')
  }

  set textContent(v: string) {
    this.childNodes = v ? [new FakeText(v)] : []
    this.children = []
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
    const c = child as unknown as FakeElement | FakeText
    if (c.parentNode) c.parentNode.removeChild(c)
    c.parentNode = this
    if (c instanceof FakeElement) c.parentElement = this
    this.childNodes.push(c)
    if (c instanceof FakeElement) this.children.push(c)
    return child
  }

  insertBefore<T extends DomTextLike | DomElementLike>(
    node: T,
    ref: DomTextLike | DomElementLike | null
  ): T {
    const c = node as unknown as FakeElement | FakeText
    if (c.parentNode) c.parentNode.removeChild(c)
    const idx = ref ? this.childNodes.indexOf(ref as FakeElement | FakeText) : -1
    c.parentNode = this
    if (c instanceof FakeElement) c.parentElement = this
    if (idx === -1) {
      this.childNodes.push(c)
      if (c instanceof FakeElement) this.children.push(c)
    } else {
      this.childNodes.splice(idx, 0, c)
      this.children = this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement)
    }
    return node
  }

  removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
    const idx = this.childNodes.indexOf(child as unknown as FakeElement | FakeText)
    if (idx !== -1) {
      this.childNodes.splice(idx, 1)
      this.children = this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement)
      const c = child as unknown as FakeElement | FakeText
      c.parentNode = null
      if (c instanceof FakeElement) c.parentElement = null
    }
    return child
  }

  addEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this._listeners.get(type) ?? []
    list.push(handler)
    this._listeners.set(type, list)
  }

  removeEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.indexOf(handler)
    if (idx !== -1) list.splice(idx, 1)
  }

  dispatchEvent(ev: { type: string; target?: unknown }): void {
    const list = this._listeners.get(ev.type) ?? []
    for (const h of [...list]) h(ev)
  }

  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number; width: number; height: number } {
    this.rectCalls++
    const idxAttr = this.attrs.get('data-block-index')
    const idx = idxAttr !== undefined ? Number(idxAttr) : 0
    const top = Number.isFinite(idx) ? idx * 15 : 0
    const isBlank = this.style.display === 'none'
    const h = isBlank ? 0 : 30
    return { top, bottom: top + h, left: 0, right: 800, width: 800, height: h }
  }
}

class FakeEditContext {
  text = ''

  selectionStart = 0

  selectionEnd = 0

  private _listeners = new Map<string, Array<(ev: unknown) => void>>()

  updateText(start: number, end: number, text: string): void {
    this.text = this.text.slice(0, start) + text + this.text.slice(end)
  }

  updateSelection(start: number, end: number): void {
    this.selectionStart = start
    this.selectionEnd = end
  }

  updateControlBounds(): void {}

  updateSelectionBounds(): void {}

  addEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this._listeners.get(type) ?? []
    list.push(handler)
    this._listeners.set(type, list)
  }

  removeEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.indexOf(handler)
    if (idx !== -1) list.splice(idx, 1)
  }
}

function makeFactory(createdElements?: FakeElement[]): DomFactoryLike {
  return {
    createElement: (tag: string) => {
      const el = new FakeElement(tag)
      createdElements?.push(el)
      return el
    },
    createTextNode: (data: string) => new FakeText(data)
  }
}

describe('M4-Wave 10A hotpath & IME guards', () => {
  const originalEC = (globalThis as { EditContext?: unknown }).EditContext
  const originalGetSel = (globalThis as { getSelection?: unknown }).getSelection

  afterEach(() => {
    if (originalEC === undefined) delete (globalThis as { EditContext?: unknown }).EditContext
    else (globalThis as { EditContext?: unknown }).EditContext = originalEC
    if (originalGetSel === undefined) delete (globalThis as { getSelection?: unknown }).getSelection
    else (globalThis as { getSelection?: unknown }).getSelection = originalGetSel
    vi.restoreAllMocks()
  })

  it('does not let stale document.getSelection() hijack tab.selection on EditContext compositionstart targeting container', () => {
    ;(globalThis as { EditContext?: unknown }).EditContext = FakeEditContext
    const container = new FakeElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'First paragraph text here\n\nSecond paragraph here\n', {
      factory: makeFactory(),
      imeMode: 'edit-context',
      viewportHeight: 400
    })
    const firstP = container.children.find((ch) => ch.getAttribute('data-block-index') === '0')
    expect(firstP).toBeTruthy()
    // Put model caret at end of first paragraph (offset 25)
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 25 },
      focus: { blockIndex: 0, utf16Offset: 25 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    // Simulate stale DOM selection sitting at offset 0 of first paragraph
    ;(globalThis as { getSelection?: unknown }).getSelection = () => ({
      anchorNode: firstP?.firstChild,
      anchorOffset: 0,
      isCollapsed: true
    })

    // Real EditContext compositionstart targets container itself
    container.dispatchEvent({ type: 'compositionstart', target: container })
    expect(editor.getSelection()?.focus.utf16Offset).toBe(25)
    editor.destroy()
  })

  it('patches a single edited table row in place without rebuilding the entire table DOM', () => {
    const md = [
      '| Col A | Col B |',
      '| --- | --- |',
      '| row 1 | val 1 |',
      '| row 2 | val 2 |',
      '| row 3 | val 3 |'
    ].join('\n')
    const container = new FakeElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(), viewportHeight: 400 })

    const tableBefore = container.children.find((ch) => ch.tagName.toLowerCase() === 'table')
    expect(tableBefore).toBeTruthy()
    const row2Before = tableBefore?.children.find((tr) => tr.getAttribute('data-block-index') === '2')
    expect(row2Before).toBeTruthy()

    editor.insertTextInBlock(2, 5, 'X')

    const tableAfter = container.children.find((ch) => ch.tagName.toLowerCase() === 'table')
    expect(tableAfter).toBe(tableBefore)
    expect(row2Before?.textContent).toContain('rowX')
    editor.destroy()
  })

  it('skips getBoundingClientRect calls during renderViewport when domChanged is false (tiny scroll)', () => {
    const created: FakeElement[] = []
    const md = Array.from({ length: 120 }, (_, i) => `paragraph ${i} content`).join('\n\n')
    const container = new FakeElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: makeFactory(created), viewportHeight: 400, overscanBlocks: 4 })

    // First settle scroll after initial height measurement so the window is stable
    container.scrollTop = 1
    editor.scrollTo(1)
    container.scrollTop = 2
    editor.scrollTo(2)
    const callsBefore = created.reduce((s, el) => s + el.rectCalls, 0) + container.rectCalls
    container.scrollTop = 3
    editor.scrollTo(3)
    const callsAfter = created.reduce((s, el) => s + el.rectCalls, 0) + container.rectCalls

    expect(callsAfter - callsBefore).toBe(0)
    editor.destroy()
  })

  it('scans multi-chunk CRLF/LF lines identically with indexOf(0x0a) fast path', () => {
    const md = Array.from({ length: 400 }, (_, i) =>
      i % 5 === 0 ? `## Heading ${i}\r` : `Paragraph line ${i} 中文测试内容`
    ).join('\n')
    const tree = PieceBTree.fromText(md)
    const scanner = new LazyBlockScanner()
    let state = scanner.scanInitialSync(tree, 4096)
    while (!state.complete) {
      state = scanner.scanTailSlice(tree, 50, 256)
    }
    expect(scanner.index.count).toBe(400)
    expect(scanner.index.getBlock(0).kind).toBe(2)
    expect(scanner.index.getBlock(1).kind).toBe(1)
  })
})
