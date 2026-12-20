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

  it('stops initial sync scan at 48KB, schedules cancelable tail slices, and catches up on navigation/TOC', () => {
    const dom = createEditorMockDom()
    const container = dom.createElement('div')
    const lineCount = 4500
    const lines: string[] = []
    for (let i = 0; i < lineCount; i++) {
      if (i % 500 === 0) lines.push(`## Heading ${i}`)
      else lines.push(`Line ${i} with enough UTF-8 markdown content to exceed the initial 48KB sync budget cleanly.`)
    }
    const md = lines.join('\n')

    const scheduled: Array<() => void> = []
    let cancelCount = 0
    const fakeScheduler = {
      schedule: (cb: () => void) => {
        scheduled.push(cb)
        return scheduled.length
      },
      cancel: () => {
        cancelCount++
      }
    }

    const editor = new InkivayaEditor({ tailScheduler: fakeScheduler })
    const start = performance.now()
    editor.mount(container, md, { factory: dom, viewportHeight: 400, overscanBlocks: 2 })
    const firstScreenMs = performance.now() - start

    expect(firstScreenMs).toBeLessThan(100)
    expect(editor.isTailScanComplete).toBe(false)
    expect(editor.totalBlockCount).toBeLessThan(lineCount)
    expect(scheduled.length).toBeGreaterThan(0)

    // Advance one idle tail slice -> progress moves forward
    const beforeSliceBlocks = editor.totalBlockCount
    const firstCb = scheduled.shift()
    expect(firstCb).toBeDefined()
    firstCb?.()
    expect(editor.totalBlockCount).toBeGreaterThan(beforeSliceBlocks)

    // Detaching cancels the pending idle handle immediately
    const cold = editor.detachTab('tab-large')
    expect(cancelCount).toBeGreaterThan(0)

    // Re-attaching resumes tail scheduling, and getTOC() synchronously completes the index
    editor.attachTab('tab-large', cold)
    const toc = editor.getTOC()
    expect(toc).toHaveLength(9)
    expect(editor.isTailScanComplete).toBe(true)
    expect(editor.totalBlockCount).toBe(lineCount)

    cold.dispose()
    editor.destroy()
  })

  it('uses edge diff on scroll (zero DOM churn for retained slots) and patches single block in place', () => {
    const dom = createEditorMockDom()
    const baseContainer = dom.createElement('div')
    const mutations = { append: 0, insert: 0, remove: 0 }
    const container: DomElementLike = {
      get tagName() { return baseContainer.tagName },
      get textContent() { return baseContainer.textContent },
      set textContent(v) { baseContainer.textContent = v },
      get firstChild() { return baseContainer.firstChild },
      get childNodes() { return baseContainer.childNodes },
      setAttribute: (k, v) => baseContainer.setAttribute(k, v),
      getAttribute: (k) => baseContainer.getAttribute(k),
      removeAttribute: (k) => baseContainer.removeAttribute(k),
      appendChild: (c) => { mutations.append++; return baseContainer.appendChild(c) },
      insertBefore: (n, ref) => { mutations.insert++; return baseContainer.insertBefore(n, ref) },
      removeChild: (c) => { mutations.remove++; return baseContainer.removeChild(c) }
    }

    const lines = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} for sliding window edge diff verification.`)
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n'), { factory: dom, viewportHeight: 360, overscanBlocks: 2 })

    const snapshotSlots = (): Map<string, DomElementLike> => {
      const map = new Map<string, DomElementLike>()
      for (let i = 0; i < container.childNodes.length; i++) {
        const el = container.childNodes[i] as DomElementLike
        map.set(el.getAttribute('data-block-index') ?? '', el)
      }
      return map
    }

    // Scroll down in 10 small overlapping steps
    for (let step = 1; step <= 10; step++) {
      const prevMap = snapshotSlots()
      mutations.append = 0
      mutations.insert = 0
      mutations.remove = 0

      editor.scrollTo(step * 26)
      const nextMap = snapshotSlots()

      let intersectionCount = 0
      for (const [idxKey, nextEl] of nextMap) {
        const prevEl = prevMap.get(idxKey)
        if (prevEl) {
          intersectionCount++
          expect(nextEl).toBe(prevEl)
        }
      }
      const evictedCount = [...prevMap.keys()].filter((k) => !nextMap.has(k)).length
      const enteredCount = [...nextMap.keys()].filter((k) => !prevMap.has(k)).length

      expect(intersectionCount).toBeGreaterThan(0)
      expect(mutations.remove).toBe(evictedCount)
      expect(mutations.append + mutations.insert).toBe(enteredCount)
    }

    // Scroll back up -> newly entered head slots stay in strict ascending order
    editor.scrollTo(52)
    const indices: number[] = []
    for (let i = 0; i < container.childNodes.length; i++) {
      const el = container.childNodes[i] as DomElementLike
      indices.push(Number(el.getAttribute('data-block-index')))
    }
    for (let i = 1; i < indices.length; i++) {
      expect(indices[i]).toBeGreaterThan(indices[i - 1])
    }

    // Single-block in-place edit incurs ZERO container DOM mutations
    const targetIdx = indices[2]
    mutations.append = 0
    mutations.insert = 0
    mutations.remove = 0
    const contentEvents: number[] = []
    const unsub = editor.onContentChange((ev) => contentEvents.push(ev.docVersion))

    editor.replaceBlockText(targetIdx, `Updated block ${targetIdx}`)
    expect(mutations.append).toBe(0)
    expect(mutations.insert).toBe(0)
    expect(mutations.remove).toBe(0)
    expect(contentEvents).toHaveLength(1)
    expect((container.childNodes[2] as DomElementLike).textContent).toBe(`Updated block ${targetIdx}`)

    unsub()
    editor.destroy()
  })

  it('supports getBlockText and insertTextInBlock in place with UTF-8 CJK offsets', () => {
    const dom = createEditorMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '# 标题\n\n中文段落测试内容', { factory: dom, viewportHeight: 360 })

    expect(editor.getBlockText(-1)).toBeNull()
    expect(editor.getBlockText(2)?.text).toBe('中文段落测试内容')

    const res = editor.insertTextInBlock(2, 2, '插入')
    expect(res).not.toBeNull()
    expect(res?.caretUtf16Offset).toBe(4)
    expect(editor.getBlockText(2)?.text).toBe('中文插入段落测试内容')
    expect(editor.captureSnapshot().toMarkdownString()).toBe('# 标题\n\n中文插入段落测试内容')

    editor.destroy()
  })

  it('Fix 2: deduplicates data-virtual-window setAttribute when mounted and total counts are unchanged', () => {
    const dom = createEditorMockDom()
    const baseContainer = dom.createElement('div')
    let virtualWindowWrites = 0
    const container: DomElementLike = {
      get tagName() { return baseContainer.tagName },
      get textContent() { return baseContainer.textContent },
      set textContent(v) { baseContainer.textContent = v },
      get firstChild() { return baseContainer.firstChild },
      get childNodes() { return baseContainer.childNodes },
      setAttribute: (k, v) => {
        if (k === 'data-virtual-window') virtualWindowWrites += 1
        baseContainer.setAttribute(k, v)
      },
      getAttribute: (k) => baseContainer.getAttribute(k),
      removeAttribute: (k) => baseContainer.removeAttribute(k),
      appendChild: (c) => baseContainer.appendChild(c),
      insertBefore: (n, ref) => baseContainer.insertBefore(n, ref),
      removeChild: (c) => baseContainer.removeChild(c)
    }

    const lines = Array.from({ length: 100 }, (_, i) => `Paragraph ${i} content.`)
    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n'), { factory: dom, viewportHeight: 360, overscanBlocks: 2 })
    expect(virtualWindowWrites).toBe(1)

    // Same scroll position -> same mounted/total string -> zero extra setAttribute calls
    editor.scrollTo(0)
    editor.scrollTo(0)
    expect(virtualWindowWrites).toBe(1)

    editor.destroy()
  })
})
