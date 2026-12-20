import { describe, expect, it } from 'vitest'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'

type EventHandler = (ev: unknown) => void

interface EventfulElement extends DomElementLike {
  addEventListener(type: string, handler: EventHandler): void
  removeEventListener(type: string, handler: EventHandler): void
  dispatch(type: string, ev: unknown): void
  focused: boolean
  editContext?: MockEditContext | null
}

class MockEditContext {
  text = ''
  selectionStart = 0
  selectionEnd = 0
  private readonly listeners = new Map<string, EventHandler[]>()

  addEventListener(type: string, handler: EventHandler): void {
    const list = this.listeners.get(type) ?? []
    list.push(handler)
    this.listeners.set(type, list)
  }

  removeEventListener(type: string, handler: EventHandler): void {
    const list = this.listeners.get(type)
    if (!list) return
    const idx = list.indexOf(handler)
    if (idx !== -1) list.splice(idx, 1)
  }

  updateText(rangeStart: number, rangeEnd: number, text: string): void {
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
  }

  updateSelection(selectionStart: number, selectionEnd: number): void {
    this.selectionStart = selectionStart
    this.selectionEnd = selectionEnd
  }

  emit(type: string, ev: unknown): void {
    for (const handler of [...(this.listeners.get(type) ?? [])]) {
      handler(ev)
    }
  }

  typeTextUpdate(rangeStart: number, rangeEnd: number, text: string): void {
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
    this.selectionStart = rangeStart + text.length
    this.selectionEnd = this.selectionStart
    this.emit('textupdate', {
      updateRangeStart: rangeStart,
      updateRangeEnd: rangeEnd,
      text,
      selectionStart: this.selectionStart,
      selectionEnd: this.selectionEnd
    })
  }
}

function createInteractiveDom() {
  const makeText = (initial: string): DomTextLike => {
    const node: DomTextLike = {
      data: initial,
      get length() {
        return node.data.length
      },
      replaceData(offset: number, count: number, data: string) {
        node.data = node.data.slice(0, offset) + data + node.data.slice(offset + count)
      }
    }
    return node
  }

  const makeEl = (tag: string): EventfulElement => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const listeners = new Map<string, EventHandler[]>()
    const el: EventfulElement = {
      tagName: tag.toUpperCase(),
      focused: false,
      get firstChild() {
        return children[0] ?? null
      },
      childNodes: children,
      get textContent() {
        return children.map((c) => ('replaceData' in c ? c.data : (c.textContent ?? ''))).join('')
      },
      set textContent(val: string | null) {
        children.length = 0
        if (val) children.push(makeText(val))
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value)
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        children.push(child)
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(
        node: T,
        ref: DomTextLike | DomElementLike | null
      ): T {
        const prev = children.indexOf(node)
        if (prev !== -1) children.splice(prev, 1)
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        return child
      },
      focus() {
        el.focused = true
      },
      addEventListener(type: string, handler: EventHandler) {
        const list = listeners.get(type) ?? []
        list.push(handler)
        listeners.set(type, list)
      },
      removeEventListener(type: string, handler: EventHandler) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx !== -1) list.splice(idx, 1)
      },
      dispatch(type: string, ev: unknown) {
        for (const handler of [...(listeners.get(type) ?? [])]) {
          handler(ev)
        }
      }
    }
    return el
  }

  const factory: DomFactoryLike = {
    createElement: makeEl,
    createTextNode: makeText
  }
  return { factory, makeEl }
}

function getMarkdown(editor: InkivayaEditor): string {
  const snap = editor.captureSnapshot()
  const md = snap.toMarkdownString()
  snap.release()
  return md
}

function typeViaBeforeInput(container: EventfulElement, text: string): void {
  for (const ch of text) {
    container.dispatch('beforeinput', {
      inputType: 'insertText',
      data: ch,
      preventDefault: () => {}
    })
  }
}

