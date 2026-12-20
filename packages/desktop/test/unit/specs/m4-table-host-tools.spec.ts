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
} => {
  const replaceContent = vi.fn()
  const host = {
    kernel: 'inkivaya',
    captureSnapshot: vi.fn(() => ({
      docVersion: 1,
      toUtf8Chunks: function * () {},
      toMarkdownString: () => markdown,
      release: vi.fn()
    })),
    replaceContent
  } as unknown as EditorHostPort
  return { host, replaceContent }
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
})
