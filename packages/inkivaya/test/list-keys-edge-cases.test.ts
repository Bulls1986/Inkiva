import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'

describe('P2-7: list keyboard edge cases', () => {
  it('exits bullet, ordered, and task lists when pressing Enter on an empty list item', () => {
    const cases: Array<{ initial: string; cursorOffset: number; expected: string }> = [
      { initial: '- ', cursorOffset: 2, expected: '' },
      { initial: '1. ', cursorOffset: 3, expected: '' },
      { initial: '- [ ] ', cursorOffset: 6, expected: '' },
      { initial: '* [x] ', cursorOffset: 6, expected: '' },
      { initial: '- item\n- ', cursorOffset: 2, expected: '- item\n' }
    ]
    for (const c of cases) {
      const editor = new InkivayaEditor({ headless: true })
      editor.attachTab('t1', c.initial)
      const lines = c.initial.split('\n')
      const blockIndex = lines.length - 1
      editor.setSelection({
        anchor: { blockIndex, utf16Offset: c.cursorOffset },
        focus: { blockIndex, utf16Offset: c.cursorOffset },
        isCollapsed: true,
        affinity: 'trailing'
      })
      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      const snap = editor.captureSnapshot()
      try {
        expect(snap.toMarkdownString()).toBe(c.expected)
      } finally {
        snap.release()
      }
      editor.destroy()
    }
  })

  it('preserves the original bullet marker (* or +) when continuing a task list item on Enter', () => {
    const starEditor = new InkivayaEditor({ headless: true })
    starEditor.attachTab('star', '* [x] first')
    starEditor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 11 },
      focus: { blockIndex: 0, utf16Offset: 11 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(starEditor.handleKeyDown({ key: 'Enter' })).toBe(true)
    const starSnap = starEditor.captureSnapshot()
    try {
      expect(starSnap.toMarkdownString()).toBe('* [x] first\n* [ ] ')
    } finally {
      starSnap.release()
    }
    starEditor.destroy()

    const plusEditor = new InkivayaEditor({ headless: true })
    plusEditor.attachTab('plus', '+ [ ] alpha')
    plusEditor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 11 },
      focus: { blockIndex: 0, utf16Offset: 11 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(plusEditor.handleKeyDown({ key: 'Enter' })).toBe(true)
    const plusSnap = plusEditor.captureSnapshot()
    try {
      expect(plusSnap.toMarkdownString()).toBe('+ [ ] alpha\n+ [ ] ')
    } finally {
      plusSnap.release()
    }
    plusEditor.destroy()
  })

  it('outdents mixed tab+space list indentation by visual column width on Shift+Tab', () => {
    const editor = new InkivayaEditor({ headless: true })
    editor.attachTab('mixed', '  - parent\n\t  - child')
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 5 },
      focus: { blockIndex: 1, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab', shiftKey: true })).toBe(true)
    const snap = editor.captureSnapshot()
    try {
      // '\t' (4 cols) + '  ' (2 cols) = 6 cols -> targetIndent 2 cols -> delete '\t' (1 char), leaving '  - child'
      expect(snap.toMarkdownString()).toBe('  - parent\n  - child')
    } finally {
      snap.release()
    }
    editor.destroy()
  })

  it('outdents nested empty list item on first Enter, exits to EOF Blank block on second Enter, and types outside', () => {
    const editor = new InkivayaEditor({ headless: true })
    editor.attachTab('nested-exit', '- parent\n  - child')
    // Press Enter at end of '  - child' -> creates '  - '
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 9 },
      focus: { blockIndex: 1, utf16Offset: 9 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    // First Enter on empty nested '  - ' outdents to top-level '- '
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    let snap = editor.captureSnapshot()
    try {
      expect(snap.toMarkdownString()).toBe('- parent\n  - child\n- ')
    } finally {
      snap.release()
    }
    // Second Enter on top-level empty '- ' exits to EOF Blank block
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    snap = editor.captureSnapshot()
    try {
      expect(snap.toMarkdownString()).toBe('- parent\n  - child\n')
    } finally {
      snap.release()
    }
    const selAfterExit = editor.getSelection()
    expect(selAfterExit?.focus.blockIndex).toBe(2)
    expect(selAfterExit?.focus.utf16Offset).toBe(0)
    // Typing 'after' must land on the new EOF Blank block, not appended to '  - child'
    editor.insertTextAtSelection('after')
    snap = editor.captureSnapshot()
    try {
      expect(snap.toMarkdownString()).toBe('- parent\n  - child\nafter')
    } finally {
      snap.release()
    }
    editor.destroy()
  })

  it('outdents nested empty ordered and task list items before exiting', () => {
    const cases: Array<{ initial: string; afterFirstEnter: string; afterSecondEnter: string }> = [
      { initial: '1. parent\n   1. ', afterFirstEnter: '1. parent\n1. ', afterSecondEnter: '1. parent\n' },
      { initial: '- [ ] parent\n  - [ ] ', afterFirstEnter: '- [ ] parent\n- [ ] ', afterSecondEnter: '- [ ] parent\n' }
    ]
    for (const c of cases) {
      const editor = new InkivayaEditor({ headless: true })
      const lines = c.initial.split('\n')
      editor.attachTab('nested-kind', c.initial)
      editor.setSelection({
        anchor: { blockIndex: 1, utf16Offset: lines[1].length },
        focus: { blockIndex: 1, utf16Offset: lines[1].length },
        isCollapsed: true,
        affinity: 'trailing'
      })
      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      let snap = editor.captureSnapshot()
      try {
        expect(snap.toMarkdownString()).toBe(c.afterFirstEnter)
      } finally {
        snap.release()
      }
      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      snap = editor.captureSnapshot()
      try {
        expect(snap.toMarkdownString()).toBe(c.afterSecondEnter)
      } finally {
        snap.release()
      }
      editor.destroy()
    }
  })

  it('preserves spaces when fast-typing "- [ ] " in EditContext mode despite stale selectionchange and clears stale data-content-offset on slot reuse', () => {
    const ecListeners = new Map<string, Array<(ev: unknown) => void>>()
    const docListeners = new Map<string, Array<(ev: unknown) => void>>()
    const containerListeners = new Map<string, Array<(ev: unknown) => void>>()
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

    const createNode = (tagName: string) => {
      const attrs = new Map<string, string>()
      const node = {
        tagName: tagName.toUpperCase(),
        childNodes: [] as Array<unknown>,
        firstChild: null as unknown,
        parentElement: null as unknown,
        parentNode: null as unknown,
        style: {} as Record<string, string>,
        get textContent(): string {
          return node.childNodes
            .map((c) => {
              const obj = c as { data?: string; textContent?: string }
              return typeof obj.data === 'string' ? obj.data : (obj.textContent ?? '')
            })
            .join('')
        },
        set textContent(v: string) {
          node.childNodes = v ? [createText(v)] : []
          node.firstChild = node.childNodes[0] ?? null
        },
        setAttribute(k: string, v: string) {
          attrs.set(k, v)
        },
        getAttribute(k: string): string | null {
          return attrs.get(k) ?? null
        },
        removeAttribute(k: string) {
          attrs.delete(k)
        },
        appendChild(child: Record<string, unknown>) {
          if (child.parentNode && child.parentNode !== node) {
            ;(child.parentNode as { removeChild: (x: unknown) => void }).removeChild(child)
          }
          child.parentElement = node
          child.parentNode = node
          node.childNodes.push(child)
          node.firstChild = node.childNodes[0] ?? null
          return child
        },
        insertBefore(child: Record<string, unknown>, ref: unknown) {
          if (child.parentNode) {
            ;(child.parentNode as { removeChild: (x: unknown) => void }).removeChild(child)
          }
          const idx = ref ? node.childNodes.indexOf(ref) : -1
          child.parentElement = node
          child.parentNode = node
          if (idx >= 0) node.childNodes.splice(idx, 0, child)
          else node.childNodes.push(child)
          node.firstChild = node.childNodes[0] ?? null
          return child
        },
        replaceChild(next: Record<string, unknown>, prev: unknown) {
          const idx = node.childNodes.indexOf(prev)
          if (idx >= 0) {
            const old = node.childNodes[idx] as Record<string, unknown>
            old.parentElement = null
            old.parentNode = null
            next.parentElement = node
            next.parentNode = node
            node.childNodes[idx] = next
          }
          node.firstChild = node.childNodes[0] ?? null
          return prev
        },
        removeChild(child: Record<string, unknown>) {
          const idx = node.childNodes.indexOf(child)
          if (idx >= 0) {
            node.childNodes.splice(idx, 1)
            child.parentElement = null
            child.parentNode = null
          }
          node.firstChild = node.childNodes[0] ?? null
          return child
        },
        querySelector(sel: string): unknown {
          const wantClass = sel.startsWith('.') ? sel.slice(1) : null
          const walk = (n: { childNodes?: Array<unknown> }): unknown => {
            for (const c of n.childNodes ?? []) {
              const el = c as { getAttribute?: (k: string) => string | null; childNodes?: Array<unknown> }
              if (wantClass && el.getAttribute?.('class')?.split(/\s+/).includes(wantClass)) {
                return el
              }
              const nested = walk(el)
              if (nested) return nested
            }
            return null
          }
          return walk(node)
        }
      }
      return node
    }
    const createText = (data: string) => ({
      data,
      get length() {
        return this.data.length
      },
      parentElement: null as unknown,
      parentNode: null as unknown,
      replaceData(offset: number, count: number, text: string) {
        this.data = this.data.slice(0, offset) + text + this.data.slice(offset + count)
      }
    })
    const domFactory = {
      createElement: createNode,
      createTextNode: createText
    }
    const container = Object.assign(createNode('div'), {
      editContext: null as unknown,
      addEventListener(type: string, handler: (ev: unknown) => void) {
        const list = containerListeners.get(type) ?? []
        list.push(handler)
        containerListeners.set(type, list)
      },
      removeEventListener(type: string, handler: (ev: unknown) => void) {
        const list = containerListeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx >= 0) list.splice(idx, 1)
      }
    })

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
      editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], '', {
        factory: domFactory as unknown as NonNullable<Parameters<InkivayaEditor['mount']>[2]>['factory'],
        viewportHeight: 600,
        overscanBlocks: 2,
        imeMode: 'edit-context'
      })

      const textUpdateHandlers = ecListeners.get('textupdate') ?? []
      const selChangeHandlers = docListeners.get('selectionchange') ?? []

      const typeChar = (ch: string) => {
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

      // Fast-type "- [ " then inject a stale selectionchange pointing at <ul> root offset 0
      const findBlock0 = () =>
        container.childNodes.find((c) => {
          const el = c as { getAttribute?: (k: string) => string | null }
          return el.getAttribute?.('data-block-index') === '0'
        }) as { getAttribute: (k: string) => string | null } | undefined
      for (const ch of '- [ ') {
        typeChar(ch)
      }
      const ulEl = findBlock0()
      if (ulEl) {
        domSel.rangeCount = 1
        domSel.anchorNode = ulEl
        domSel.focusNode = ulEl
        domSel.anchorOffset = 0
        domSel.focusOffset = 0
        domSel.isCollapsed = true
        for (const h of selChangeHandlers) {
          h({})
        }
      }
      // Continue typing "] "
      for (const ch of '] ') {
        typeChar(ch)
      }

      const snap = editor.captureSnapshot()
      try {
        expect(snap.toMarkdownString()).toBe('- [ ] ')
      } finally {
        snap.release()
      }

      // Convert back to non-task paragraph/list slot and verify stale data-content-offset is cleared
      editor.setContent('- [ ] done')
      const taskRoot = findBlock0()
      expect(taskRoot?.getAttribute('data-task-checked')).toBe('false')
      editor.setContent('plain paragraph')
      const reusedRoot = findBlock0()
      expect(reusedRoot?.getAttribute('data-content-offset')).toBeNull()

      editor.destroy()
    } finally {
      ;(globalThis as { EditContext?: unknown }).EditContext = prevEditContext
      ;(globalThis as { document?: unknown }).document = prevDocument
      ;(globalThis as { getSelection?: unknown }).getSelection = prevGetSelection
    }
  })
})
