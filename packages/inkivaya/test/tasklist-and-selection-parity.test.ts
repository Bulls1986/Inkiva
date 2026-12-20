import { afterEach, describe, expect, it } from 'vitest'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'

type EventHandler = (ev: unknown) => void

interface EventfulElement extends DomElementLike {
  parentElement: EventfulElement | null
  checked?: boolean
  scrollTop: number
  style: { height: string; flexShrink?: string; overflowAnchor?: string }
  addEventListener(type: string, handler: EventHandler): void
  removeEventListener(type: string, handler: EventHandler): void
  dispatch(type: string, ev: unknown): void
  focused: boolean
}

function createTaskMockDom() {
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
      parentElement: null,
      scrollTop: 0,
      style: { height: '0px' },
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
        if ('parentElement' in child) {
          (child as EventfulElement).parentElement = el
        }
        children.push(child)
        return child
      },
      insertBefore(node, ref) {
        const prev = children.indexOf(node)
        if (prev !== -1) children.splice(prev, 1)
        if ('parentElement' in node) {
          (node as EventfulElement).parentElement = el
        }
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
        if ('parentElement' in child) {
          (child as EventfulElement).parentElement = null
        }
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

function listBlockElements(container: EventfulElement): EventfulElement[] {
  const out: EventfulElement[] = []
  for (let i = 0; i < container.childNodes.length; i++) {
    const child = container.childNodes[i]
    if ('tagName' in child && child.getAttribute('data-block-index') !== null) {
      out.push(child as EventfulElement)
    }
  }
  return out
}

function readMarkdown(editor: InkivayaEditor): string {
  const snap = editor.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('InkivayaEditor task list native checkbox, Select All DOM sync, and tab retention', () => {
  const g = globalThis as Record<string, unknown>
  const originalDocument = g.document
  const originalGetSelection = g.getSelection

  afterEach(() => {
    if (originalDocument === undefined) delete g.document
    else g.document = originalDocument
    if (originalGetSelection === undefined) delete g.getSelection
    else g.getSelection = originalGetSelection
  })

  it('renders native checkbox inputs for task list items and strips task classes when pooled slot becomes non-task', () => {
    const dom = createTaskMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '- [ ] Task one\n- [x] Done two\n- Plain item\n', {
      factory: dom.factory
    })

    const blocks = listBlockElements(container)
    expect(blocks.length).toBe(3)

    const uncheckedLi = blocks[0]
    expect(uncheckedLi.tagName).toBe('LI')
    expect(uncheckedLi.getAttribute('class')).toContain('mu-task-list-item')
    expect(uncheckedLi.getAttribute('data-task-checked')).toBe('false')
    const cb0 = uncheckedLi.firstChild as EventfulElement
    expect(cb0.tagName).toBe('INPUT')
    expect(cb0.getAttribute('type')).toBe('checkbox')
    expect(cb0.getAttribute('class')).toContain('mu-task-list-checkbox')
    expect(cb0.getAttribute('class')).not.toContain('mu-checkbox-checked')
    expect(cb0.checked).toBe(false)
    expect(uncheckedLi.textContent).toBe('Task one')

    const checkedLi = blocks[1]
    expect(checkedLi.getAttribute('class')).toContain('mu-task-list-item')
    expect(checkedLi.getAttribute('data-task-checked')).toBe('true')
    const cb1 = checkedLi.firstChild as EventfulElement
    expect(cb1.tagName).toBe('INPUT')
    expect(cb1.getAttribute('class')).toContain('mu-checkbox-checked')
    expect(cb1.checked).toBe(true)
    expect(checkedLi.textContent).toBe('Done two')

    const plainLi = blocks[2]
    expect(plainLi.getAttribute('class') ?? '').not.toContain('mu-task-list-item')
    expect(plainLi.getAttribute('data-task-checked')).toBeNull()
    expect(plainLi.textContent).toBe('- Plain item')

    // Replace task item with plain list item and ensure pooled slot drops checkbox attrs/node
    editor.replaceBlockText(0, '- Converted plain')
    const updated = listBlockElements(container)[0]
    expect(updated.getAttribute('class') ?? '').not.toContain('mu-task-list-item')
    expect(updated.getAttribute('data-task-checked')).toBeNull()
    const firstAfter = updated.firstChild as EventfulElement | DomTextLike
    expect('tagName' in firstAfter && firstAfter.tagName === 'INPUT').toBe(false)
    expect(updated.textContent).toBe('- Converted plain')
  })

  it('toggles a task checkbox via click atomically with undo/redo and preserves scrollTop', () => {
    const dom = createTaskMockDom()
    const container = dom.createEl('div')
    const longPrefix = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}`).join('\n\n')
    const editor = new InkivayaEditor()
    editor.mount(container, `${longPrefix}\n\n- [ ] review decision\n`, {
      factory: dom.factory,
      viewportHeight: 400
    })

    const taskIndex = editor.totalBlockCount - 1
    expect(editor.surface.revealBlock(taskIndex, { viewportOffset: 100 })).toBe(true)
    const beforeScroll = editor.scrollTop
    container.scrollTop = beforeScroll
    expect(beforeScroll).toBeGreaterThan(500)

    const blocks = listBlockElements(container)
    const taskLi = blocks.find((b) => b.getAttribute('data-block-index') === String(taskIndex))
    expect(taskLi).toBeDefined()
    if (!taskLi) throw new Error('expected task list item to be mounted')
    const checkbox = taskLi.firstChild as EventfulElement
    expect(checkbox.tagName).toBe('INPUT')

    // Simulate real browser click (checkbox.checked flips before click listener runs)
    checkbox.checked = true
    container.dispatch('click', { target: checkbox })

    expect(readMarkdown(editor)).toContain('- [x] review decision')
    expect(editor.scrollTop).toBe(beforeScroll)
    expect(container.scrollTop).toBe(beforeScroll)
    expect(container.focused).toBe(false)

    // Single atomic undo reverts back to unchecked
    expect(editor.undo()).toBe(true)
    expect(readMarkdown(editor)).toContain('- [ ] review decision')

    // Redo re-checks
    expect(editor.redo()).toBe(true)
    expect(readMarkdown(editor)).toContain('- [x] review decision')
  })

  it('cascades autoCheck to descendants and re-derives ancestors in one undoable step when enabled', () => {
    const fixture = '- [ ] parent\n\n  - [ ] child1\n  - [ ] child2\n'
    const dom = createTaskMockDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container, fixture, { factory: dom.factory })

    // Default autoCheck is false: only parent toggles
    const cb0Off = listBlockElements(container)[0].firstChild as EventfulElement
    cb0Off.checked = true
    container.dispatch('click', { target: cb0Off })
    expect(readMarkdown(editor)).toBe('- [x] parent\n\n  - [ ] child1\n  - [ ] child2\n')

    // Reset and turn autoCheck ON
    editor.setContent(fixture)
    editor.setOptions({ autoCheck: true })
    const cb0On = listBlockElements(container)[0].firstChild as EventfulElement
    cb0On.checked = true
    container.dispatch('click', { target: cb0On })
    expect(readMarkdown(editor)).toBe('- [x] parent\n\n  - [x] child1\n  - [x] child2\n')

    // Single undo reverts parent + both descendants together
    expect(editor.undo()).toBe(true)
    expect(readMarkdown(editor)).toBe(fixture)

    // Unchecking parent with autoCheck ON unchecks all descendants
    const blocksAfter = listBlockElements(container)
    const child1Cb = blocksAfter[2].firstChild as EventfulElement
    const child2Cb = blocksAfter[3].firstChild as EventfulElement
    child1Cb.checked = true
    container.dispatch('click', { target: child1Cb })
    expect(readMarkdown(editor)).toBe('- [ ] parent\n\n  - [x] child1\n  - [ ] child2\n')
    child2Cb.checked = true
    container.dispatch('click', { target: child2Cb })
    // Both children checked => parent re-derived as checked
    expect(readMarkdown(editor)).toBe('- [x] parent\n\n  - [x] child1\n  - [x] child2\n')
  })

  it('syncs native window.getSelection() when ControlOrMeta+a triggers selectAll()', () => {
    const dom = createTaskMockDom()
    const container = dom.createEl('div')
    const addedRanges: Array<{
      startNode: unknown
      startOffset: number
      endNode: unknown
      endOffset: number
    }> = []
    let activeRange: {
      startNode: unknown
      startOffset: number
      endNode: unknown
      endOffset: number
    } | null = null

    const mockSelection = {
      get rangeCount() {
        return activeRange ? 1 : 0
      },
      get isCollapsed() {
        if (!activeRange) return true
        return activeRange.startNode === activeRange.endNode && activeRange.startOffset === activeRange.endOffset
      },
      removeAllRanges() {
        activeRange = null
      },
      addRange(r: { startNode: unknown; startOffset: number; endNode: unknown; endOffset: number }) {
        activeRange = r
        addedRanges.push(r)
      },
      toString() {
        if (!activeRange) return ''
        return container.textContent ?? ''
      }
    }

    g.document = {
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
      getSelection: () => mockSelection
    }
    g.getSelection = () => mockSelection

    const editor = new InkivayaEditor()
    editor.mount(container, 'A paragraph with **bold** text.\n', { factory: dom.factory })

    expect(editor.handleKeyDown({ key: 'a', ctrlKey: true })).toBe(true)
    expect(addedRanges.length).toBeGreaterThan(0)
    expect(mockSelection.toString()).toContain('bold')
    expect(editor.getSelectedText()).toContain('bold')
  })

  it('restores container.scrollTop and DOM caret selection when re-attaching a detached tab', () => {
    const dom = createTaskMockDom()
    const container = dom.createEl('div')
    let activeRange: { startNode: unknown; startOffset: number; endNode: unknown; endOffset: number } | null = null
    const mockSelection = {
      get rangeCount() {
        return activeRange ? 1 : 0
      },
      removeAllRanges() {
        activeRange = null
      },
      addRange(r: { startNode: unknown; startOffset: number; endNode: unknown; endOffset: number }) {
        activeRange = r
      }
    }
    g.document = {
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
      getSelection: () => mockSelection
    }
    g.getSelection = () => mockSelection

    const longBody = Array.from({ length: 120 }, (_, i) => `para line ${i}`).join('\n\n') + '\n'
    const editor = new InkivayaEditor()
    editor.mount(container, longBody, { factory: dom.factory, viewportHeight: 400 })
    editor.attachTab('tab-a', longBody)
    editor.scrollTo(1500)
    container.scrollTop = 1500
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 4 },
      focus: { blockIndex: 2, utf16Offset: 4 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const handleA = editor.detachTab('tab-a')
    editor.attachTab('tab-b', 'short\n')
    expect(container.scrollTop).toBe(0)

    editor.attachTab('tab-a', handleA)
    expect(editor.scrollTop).toBe(1500)
    expect(container.scrollTop).toBe(1500)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 2, utf16Offset: 4 })
    expect(activeRange).not.toBeNull()
  })

  it('syncs native DOM selection on setSelection() and ingests external collapsed selectionchange', () => {
    const dom = createTaskMockDom()
    const container = dom.createEl('div')
    const docListeners = new Map<string, EventHandler[]>()
    let activeRange: {
      startNode: unknown
      startOffset: number
      endNode: unknown
      endOffset: number
    } | null = null

    const mockSelection = {
      get rangeCount() {
        return activeRange ? 1 : 0
      },
      get isCollapsed() {
        if (!activeRange) return true
        return activeRange.startNode === activeRange.endNode && activeRange.startOffset === activeRange.endOffset
      },
      get anchorNode() {
        return activeRange?.startNode ?? null
      },
      get anchorOffset() {
        return activeRange?.startOffset ?? 0
      },
      get focusNode() {
        return activeRange?.endNode ?? null
      },
      get focusOffset() {
        return activeRange?.endOffset ?? 0
      },
      removeAllRanges() {
        activeRange = null
      },
      addRange(r: { startNode: unknown; startOffset: number; endNode: unknown; endOffset: number }) {
        activeRange = r
      },
      toString() {
        if (!activeRange || activeRange.startNode !== activeRange.endNode) return ''
        const n = activeRange.startNode as DomTextLike
        return typeof n.data === 'string' ? n.data.slice(activeRange.startOffset, activeRange.endOffset) : ''
      }
    }

    g.document = {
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
      getSelection: () => mockSelection,
      addEventListener(type: string, handler: EventHandler) {
        const list = docListeners.get(type) ?? []
        list.push(handler)
        docListeners.set(type, list)
      },
      removeEventListener(type: string, handler: EventHandler) {
        const list = docListeners.get(type)
        if (!list) return
        const idx = list.indexOf(handler)
        if (idx !== -1) list.splice(idx, 1)
      }
    }
    g.getSelection = () => mockSelection

    const editor = new InkivayaEditor()
    editor.mount(container, 'alpha first\n\nbeta second\n\ngamma third\n', {
      factory: dom.factory
    })

    // 1. Line-selection keyboard shortcut syncs window.getSelection()
    expect(editor.handleKeyDown({ key: 'ArrowRight', metaKey: true, shiftKey: true })).toBe(true)
    expect(mockSelection.toString()).toBe('alpha first')

    // 2. External collapsed DOM selectionchange inside block 4 updates kernel selection
    const blocks = listBlockElements(container)
    const thirdPara = blocks[4]
    const thirdText = thirdPara.firstChild as DomTextLike & { parentElement?: EventfulElement }
    thirdText.parentElement = thirdPara
    activeRange = {
      startNode: thirdText,
      startOffset: 6,
      endNode: thirdText,
      endOffset: 6
    }
    for (const handler of docListeners.get('selectionchange') ?? []) {
      handler({})
    }
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 4, utf16Offset: 6 })
    editor.destroy()
    expect((docListeners.get('selectionchange') ?? []).length).toBe(0)
  })
})
