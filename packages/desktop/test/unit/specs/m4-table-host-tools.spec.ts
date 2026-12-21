import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'

interface MockTableEngine {
  getTableInfo: ReturnType<typeof vi.fn>
  insertTableRow: ReturnType<typeof vi.fn>
  deleteTableRow: ReturnType<typeof vi.fn>
  insertTableColumn: ReturnType<typeof vi.fn>
  deleteTableColumn: ReturnType<typeof vi.fn>
  setTableColumnAlignment: ReturnType<typeof vi.fn>
  deleteTable: ReturnType<typeof vi.fn>
}

const buildTableDom = (rows: string[][] = [['a', 'b'], ['c', 'd']]): {
  container: HTMLDivElement
  firstCell: HTMLSpanElement
} => {
  const container = document.createElement('div')
  container.className = 'mu-editor editor-component'
  container.tabIndex = -1
  container.focus = vi.fn()

  const table = document.createElement('table')
  table.className = 'mu-table'
  table.setAttribute('data-block-index', '0')
  table.setAttribute('data-block-kind', 'table')
  table.setAttribute('data-table-group-end', String(rows.length))

  rows.forEach((rowCells, r) => {
    const tr = document.createElement('tr')
    tr.setAttribute('data-block-index', String(r === 0 ? 0 : r + 1))
    tr.setAttribute('data-block-kind', 'table')
    rowCells.forEach((val, c) => {
      const td = document.createElement('td')
      td.className = 'mu-table-cell'
      td.setAttribute('data-table-row', String(r))
      td.setAttribute('data-table-col', String(c))
      const span = document.createElement('span')
      span.className = 'mu-table-cell-content'
      span.setAttribute('data-table-row', String(r))
      span.setAttribute('data-table-col', String(c))
      span.textContent = val
      td.appendChild(span)
      tr.appendChild(td)
    })
    table.appendChild(tr)
  })
  container.appendChild(table)
  document.body.appendChild(container)
  const firstCell = container.querySelector('.mu-table-cell-content') as HTMLSpanElement
  return { container, firstCell }
}

const createMockEngine = (rows: string[][] = [['a', 'b'], ['c', 'd']]): MockTableEngine => ({
  getTableInfo: vi.fn(() => ({
    startIndex: 0,
    endIndex: rows.length,
    rows: rows.length,
    cols: rows[0]?.length ?? 1,
    alignments: new Array(rows[0]?.length ?? 1).fill(null),
    cells: rows.map((r) => [...r]),
    activeCell: { row: 0, col: 0 }
  })),
  insertTableRow: vi.fn(() => true),
  deleteTableRow: vi.fn(() => true),
  insertTableColumn: vi.fn(() => true),
  deleteTableColumn: vi.fn(() => true),
  setTableColumnAlignment: vi.fn(() => true),
  deleteTable: vi.fn(() => true)
})

const createMockHost = (markdown = '| a | b |\n| --- | --- |\n| c | d |\n'): {
  host: EditorHostPort
  replaceContent: ReturnType<typeof vi.fn>
  emitContentChange: () => void
} => {
  const replaceContent = vi.fn()
  const listeners = new Set<() => void>()
  const host = {
    kernel: 'inkivaya',
    captureSnapshot: vi.fn(() => ({
      docVersion: 1,
      toUtf8Chunks: function * () {},
      toMarkdownString: () => markdown,
      release: vi.fn()
    })),
    replaceContent,
    on: vi.fn((event: string, cb: () => void) => {
      if (event === 'content-change') listeners.add(cb)
      return () => listeners.delete(cb)
    })
  } as unknown as EditorHostPort
  return {
    host,
    replaceContent,
    emitContentChange: () => {
      for (const cb of listeners) cb()
    }
  }
}

const dispatchTsvPaste = (target: HTMLElement, text: string): Event => {
  const ev = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : '')
    }
  })
  target.dispatchEvent(ev)
  return ev
}