describe('M3-Stream B-3s: Typora auto-pair, fenced code body click & structured block keyboard', () => {
  it('pairs brackets and quotes, absorbs typed closer, and deletes empty pair on Backspace', () => {
    const dom = createInteractiveDom()
    const container = dom.makeEl('div') as EventfulElement & { style: { cursor?: string } }
    container.style = {}
    const editor = new InkivayaEditor()
    editor.mount(container, 'seed', { factory: dom.factory, imeMode: 'plaintext-only' })
    expect(container.style.cursor).toBe('text')
    editor.handleKeyDown({ key: 'End' })

    typeViaBeforeInput(container, '(')
    expect(getMarkdown(editor)).toBe('seed()')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 5 })

    typeViaBeforeInput(container, 'abc)')
    expect(getMarkdown(editor)).toBe('seed(abc)')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 9 })

    typeViaBeforeInput(container, '"')
    expect(getMarkdown(editor)).toBe('seed(abc)""')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 10 })

    // Backspace inside empty quote pair deletes both quotes atomically
    expect(editor.handleKeyDown({ key: 'Backspace' })).toBe(true)
    expect(getMarkdown(editor)).toBe('seed(abc)')
    expect(editor.undo()).toBe(true)
    expect(getMarkdown(editor)).toBe('seed(abc)""')

    // Respects setOptions disabling bracket/quote pairing
    editor.setOptions({ autoPairBracket: false, autoPairQuote: false })
    editor.handleKeyDown({ key: 'End' })
    typeViaBeforeInput(container, '[')
    expect(getMarkdown(editor)).toBe('seed(abc)""[')

    editor.destroy()
  })

  it('pairs Markdown markers (*, _, ~, $), skips ^ and escaped markers, and respects option toggle', () => {
    const dom = createInteractiveDom()
    const container = dom.makeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'seed ', { factory: dom.factory, imeMode: 'plaintext-only' })

    for (const [marker, expected] of [
      ['*', 'seed **'],
      ['_', 'seed __'],
      ['~', 'seed ~~'],
      ['$', 'seed $$']
    ] as const) {
      editor.setContent('seed ')
      editor.handleKeyDown({ key: 'End' })
      typeViaBeforeInput(container, marker)
      expect(getMarkdown(editor)).toBe(expected)
      expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 6 })
    }

    // ^ is not auto-paired
    editor.setContent('seed ')
    editor.handleKeyDown({ key: 'End' })
    typeViaBeforeInput(container, '^')
    expect(getMarkdown(editor)).toBe('seed ^')

    // Escaped marker is not auto-paired
    editor.setContent('seed ')
    editor.handleKeyDown({ key: 'End' })
    typeViaBeforeInput(container, '\\*')
    expect(getMarkdown(editor)).toBe('seed \\*')

    // Option toggle disables pairing
    editor.setOptions({ autoPairMarkdownSyntax: false })
    editor.setContent('seed ')
    editor.handleKeyDown({ key: 'End' })
    typeViaBeforeInput(container, '*')
    expect(getMarkdown(editor)).toBe('seed *')

    editor.destroy()
  })

  it('wraps selected text with Markdown marker and keeps inner text selected (EditContext & plaintext)', () => {
    // 1. Plaintext path
    const dom1 = createInteractiveDom()
    const c1 = dom1.makeEl('div')
    const e1 = new InkivayaEditor()
    e1.mount(c1, 'seed', { factory: dom1.factory, imeMode: 'plaintext-only' })
    e1.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 4 },
      isCollapsed: false,
      affinity: 'trailing'
    })
    typeViaBeforeInput(c1, '*')
    expect(getMarkdown(e1)).toBe('*seed*')
    expect(e1.getSelectedText()).toBe('seed')
    e1.destroy()

    // 2. EditContext path
    const prevEC = (globalThis as { EditContext?: unknown }).EditContext
    ;(globalThis as { EditContext?: unknown }).EditContext = MockEditContext
    try {
      const dom2 = createInteractiveDom()
      const c2 = dom2.makeEl('div')
      c2.editContext = null
      const e2 = new InkivayaEditor()
      e2.mount(c2, 'seed', { factory: dom2.factory, imeMode: 'edit-context' })
      e2.setSelection({
        anchor: { blockIndex: 0, utf16Offset: 0 },
        focus: { blockIndex: 0, utf16Offset: 4 },
        isCollapsed: false,
        affinity: 'trailing'
      })
      const ec = c2.editContext as MockEditContext
      ec.typeTextUpdate(0, 4, '*')
      expect(getMarkdown(e2)).toBe('*seed*')
      expect(e2.getSelectedText()).toBe('seed')
      expect(ec.text).toBe('*seed*')
      expect(ec.selectionStart).toBe(1)
      expect(ec.selectionEnd).toBe(5)
      e2.destroy()
    } finally {
      if (prevEC === undefined) {
        delete (globalThis as { EditContext?: unknown }).EditContext
      } else {
        ;(globalThis as { EditContext?: unknown }).EditContext = prevEC
      }
    }
  })

  it('clicks into fenced code body line and disables auto-pairing inside code blocks', () => {
    const dom = createInteractiveDom()
    const container = dom.makeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '```js\nseed\n```\n', { factory: dom.factory, imeMode: 'plaintext-only' })

    const pre = Array.from(container.childNodes).find(
      (n): n is EventfulElement => 'tagName' in n && n.tagName === 'PRE'
    )
    expect(pre).toBeDefined()
    const codeEl = pre
      ? Array.from(pre.childNodes).find(
        (n): n is EventfulElement => 'tagName' in n && n.tagName === 'CODE'
      )
      : undefined
    const bodySpan = codeEl
      ? Array.from(codeEl.childNodes).find(
        (n): n is EventfulElement =>
          'getAttribute' in n && n.getAttribute('data-code-body') === 'true'
      )
      : undefined
    expect(bodySpan).toBeDefined()

    // Attach parent pointers so click bubble walk matches real browser DOM
    ;(bodySpan as EventfulElement & { parentElement?: unknown }).parentElement = codeEl
    ;(codeEl as EventfulElement & { parentElement?: unknown }).parentElement = pre
    ;(pre as EventfulElement & { parentElement?: unknown }).parentElement = container

    container.dispatch('click', { target: bodySpan })
    expect(editor.getSelection()?.focus.blockIndex).toBe(1)

    editor.handleKeyDown({ key: 'End' })
    typeViaBeforeInput(container, '*')
    expect(getMarkdown(editor)).toBe('```js\nseed*\n```\n')
    expect(getMarkdown(editor)).not.toContain('seed**')

    editor.destroy()
  })

  it('does not auto-pair during IME composition and commits CJK text afterward', () => {
    const dom = createInteractiveDom()
    const container = dom.makeEl('div') as EventfulElement & { style: { cursor?: string } }
    container.style = {}
    const editor = new InkivayaEditor()
    editor.mount(container, 'seed', { factory: dom.factory, imeMode: 'plaintext-only' })
    expect(container.style.cursor).toBe('text')
    editor.handleKeyDown({ key: 'End' })

    container.dispatch('compositionstart', {})
    container.dispatch('beforeinput', {
      inputType: 'insertCompositionText',
      data: '*',
      preventDefault: () => {}
    })
    expect(getMarkdown(editor)).toBe('seed')

    container.dispatch('compositionend', { data: '你' })
    expect(getMarkdown(editor)).toBe('seed你')
    editor.destroy()
  })

  it('promotes nested list item on Backspace without dropping text (undoable)', () => {
    const dom = createInteractiveDom()
    const container = dom.makeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- parent\n  - child\n', { factory: dom.factory, imeMode: 'plaintext-only' })

    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 0 },
      focus: { blockIndex: 1, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'leading'
    })
    expect(editor.handleKeyDown({ key: 'Backspace' })).toBe(true)
    expect(getMarkdown(editor)).toBe('- parent\n- child\n')

    expect(editor.undo()).toBe(true)
    expect(getMarkdown(editor)).toBe('- parent\n  - child\n')
    editor.destroy()
  })

  it('changes only the selected blockquote paragraph depth on Tab / Shift+Tab (undoable)', () => {
    const dom = createInteractiveDom()
    const container = dom.makeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '> first\n>\n> second\n\noutside\n', {
      factory: dom.factory,
      imeMode: 'plaintext-only'
    })

    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 2 },
      focus: { blockIndex: 2, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(getMarkdown(editor)).toBe('> first\n>\n> > second\n\noutside\n')

    expect(editor.handleKeyDown({ key: 'Tab', shiftKey: true })).toBe(true)
    expect(getMarkdown(editor)).toBe('> first\n>\n> second\n\noutside\n')

    // Single-step undo restores previous depth
    expect(editor.undo()).toBe(true)
    expect(getMarkdown(editor)).toBe('> first\n>\n> > second\n\noutside\n')
    editor.destroy()
  })
})
