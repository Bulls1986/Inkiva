import { describe, expect, it } from 'vitest'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'

function createMockDom(): DomFactoryLike {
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
    const el: DomElementLike = {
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
    return el
  }

  return { createElement: makeEl, createTextNode: makeText }
}

describe('B-3g: line & shift selection keyboard navigation', () => {
  it('supports Meta+ArrowLeft/Right and Meta+Shift+ArrowRight/Left (plus Home/End with Shift)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'Palette\nSecond line', { factory: dom, viewportHeight: 320 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 3 },
      focus: { blockIndex: 0, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    // macOS Meta+ArrowLeft -> start of line, Meta+Shift+ArrowRight -> select to end of line
    expect(editor.handleKeyDown({ key: 'ArrowLeft', metaKey: true })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 0 })
    expect(editor.handleKeyDown({ key: 'ArrowRight', metaKey: true, shiftKey: true })).toBe(true)
    expect(editor.getSelection()?.isCollapsed).toBe(false)
    expect(editor.getSelectedText()).toBe('Palette')

    // Meta+ArrowRight -> end of line, Meta+Shift+ArrowLeft -> select back to start
    expect(editor.handleKeyDown({ key: 'ArrowRight', metaKey: true })).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 7 })
    expect(editor.handleKeyDown({ key: 'ArrowLeft', metaKey: true, shiftKey: true })).toBe(true)
    expect(editor.getSelectedText()).toBe('Palette')

    // Home / Shift+End on line 1
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 4 },
      focus: { blockIndex: 1, utf16Offset: 4 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Home' })).toBe(true)
    expect(editor.handleKeyDown({ key: 'End', shiftKey: true })).toBe(true)
    expect(editor.getSelectedText()).toBe('Second line')

    // End / Shift+Home
    expect(editor.handleKeyDown({ key: 'End' })).toBe(true)
    expect(editor.handleKeyDown({ key: 'Home', shiftKey: true })).toBe(true)
    expect(editor.getSelectedText()).toBe('Second line')

    editor.destroy()
  })

  it('supports Shift+ArrowLeft and Shift+ArrowRight character extension preserving surrogate pairs', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'ab😀cd', { factory: dom, viewportHeight: 320 })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 1 },
      focus: { blockIndex: 0, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    expect(editor.handleKeyDown({ key: 'ArrowRight', shiftKey: true })).toBe(true)
    expect(editor.getSelectedText()).toBe('b')
    // Surrogate pair 😀 must be extended as one atomic unit (not split!)
    expect(editor.handleKeyDown({ key: 'ArrowRight', shiftKey: true })).toBe(true)
    expect(editor.getSelectedText()).toBe('b😀')
    expect(editor.handleKeyDown({ key: 'ArrowLeft', shiftKey: true })).toBe(true)
    expect(editor.getSelectedText()).toBe('b')

    editor.destroy()
  })
})
