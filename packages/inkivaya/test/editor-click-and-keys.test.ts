import { describe, expect, it } from 'vitest'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'

type EventHandler = (ev: unknown) => void

interface EventfulElement extends DomElementLike {
  addEventListener(type: string, handler: EventHandler): void
  removeEventListener(type: string, handler: EventHandler): void
  dispatch(type: string, ev: unknown): void
  focused: boolean
}

function createInteractiveMockDom() {
  const createText = (data: string): DomTextLike => {
    const node: DomTextLike = {
      data,
      get length() {
        return node.data.length
      },
      replaceData(offset, count, next) {
        node.data = node.data.slice(0, offset) + next + node.data.slice(offset + count)
      }
    }
    return node
  }

  const createEl = (tag: string): EventfulElement => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const listeners = new Map<string, EventHandler[]>()
    const el: EventfulElement = {
      tagName: tag.toUpperCase(),
      focused: false,
      get textContent() {
        return children.map((c) => ('data' in c ? c.data : (c.textContent ?? ''))).join('')
      },
      set textContent(val) {
        children.length = 0
        if (val) children.push(createText(val))
      },
      get firstChild() {
        return children[0] ?? null
      },
      get childNodes() {
        return children
      },
      setAttribute(name, value) {
        attrs.set(name, value)
      },
      getAttribute(name) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name) {
        attrs.delete(name)
      },
      appendChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        children.push(child)
        return child
      },
      insertBefore(node, ref) {
        const prev = children.indexOf(node)
        if (prev !== -1) children.splice(prev, 1)
        if (!ref) {
          children.push(node)
        } else {
          const idx = children.indexOf(ref)
          if (idx === -1) children.push(node)
          else children.splice(idx, 0, node)
        }
        return node
      },
      removeChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        return child
      },
      focus() {
        el.focused = true
      },
      addEventListener(type, handler) {
        const list = listeners.get(type) ?? []
        list.push(handler)
        listeners.set(type, list)
      },
      removeEventListener(type, handler) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx !== -1) list.splice(idx, 1)
      },
      dispatch(type, ev) {
        for (const handler of [...(listeners.get(type) ?? [])]) {
          handler(ev)
        }
      }
    }
    return el
  }

  const factory: DomFactoryLike = {
    createElement: createEl,
    createTextNode: createText
  }
  return { factory, createEl }
}

