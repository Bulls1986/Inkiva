import { afterEach, describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import { JSDOM } from 'jsdom'

function setupDom(): {
  win: JSDOM['window']
  container: HTMLDivElement
  cleanup: () => void
} {
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const prevWindow = (globalThis as { window?: unknown }).window
  const prevDocument = (globalThis as { document?: unknown }).document
  const prevGetSelection = (globalThis as { getSelection?: unknown }).getSelection

  ;(globalThis as { window?: unknown }).window = dom.window
  ;(globalThis as { document?: unknown }).document = dom.window.document
  ;(globalThis as { getSelection?: unknown }).getSelection = () => dom.window.getSelection()

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)

  return {
    win: dom.window,
    container,
    cleanup: () => {
      container.remove()
      ;(globalThis as { window?: unknown }).window = prevWindow
      ;(globalThis as { document?: unknown }).document = prevDocument
      ;(globalThis as { getSelection?: unknown }).getSelection = prevGetSelection
      dom.window.close()
    }
  }
}

describe('Inkivaya grouped IME lock and undo/redo selection sync', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it.each([
    {
      name: 'fenced code block',
      groupMd: '```ts\nline1\nline2\nline3\n```',
      line2Block: 2,
      selector: 'pre.mu-fenced-code'
    },
    {
      name: 'table group',
      groupMd: '| A | B |\n| --- | --- |\n| r1c1 | r1c2 |',
      line2Block: 2,
      selector: 'table.mu-table'
    },
    {
      name: 'list group',
      groupMd: '- item 1\n- item 2\n- item 3',
      line2Block: 1,
      selector: 'ul.mu-bullet-list'
    },
    {
      name: 'math block',
      groupMd: '$$\na = 1\nb = 2\n$$',
      line2Block: 2,
      selector: 'figure.mu-math-block'
    },
    {
      name: 'html block',
      groupMd: '<div>\n<span>hi</span>\n</div>',
      line2Block: 1,
      selector: 'figure.mu-html-block'
    },
    {
      name: 'callout group',
      groupMd: '> [!NOTE]+ Title\n> body line 1\n> body line 2',
      line2Block: 1,
      selector: 'blockquote.mu-callout'
    }
  ])('keeps $name mounted when scrolling during active IME composition on line 2+', ({ groupMd, line2Block, selector }) => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const tail = Array.from({ length: 120 }, (_, i) => `para ${i}`).join('\n\n')
    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], `${groupMd}\n\n${tail}\n`, {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      viewportHeight: 300
    })

    expect(container.querySelector(selector)).not.toBeNull()
    editor.setSelection({
      anchor: { blockIndex: line2Block, utf16Offset: 1 },
      focus: { blockIndex: line2Block, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    ;(editor as unknown as { _imeBridge: { handleCompositionStart(): void; handleCompositionCancel(): void } })._imeBridge.handleCompositionStart()

    editor.scrollTo(4000)

    expect(container.querySelector(selector)).not.toBeNull()
    ;(editor as unknown as { _imeBridge: { handleCompositionCancel(): void } })._imeBridge.handleCompositionCancel()
  })

  it('syncs .mu-active and DOM selection on single-block undo and redo after caret moves elsewhere', () => {
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], 'hello world\n\nsecond line\n', {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      viewportHeight: 400
    })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection('X')

    // Move caret to another mounted block before undoing
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 6 },
      focus: { blockIndex: 2, utf16Offset: 6 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const p0 = container.querySelector('p[data-block-index="0"]')!
    const p2 = container.querySelector('p[data-block-index="2"]')!
    expect(p2.classList.contains('mu-active')).toBe(true)

    expect(editor.undo()).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 5 })
    expect(p0.classList.contains('mu-active')).toBe(true)
    expect(p2.classList.contains('mu-active')).toBe(false)
    expect(win.getSelection()?.anchorNode?.textContent).toBe('hello world')
    expect(win.getSelection()?.anchorOffset).toBe(5)

    // Move caret away again before redoing
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 3 },
      focus: { blockIndex: 2, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.redo()).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 6 })
    expect(p0.classList.contains('mu-active')).toBe(true)
    expect(p2.classList.contains('mu-active')).toBe(false)
    expect(win.getSelection()?.anchorNode?.textContent).toBe('helloX world')
    expect(win.getSelection()?.anchorOffset).toBe(6)
  })

  it('replaces forward and backward selection on plaintext-only IME composition commit and preserves undo selection', () => {
    const prevEditContext = (globalThis as { EditContext?: unknown }).EditContext
    delete (globalThis as { EditContext?: unknown }).EditContext
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
      if (prevEditContext === undefined) {
        delete (globalThis as { EditContext?: unknown }).EditContext
      } else {
        ;(globalThis as { EditContext?: unknown }).EditContext = prevEditContext
      }
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], 'hello world', {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      imeMode: 'plaintext-only',
      viewportHeight: 400
    })

    // Forward selection: "world" (6..11)
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 6 },
      focus: { blockIndex: 0, utf16Offset: 11 },
      isCollapsed: false,
      affinity: 'trailing'
    })
    container.dispatchEvent(new win.CompositionEvent('compositionstart', { data: '' }))
    container.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'nihao' }))
    container.dispatchEvent(new win.CompositionEvent('compositionend', { data: '你好' }))

    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello 你好')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 8 })
    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello world')
    expect(editor.getSelection()?.anchor).toEqual({ blockIndex: 0, utf16Offset: 6 })
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 11 })

    // Backward selection: "world" (11..6)
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 11 },
      focus: { blockIndex: 0, utf16Offset: 6 },
      isCollapsed: false,
      affinity: 'leading'
    })
    container.dispatchEvent(new win.CompositionEvent('compositionstart', { data: '' }))
    container.dispatchEvent(new win.CompositionEvent('compositionend', { data: '世界' }))

    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello 世界')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 8 })
  })

  it('syncs DOM selection and .mu-active on EditContext compositionend and preserves bytes on non-contiguous textupdate', () => {
    class FakeEditContext {
      text = ''
      selectionStart = 0
      selectionEnd = 0
      private readonly _listeners = new Map<string, Array<(ev: unknown) => void>>()

      addEventListener(type: string, listener: (ev: unknown) => void): void {
        const list = this._listeners.get(type) ?? []
        list.push(listener)
        this._listeners.set(type, list)
      }

      removeEventListener(type: string, listener: (ev: unknown) => void): void {
        const list = this._listeners.get(type)
        if (!list) return
        const idx = list.indexOf(listener)
        if (idx >= 0) list.splice(idx, 1)
      }

      updateText(start: number, end: number, text: string): void {
        this.text = this.text.slice(0, start) + text + this.text.slice(end)
      }

      updateSelection(start: number, end: number): void {
        this.selectionStart = start
        this.selectionEnd = end
      }

      emit(type: string, ev: unknown = {}): void {
        for (const fn of [...(this._listeners.get(type) ?? [])]) {
          fn(ev)
        }
      }
    }

    const prevEditContext = (globalThis as { EditContext?: unknown }).EditContext
    ;(globalThis as { EditContext?: unknown }).EditContext = FakeEditContext
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
      if (prevEditContext === undefined) {
        delete (globalThis as { EditContext?: unknown }).EditContext
      } else {
        ;(globalThis as { EditContext?: unknown }).EditContext = prevEditContext
      }
    })

    ;(container as unknown as { editContext: FakeEditContext | null }).editContext = null
    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], 'abcdef', {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      imeMode: 'edit-context',
      viewportHeight: 400
    })

    const ec = (container as unknown as { editContext: FakeEditContext }).editContext
    expect(ec).toBeInstanceOf(FakeEditContext)

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 1 },
      focus: { blockIndex: 0, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    // Move DOM selection elsewhere so commit MUST actively resync it
    const sel = win.getSelection()
    const textNode = container.querySelector('p[data-block-index="0"]')?.firstChild
    expect(sel).toBeTruthy()
    expect(textNode).toBeTruthy()
    if (!sel || !textNode) return
    const staleRange = win.document.createRange()
    staleRange.setStart(textNode, 0)
    staleRange.collapse(true)
    sel.removeAllRanges()
    sel.addRange(staleRange)

    ec.emit('compositionstart')
    ec.emit('textupdate', {
      updateRangeStart: 1,
      updateRangeEnd: 1,
      text: 'XY',
      selectionStart: 3,
      selectionEnd: 3
    })
    // Non-contiguous jump (byteOffset 5 > prevEnd 3) MUST NOT drop 'bc'
    ec.emit('textupdate', {
      updateRangeStart: 5,
      updateRangeEnd: 6,
      text: 'Z',
      selectionStart: 6,
      selectionEnd: 6
    })
    ec.emit('compositionend')

    expect(editor.captureSnapshot().toMarkdownString()).toBe('aXYbcZef')
    expect(win.getSelection()?.anchorNode?.textContent).toBe('aXYbcZef')
    expect(win.getSelection()?.anchorOffset).toBe(6)
    expect(container.querySelector('p[data-block-index="0"]')?.classList.contains('mu-active')).toBe(true)
  })

  it('syncs DOM selection and .mu-active on EditContext no-op compositionend (bytesEqual branch)', () => {
    class FakeEditContext {
      text = ''
      selectionStart = 0
      selectionEnd = 0
      private readonly _listeners = new Map<string, Array<(ev: unknown) => void>>()

      addEventListener(type: string, listener: (ev: unknown) => void): void {
        const list = this._listeners.get(type) ?? []
        list.push(listener)
        this._listeners.set(type, list)
      }

      removeEventListener(type: string, listener: (ev: unknown) => void): void {
        const list = this._listeners.get(type)
        if (!list) return
        const idx = list.indexOf(listener)
        if (idx >= 0) list.splice(idx, 1)
      }

      updateText(start: number, end: number, text: string): void {
        this.text = this.text.slice(0, start) + text + this.text.slice(end)
      }

      updateSelection(start: number, end: number): void {
        this.selectionStart = start
        this.selectionEnd = end
      }

      emit(type: string, ev: unknown = {}): void {
        for (const fn of [...(this._listeners.get(type) ?? [])]) {
          fn(ev)
        }
      }
    }

    const prevEditContext = (globalThis as { EditContext?: unknown }).EditContext
    ;(globalThis as { EditContext?: unknown }).EditContext = FakeEditContext
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
      if (prevEditContext === undefined) {
        delete (globalThis as { EditContext?: unknown }).EditContext
      } else {
        ;(globalThis as { EditContext?: unknown }).EditContext = prevEditContext
      }
    })

    ;(container as unknown as { editContext: FakeEditContext | null }).editContext = null
    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], 'abcdef', {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      imeMode: 'edit-context',
      viewportHeight: 400
    })

    const ec = (container as unknown as { editContext: FakeEditContext }).editContext
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 2 },
      focus: { blockIndex: 0, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    const sel = win.getSelection()
    const textNode = container.querySelector('p[data-block-index="0"]')?.firstChild
    expect(sel).toBeTruthy()
    expect(textNode).toBeTruthy()
    if (!sel || !textNode) return
    const staleRange = win.document.createRange()
    staleRange.setStart(textNode, 0)
    staleRange.collapse(true)
    sel.removeAllRanges()
    sel.addRange(staleRange)

    ec.emit('compositionstart')
    ec.emit('textupdate', {
      updateRangeStart: 2,
      updateRangeEnd: 2,
      text: 'Z',
      selectionStart: 3,
      selectionEnd: 3
    })
    // Delete preview back to original bytes so flushEditContextComposition takes bytesEqual branch
    ec.emit('textupdate', {
      updateRangeStart: 2,
      updateRangeEnd: 3,
      text: '',
      selectionStart: 2,
      selectionEnd: 2
    })
    ec.emit('compositionend')

    expect(editor.captureSnapshot().toMarkdownString()).toBe('abcdef')
    expect(win.getSelection()?.anchorNode?.textContent).toBe('abcdef')
    expect(win.getSelection()?.anchorOffset).toBe(2)
    expect(container.querySelector('p[data-block-index="0"]')?.classList.contains('mu-active')).toBe(true)
  })

  it('isolates replaceBlockText transaction, guards IME composition, and clamps/syncs caret and DOM selection', () => {
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], 'hello world', {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      viewportHeight: 400
    })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 11 },
      focus: { blockIndex: 0, utf16Offset: 11 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    // Recent typing within coalesce window
    editor.insertTextAtSelection('!')
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello world!')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 12 })

    // Guard during active IME composition
    editor.imeBridge?.handleCompositionStart()
    editor.replaceBlockText(0, 'blocked')
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello world!')
    editor.imeBridge?.handleCompositionCancel()

    // Shorter replacement clamps out-of-bounds caret and isolates undo step
    editor.replaceBlockText(0, 'hi')
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hi')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 2 })
    expect(win.getSelection()?.anchorNode?.textContent).toBe('hi')
    expect(win.getSelection()?.anchorOffset).toBe(2)

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello world!')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 12 })

    expect(editor.redo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hi')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 2 })
  })
})
