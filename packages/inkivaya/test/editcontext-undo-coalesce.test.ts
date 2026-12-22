import { afterEach, describe, expect, it } from 'vitest'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'
import { type EditContextLike } from '../src/view/imeBridge'

type Listener = (ev: unknown) => void

class FakeEditContext implements EditContextLike {
  text = ''
  selectionStart = 0
  selectionEnd = 0
  private readonly _listeners = new Map<string, Listener[]>()

  addEventListener(type: string, listener: Listener): void {
    const list = this._listeners.get(type) ?? []
    list.push(listener)
    this._listeners.set(type, list)
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.indexOf(listener)
    if (idx >= 0) list.splice(idx, 1)
  }

  updateText(rangeStart: number, rangeEnd: number, text: string): void {
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
  }

  updateSelection(start: number, end: number): void {
    this.selectionStart = start
    this.selectionEnd = end
  }

  emitTextUpdate(updateRangeStart: number, updateRangeEnd: number, text: string): void {
    this.text = this.text.slice(0, updateRangeStart) + text + this.text.slice(updateRangeEnd)
    const caret = updateRangeStart + text.length
    this.selectionStart = caret
    this.selectionEnd = caret
    for (const fn of [...(this._listeners.get('textupdate') ?? [])]) {
      fn({
        updateRangeStart,
        updateRangeEnd,
        text,
        selectionStart: caret,
        selectionEnd: caret
      })
    }
  }
}

function createDom(): {
  factory: DomFactoryLike
  createContainer: () => DomElementLike & {
    editContext?: EditContextLike | null
    addEventListener: (type: string, fn: Listener) => void
    removeEventListener: (type: string, fn: Listener) => void
    dispatch: (type: string, ev?: unknown) => void
  }
} {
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

  const makeEl = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    return {
      tagName: tag.toUpperCase(),
      get firstChild() {
        return children[0] ?? null
      },
      childNodes: children,
      get textContent() {
        return children
          .map((c) => ('replaceData' in c ? c.data : (c.textContent ?? '')))
          .join('')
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
        children.push(child)
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(
        node: T,
        ref: DomTextLike | DomElementLike | null
      ): T {
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx >= 0) children.splice(idx, 1)
        return child
      }
    }
  }

  const factory: DomFactoryLike = { createElement: makeEl, createTextNode: makeText }
  const createContainer = () => {
    const base = makeEl('div')
    const listeners = new Map<string, Listener[]>()
    return Object.assign(base, {
      editContext: null as EditContextLike | null,
      addEventListener(type: string, fn: Listener) {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      removeEventListener(type: string, fn: Listener) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type: string, ev: unknown = {}) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn(ev)
        }
      }
    })
  }
  return { factory, createContainer }
}

const origEditContext = (globalThis as { EditContext?: unknown }).EditContext

afterEach(() => {
  if (origEditContext === undefined) {
    delete (globalThis as { EditContext?: unknown }).EditContext
  } else {
    ;(globalThis as { EditContext?: unknown }).EditContext = origEditContext
  }
})

describe('B-3l: EditContext typing undo coalescing', () => {
  it('coalesces rapid non-composing EditContext textupdate keystrokes into one undo step while keeping isolated patches separate', () => {
    ;(globalThis as { EditContext?: unknown }).EditContext = FakeEditContext
    const { factory, createContainer } = createDom()
    const container = createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container, 'alpha', { factory, viewportHeight: 320 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const ec = container.editContext as FakeEditContext
    expect(ec).toBeInstanceOf(FakeEditContext)

    const typed = ' MARKERA end'
    for (let i = 0; i < typed.length; i++) {
      const pos = 5 + i
      ec.emitTextUpdate(pos, pos, typed[i])
    }
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha MARKERA end')

    // AI / programmatic isolated write must remain its own undo boundary
    editor.insertTextAtSelection('!', { isolate: true })
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha MARKERA end!')

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha MARKERA end')

    // Single undo must revert the entire coalesced EditContext typing burst
    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha')

    editor.destroy()
  })

  it('keeps plaintext-only compositionend isolated from surrounding typing', () => {
    delete (globalThis as { EditContext?: unknown }).EditContext
    const { factory, createContainer } = createDom()
    const container = createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container, 'alpha', { factory, viewportHeight: 320 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    editor.insertTextAtSelection(' ')
    container.dispatch('compositionstart', { data: '' })
    container.dispatch('compositionupdate', { data: '中' })
    container.dispatch('compositionend', { data: '中文' })
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha 中文')

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha ')

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('alpha')

    editor.destroy()
  })

  it('does not auto-pair intraword underscore so typing QA_MARKER undoes and redoes completely without leaving QA__', () => {
    ;(globalThis as { EditContext?: unknown }).EditContext = FakeEditContext
    const { factory, createContainer } = createDom()
    const container = createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container, 'mixed paragraph', { factory, viewportHeight: 320 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const ec = container.editContext as FakeEditContext
    const typed = 'QA_MARKER '
    for (let i = 0; i < typed.length; i++) {
      ec.emitTextUpdate(i, i, typed[i])
    }
    expect(editor.captureSnapshot().toMarkdownString()).toBe('QA_MARKER mixed paragraph')

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('mixed paragraph')

    expect(editor.redo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('QA_MARKER mixed paragraph')

    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('mixed paragraph')

    editor.destroy()
  })
})
