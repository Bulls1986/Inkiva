import { describe, expect, it } from 'vitest'
import {
  InkivayaEditor,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '../src/index'

function createMockDom(): {
  factory: DomFactoryLike
  createElement: (tag: string) => DomElementLike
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

  const createElement = (tag: string): DomElementLike => {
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
    } = {
      tagName: tag.toUpperCase(),
      childNodes,
      parentElement: null,
      get firstChild() {
        return childNodes[0] ?? null
      },
      get textContent() {
        return getTextContent()
      },
      set textContent(v: string | null) {
        childNodes.length = 0
        if (v !== null && v !== '') {
          childNodes.push(createTextNode(v))
        }
      },
      get scrollTop() {
        return _scrollTop
      },
      set scrollTop(v: number) {
        _scrollTop = v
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
      dispatch(type: string, ev?: unknown) {
        const list = listeners.get(type)
        if (!list) return
        for (const cb of list) cb(ev)
      },
      focus() {
        // noop
      }
    }
    return el
  }

  return {
    factory: { createElement, createTextNode },
    createElement
  }
}

function findAll(root: DomElementLike, pred: (el: DomElementLike) => boolean): DomElementLike[] {
  const out: DomElementLike[] = []
  for (let i = 0; i < root.childNodes.length; i++) {
    const child = root.childNodes[i]
    if ('replaceData' in child) continue
    if (pred(child)) out.push(child)
    out.push(...findAll(child, pred))
  }
  return out
}

function hasClass(el: DomElementLike, cls: string): boolean {
  const raw = el.getAttribute('class') ?? ''
  return raw.split(/\s+/).includes(cls)
}

function createEditorWithMarkdown(md: string, opts?: { readOnly?: boolean }) {
  const dom = createMockDom()
  const container = dom.createElement('div') as DomElementLike & {
    dispatch(type: string, ev?: unknown): void
  }
  const editor = new InkivayaEditor(opts)
  editor.mount(container, md, {
    factory: dom.factory,
    viewportHeight: 800,
    overscanBlocks: 20,
    imeMode: 'plaintext-only'
  })
  return { editor, container }
}

const TABLE_2X2 = '| a | b |\n| --- | --- |\n| c | d |'

describe('Inkivaya pure-kernel table editing parity', () => {
  it('renders .mu-table overflow container, .mu-table-cell-content spans, and pure-DOM <br> hard breaks', () => {
    const md = '| H1 | H2 |\n| :--- | ---: |\n| A | B<br>C |'
    const { editor, container } = createEditorWithMarkdown(md)

    const table = findAll(container, (el) => el.tagName === 'TABLE' && hasClass(el, 'mu-table'))[0]
    expect(table).toBeDefined()
    const style = table.getAttribute('style') ?? ''
    expect(style).toContain('overflow-x:auto')
    expect(style).toContain('display:block')

    const contents = findAll(table, (el) => el.tagName === 'SPAN' && hasClass(el, 'mu-table-cell-content'))
    expect(contents).toHaveLength(4)
    expect(contents[0].getAttribute('data-table-row')).toBe('0')
    expect(contents[0].getAttribute('data-table-col')).toBe('0')
    expect(contents[3].getAttribute('data-table-row')).toBe('1')
    expect(contents[3].getAttribute('data-table-col')).toBe('1')

    const brs = findAll(contents[3], (el) => el.tagName === 'BR')
    expect(brs).toHaveLength(1)
    expect(contents[3].textContent).toBe('BC')

    editor.destroy()
  })

  it('focuses cells on click and supports in-place setTableCellText with pipe escaping and undo', () => {
    const { editor, container } = createEditorWithMarkdown(TABLE_2X2)
    const cellSpans = findAll(container, (el) => hasClass(el, 'mu-table-cell-content'))
    expect(cellSpans).toHaveLength(4)

    container.dispatch('click', { target: cellSpans[3] })
    const infoBefore = editor.getTableInfo(0)
    expect(infoBefore?.activeCell).toEqual({ row: 1, col: 1 })

    expect(editor.setTableCellText(0, 1, 1, 'x|y')).toBe(true)
    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['a', 'b'],
      ['c', 'x|y']
    ])
    expect(editor.getBlockText(2)?.text).toBe('| c | x\\|y |')

    const updatedSpans = findAll(container, (el) => hasClass(el, 'mu-table-cell-content'))
    expect(updatedSpans[3].textContent).toBe('x|y')

    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])

    editor.destroy()
  })

  it('navigates cells with Tab/Shift+Tab, appends a row on final-cell Tab, and handles Enter/Shift+Enter', () => {
    const { editor } = createEditorWithMarkdown('|  |  |\n| --- | --- |\n|  |  |')

    expect(editor.focusTableCell(0, 0, 0)).toBe(true)
    editor.insertTextAtSelection('A')

    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(editor.getTableInfo(0)?.activeCell).toEqual({ row: 0, col: 1 })
    editor.insertTextAtSelection('B')

    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
    expect(editor.getTableInfo(0)?.activeCell).toEqual({ row: 1, col: 1 })
    editor.insertTextAtSelection('C')

    expect(editor.handleKeyDown({ key: 'Shift+Enter'.includes('Shift') ? 'Enter' : 'Enter', shiftKey: true })).toBe(true)
    editor.insertTextAtSelection('D')

    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['A', 'B'],
      ['', 'C<br>D']
    ])

    // Shift+Tab moves back to (1, 0)
    expect(editor.handleKeyDown({ key: 'Tab', shiftKey: true })).toBe(true)
    expect(editor.getTableInfo(0)?.activeCell).toEqual({ row: 1, col: 0 })

    // Tab to final cell (1, 1), then Tab appends row 2 and focuses (2, 0)
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(editor.getTableInfo(0)?.activeCell).toEqual({ row: 1, col: 1 })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(3)
    expect(editor.getTableInfo(0)?.cols).toBe(2)
    expect(editor.getTableInfo(0)?.activeCell).toEqual({ row: 2, col: 0 })

    // Single undo reverts final-cell Tab row growth atomically
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(2)
    expect(editor.getTableInfo(0)?.cols).toBe(2)

    editor.destroy()
  })

  it('supports atomic row/col insert/delete, alignment, resize, and deleteTable primitives', () => {
    const { editor, container } = createEditorWithMarkdown(TABLE_2X2)

    // Insert Row Below
    expect(editor.insertTableRow(0, 'below', 0)).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(3)
    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['a', 'b'],
      ['', ''],
      ['c', 'd']
    ])
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(2)

    // Insert Column Right
    expect(editor.insertTableColumn(0, 'right', 0)).toBe(true)
    expect(editor.getTableInfo(0)?.cols).toBe(3)
    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['a', '', 'b'],
      ['c', '', 'd']
    ])
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.cols).toBe(2)

    // Delete Row (header row promotes row 1 -> 1x2)
    expect(editor.deleteTableRow(0, 0)).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(1)
    expect(editor.getTableInfo(0)?.cells).toEqual([['c', 'd']])
    // Refuses deleting the sole remaining row
    expect(editor.deleteTableRow(0, 0)).toBe(false)
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])

    // Delete Column
    expect(editor.deleteTableColumn(0, 0)).toBe(true)
    expect(editor.getTableInfo(0)?.cols).toBe(1)
    expect(editor.getTableInfo(0)?.cells).toEqual([['b'], ['d']])
    // Refuses deleting the sole remaining column
    expect(editor.deleteTableColumn(0, 0)).toBe(false)
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.cols).toBe(2)

    // Column alignment
    expect(editor.setTableColumnAlignment(0, 1, 'right')).toBe(true)
    expect(editor.getTableInfo(0)?.alignments).toEqual([null, 'right'])
    const alignedCells = findAll(container, (el) => el.tagName === 'TD' && el.getAttribute('data-align') === 'right')
    expect(alignedCells).toHaveLength(2)
    expect(editor.setTableColumnAlignment(0, 1, 'center')).toBe(true)
    expect(editor.getTableInfo(0)?.alignments).toEqual([null, 'center'])
    expect(editor.setTableColumnAlignment(0, 1, null)).toBe(true)
    expect(editor.getTableInfo(0)?.alignments).toEqual([null, null])

    // Resize table
    expect(editor.resizeTable(0, 0, 2)).toBe(false)
    expect(editor.resizeTable(0, 3, 4)).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(3)
    expect(editor.getTableInfo(0)?.cols).toBe(4)
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(2)
    expect(editor.getTableInfo(0)?.cols).toBe(2)

    // Delete entire table
    expect(editor.deleteTable(0)).toBe(true)
    expect(editor.getTableInfo(0)).toBeNull()
    expect(findAll(container, (el) => el.tagName === 'TABLE')).toHaveLength(0)
    expect(editor.undo()).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(2)

    editor.destroy()
  })

  it('guards all table mutations and mutating keystrokes when readOnly is enabled', () => {
    const { editor } = createEditorWithMarkdown(TABLE_2X2, { readOnly: true })
    expect(editor.isReadOnly()).toBe(true)

    expect(editor.setTableCellText(0, 0, 0, 'blocked')).toBe(false)
    expect(editor.insertTableRow(0, 'below', 1)).toBe(false)
    expect(editor.deleteTableRow(0, 1)).toBe(false)
    expect(editor.insertTableColumn(0, 'right', 0)).toBe(false)
    expect(editor.deleteTableColumn(0, 0)).toBe(false)
    expect(editor.setTableColumnAlignment(0, 0, 'center')).toBe(false)
    expect(editor.resizeTable(0, 3, 3)).toBe(false)
    expect(editor.deleteTable(0)).toBe(false)

    // Navigation is allowed, mutating Tab/Enter row append and Shift+Enter are blocked
    expect(editor.focusTableCell(0, 1, 1)).toBe(true)
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'Enter' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'Enter', shiftKey: true })).toBe(false)
    expect(editor.getTableInfo(0)?.cells).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])

    editor.setReadOnly(false)
    expect(editor.isReadOnly()).toBe(false)
    expect(editor.insertTableRow(0, 'below', 1)).toBe(true)
    expect(editor.getTableInfo(0)?.rows).toBe(3)

    editor.destroy()
  })
})