describe('InkivayaEditor click caret placement and desktop keyboard editing', () => {
  it('moves caret to end of last block when clicking container whitespace (not offset 0)', () => {
    const dom = createInteractiveMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '# Title\n\nSecond paragraph', { factory: dom.factory })

    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 0 })

    container.dispatch('click', { target: container })
    expect(container.focused).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 2, utf16Offset: 'Second paragraph'.length })

    editor.insertTextAtSelection('!')
    const snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toBe('# Title\n\nSecond paragraph!')
    snap.release()
    editor.destroy()
  })

  it('places caret inside clicked block when clicking a block element', () => {
    const dom = createInteractiveMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'First\nSecond\nThird', { factory: dom.factory })

    const secondBlock = Array.from(container.childNodes).find(
      (node): node is EventfulElement =>
        'getAttribute' in node && node.getAttribute('data-block-index') === '1'
    )
    expect(secondBlock).toBeDefined()

    container.dispatch('click', { target: secondBlock })
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 1, utf16Offset: 'Second'.length })
    editor.destroy()
  })

  it('handles Backspace, Delete, Enter, ArrowLeft/Right (surrogate-safe), Home, and End', () => {
    const dom = createInteractiveMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'a😀b', { factory: dom.factory })

    expect(editor.handleKeyDown({ key: 'End' })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 4 })

    expect(editor.handleKeyDown({ key: 'ArrowLeft' })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 3 })

    // Surrogate pair 😀 occupies [1, 3): ArrowLeft jumps over both code units
    expect(editor.handleKeyDown({ key: 'ArrowLeft' })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 1 })

    expect(editor.handleKeyDown({ key: 'ArrowRight' })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 3 })

    expect(editor.handleKeyDown({ key: 'Backspace' })).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('ab')

    expect(editor.handleKeyDown({ key: 'Home' })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 0 })

    expect(editor.handleKeyDown({ key: 'Delete' })).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('b')

    expect(editor.handleKeyDown({ key: 'End' })).toBe(true)
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    editor.insertTextAtSelection('next')
    const snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toBe('b\nnext')
    snap.release()
    editor.destroy()
  })

  it('ignores non-Escape navigation/edit keys during active IME composition', () => {
    const dom = createInteractiveMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'hello', { factory: dom.factory, imeMode: 'plaintext-only' })
    container.dispatch('compositionstart', {})

    expect(editor.handleKeyDown({ key: 'Backspace' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'ArrowLeft' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'Home' })).toBe(false)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello')
    editor.destroy()
  })

  it('resolves click offset inside nested inline child nodes instead of jumping to end of paragraph', () => {
    const dom = createInteractiveMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'prefix **bold** suffix', { factory: dom.factory })

    const pEl = Array.from(container.childNodes).find(
      (node): node is EventfulElement =>
        'getAttribute' in node && node.getAttribute('data-block-index') === '0'
    )
    expect(pEl).toBeDefined()
    if (!pEl) {
      editor.destroy()
      return
    }

    // Find a text node after the first child (e.g. inside <strong> or trailing text)
    let clickedNode: DomTextLike | null = null
    const findSecondText = (el: DomElementLike): void => {
      for (const ch of el.childNodes) {
        if ('replaceData' in ch) {
          if (ch !== pEl.firstChild && ch.data.includes('suffix')) {
            clickedNode = ch
            return
          }
        } else {
          ;(ch as DomElementLike & { parentElement?: unknown }).parentElement = el
          findSecondText(ch)
          if (clickedNode) return
        }
      }
    }
    ;(pEl as DomElementLike & { parentElement?: unknown }).parentElement = container
    findSecondText(pEl)
    expect(clickedNode).not.toBeNull()
    ;(clickedNode as DomTextLike & { parentElement?: unknown }).parentElement = pEl

    const origGetSelection = (globalThis as { getSelection?: unknown }).getSelection
    ;(globalThis as { getSelection?: unknown }).getSelection = () => ({
      isCollapsed: true,
      anchorNode: clickedNode,
      anchorOffset: 2,
      toString: () => ''
    })
    try {
      container.dispatch('click', { target: pEl })
      const focus = editor.getSelection()?.focus
      expect(focus?.blockIndex).toBe(0)
      expect(focus?.utf16Offset).toBeLessThan('prefix **bold** suffix'.length)
    } finally {
      if (origGetSelection === undefined) {
        delete (globalThis as { getSelection?: unknown }).getSelection
      } else {
        ;(globalThis as { getSelection?: unknown }).getSelection = origGetSelection
      }
      editor.destroy()
    }
  })

  it('ignores keydown events targeting .mu-diagram-toolbar or [data-inkiva-ui-chrome="true"] so Enter does not split prose', () => {
    const dom = createInteractiveMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'hello world', { factory: dom.factory })
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const mockToolbarBtn = {
      closest: (sel: string) =>
        sel.includes('.mu-diagram-toolbar') || sel.includes('data-inkiva-ui-chrome') ? {} : null
    }
    let contentChanged = false
    const offChange = editor.onContentChange(() => {
      contentChanged = true
    })
    let prevented = false
    container.dispatch('keydown', {
      key: 'Enter',
      target: mockToolbarBtn,
      preventDefault: () => {
        prevented = true
      }
    })
    offChange()

    expect(prevented).toBe(false)
    expect(contentChanged).toBe(false)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('hello world')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 5 })
    editor.destroy()
  })
})
