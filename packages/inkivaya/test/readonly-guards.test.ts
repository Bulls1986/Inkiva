import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/index'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { type EditContextLike } from '../src/view/imeBridge'

type Listener = (event: unknown) => void

interface MockText extends DomTextLike {
  readonly nodeType: 3
  textContent: string
}

interface MockElement extends DomElementLike {
  readonly nodeType: 1
  readonly tagName: string
  readonly childNodes: Array<MockText | MockElement>
  readonly style: Record<string, string>
  editContext?: EditContextLike | null
  dispatch(type: string, event?: Record<string, unknown>): boolean
  querySelector(selector: string): MockElement | null
  querySelectorAll(selector: string): MockElement[]
}

function createMockText(value: string): MockText {
  return {
    nodeType: 3,
    data: value,
    textContent: value,
    replaceData(offset, count, data) {
      this.data = this.data.slice(0, offset) + data + this.data.slice(offset + count)
      this.textContent = this.data
    }
  }
}

function createMockElement(tagName: string): MockElement {
  const attrs = new Map<string, string>()
  const listeners = new Map<string, Listener[]>()
  const childNodes: Array<MockText | MockElement> = []
  const el: MockElement = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    childNodes,
    style: {},
    get firstChild() {
      return childNodes[0] ?? null
    },
    get textContent() {
      return childNodes.map((c) => (c.nodeType === 3 ? c.data : c.textContent ?? '')).join('')
    },
    set textContent(v: string | null) {
      childNodes.length = 0
      if (v) childNodes.push(createMockText(v))
    },
    setAttribute(k, v) {
      attrs.set(k, v)
    },
    getAttribute(k) {
      return attrs.get(k) ?? null
    },
    removeAttribute(k) {
      attrs.delete(k)
    },
    appendChild(child) {
      const idx = childNodes.indexOf(child as MockText | MockElement)
      if (idx !== -1) childNodes.splice(idx, 1)
      childNodes.push(child as MockText | MockElement)
      return child
    },
    insertBefore(newNode, refNode) {
      const idx = childNodes.indexOf(newNode as MockText | MockElement)
      if (idx !== -1) childNodes.splice(idx, 1)
      const refIdx = refNode ? childNodes.indexOf(refNode as MockText | MockElement) : -1
      if (refIdx === -1) {
        childNodes.push(newNode as MockText | MockElement)
      } else {
        childNodes.splice(refIdx, 0, newNode as MockText | MockElement)
      }
      return newNode
    },
    removeChild(child) {
      const idx = childNodes.indexOf(child as MockText | MockElement)
      if (idx !== -1) childNodes.splice(idx, 1)
      return child
    },
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? []
      list.push(listener)
      listeners.set(type, list)
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type)
      if (!list) return
      const idx = list.indexOf(listener)
      if (idx !== -1) list.splice(idx, 1)
    },
    dispatch(type, event = {}) {
      let defaultPrevented = false
      const payload = {
        ...event,
        preventDefault() {
          defaultPrevented = true
        },
        stopPropagation() {}
      }
      const list = [...(listeners.get(type) ?? [])]
      for (const fn of list) fn(payload)
      return defaultPrevented
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] ?? null
    },
    querySelectorAll(selector) {
      const out: MockElement[] = []
      const attrMatch = /^\[([^=\]]+)="([^"]*)"\]$/.exec(selector)
      const classMatch = /^\.([a-zA-Z0-9_-]+)$/.exec(selector)
      const walk = (node: MockElement): void => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue
          const matched = attrMatch
            ? child.getAttribute(attrMatch[1]) === attrMatch[2]
            : classMatch
              ? (child.getAttribute('class') ?? '').split(/\s+/).includes(classMatch[1])
              : child.tagName === selector.toUpperCase()
          if (matched) out.push(child)
          walk(child)
        }
      }
      walk(el)
      return out
    }
  }
  return el
}

function createMockFactory(): DomFactoryLike {
  return {
    createElement: (tag) => createMockElement(tag),
    createTextNode: (data) => createMockText(data)
  }
}

class MockEditContext implements EditContextLike {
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
    if (idx !== -1) list.splice(idx, 1)
  }

  updateText(rangeStart: number, rangeEnd: number, text: string): void {
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
  }

  updateSelection(selectionStart: number, selectionEnd: number): void {
    this.selectionStart = selectionStart
    this.selectionEnd = selectionEnd
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const fn of [...(this._listeners.get(type) ?? [])]) {
      fn(event)
    }
  }
}