const loadAttach = async() => {
  const modPath = '@/editor/' + 'inkivayaTableTools'
  const mod = await import(/* @vite-ignore */ modPath)
  return mod.attachInkivayaTableTools as (opts: {
    container: HTMLElement
    host: EditorHostPort
    getEngine: () => MockTableEngine | null
    isReadOnly: () => boolean
    confirmTableOverwrite: (req: {
      startRow: number
      startColumn: number
      endRow: number
      endColumn: number
      nonEmptyCount: number
    }) => Promise<boolean>
  }) => {
    setColumnAlignment: (blockIndex: number, col: number, align: 'left' | 'center' | 'right' | null) => boolean
    dispose: () => void
  }
}

describe('M4-Wave 1B: Inkivaya table context menu & TSV rectangular paste overwrite tools', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('opens a 7-item accessible context menu on right-click, runs keyboard-selected action, and hides offscreen', async() => {
    const attach = await loadAttach()
    const { container, firstCell } = buildTableDom()
    const engine = createMockEngine()
    const { host } = createMockHost()
    const handle = attach({
      container,
      host,
      getEngine: () => engine,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
      const float = document.querySelector('.mu-float-wrapper.mu-table-bar-tools') as HTMLElement
      const menu = float?.querySelector('[role="menu"]') as HTMLElement
      expect(menu).toBeTruthy()
      const items = [...menu.querySelectorAll('[role="menuitem"]')] as HTMLElement[]
      expect(items).toHaveLength(7)
      expect(document.activeElement).toBe(items[0])

      // Enter triggers Insert Row Above at (blockIndex=0, row=0)
      items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(engine.insertTableRow).toHaveBeenCalledWith(0, 'above', 0)
      expect(float.style.opacity).toBe('0')
      expect(Number.parseFloat(float.style.top)).toBeLessThan(-9000)

      // ArrowDown + Enter triggers Insert Row Below
      firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
      const items2 = [...menu.querySelectorAll('[role="menuitem"]')] as HTMLElement[]
      items2[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      expect(document.activeElement).toBe(items2[1])
      items2[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(engine.insertTableRow).toHaveBeenCalledWith(0, 'below', 0)
    } finally {
      handle.dispose()
    }
  })

  it('dismisses menu on Escape and outside click while restoring editor focus and collapsed caret', async() => {
    const attach = await loadAttach()
    const { container, firstCell } = buildTableDom()
    const engine = createMockEngine()
    const { host } = createMockHost()
    const handle = attach({
      container,
      host,
      getEngine: () => engine,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
      const float = document.querySelector('.mu-float-wrapper.mu-table-bar-tools') as HTMLElement
      expect(float.style.opacity).toBe('1')

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(float.style.opacity).toBe('0')
      expect(Number.parseFloat(float.style.left)).toBeLessThan(-9000)
      expect(container.focus).toHaveBeenCalled()

      const sel = window.getSelection()
      expect(sel?.isCollapsed).toBe(true)
      const anchor = sel?.anchorNode
      expect(anchor && (anchor === firstCell || firstCell.contains(anchor))).toBe(true)

      // Outside click dismisses even when an ancestor stops mousedown propagation or cancels pointerdown
      firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
      expect(float.style.opacity).toBe('1')
      const blocker = document.createElement('div')
      blocker.addEventListener('mousedown', (ev) => ev.stopPropagation())
      document.body.appendChild(blocker)
      blocker.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 1180, clientY: 600 }))
      expect(float.style.opacity).toBe('0')

      firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
      expect(float.style.opacity).toBe('1')
      blocker.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
      expect(float.style.opacity).toBe('0')
    } finally {
      handle.dispose()
    }
  })

  it('blocks mutations and context menu actions in readOnly mode', async() => {
    const attach = await loadAttach()
    const { container, firstCell } = buildTableDom()
    const engine = createMockEngine()
    const { host, replaceContent } = createMockHost()
    const confirmTableOverwrite = vi.fn(async() => true)
    const handle = attach({
      container,
      host,
      getEngine: () => engine,
      isReadOnly: () => true,
      confirmTableOverwrite
    })

    try {
      firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      expect(document.querySelector('.mu-float-wrapper.mu-table-bar-tools')).toBeNull()
      expect(handle.setColumnAlignment(0, 0, 'center')).toBe(false)
      expect(engine.setTableColumnAlignment).not.toHaveBeenCalled()

      dispatchTsvPaste(firstCell, 'x\ty\tz\n1\t2\t3')
      await Promise.resolve()
      expect(confirmTableOverwrite).not.toHaveBeenCalled()
      expect(replaceContent).not.toHaveBeenCalled()
    } finally {
      handle.dispose()
    }
  })

  it('confirms non-empty rectangular TSV overwrite, cancels cleanly, and applies confirmed matrix atomically', async() => {
    const attach = await loadAttach()
    const { container, firstCell } = buildTableDom([['a', 'b'], ['c', 'd']])
    const engine = createMockEngine([['a', 'b'], ['c', 'd']])
    const { host, replaceContent } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    let confirmDecision = false
    const confirmTableOverwrite = vi.fn(async() => confirmDecision)

    const handle = attach({
      container,
      host,
      getEngine: () => engine,
      isReadOnly: () => false,
      confirmTableOverwrite
    })

    try {
      // 1) Plain single-cell paste bypasses dialog
      const plainEv = dispatchTsvPaste(firstCell, 'plain text')
      expect(plainEv.defaultPrevented).toBe(false)
      expect(confirmTableOverwrite).not.toHaveBeenCalled()

      // 2) Cancel rectangular TSV overwrite
      const cancelEv = dispatchTsvPaste(firstCell, 'x\ty\tz\n1\t2\t3')
      expect(cancelEv.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(confirmTableOverwrite).toHaveBeenCalledTimes(1))
      expect(confirmTableOverwrite).toHaveBeenCalledWith({
        startRow: 0,
        startColumn: 0,
        endRow: 1,
        endColumn: 2,
        nonEmptyCount: 4
      })
      await Promise.resolve()
      expect(replaceContent).not.toHaveBeenCalled()

      // 3) Confirm rectangular TSV overwrite -> single atomic host.replaceContent
      confirmDecision = true
      dispatchTsvPaste(firstCell, 'x\ty\tz\n1\t2\t3')
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      const updated = replaceContent.mock.calls[0][0] as string
      expect(updated).toContain('| x | y | z |')
      expect(updated).toContain('| 1 | 2 | 3 |')
    } finally {
      handle.dispose()
    }
  })

  it('dispose() is idempotent, removes floating DOM, and uses zero innerHTML / unregistered CSS vars / static inkivaya imports', async() => {
    const attach = await loadAttach()
    const { container, firstCell } = buildTableDom()
    const engine = createMockEngine()
    const { host } = createMockHost()
    const handle = attach({
      container,
      host,
      getEngine: () => engine,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    firstCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(document.querySelector('.mu-float-wrapper.mu-table-bar-tools')).toBeTruthy()
    handle.dispose()
    handle.dispose()
    expect(document.querySelector('.mu-float-wrapper.mu-table-bar-tools')).toBeNull()

    const srcPath = resolve(__dirname, '../../../src/renderer/src/editor/inkivayaTableTools.ts')
    const src = readFileSync(srcPath, 'utf8')
    expect(src).not.toContain('innerHTML')
    expect(src).not.toMatch(/from\s+['"]@inkiva\/inkivaya/)

    const tokensCss = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    const usedVars = [...src.matchAll(/var\((--[a-zA-Z0-9-]+)/g)].map((m) => m[1])
    for (const token of usedVars) {
      expect(tokensCss).toContain(`${token}:`)
    }
  })

  it('wires attachInkivayaTableTools and disposal in editor.vue Inkivaya mount path', () => {
    const editorVue = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('attachInkivayaTableTools')
    expect(editorVue).toContain('inkivayaTableTools?.dispose()')
    expect(editorVue).toContain('confirmTableOverwrite: requestTablePasteOverwrite')
  })

  it('auto-creates GFM table from quoted multi-line TSV and strict CSV into an empty paragraph while ignoring comma prose', async() => {
    const attach = await loadAttach()
    const container = document.createElement('div')
    container.className = 'editor-component'
    const p = document.createElement('p')
    p.setAttribute('data-block-index', '0')
    p.setAttribute('data-block-kind', 'paragraph')
    container.appendChild(p)
    document.body.appendChild(container)

    const { host, replaceContent } = createMockHost('')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine([]),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      // Comma prose must NOT trigger table creation
      const proseEv = dispatchTsvPaste(p, 'Hello, world.')
      expect(proseEv.defaultPrevented).toBe(false)
      expect(replaceContent).not.toHaveBeenCalled()

      // Quoted multi-line Excel TSV with $|$
      const tsv = '"Line1\nLine2"\t$x|y$\tNotes\r\nAlpha\ta|b\tOK\r\n'
      const tsvEv = dispatchTsvPaste(p, tsv)
      expect(tsvEv.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      const tsvMd = replaceContent.mock.calls[0][0] as string
      expect(tsvMd).toContain('Line1<br>Line2')
      expect(tsvMd).toContain('$x\\|y$')
      expect(tsvMd).toContain('a\\|b')

      // Strict CSV with quoted $|$
      replaceContent.mockClear()
      const csv = 'Metric,Expr,Status\nProb,"$P(A|B)$",Pass\nNorm,"$||v||$",Pass'
      const csvEv = dispatchTsvPaste(p, csv)
      expect(csvEv.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      const csvMd = replaceContent.mock.calls[0][0] as string
      expect(csvMd).toContain('| Metric | Expr | Status |')
      expect(csvMd).toContain('$P(A\\|B)$')
    } finally {
      handle.dispose()
    }
  })

  it('expands an existing table from standalone HTML <table> paste with multi-<p> cells', async() => {
    const attach = await loadAttach()
    const { container, firstCell } = buildTableDom([['A', 'B'], ['r1c1', '']])
    const targetCell = container.querySelectorAll('.mu-table-cell-content')[3] as HTMLElement
    const { host, replaceContent } = createMockHost('| A | B |\n| --- | --- |\n| r1c1 |  |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine([['A', 'B'], ['r1c1', '']]),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      const ev = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'clipboardData', {
        value: {
          getData: (type: string) =>
            type === 'text/html'
              ? '<table><tr><td><p>P1</p><p>P2</p></td><td>$x|y$</td></tr><tr><td>c|d</td><td>Done</td></tr></table>'
              : ''
        }
      })
      targetCell.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      const md = replaceContent.mock.calls[0][0] as string
      expect(md).toContain('| A | B |  |')
      expect(md).toContain('| r1c1 | P1<br>P2 | $x\\|y$ |')
      expect(md).toContain('|  | c\\|d | Done |')
      void firstCell
    } finally {
      handle.dispose()
    }
  })

  it('supports Alt+Enter properties toolbar, resize confirmation, and 4 alignment states', async() => {
    const attach = await loadAttach()
    const rows = [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']]
    const { container, firstCell } = buildTableDom(rows)
    const engine = createMockEngine(rows)
    const { host, replaceContent } = createMockHost(
      '| a | b | c |\n| --- | :---: | ---: |\n| d | e | f |\n| g | h | i |\n'
    )
    let allowResize = false
    const confirmTableResize = vi.fn(async() => allowResize)
    const handle = attach({
      container,
      host,
      getEngine: () => engine,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true),
      confirmTableResize
    } as never)

    try {
      firstCell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true }))
      const toolbar = document.querySelector('.mu-table-column-tools-container [role="toolbar"]') as HTMLElement
      expect(toolbar).toBeTruthy()
      expect(toolbar.querySelector('li.item.size')?.textContent).toContain('3 × 3')

      // Alignment left
      const leftBtn = toolbar.querySelector('li.item.left') as HTMLElement
      leftBtn.click()
      expect(engine.setTableColumnAlignment).toHaveBeenCalledWith(0, 0, 'left')

      // Resize shrink canceled
      const sizeBtn = toolbar.querySelector('li.item.size') as HTMLElement
      sizeBtn.click()
      const picker = document.querySelector('.mu-table-picker') as HTMLElement
      expect(picker).toBeTruthy()
      const rowInput = picker.querySelector('input.row-input') as HTMLInputElement
      const colInput = picker.querySelector('input.column-input') as HTMLInputElement
      rowInput.value = '2'
      colInput.value = '2'
      colInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(confirmTableResize).toHaveBeenCalledTimes(1))
      await Promise.resolve()
      expect(replaceContent).not.toHaveBeenCalled()

      // Resize shrink confirmed
      allowResize = true
      sizeBtn.click()
      rowInput.value = '2'
      colInput.value = '2'
      colInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      expect((replaceContent.mock.calls[0][0] as string).trim().split('\n')).toHaveLength(3)
    } finally {
      handle.dispose()
    }
  })

  it('supports rectangular drag-select Delete/Cut and scalar/ragged paste without deleting table structure', async() => {
    const attach = await loadAttach()
    const rows = [['a', 'b'], ['c', 'd']]
    const { container } = buildTableDom(rows)
    const cells = [...container.querySelectorAll('.mu-table-cell-content')] as HTMLElement[]
    const { host, replaceContent } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine(rows),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      // Simulate drag selection across (0,0) -> (1,1)
      cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      cells[3].dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1 }))
      cells[3].dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
      expect(container.querySelectorAll('.mu-table-cell-selected').length).toBe(4)

      // Delete clears text, keeps 2x2 structure
      container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
      expect(replaceContent).toHaveBeenCalledTimes(1)
      expect(replaceContent.mock.calls[0][0]).toContain('|  |  |\n| --- | --- |\n|  |  |')

      // Scalar paste fills all 4 selected cells
      replaceContent.mockClear()
      cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      cells[3].dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1 }))
      cells[3].dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
      dispatchTsvPaste(cells[0], 'x')
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      expect(replaceContent.mock.calls[0][0]).toContain('| x | x |\n| --- | --- |\n| x | x |')

      // Ragged paste fills all 4 selected cells with literal <br>-joined payload
      replaceContent.mockClear()
      cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      cells[3].dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1 }))
      cells[3].dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
      dispatchTsvPaste(cells[0], 'left\tright\nragged')
      await vi.waitFor(() => expect(replaceContent).toHaveBeenCalledTimes(1))
      expect(replaceContent.mock.calls[0][0]).toContain('left\tright<br>ragged')
    } finally {
      handle.dispose()
    }
  })

  it('reveals the properties toolbar when hovering inside table top padding above the first cell', async() => {
    const attach = await loadAttach()
    const { container } = buildTableDom([['a', 'b'], ['c', 'd']])
    const tableEl = container.querySelector('table.mu-table') as HTMLElement
    const firstTd = tableEl.querySelector('td') as HTMLElement
    tableEl.getBoundingClientRect = () =>
      ({ x: 338, y: 129.5, top: 129.5, left: 338, right: 1142, bottom: 261.28, width: 804, height: 131.78, toJSON: () => ({}) } as DOMRect)
    firstTd.getBoundingClientRect = () =>
      ({ x: 354, y: 140.5, top: 140.5, left: 354, right: 420, bottom: 173, width: 66, height: 32.5, toJSON: () => ({}) } as DOMRect)

    const { host } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine([['a', 'b'], ['c', 'd']]),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 360, clientY: 132.5, bubbles: true }))
      const wrapper = document.body.querySelector('.mu-table-column-tools-container') as HTMLElement | null
      expect(wrapper).toBeTruthy()
      expect(Number.parseFloat(wrapper!.style.opacity || '0')).toBeGreaterThan(0)
    } finally {
      handle.dispose()
    }
  })

  it('tracks rectangular drag-select via document mousemove coordinate fallback and blocks competing dragstart', async() => {
    const attach = await loadAttach()
    const rows = [['a', 'b'], ['c', 'd']]
    const { container } = buildTableDom(rows)
    const tableEl = container.querySelector('table.mu-table') as HTMLElement
    const tds = [...tableEl.querySelectorAll('td')] as HTMLElement[]
    const rects = [
      { left: 0, right: 100, top: 0, bottom: 40 },
      { left: 100, right: 200, top: 0, bottom: 40 },
      { left: 0, right: 100, top: 40, bottom: 80 },
      { left: 100, right: 200, top: 40, bottom: 80 }
    ]
    tds.forEach((td, i) => {
      const r = rects[i]
      td.getBoundingClientRect = () => ({ ...r, x: r.left, y: r.top, width: 100, height: 40, toJSON: () => ({}) } as DOMRect)
    })

    const { host } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine(rows),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      tds[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 50, clientY: 20 }))
      const dragEvent = new Event('dragstart', { bubbles: true, cancelable: true })
      document.dispatchEvent(dragEvent)
      expect(dragEvent.defaultPrevented).toBe(true)
      // Dispatch mousemove on document (outside container cell target) using coordinates inside (1,1)
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 150, clientY: 60 }))
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 150, clientY: 60 }))
      expect(container.querySelectorAll('.mu-table-cell-selected').length).toBe(4)
    } finally {
      handle.dispose()
    }
  })

  it('toggles data-table-fit="full" only when table natural width fits container inner width', async() => {
    const attach = await loadAttach()
    const rows = [['a', 'b'], ['c', 'd']]
    const { container } = buildTableDom(rows)
    const tableEl = container.querySelector('table.mu-table') as HTMLElement
    Object.defineProperty(container, 'clientWidth', { configurable: true, value: 800 })
    let mockScrollWidth = 360
    Object.defineProperty(tableEl, 'scrollWidth', { configurable: true, get: () => mockScrollWidth })

    const rafQueue: FrameRequestCallback[] = []
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    const flushRaf = (): void => {
      while (rafQueue.length > 0) {
        const frame = rafQueue.shift()
        if (frame) frame(16)
      }
    }

    const { host } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine(rows),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      flushRaf()
      expect(tableEl.getAttribute('data-table-fit')).toBe('full')
      mockScrollWidth = 2058
      const firstSpan = tableEl.querySelector('.mu-table-cell-content') as HTMLElement
      firstSpan.textContent = 'wide-content'
      await Promise.resolve()
      flushRaf()
      expect(tableEl.getAttribute('data-table-fit')).toBeNull()
    } finally {
      handle.dispose()
      rafSpy.mockRestore()
    }
  })

  it('does not trigger synchronous table layout reads on content-change and batches observer/resize updates via rAF', async() => {
    const attach = await loadAttach()
    const rows = [['a', 'b'], ['c', 'd']]
    const { container } = buildTableDom(rows)
    const p = document.createElement('p')
    p.setAttribute('data-block-index', '1')
    p.setAttribute('data-block-kind', 'paragraph')
    p.textContent = 'Paragraph typing target'
    container.appendChild(p)

    const tableEl = container.querySelector('table.mu-table') as HTMLElement
    tableEl.setAttribute('data-table-fit', 'full')
    Object.defineProperty(container, 'clientWidth', { configurable: true, value: 800 })
    let mockScrollWidth = 360
    const scrollWidthSpy = vi.fn(() => mockScrollWidth)
    Object.defineProperty(tableEl, 'scrollWidth', { configurable: true, get: scrollWidthSpy })

    const rectSpy = vi.spyOn(tableEl, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 80,
      width: 800,
      height: 80,
      toJSON: () => ({})
    } as DOMRect)
    const computedStyleSpy = vi.spyOn(window, 'getComputedStyle')

    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    })
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id)
    })
    const flushRaf = (): void => {
      const pending = [...rafQueue.values()]
      rafQueue.clear()
      for (const frame of pending) frame(16)
    }

    const resizeCallbacks: ResizeObserverCallback[] = []
    const origResizeObserver = globalThis.ResizeObserver
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb)
      }

      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    const { host, emitContentChange } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine(rows),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      // Initial sync is scheduled via rAF instead of blocking synchronously.
      flushRaf()
      expect(tableEl.getAttribute('data-table-fit')).toBe('full')

      computedStyleSpy.mockClear()
      rectSpy.mockClear()
      scrollWidthSpy.mockClear()
      rafSpy.mockClear()
      cancelRafSpy.mockClear()

      // Paragraph content-change must perform zero synchronous layout reads.
      emitContentChange()
      expect(computedStyleSpy).toHaveBeenCalledTimes(0)
      expect(rectSpy).toHaveBeenCalledTimes(0)
      expect(scrollWidthSpy).toHaveBeenCalledTimes(0)

      // Table DOM mutation schedules overflow sync on next rAF (deduplicated).
      mockScrollWidth = 2058
      const firstSpan = tableEl.querySelector('.mu-table-cell-content') as HTMLElement
      firstSpan.textContent = 'wide-content'
      await Promise.resolve()
      expect(computedStyleSpy).toHaveBeenCalledTimes(0)
      expect(rectSpy).toHaveBeenCalledTimes(0)
      expect(scrollWidthSpy).toHaveBeenCalledTimes(0)
      expect(tableEl.getAttribute('data-table-fit')).toBe('full')

      flushRaf()
      expect(tableEl.getAttribute('data-table-fit')).toBeNull()

      // Container resize schedules overflow sync on next rAF and restores full fit.
      mockScrollWidth = 360
      const triggerResize = resizeCallbacks[resizeCallbacks.length - 1]
      expect(triggerResize).toBeTypeOf('function')
      if (!triggerResize) throw new Error('ResizeObserver callback was not registered')
      triggerResize([], {} as ResizeObserver)
      triggerResize([], {} as ResizeObserver)
      expect(rafSpy).toHaveBeenCalledTimes(2)
      expect(tableEl.getAttribute('data-table-fit')).toBeNull()
      flushRaf()
      expect(tableEl.getAttribute('data-table-fit')).toBe('full')

      // Disposing cancels any pending rAF.
      triggerResize([], {} as ResizeObserver)
      expect(rafQueue.size).toBe(1)
      handle.dispose()
      expect(cancelRafSpy).toHaveBeenCalledTimes(1)
      expect(rafQueue.size).toBe(0)
    } finally {
      handle.dispose()
      globalThis.ResizeObserver = origResizeObserver
      rectSpy.mockRestore()
      computedStyleSpy.mockRestore()
      rafSpy.mockRestore()
      cancelRafSpy.mockRestore()
    }
  })

  it('batches reads and writes across multiple full-fit tables to avoid per-table layout thrashing', async() => {
    const attach = await loadAttach()
    const rows = [['a', 'b'], ['c', 'd']]
    const { container } = buildTableDom(rows)
    const table1 = container.querySelector('table.mu-table') as HTMLElement
    const table2 = table1.cloneNode(true) as HTMLElement
    container.appendChild(table2)
    table1.setAttribute('data-table-fit', 'full')
    table2.setAttribute('data-table-fit', 'full')
    Object.defineProperty(container, 'clientWidth', { configurable: true, value: 800 })

    const ops: string[] = []
    for (const [label, el] of [['t1', table1], ['t2', table2]] as const) {
      const origRemove = el.removeAttribute.bind(el)
      const origSet = el.setAttribute.bind(el)
      vi.spyOn(el, 'removeAttribute').mockImplementation((name: string) => {
        if (name === 'data-table-fit') ops.push(`write-remove:${label}`)
        origRemove(name)
      })
      vi.spyOn(el, 'setAttribute').mockImplementation((name: string, val: string) => {
        if (name === 'data-table-fit') ops.push(`write-set:${label}`)
        origSet(name, val)
      })
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
        ops.push(`read-rect:${label}`)
        return { width: 800, height: 80, left: 0, right: 800, top: 0, bottom: 80, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      })
      Object.defineProperty(el, 'scrollWidth', {
        configurable: true,
        get: () => {
          ops.push(`read-scroll:${label}`)
          return 360
        }
      })
    }

    const rafQueue: FrameRequestCallback[] = []
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })

    const { host } = createMockHost('| a | b |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine(rows),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      while (rafQueue.length > 0) {
        const frame = rafQueue.shift()
        if (frame) frame(16)
      }
      // Strict 4-phase order: read all rects -> remove all attrs -> read all scrollWidths -> set all attrs.
      expect(ops).toEqual([
        'read-rect:t1',
        'read-rect:t2',
        'write-remove:t1',
        'write-remove:t2',
        'read-scroll:t1',
        'read-scroll:t2',
        'write-set:t1',
        'write-set:t2'
      ])
    } finally {
      handle.dispose()
      rafSpy.mockRestore()
    }
  })

  it('re-anchors stale collapsed DOM selection when table active cell attributes move (Flow K)', async() => {
    const attach = await loadAttach()
    const rows = [['a', ''], ['c', 'd']]
    const { container } = buildTableDom(rows)
    const tableEl = container.querySelector('table.mu-table') as HTMLElement
    const firstContent = tableEl.querySelectorAll('tr')[0].querySelectorAll('td')[0].querySelector('.mu-table-cell-content') as HTMLElement
    const secondContent = tableEl.querySelectorAll('tr')[0].querySelectorAll('td')[1].querySelector('.mu-table-cell-content') as HTMLElement
    tableEl.setAttribute('data-active-table-row', '0')
    tableEl.setAttribute('data-active-table-col', '0')

    const sel = document.getSelection()!
    const range = document.createRange()
    range.setStart(firstContent, 0)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)

    const { host } = createMockHost('| a |  |\n| --- | --- |\n| c | d |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => createMockEngine(rows),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      // Simulate single-cell click leaving a collapsed 1x1 rectSel (as happens in real Electron Flow K).
      const firstTd = tableEl.querySelectorAll('tr')[0].querySelectorAll('td')[0] as HTMLElement
      firstTd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
      tableEl.setAttribute('data-active-table-col', '1')
      await Promise.resolve()
      await Promise.resolve()
      expect(sel.anchorNode === secondContent || secondContent.contains(sel.anchorNode)).toBe(true)
      expect(sel.isCollapsed).toBe(true)
    } finally {
      handle.dispose()
    }
  })

  it('skips getComputedStyle and table layout scans on unrelated mutations when no tables exist', async() => {
    const attach = await loadAttach()
    const container = document.createElement('div')
    container.className = 'editor-component'
    const p = document.createElement('p')
    p.textContent = 'Plain text without tables.'
    container.appendChild(p)
    document.body.appendChild(container)

    const { host } = createMockHost('Plain text without tables.\n')
    const handle = attach({
      container,
      host,
      getEngine: () => null,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      const gcsSpy = vi.spyOn(window, 'getComputedStyle')
      const extra = document.createElement('p')
      extra.textContent = 'Unrelated tab paragraph'
      container.appendChild(extra)
      await Promise.resolve()
      await Promise.resolve()

      expect(gcsSpy).not.toHaveBeenCalled()
      gcsSpy.mockRestore()
    } finally {
      handle.dispose()
    }
  })

  it('skips container table scans and getComputedStyle when scrolling unrelated paragraphs past an existing table', async() => {
    const attach = await loadAttach()
    const { container } = buildTableDom([['A', 'B'], ['r1c1', 'r1c2']])
    const { host } = createMockHost('| A | B |\n| --- | --- |\n| r1c1 | r1c2 |\n')
    const handle = attach({
      container,
      host,
      getEngine: () => null,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    try {
      const gcsSpy = vi.spyOn(window, 'getComputedStyle')
      const qsSpy = vi.spyOn(container, 'querySelector')
      const extra = document.createElement('p')
      extra.className = 'mu-paragraph'
      extra.textContent = 'Unrelated paragraph mounted during virtual scroll'
      container.appendChild(extra)
      container.removeChild(extra)
      await Promise.resolve()
      await Promise.resolve()

      expect(qsSpy).not.toHaveBeenCalledWith('table.mu-table')
      expect(gcsSpy).not.toHaveBeenCalled()
      qsSpy.mockRestore()
      gcsSpy.mockRestore()
    } finally {
      handle.dispose()
    }
  })
})
