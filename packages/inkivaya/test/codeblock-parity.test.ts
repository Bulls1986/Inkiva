import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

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

  return {
    createElement: makeEl,
    createTextNode: makeText
  }
}

function hasClass(el: DomElementLike, token: string): boolean {
  const raw = el.getAttribute('class') ?? ''
  return raw.split(/\s+/).filter(Boolean).includes(token)
}

function findAll(root: DomElementLike, pred: (el: DomElementLike) => boolean): DomElementLike[] {
  const out: DomElementLike[] = []
  const walk = (el: DomElementLike): void => {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i]
      if (!('replaceData' in child)) {
        if (pred(child)) out.push(child)
        walk(child)
      }
    }
  }
  walk(root)
  return out
}

describe('B-3q: Inkivaya fenced code block DOM parity, language edit, wrap & line numbers', () => {
  it('renders a fenced code block as a single pre.mu-code-block.mu-fenced-code with language input and code leaf', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = '# wrap smoke\n\n```js\nconst a = 1\nconst b = 2\n```\n'

    editor.mount(container, md, { factory: dom, viewportHeight: 600, overscanBlocks: 2 })

    const pres = findAll(container, (el) => el.tagName === 'PRE')
    expect(pres).toHaveLength(1)
    const pre = pres[0]
    expect(hasClass(pre, 'mu-code-block')).toBe(true)
    expect(hasClass(pre, 'mu-fenced-code')).toBe(true)
    expect(hasClass(pre, 'mu-line-numbers')).toBe(false)

    const langInputs = findAll(pre, (el) => hasClass(el, 'mu-language-input'))
    expect(langInputs).toHaveLength(1)
    expect(langInputs[0].textContent).toBe('js')

    const codeEls = findAll(pre, (el) => el.tagName === 'CODE' && hasClass(el, 'mu-code'))
    expect(codeEls).toHaveLength(1)
    const contentEls = findAll(codeEls[0], (el) => hasClass(el, 'mu-codeblock-content'))
    expect(contentEls).toHaveLength(1)
    expect(contentEls[0].textContent).toBe('const a = 1\nconst b = 2')

    editor.destroy()
  })

  it('converts typing ```js + Enter into a fenced code block with language js', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()

    editor.mount(container, '\n', { factory: dom, viewportHeight: 600, overscanBlocks: 2 })
    editor.insertTextAtSelection('```js')
    editor.handleKeyDown({ key: 'Enter' })

    const fenced = findAll(
      container,
      (el) => el.tagName === 'PRE' && hasClass(el, 'mu-code-block') && hasClass(el, 'mu-fenced-code')
    )
    expect(fenced).toHaveLength(1)
    const langInput = findAll(fenced[0], (el) => hasClass(el, 'mu-language-input'))
    expect(langInput).toHaveLength(1)
    expect(langInput[0].textContent).toBe('js')
    expect(findAll(fenced[0], (el) => hasClass(el, 'mu-codeblock-content'))).toHaveLength(1)

    const snap = editor.captureSnapshot()
    const md = snap.toMarkdownString()
    expect(md).toContain('```js')
    expect(md.trim()).toBe('```js\n\n```')
    snap.release()
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 1, utf16Offset: 0 })

    editor.destroy()
  })

  it('updates fence language atomically via TransactionHistory and supports undo/redo', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '```js\nconst x = 1\n```\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    expect(editor.setCodeBlockLanguage(0, 'ts')).toBe(true)
    const langAfter = findAll(container, (el) => hasClass(el, 'mu-language-input'))[0]
    expect(langAfter.textContent).toBe('ts')
    let snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toContain('```ts')
    snap.release()

    expect(editor.undo()).toBe(true)
    const langUndo = findAll(container, (el) => hasClass(el, 'mu-language-input'))[0]
    expect(langUndo.textContent).toBe('js')
    snap = editor.captureSnapshot()
    expect(snap.toMarkdownString()).toContain('```js')
    snap.release()

    expect(editor.redo()).toBe(true)
    const langRedo = findAll(container, (el) => hasClass(el, 'mu-language-input'))[0]
    expect(langRedo.textContent).toBe('ts')

    editor.destroy()
  })

  it('toggles .mu-code-wrap via wrapCodeBlocks and .mu-line-numbers + gutter spans via codeBlockLineNumbers', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '```js\nconst a = 1\nconst b = 2\n```\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    expect(hasClass(container, 'mu-code-wrap')).toBe(false)
    editor.setOptions({ wrapCodeBlocks: true })
    expect(hasClass(container, 'mu-code-wrap')).toBe(true)
    editor.setOptions({ wrapCodeBlocks: false })
    expect(hasClass(container, 'mu-code-wrap')).toBe(false)

    editor.setOptions({ codeBlockLineNumbers: true })
    let pre = findAll(container, (el) => el.tagName === 'PRE' && hasClass(el, 'mu-code-block'))[0]
    expect(hasClass(pre, 'mu-line-numbers')).toBe(true)
    const gutter = findAll(pre, (el) => hasClass(el, 'mu-line-numbers-rows'))
    expect(gutter).toHaveLength(1)
    expect(gutter[0].childNodes.length).toBe(2)

    // Typing a new line inside the code block updates both content and gutter count
    editor.replaceBlockText(1, 'const a = 100')
    expect(findAll(pre, (el) => hasClass(el, 'mu-codeblock-content'))[0].textContent).toBe(
      'const a = 100\nconst b = 2'
    )

    editor.setOptions({ codeBlockLineNumbers: false })
    pre = findAll(container, (el) => el.tagName === 'PRE' && hasClass(el, 'mu-code-block'))[0]
    expect(hasClass(pre, 'mu-line-numbers')).toBe(false)
    expect(findAll(pre, (el) => hasClass(el, 'mu-line-numbers-rows'))).toHaveLength(0)

    editor.destroy()
  })

  it('cleans up fenced code classes and children when a <pre> slot is reused for indented code or replaced', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor({ codeBlockLineNumbers: true })
    editor.mount(container, '```js\nconst a = 1\n```\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })

    expect(findAll(container, (el) => hasClass(el, 'mu-fenced-code'))).toHaveLength(1)
    expect(findAll(container, (el) => hasClass(el, 'mu-line-numbers-rows'))).toHaveLength(1)

    // Reuse slot for an indented code block: no stale fenced classes or language input
    editor.setContent('    indented line\n')
    const pres = findAll(container, (el) => el.tagName === 'PRE')
    expect(pres).toHaveLength(1)
    expect(hasClass(pres[0], 'mu-fenced-code')).toBe(false)
    expect(hasClass(pres[0], 'mu-line-numbers')).toBe(false)
    expect(pres[0].getAttribute('data-code-lang')).toBeNull()
    expect(findAll(pres[0], (el) => hasClass(el, 'mu-language-input'))).toHaveLength(0)
    expect(findAll(pres[0], (el) => hasClass(el, 'mu-line-numbers-rows'))).toHaveLength(0)
    expect(pres[0].textContent).toBe('    indented line')

    editor.destroy()
  })

  it('keeps native DOM selection and EditContext synced during typing so delayed selectionchange cannot snap caret back', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const ecListeners = new Map<string, Array<(ev: unknown) => void>>()
    const docListeners = new Map<string, Array<(ev: unknown) => void>>()
    const updateSelectionCalls: Array<[number, number]> = []
    const ec = {
      text: '',
      selectionStart: 0,
      selectionEnd: 0,
      updateText(start: number, end: number, text: string) {
        ec.text = ec.text.slice(0, start) + text + ec.text.slice(end)
      },
      updateSelection(start: number, end: number) {
        ec.selectionStart = start
        ec.selectionEnd = end
        updateSelectionCalls.push([start, end])
      },
      addEventListener(type: string, handler: (ev: unknown) => void) {
        const list = ecListeners.get(type) ?? []
        list.push(handler)
        ecListeners.set(type, list)
      },
      removeEventListener(type: string, handler: (ev: unknown) => void) {
        const list = ecListeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx >= 0) list.splice(idx, 1)
      }
    }
    const containerWithEc = Object.assign(container, {
      editContext: null as unknown,
      addEventListener() {},
      removeEventListener() {}
    })

    // Minimal DOM Selection + Range mock
    const domSel = {
      rangeCount: 0,
      anchorNode: null as unknown,
      anchorOffset: 0,
      focusNode: null as unknown,
      focusOffset: 0,
      isCollapsed: true,
      removeAllRanges() {
        domSel.rangeCount = 0
        domSel.anchorNode = null
        domSel.focusNode = null
        domSel.anchorOffset = 0
        domSel.focusOffset = 0
      },
      addRange(r: { startNode: unknown; startOffset: number; endNode: unknown; endOffset: number }) {
        domSel.rangeCount = 1
        domSel.anchorNode = r.startNode
        domSel.anchorOffset = r.startOffset
        domSel.focusNode = r.endNode
        domSel.focusOffset = r.endOffset
        domSel.isCollapsed = r.startNode === r.endNode && r.startOffset === r.endOffset
      }
    }
    const prevEditContext = (globalThis as { EditContext?: unknown }).EditContext
    const prevDocument = (globalThis as { document?: unknown }).document
    const prevGetSelection = (globalThis as { getSelection?: unknown }).getSelection
    ;(globalThis as { EditContext?: unknown }).EditContext = function MockEditContext() {
      return ec
    }
    ;(globalThis as { getSelection?: unknown }).getSelection = () => domSel
    ;(globalThis as { document?: unknown }).document = {
      createRange() {
        const range = {
          startNode: null as unknown,
          startOffset: 0,
          endNode: null as unknown,
          endOffset: 0,
          setStart(node: unknown, offset: number) {
            range.startNode = node
            range.startOffset = offset
          },
          setEnd(node: unknown, offset: number) {
            range.endNode = node
            range.endOffset = offset
          },
          collapse(toStart?: boolean) {
            if (toStart) {
              range.endNode = range.startNode
              range.endOffset = range.startOffset
            } else {
              range.startNode = range.endNode
              range.startOffset = range.endOffset
            }
          }
        }
        return range
      },
      getSelection: () => domSel,
      addEventListener(type: string, handler: (ev: unknown) => void) {
        const list = docListeners.get(type) ?? []
        list.push(handler)
        docListeners.set(type, list)
      },
      removeEventListener(type: string, handler: (ev: unknown) => void) {
        const list = docListeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx >= 0) list.splice(idx, 1)
      }
    }

    try {
      const editor = new InkivayaEditor()
      editor.mount(containerWithEc, 'hello world\n', {
        factory: dom,
        viewportHeight: 600,
        overscanBlocks: 2,
        imeMode: 'edit-context'
      })
      // Wire parentElement on mock text node so resolveDomPointToDocPosition can walk up
      const pEl = container.firstChild as DomElementLike
      const textNode = pEl.firstChild as DomTextLike
      ;(pEl as unknown as { parentElement: unknown }).parentElement = container
      ;(textNode as unknown as { parentElement: unknown }).parentElement = pEl
      // Initial caret at end of "hello world" (offset 11)
      editor.setSelection({
        anchor: { blockIndex: 0, utf16Offset: 11 },
        focus: { blockIndex: 0, utf16Offset: 11 },
        isCollapsed: true,
        affinity: 'trailing'
      })
      updateSelectionCalls.length = 0

      // Simulate Chromium EditContext typing " EXTRA"
      const textUpdateHandlers = ecListeners.get('textupdate') ?? []
      for (const ch of ' EXTRA') {
        const start = ec.selectionStart
        ec.text = ec.text.slice(0, start) + ch + ec.text.slice(ec.selectionEnd)
        ec.selectionStart = start + 1
        ec.selectionEnd = start + 1
        for (const h of textUpdateHandlers) {
          h({
            updateRangeStart: start,
            updateRangeEnd: start,
            text: ch,
            selectionStart: start + 1,
            selectionEnd: start + 1
          })
        }
      }

      // Delayed Chromium selectionchange fires now; must NOT rewind EditContext back to 11
      for (const h of docListeners.get('selectionchange') ?? []) {
        h({})
      }
      expect(ec.selectionStart).toBe(17)
      expect(ec.selectionEnd).toBe(17)
      expect(updateSelectionCalls).toEqual([])
      expect(editor.getSelection()?.focus.utf16Offset).toBe(17)

      editor.destroy()
    } finally {
      ;(globalThis as { EditContext?: unknown }).EditContext = prevEditContext
      ;(globalThis as { document?: unknown }).document = prevDocument
      ;(globalThis as { getSelection?: unknown }).getSelection = prevGetSelection
    }
  })

  it('routes clicks on code.mu-code / pre.mu-code-block and focusCodeBlockBody on bodyless fenced blocks to body, never open fence', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const containerWithEvents = Object.assign(container, {
      addEventListener(type: string, handler: (ev: unknown) => void) {
        const list = listeners.get(type) ?? []
        list.push(handler)
        listeners.set(type, list)
      },
      removeEventListener(type: string, handler: (ev: unknown) => void) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx >= 0) list.splice(idx, 1)
      }
    })
    const wireParents = (node: DomElementLike): void => {
      for (const child of node.childNodes) {
        ;(child as unknown as { parentElement: unknown }).parentElement = node
        if (!('replaceData' in child)) {
          wireParents(child)
        }
      }
    }

    const editor = new InkivayaEditor()
    editor.mount(containerWithEvents, '```mermaid\n\n```\n', {
      factory: dom,
      viewportHeight: 600,
      overscanBlocks: 2
    })
    wireParents(container)

    const preEl = findAll(container, (el) => el.tagName === 'PRE')[0]
    const codeEl = findAll(preEl, (el) => el.tagName === 'CODE')[0]
    expect(preEl).toBeTruthy()
    expect(codeEl).toBeTruthy()

    // Click directly on code.mu-code (empty body area)
    for (const h of listeners.get('click') ?? []) {
      h({ target: codeEl })
    }
    expect(editor.getSelection()?.focus.blockIndex).toBe(1)
    editor.insertTextAtSelection('flowchart LR')
    let snap = editor.captureSnapshot()
    try {
      expect(snap.toMarkdownString()).toBe('```mermaid\nflowchart LR\n```\n')
    } finally {
      snap.release()
    }

    // Reset to empty block and click directly on pre.mu-code-block
    editor.setContent('```mermaid\n\n```\n')
    wireParents(container)
    const preEl2 = findAll(container, (el) => el.tagName === 'PRE')[0]
    for (const h of listeners.get('click') ?? []) {
      h({ target: preEl2 })
    }
    expect(editor.getSelection()?.focus.blockIndex).toBe(1)
    editor.insertTextAtSelection('A-->B')
    snap = editor.captureSnapshot()
    try {
      expect(snap.toMarkdownString()).toBe('```mermaid\nA-->B\n```\n')
    } finally {
      snap.release()
    }

    // focusCodeBlockBody on a bodyless fenced block inserts an empty body line instead of focusing openIndex
    editor.setContent('```mermaid\n```\n')
    wireParents(container)
    const focusRes = editor.focusCodeBlockBody(0)
    expect(focusRes.focused).toBe(true)
    expect(editor.getSelection()?.focus.blockIndex).toBe(1)
    editor.insertTextAtSelection('graph TD')
    snap = editor.captureSnapshot()
    try {
      expect(snap.toMarkdownString()).toBe('```mermaid\ngraph TD\n```\n')
    } finally {
      snap.release()
    }

    editor.destroy()
  })
})
