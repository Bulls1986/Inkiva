import { describe, expect, it } from 'vitest'
import {
  BlockFlag,
  BlockKind,
  InkivayaEditor,
  LazyBlockScanner,
  PieceBTree,
  unpackBlockFlags,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '../src'
import { ImeBridge, type EditContextLike } from '../src/view/imeBridge'

function createMockDom(): {
  factory: DomFactoryLike
  createElement: (tag: string) => DomElementLike & {
    dispatch(type: string, ev?: unknown): void
  }
} {
  const createTextNode = (data: string): DomTextLike => {
    const node: DomTextLike = {
      data,
      get length() {
        return node.data.length
      },
      replaceData(offset: number, count: number, text: string) {
        node.data = node.data.slice(0, offset) + text + node.data.slice(offset + count)
      }
    }
    return node
  }

  const createElement = (tag: string) => {
    const attrs = new Map<string, string>()
    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const childNodes: Array<DomElementLike | DomTextLike> = []
    let _scrollTop = 0

    const getTextContent = (): string => {
      let out = ''
      for (let i = 0; i < childNodes.length; i++) {
        const c = childNodes[i]
        out += 'replaceData' in c ? c.data : (c.textContent ?? '')
      }
      return out
    }

    const el: DomElementLike & {
      addEventListener(type: string, cb: (ev: unknown) => void): void
      removeEventListener(type: string, cb: (ev: unknown) => void): void
      dispatch(type: string, ev?: unknown): void
      parentElement: DomElementLike | null
      focus(): void
    } = {
      tagName: tag.toUpperCase(),
      parentElement: null,
      style: {},
      className: '',
      get childNodes() {
        return childNodes
      },
      get firstChild() {
        return childNodes[0] ?? null
      },
      get lastChild() {
        return childNodes[childNodes.length - 1] ?? null
      },
      get textContent() {
        return getTextContent()
      },
      set textContent(v: string | null) {
        childNodes.length = 0
        if (v) childNodes.push(createTextNode(v))
      },
      get scrollTop() {
        return _scrollTop
      },
      set scrollTop(v: number) {
        _scrollTop = v
      },
      clientHeight: 800,
      scrollHeight: 800,
      setAttribute(name: string, value: string) {
        attrs.set(name, value)
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      appendChild(child: DomElementLike | DomTextLike) {
        const prevIdx = childNodes.indexOf(child)
        if (prevIdx >= 0) childNodes.splice(prevIdx, 1)
        if (!('replaceData' in child)) {
          ;(child as { parentElement?: DomElementLike | null }).parentElement = el
        }
        childNodes.push(child)
      },
      insertBefore(child: DomElementLike | DomTextLike, ref: DomElementLike | DomTextLike | null) {
        const prevIdx = childNodes.indexOf(child)
        if (prevIdx >= 0) childNodes.splice(prevIdx, 1)
        if (!('replaceData' in child)) {
          ;(child as { parentElement?: DomElementLike | null }).parentElement = el
        }
        if (!ref) {
          childNodes.push(child)
          return
        }
        const idx = childNodes.indexOf(ref)
        if (idx >= 0) {
          childNodes.splice(idx, 0, child)
        } else {
          childNodes.push(child)
        }
      },
      removeChild(child: DomElementLike | DomTextLike) {
        const idx = childNodes.indexOf(child)
        if (idx >= 0) childNodes.splice(idx, 1)
        if (!('replaceData' in child)) {
          ;(child as { parentElement?: DomElementLike | null }).parentElement = null
        }
      },
      addEventListener(type: string, cb: (ev: unknown) => void) {
        let list = listeners.get(type)
        if (!list) {
          list = []
          listeners.set(type, list)
        }
        list.push(cb)
      },
      removeEventListener(type: string, cb: (ev: unknown) => void) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(cb)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type: string, ev: unknown = {}) {
        const list = listeners.get(type)
        if (!list) return
        for (const cb of [...list]) cb(ev)
      },
      focus() {}
    }
    return el
  }

  return {
    factory: { createElement, createTextNode },
    createElement
  }
}

function makeEditor(initialText: string) {
  const dom = createMockDom()
  const container = dom.createElement('div')
  const editor = new InkivayaEditor()
  editor.mount(container, initialText, {
    factory: dom.factory,
    viewportHeight: 800,
    overscanBlocks: 20,
    imeMode: 'plaintext-only'
  })
  return { editor, container }
}

describe('Track A: editor core editing UX (#1A, #2B, #4, #5, #6B)', () => {
  describe('#1A EOF trailing newline creates real empty block', () => {
    it('rescanAfterEdit creates a trailing empty block when Enter inserts trailing "\\n" while snapshot stays lossless', () => {
      for (const initial of ['a', '# Title']) {
        const tree = PieceBTree.fromText(initial)
        const scanner = new LazyBlockScanner()
        scanner.scanInitialSync(tree, tree.byteLength + 10)
        expect(scanner.index.count).toBe(1)

        const insertOffset = tree.byteLength
        const insertBytes = new TextEncoder().encode('\n')
        tree.insertBytes(insertOffset, insertBytes)
        scanner.rescanAfterEdit(tree, { byteOffset: insertOffset, deleteLength: 0, insertBytes })

        expect(scanner.index.count).toBe(2)
        const last = scanner.index.getBlock(1)
        expect(last.kind).toBe(BlockKind.Blank)
        expect(last.byteStart).toBe(tree.byteLength)
        expect(last.byteEnd).toBe(tree.byteLength)
        expect(new TextDecoder().decode(tree.readSlice(0, tree.byteLength))).toBe(`${initial}\n`)
      }
    })

    it('typing Enter then x in single-line paragraph or heading places x on line 2', () => {
      for (const initial of ['a', '# Title', '## Sub']) {
        const { editor } = makeEditor(initial)
        editor.setSelection({
          anchor: { blockIndex: 0, utf16Offset: initial.length },
          focus: { blockIndex: 0, utf16Offset: initial.length },
          isCollapsed: true,
          affinity: 'trailing'
        })

        expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
        const selAfterEnter = editor.getSelection()
        expect(selAfterEnter?.focus.blockIndex).toBe(1)
        expect(selAfterEnter?.focus.utf16Offset).toBe(0)
        expect(editor.getBlockCount()).toBe(2)
        expect(editor.captureSnapshot().toMarkdownString()).toBe(`${initial}\n`)

        editor.insertTextAtSelection('x')
        expect(editor.captureSnapshot().toMarkdownString()).toBe(`${initial}\nx`)
        expect(editor.getBlockCount()).toBe(2)
      }
    })

    it('deleting trailing newline collapses back to a single block', () => {
      const { editor } = makeEditor('a')
      editor.setSelection({
        anchor: { blockIndex: 0, utf16Offset: 1 },
        focus: { blockIndex: 0, utf16Offset: 1 },
        isCollapsed: true,
        affinity: 'trailing'
      })
      editor.handleKeyDown({ key: 'Enter' })
      expect(editor.getBlockCount()).toBe(2)
      editor.handleKeyDown({ key: 'Backspace' })
      expect(editor.captureSnapshot().toMarkdownString()).toBe('a')
      expect(editor.getBlockCount()).toBe(1)
    })
  })

  describe('#2B click below trailing structural block creates paragraph below', () => {
    it('clicking below trailing code fence, math block, or HR appends empty paragraph and protects closing delimiter', () => {
      const cases = [
        '```js\nconst a = 1\n```',
        '$$\nx^2\n$$',
        'Before\n\n---'
      ]
      for (const initial of cases) {
        const { editor, container } = makeEditor(initial)
        container.dispatch('click', { target: container })
        editor.insertTextAtSelection('after')
        expect(editor.captureSnapshot().toMarkdownString()).toBe(`${initial}\nafter`)
      }
    })
  })

  describe('#4 table exit paths (ArrowDown, empty last row Enter, click below)', () => {
    const sampleTable = [
      '| H1 | H2 | H3 |',
      '| --- | --- | --- |',
      '| a | b | c |'
    ].join('\n')

    it('ArrowDown on last row creates trailing paragraph and moves caret there', () => {
      const { editor } = makeEditor(sampleTable)
      expect(editor.focusTableCell(0, 1, 2, true)).toBe(true)
      expect(editor.handleKeyDown({ key: 'ArrowDown' })).toBe(true)
      editor.insertTextAtSelection('below')
      expect(editor.captureSnapshot().toMarkdownString()).toBe(`${sampleTable}\nbelow`)
    })

    it('Enter on empty last row removes empty row and exits to paragraph below', () => {
      const withEmptyRow = `${sampleTable}\n|  |  |  |`
      const { editor } = makeEditor(withEmptyRow)
      expect(editor.focusTableCell(0, 2, 0, true)).toBe(true)
      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      editor.insertTextAtSelection('after')
      const text = editor.captureSnapshot().toMarkdownString()
      expect(text).toContain('after')
      expect(text.split('\n').length).toBe(4)
      expect(editor.getTableInfo(0)?.cols).toBe(3)
    })

    it('clicking below trailing table creates paragraph below without adding a 4th column', () => {
      const { editor, container } = makeEditor(sampleTable)
      container.dispatch('click', { target: container })
      editor.insertTextAtSelection('outside')
      expect(editor.captureSnapshot().toMarkdownString()).toBe(`${sampleTable}\noutside`)
      expect(editor.getTableInfo(0)?.cols).toBe(3)
    })
  })

  describe('#5 typing "- [ ] " char-by-char and GFM task list guard', () => {
    it('does not promote "- [ ]" to TaskList until whitespace follows "]" (GFM §5.3)', () => {
      const incompleteTree = PieceBTree.fromText('- [ ]')
      const s1 = new LazyBlockScanner()
      s1.scanInitialSync(incompleteTree, 100)
      const flags1 = unpackBlockFlags(s1.index.getBlockRawFlags(0))
      expect(flags1 & BlockFlag.TaskList).toBe(0)

      const completeTree = PieceBTree.fromText('- [ ] ')
      const s2 = new LazyBlockScanner()
      s2.scanInitialSync(completeTree, 100)
      const flags2 = unpackBlockFlags(s2.index.getBlockRawFlags(0))
      expect(flags2 & BlockFlag.TaskList).toBe(BlockFlag.TaskList)
    })

    it('typing "- [ ] Task" char-by-char does not produce extra "]"', () => {
      const { editor } = makeEditor('')
      for (const ch of ['-', ' ', '[', ' ', ']', ' ', 'T', 'a', 's', 'k']) {
        const sel = editor.getSelection() ?? {
          anchor: { blockIndex: 0, utf16Offset: 0 },
          focus: { blockIndex: 0, utf16Offset: 0 },
          isCollapsed: true,
          affinity: 'trailing' as const
        }
        const internal = editor as unknown as {
          applyUserTypedText: (tab: unknown, anchor: number, delLen: number, text: string, opts: Record<string, unknown>) => void
          _activeTab: { selectionMapper: { docPositionToGlobal: (p: { blockIndex: number; utf16Offset: number }) => number } }
        }
        const g = internal._activeTab.selectionMapper.docPositionToGlobal(sel.focus)
        internal.applyUserTypedText(internal._activeTab, g, 0, ch, {})
      }
      expect(editor.captureSnapshot().toMarkdownString()).toBe('- [ ] Task')
    })

    it('syncEditContextWindow uses minimal diff updateText and always syncs selection after text change', () => {
      const calls: Array<string> = []
      const ec: EditContextLike & { text: string; selectionStart: number; selectionEnd: number } = {
        text: '- ',
        selectionStart: 2,
        selectionEnd: 2,
        updateText(start, end, text) {
          calls.push(`updateText(${start},${end},${JSON.stringify(text)})`)
          this.text = this.text.slice(0, start) + text + this.text.slice(end)
        },
        updateSelection(start, end) {
          calls.push(`updateSelection(${start},${end})`)
          this.selectionStart = start
          this.selectionEnd = end
        },
        addEventListener() {},
        removeEventListener() {}
      }
      const bridge = new ImeBridge({
        onCompositionStart: () => {},
        onCompositionUpdate: () => {},
        onCompositionEnd: () => {},
        onCommitText: () => {}
      })
      ;(bridge as unknown as { _editContext: EditContextLike })._editContext = ec
      bridge.syncEditContextWindow('- []', 2, 2, 0)
      expect(calls[0]).toBe('updateText(2,2,"[]")')
      expect(calls[1]).toBe('updateSelection(2,2)')
    })
  })

  describe('#6B inline format right-boundary exit on ArrowRight', () => {
    it('collapsing a selection of formatted inner text with ArrowRight exits past closing marker', () => {
      const { editor } = makeEditor('**bold**')
      editor.setSelection({
        anchor: { blockIndex: 0, utf16Offset: 2 },
        focus: { blockIndex: 0, utf16Offset: 6 },
        isCollapsed: false,
        affinity: 'trailing'
      })
      expect(editor.handleKeyDown({ key: 'ArrowRight' })).toBe(true)
      expect(editor.getSelection()?.focus.utf16Offset).toBe(8)
      editor.insertTextAtSelection(' x')
      expect(editor.captureSnapshot().toMarkdownString()).toBe('**bold** x')
    })

    it('collapsed caret before closing inline marker exits on single ArrowRight for all formats', () => {
      const cases: Array<{ text: string; innerEnd: number; expectedAfter: number }> = [
        { text: '**bold**', innerEnd: 6, expectedAfter: 8 },
        { text: '*em*', innerEnd: 3, expectedAfter: 4 },
        { text: '`code`', innerEnd: 5, expectedAfter: 6 },
        { text: '~~del~~', innerEnd: 5, expectedAfter: 7 },
        { text: '==hi==', innerEnd: 4, expectedAfter: 6 },
        { text: '$x^2$', innerEnd: 4, expectedAfter: 5 },
        { text: '<u>under</u>', innerEnd: 8, expectedAfter: 12 }
      ]
      for (const c of cases) {
        const { editor } = makeEditor(c.text)
        editor.setSelection({
          anchor: { blockIndex: 0, utf16Offset: c.innerEnd },
          focus: { blockIndex: 0, utf16Offset: c.innerEnd },
          isCollapsed: true,
          affinity: 'trailing'
        })
        expect(editor.handleKeyDown({ key: 'ArrowRight' })).toBe(true)
        expect(editor.getSelection()?.focus.utf16Offset).toBe(c.expectedAfter)
      }
    })
  })

  describe('#1A trailing EOF blank block visual visibility', () => {
    it('keeps EOF trailing Blank block visible with non-zero minHeight after single Enter', () => {
      const { editor, container } = makeEditor('a')
      editor.setSelection({
        anchor: { blockIndex: 0, utf16Offset: 1 },
        focus: { blockIndex: 0, utf16Offset: 1 },
        isCollapsed: true,
        affinity: 'trailing'
      })
      const findBlock = (idx: string): (DomElementLike & { style?: { display?: string; minHeight?: string } }) | null => {
        for (const child of container.childNodes) {
          if (!('replaceData' in child) && child.getAttribute('data-block-index') === idx) {
            return child as DomElementLike & { style?: { display?: string; minHeight?: string } }
          }
        }
        return null
      }
      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      const trailingEl = findBlock('1')
      expect(trailingEl).not.toBeNull()
      expect(trailingEl?.getAttribute('data-block-kind')).toBe('blank')
      expect(trailingEl?.style?.display).not.toBe('none')
      expect(trailingEl?.style?.minHeight).toBe('1.6em')
      expect(trailingEl?.getAttribute('class') ?? '').toContain('mu-active')
      editor.insertTextAtSelection('x')
      const filledEl = findBlock('1')
      expect(filledEl?.getAttribute('data-block-kind')).toBe('paragraph')
      expect(filledEl?.style?.minHeight ?? '').toBe('')
      expect(editor.captureSnapshot().toMarkdownString()).toBe('a\nx')
    })
  })
})