describe('InkivayaEditor read-only hard guards', () => {
  it('locks plaintext-only DOM, blocks input/IME/paste/cut/drop/API mutations, and restores editing on toggle', () => {
    const sample = [
      '这是一段不含链接的普通正文段落。',
      '- [ ] task item',
      '- list item',
      '> quote line',
      '```ts',
      'const x = 1',
      '```'
    ].join('\n')

    const container = createMockElement('div')
    const editor = new InkivayaEditor({ readOnly: true })
    editor.mount(container, sample, {
      factory: createMockFactory(),
      viewportHeight: 600,
      imeMode: 'plaintext-only'
    })

    // DOM lock attributes
    expect(container.getAttribute('contenteditable')).toBe('false')
    expect(container.getAttribute('data-readonly')).toBe('true')
    expect(container.getAttribute('aria-readonly')).toBe('true')
    expect((container.getAttribute('class') ?? '').split(/\s+/)).toContain('mu-readonly')

    const langInput = container.querySelector('[data-code-lang-input="true"]')
    expect(langInput).not.toBeNull()
    expect(langInput?.getAttribute('contenteditable')).toBe('false')

    const initialVersion = editor.getDocVersion()
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 4 },
      isCollapsed: false,
      affinity: 'trailing'
    })
    // Read-only safe selection / copy remains functional
    expect(editor.getSelectedText()).toBe('这是一段')
    expect(editor.selectAll().isCollapsed).toBe(false)

    // beforeinput write events prevented & blocked
    expect(container.dispatch('beforeinput', { inputType: 'insertText', data: 'X' })).toBe(true)
    expect(container.dispatch('beforeinput', { inputType: 'insertParagraph' })).toBe(true)
    expect(container.dispatch('beforeinput', { inputType: 'deleteContentBackward' })).toBe(true)
    expect(container.dispatch('beforeinput', { inputType: 'deleteContentForward' })).toBe(true)
    expect(container.dispatch('beforeinput', { inputType: 'historyUndo' })).toBe(true)
    expect(container.dispatch('beforeinput', { inputType: 'historyRedo' })).toBe(true)

    // IME composition blocked
    container.dispatch('compositionstart')
    container.dispatch('compositionupdate', { data: '你好' })
    container.dispatch('compositionend', { data: '你好' })

    // Clipboard / drag-drop write events prevented & blocked
    expect(
      container.dispatch('paste', {
        clipboardData: { getData: (t: string) => (t === 'text/plain' ? 'PASTED' : '') }
      })
    ).toBe(true)
    expect(
      container.dispatch('cut', {
        clipboardData: { setData: () => {} }
      })
    ).toBe(true)
    expect(container.dispatch('drop')).toBe(true)

    // Mutating keystrokes blocked (return false per existing contract)
    expect(editor.handleKeyDown({ key: 'Backspace' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'Delete' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(false)
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 2 },
      focus: { blockIndex: 2, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(false)
    editor.setSelection({
      anchor: { blockIndex: 3, utf16Offset: 2 },
      focus: { blockIndex: 3, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(false)

    // Direct API mutations blocked
    editor.insertTextAtSelection('DIRECT')
    expect(editor.paste({ plainText: 'API_PASTE' })).toBeNull()
    expect(editor.cutSelection()).toBe('')
    editor.replaceBlockText(0, 'REPLACED')
    expect(editor.toggleTaskCheckbox(1, true)).toBe(false)
    expect(editor.undo()).toBe(false)
    expect(editor.redo()).toBe(false)
    editor.registerCommand({
      id: 'test.mutate',
      execute: (ctx) => {
        ctx.applyBytePatch({ byteOffset: 0, deleteLength: 0, insertText: 'CMD' })
        return true
      }
    })
    editor.executeCommand('test.mutate')

    const readDoc = (): string => {
      const snap = editor.captureSnapshot()
      const text = snap.toMarkdownString()
      snap.release()
      return text
    }

    expect(editor.getDocVersion()).toBe(initialVersion)
    expect(readDoc()).toBe(sample)

    // Toggle back to editable -> DOM and editing restored
    editor.setReadOnly(false)
    expect(container.getAttribute('contenteditable')).toBe('plaintext-only')
    expect(container.getAttribute('data-readonly')).toBeNull()
    expect(container.getAttribute('aria-readonly')).toBeNull()
    expect((container.getAttribute('class') ?? '').split(/\s+/)).not.toContain('mu-readonly')
    expect(container.querySelector('[data-code-lang-input="true"]')?.getAttribute('contenteditable')).toBe('plaintext-only')

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatch('beforeinput', { inputType: 'insertText', data: 'OK ' })
    expect(readDoc().startsWith('OK ')).toBe(true)

    // Entering read-only mid-composition cancels safely without committing text
    const beforeComp = readDoc()
    container.dispatch('compositionstart')
    container.dispatch('compositionupdate', { data: '半' })
    editor.setReadOnly(true)
    container.dispatch('compositionend', { data: '半成品' })
    expect(readDoc()).toBe(beforeComp)

    editor.destroy()
  })

  it('detaches EditContext when readOnly is enabled, blocks textupdate/IME, and reattaches on unlock', () => {
    const g = globalThis as unknown as { EditContext?: unknown }
    const prevEditContext = g.EditContext
    g.EditContext = MockEditContext
    try {
      const container = createMockElement('div')
      container.editContext = null
      const editor = new InkivayaEditor()
      editor.mount(container, 'Hello Inkiva', {
        factory: createMockFactory(),
        viewportHeight: 400,
        imeMode: 'edit-context'
      })

      const ec = container.editContext as MockEditContext | null
      expect(ec).toBeInstanceOf(MockEditContext)

      editor.setReadOnly(true)
      expect(container.editContext).toBeNull()
      expect(container.getAttribute('data-readonly')).toBe('true')
      expect((container.getAttribute('class') ?? '').split(/\s+/)).toContain('mu-readonly')

      const readDoc = (): string => {
        const snap = editor.captureSnapshot()
        const text = snap.toMarkdownString()
        snap.release()
        return text
      }

      // Even if a stale EditContext fires textupdate, document stays untouched
      ec?.dispatch('textupdate', {
        updateRangeStart: 0,
        updateRangeEnd: 0,
        text: 'HACK',
        selectionStart: 4,
        selectionEnd: 4
      })
      expect(readDoc()).toBe('Hello Inkiva')

      // Re-enabling editing reattaches EditContext and allows updates again
      editor.setReadOnly(false)
      expect(container.editContext).toBe(ec)
      expect(container.getAttribute('data-readonly')).toBeNull()
      ec?.dispatch('textupdate', {
        updateRangeStart: 0,
        updateRangeEnd: 0,
        text: 'Yo ',
        selectionStart: 3,
        selectionEnd: 3
      })
      expect(readDoc()).toBe('Yo Hello Inkiva')

      editor.destroy()
    } finally {
      if (prevEditContext === undefined) {
        delete g.EditContext
      } else {
        g.EditContext = prevEditContext
      }
    }
  })
})
