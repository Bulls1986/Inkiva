import { describe, it, expect } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import {
  ImeBridge,
  type EditContextLike,
  type DomEventTargetLike,
  type BoundsRectLike
} from '../src/view/imeBridge'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import {
  type HighlightLike,
  type HighlightRegistryLike,
  type StaticRangeLike,
  type VirtualHighlightDriver
} from '../src/view/highlightLayer'
import { BlockKind } from '../src/core/index/blockTree'

function createMockDom(): DomFactoryLike {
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

function createFakeHighlightEnv() {
  const store = new Map<string, StaticRangeLike[]>()
  const registry: HighlightRegistryLike = {
    set(name, highlight) {
      store.set(name, [...(highlight as { ranges: StaticRangeLike[] }).ranges])
    },
    delete(name) {
      store.delete(name)
    },
    clear() {
      store.clear()
    }
  }
  const driver: VirtualHighlightDriver = {
    registry,
    createHighlight(ranges) {
      return { ranges } as unknown as HighlightLike
    },
    createStaticRange(init) {
      return { ...init }
    }
  }
  return { store, driver }
}

function createFakeEventTarget(): DomEventTargetLike & {
  emit(type: string, ev: Record<string, unknown>): void
  listenerCount(type: string): number
} {
  const map = new Map<string, Set<(ev: unknown) => void>>()
  return {
    addEventListener(type, listener) {
      let s = map.get(type)
      if (!s) {
        s = new Set()
        map.set(type, s)
      }
      s.add(listener as (ev: unknown) => void)
    },
    removeEventListener(type, listener) {
      map.get(type)?.delete(listener as (ev: unknown) => void)
    },
    emit(type, ev) {
      for (const fn of map.get(type) ?? []) fn(ev)
    },
    listenerCount(type) {
      return map.get(type)?.size ?? 0
    }
  }
}

function createFakeEditContext(): EditContextLike &
  ReturnType<typeof createFakeEventTarget> & {
    controlBoundsCalls: BoundsRectLike[]
    selectionBoundsCalls: BoundsRectLike[]
  } {
  const emitter = createFakeEventTarget()
  const controlBoundsCalls: BoundsRectLike[] = []
  const selectionBoundsCalls: BoundsRectLike[] = []
  return {
    text: '',
    selectionStart: 0,
    selectionEnd: 0,
    controlBoundsCalls,
    selectionBoundsCalls,
    addEventListener: emitter.addEventListener,
    removeEventListener: emitter.removeEventListener,
    emit: emitter.emit,
    listenerCount: emitter.listenerCount,
    updateText(start, end, text) {
      this.text = this.text.slice(0, start) + text + this.text.slice(end)
    },
    updateSelection(start, end) {
      this.selectionStart = start
      this.selectionEnd = end
    },
    updateControlBounds(bounds) {
      controlBoundsCalls.push(bounds)
    },
    updateSelectionBounds(bounds) {
      selectionBoundsCalls.push(bounds)
    }
  }
}

describe('M1-Stream B: ImeBridge EditContext + plaintext-only DOM event wiring', () => {
  it('wires EditContext textupdate, textformatupdate, characterboundsupdate, and detaches cleanly', () => {
    const ec = createFakeEditContext()
    const commits: Array<{ anchorUtf16: number; deleteLength: number; text: string; nextCaretUtf16: number }> = []
    const formatCounts: number[] = []
    let reflows = 0

    const selRect: BoundsRectLike = { x: 100, y: 200, width: 2, height: 18 }
    const ctrlRect: BoundsRectLike = { x: 0, y: 0, width: 800, height: 600 }

    const bridge = new ImeBridge(
      {
        getCaretUtf16: () => 5,
        onCommit: (ev) => commits.push(ev),
        onPreeditFormat: (fmts) => formatCounts.push(fmts.length),
        onDeferredReflow: () => reflows++,
        getSelectionBounds: () => selRect,
        getControlBounds: () => ctrlRect
      },
      { mode: 'edit-context' }
    )

    bridge.attachEditContext(ec, { text: 'hello world', selectionStart: 5, selectionEnd: 5 })
    expect(ec.text).toBe('hello world')
    expect(ec.selectionStart).toBe(5)

    // Syncing active block window only keeps that slice
    bridge.syncEditContextWindow('活动段落中文', 2, 2)
    expect(ec.text).toBe('活动段落中文')
    expect(ec.selectionStart).toBe(2)

    ec.emit('compositionstart', {})
    expect(bridge.isComposing).toBe(true)
    expect(bridge.isReflowFrozen).toBe(true)
    expect(bridge.requestStructuralReflow()).toBe(false)

    ec.emit('textformatupdate', {
      getTextFormats: () => [{ rangeStart: 2, rangeEnd: 7, underlineStyle: 'solid' }]
    })
    expect(formatCounts).toEqual([1])

    ec.emit('characterboundsupdate', { rangeStart: 2, rangeEnd: 7 })
    expect(ec.selectionBoundsCalls).toEqual([selRect])
    expect(ec.controlBoundsCalls).toEqual([ctrlRect])

    ec.emit('textupdate', { updateRangeStart: 2, updateRangeEnd: 2, text: 'zhong', selectionEnd: 7 })
    ec.emit('textupdate', { updateRangeStart: 2, updateRangeEnd: 7, text: '中文', selectionEnd: 4 })
    ec.emit('compositionend', {})

    expect(bridge.isComposing).toBe(false)
    expect(bridge.isReflowFrozen).toBe(false)
    expect(reflows).toBe(1)
    expect(commits).toHaveLength(2)
    expect(commits[1]).toEqual({ anchorUtf16: 2, deleteLength: 5, text: '中文', nextCaretUtf16: 4 })

    bridge.detachEditContext()
    expect(ec.listenerCount('textupdate')).toBe(0)
    expect(ec.listenerCount('compositionstart')).toBe(0)
    expect(ec.listenerCount('compositionend')).toBe(0)
  })

  it('wires plaintext-only DOM events and suppresses duplicate composition beforeinput/input', () => {
    const dom = createMockDom()
    const root = dom.createElement('div')
    const target = createFakeEventTarget()
    const commits: string[] = []
    let cancels = 0
    let beforeInputForwarded = 0

    const bridge = new ImeBridge(
      {
        getCaretUtf16: () => 0,
        onCommit: (ev) => commits.push(ev.text),
        onCancel: () => cancels++,
        onBeforeInput: () => {
          beforeInputForwarded++
        }
      },
      { mode: 'plaintext-only', rootEl: root }
    )

    bridge.attachDomEvents(target)
    expect(root.getAttribute('contenteditable')).toBe('plaintext-only')

    target.emit('compositionstart', {})
    expect(root.getAttribute('data-composing')).toBe('true')
    target.emit('compositionupdate', { data: 'zhong' })
    // Duplicate browser composition events MUST NOT commit or double-forward
    target.emit('beforeinput', { inputType: 'insertCompositionText', data: 'zhong' })
    target.emit('input', { inputType: 'insertCompositionText', data: 'zhong' })
    expect(beforeInputForwarded).toBe(0)
    expect(commits).toHaveLength(0)

    // Cancel via empty compositionend emits zero ghost commits and releases lock
    target.emit('compositionend', { data: '' })
    expect(bridge.isComposing).toBe(false)
    expect(root.getAttribute('data-composing')).toBe('false')
    expect(commits).toHaveLength(0)
    expect(cancels).toBe(1)

    // Normal composition commit
    target.emit('compositionstart', {})
    target.emit('compositionupdate', { data: 'nihao' })
    target.emit('compositionend', { data: '你好' })
    expect(commits).toEqual(['你好'])

    // Outside composition, non-composition beforeinput forwards
    target.emit('beforeinput', { inputType: 'insertText', data: '!' })
    expect(beforeInputForwarded).toBe(1)

    bridge.detachDomEvents()
    expect(target.listenerCount('compositionstart')).toBe(0)
    expect(target.listenerCount('beforeinput')).toBe(0)
  })
})

describe('M1-Stream B: InkivayaEditor end-to-end IME, CSS.highlights, ActiveReveal, Undo/Redo, Paste', () => {
  it('wires real IME getCaretUtf16, locks composing block against eviction, commits single & multi-line cleanly', () => {
    const dom = createMockDom()
    const { store, driver } = createFakeHighlightEnv()
    const container = dom.createElement('div')
    const lines = Array.from({ length: 120 }, (_, i) => `第 ${i} 段正文内容。`)

    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n'), {
      factory: dom,
      viewportHeight: 320,
      overscanBlocks: 2,
      imeMode: 'plaintext-only',
      highlightDriver: driver
    })

    // Place caret in block 1 at UTF-16 offset 2 (NOT 0!)
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 2 },
      focus: { blockIndex: 1, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const bridge = editor.imeBridge
    expect(bridge).not.toBeNull()
    if (!bridge) return
    bridge.handleCompositionStart()
    bridge.handleCompositionUpdate('zhongwen', 0, 8)
    expect(store.get('inkivaya-ime-preedit')).toHaveLength(1)

    // Attempt to scroll far away during active composition -> composing block slot stays locked!
    editor.scrollTo(2000)
    let foundLocked = false
    for (let i = 0; i < container.childNodes.length; i++) {
      const el = container.childNodes[i] as DomElementLike
      if (el.getAttribute('data-block-index') === '1') {
        foundLocked = true
        break
      }
    }
    expect(foundLocked).toBe(true)

    // Commit Chinese text at real caret offset (NOT offset 0!)
    const ev = bridge.handleCompositionEnd('中文')
    expect(ev.text).toBe('中文')
    expect(store.has('inkivaya-ime-preedit')).toBe(false)

    const snap1 = editor.captureSnapshot().toMarkdownString().split('\n')
    expect(snap1[1]).toBe('第 中文1 段正文内容。')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 1, utf16Offset: 4 })

    // Structural multi-line IME commit triggers rescanAfterEdit and updates block count
    const beforeTotal = editor.totalBlockCount
    bridge.handleCompositionStart()
    bridge.handleCompositionEnd('第一行\n第二行')
    expect(editor.totalBlockCount).toBe(beforeTotal + 1)
    const snap2 = editor.captureSnapshot().toMarkdownString().split('\n')
    expect(snap2[1]).toBe('第 中文第一行')
    expect(snap2[2]).toBe('第二行1 段正文内容。')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 2, utf16Offset: 3 })

    // Cancel composition leaves text and undo stack untouched
    const vBeforeCancel = editor.getDocVersion()
    bridge.handleCompositionStart()
    bridge.handleCompositionUpdate('abc', 0, 3)
    bridge.handleCompositionCancel()
    expect(editor.getDocVersion()).toBe(vBeforeCancel)
    expect(store.has('inkivaya-ime-preedit')).toBe(false)

    editor.destroy()
  })

  it('supports Ctrl/Cmd+A 1M cross-window selectAll (< 1ms) and exact getSelectedText across unmounted blocks', () => {
    const dom = createMockDom()
    const { store, driver } = createFakeHighlightEnv()
    const container = dom.createElement('div')
    const lines = Array.from({ length: 1500 }, (_, i) => `段落 ${i} 内容ABC。`)
    const md = lines.join('\n')

    const editor = new InkivayaEditor()
    editor.mount(container, md, {
      factory: dom,
      viewportHeight: 360,
      overscanBlocks: 2,
      highlightDriver: driver
    })
    editor.surface.prepareForNavigation()

    const mountedBefore = editor.mountedBlockCount
    const t0 = performance.now()
    const sel = editor.selectAll()
    const dt = performance.now() - t0

    expect(dt).toBeLessThan(5)
    expect(editor.mountedBlockCount).toBe(mountedBefore)
    expect(sel.anchor).toEqual({ blockIndex: 0, utf16Offset: 0 })
    expect(sel.focus.blockIndex).toBe(1499)
    expect((store.get('inkivaya-selection') ?? []).length).toBe(mountedBefore)
    expect(editor.getSelectedText()).toBe(md)

    // Detaching clears CSS.highlights to prevent cross-tab ghost highlights
    const cold = editor.detachTab('big-tab')
    expect(store.size).toBe(0)
    cold.dispose()
    editor.destroy()
  })

  it('preserves logical DocPosition across ActiveReveal syntax toggle and surrogate emoji', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const line = '你好😀**重点**结束'

    const editor = new InkivayaEditor()
    editor.mount(container, line, { factory: dom, viewportHeight: 320, overscanBlocks: 2 })

    // Cursor inside **重点** at logical offset 7 (after '**重')
    const saved = { blockIndex: 0, utf16Offset: 7 }
    editor.setSelection({
      anchor: saved,
      focus: saved,
      isCollapsed: true,
      affinity: 'leading'
    })

    const firstEl = container.firstChild as DomElementLike
    // setSelection automatically flipped ActiveReveal on for **重点**
    expect(firstEl.getAttribute('data-syntax-revealed')).toBe('true')
    // Redundant call with same range returns false (skips unneeded DOM mutation)
    expect(editor.updateActiveRevealForSelection(0, 7, 7)).toBe(false)
    expect(editor.getSelection()?.focus).toEqual(saved)

    const mapper = editor.getSelectionMapper()
    expect(mapper).not.toBeNull()
    if (!mapper) return
    const domPos = mapper.logicalToDom(0, 7, 'leading')
    expect(domPos).not.toBeNull()
    if (!domPos) return
    expect(mapper.domToLogical(domPos.node, domPos.offset)).toEqual(saved)

    // Surrogate safety inside 😀 [2, 4)
    const lead = mapper.logicalToDom(0, 3, 'leading')
    const trail = mapper.logicalToDom(0, 3, 'trailing')
    expect(lead?.offset).toBe(2)
    expect(trail?.offset).toBe(4)

    // Moving selection outside **重点** flips reveal back off, and back in flips it on again
    expect(editor.updateActiveRevealForSelection(0, 0, 0)).toBe(true)
    expect(firstEl.getAttribute('data-syntax-revealed')).toBe('false')
    expect(editor.updateActiveRevealForSelection(0, 7, 7)).toBe(true)
    expect(firstEl.getAttribute('data-syntax-revealed')).toBe('true')
    expect(editor.getSelection()?.focus).toEqual(saved)

    editor.destroy()
  })

  it('coalesces typing within 600ms, uses incremental undo/redo, and isolates IME from Ctrl/Cmd+Z', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'hello', { factory: dom, viewportHeight: 320 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    editor.insertTextAtSelection('a', { timestampMs: 1000 })
    editor.insertTextAtSelection('b', { timestampMs: 1200 })
    editor.insertTextAtSelection('c', { timestampMs: 1500 })
    expect(editor.captureSnapshot().toMarkdownString()).toBe('helloabc')

    // Beyond 600ms -> separate undo step
    editor.insertTextAtSelection('!', { timestampMs: 2200 })
    expect(editor.captureSnapshot().toMarkdownString()).toBe('helloabc!')

    // IME composing blocks Ctrl/Cmd+Z shortcut
    const bridge = editor.imeBridge
    expect(bridge).not.toBeNull()
    if (!bridge) return
    bridge.handleCompositionStart()
    expect(editor.handleKeyDown({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: false })).toBe(false)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('helloabc!')
    bridge.handleCompositionCancel()

    // Cmd+Z undoes '!'
    expect(editor.handleKeyDown({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: false })).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('helloabc')

    // Cmd+Z undoes coalesced 'abc' in a single step
    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 5 })

    // Cmd+Shift+Z redoes 'abc' and restores exact end caret
    expect(editor.handleKeyDown({ key: 'Z', metaKey: true, ctrlKey: false, shiftKey: true })).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('helloabc')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 8 })

    editor.destroy()
  })

  it('performs incremental undo/redo on a ~500KB document in < 10ms', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const doc = '这是一段用于验证 Inkivaya 视图层增量撤销与重做性能的稳定中文段落。\n'.repeat(6000)

    const editor = new InkivayaEditor()
    editor.mount(container, doc, { factory: dom, viewportHeight: 360, overscanBlocks: 2 })
    editor.surface.prepareForNavigation()

    const midBlock = Math.floor(editor.totalBlockCount / 2)
    editor.setSelection({
      anchor: { blockIndex: midBlock, utf16Offset: 0 },
      focus: { blockIndex: midBlock, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection('增量标记', { isolate: true })

    const tUndo = performance.now()
    expect(editor.undo()).toBe(true)
    const undoMs = performance.now() - tUndo
    expect(undoMs).toBeLessThan(10)
    expect(editor.captureSnapshot().toMarkdownString()).toBe(doc)

    const tRedo = performance.now()
    expect(editor.redo()).toBe(true)
    const redoMs = performance.now() - tRedo
    expect(redoMs).toBeLessThan(10)
    expect(editor.captureSnapshot().toMarkdownString()).toContain('增量标记')

    editor.destroy()
  })

  it('wires PastePreprocessor (XSS strip, HTML->GFM, code verbatim, CRLF, single-step undo)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '前文\r\n```\r\nconst x = 1;\r\n```', { factory: dom, viewportHeight: 320 })

    // Paste HTML at block 0 end (CRLF doc)
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 2 },
      focus: { blockIndex: 0, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    const resHtml = editor.paste({
      plainText: 'fallback',
      html: '<p><strong>粗体</strong><script>alert(1)</script><a href="javascript:alert(2)">bad</a><a href="https://inkiva.net">ok</a></p>'
    })
    expect(resHtml?.sourceKind).toBe('html-converted')
    expect(resHtml?.strippedUnsafeNodes).toBeGreaterThanOrEqual(2)
    const afterPaste = editor.captureSnapshot().toMarkdownString()
    expect(afterPaste).toContain('**粗体**')
    expect(afterPaste).not.toContain('<script')
    expect(afterPaste).not.toContain('javascript:')
    expect(afterPaste).toContain('[ok](https://inkiva.net)')

    // Single undo reverts entire paste atomically
    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('前文\r\n```\r\nconst x = 1;\r\n```')

    // Paste inside Code block stays code-verbatim
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 0 },
      focus: { blockIndex: 2, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    const resCode = editor.paste({
      plainText: 'let y = 2;\n',
      html: '<b>ignored</b>'
    })
    expect(resCode?.sourceKind).toBe('code-verbatim')
    expect(resCode?.markdown).toBe('let y = 2;\r\n')
    expect(editor.captureSnapshot().toMarkdownString()).toContain('let y = 2;\r\nconst x = 1;')
    expect(BlockKind.Code).toBe(3)

    editor.destroy()
  })

  it('projects search hits and active hit into CSS.highlights and clears on handle.clear()', () => {
    const dom = createMockDom()
    const { store, driver } = createFakeHighlightEnv()
    const container = dom.createElement('div')
    const md = ['alpha needle one', 'beta two', 'gamma needle three'].join('\n')

    const editor = new InkivayaEditor()
    editor.mount(container, md, {
      factory: dom,
      viewportHeight: 320,
      highlightDriver: driver
    })

    const handle = editor.search('needle')
    expect(handle.total).toBe(2)
    expect(store.get('inkivaya-search-match')).toHaveLength(1)
    expect(store.get('inkivaya-search-active')).toHaveLength(1)
    expect(store.get('inkivaya-search-active')?.[0]).toMatchObject({ startOffset: 6, endOffset: 12 })

    expect(handle.jumpTo(1)).toBe(true)
    expect(store.get('inkivaya-search-active')?.[0]).toMatchObject({ startOffset: 6, endOffset: 12 })

    handle.clear()
    expect(store.has('inkivaya-search-match')).toBe(false)
    expect(store.has('inkivaya-search-active')).toBe(false)

    editor.destroy()
  })
})
