import type { EditorHostPort } from './EditorHostPort'

export type TableColumnAlign = 'left' | 'center' | 'right' | null

export interface InkivayaTableInfo {
  readonly startIndex: number
  readonly endIndex: number
  readonly rows: number
  readonly cols: number
  readonly alignments: readonly TableColumnAlign[]
  readonly cells: readonly (readonly string[])[]
  readonly activeCell: { readonly row: number; readonly col: number } | null
}

/**
 * Structural subset of `InkivayaEditor` table primitives so this module keeps
 * zero static imports from `@inkiva/inkivaya` and preserves bundle budget.
 */
export interface InkivayaTableEngine {
  getTableInfo(blockIndex: number): InkivayaTableInfo | null
  insertTableRow(blockIndex: number, position: 'above' | 'below', targetRow?: number): boolean
  deleteTableRow(blockIndex: number, targetRow?: number): boolean
  insertTableColumn(blockIndex: number, position: 'left' | 'right', targetCol?: number): boolean
  deleteTableColumn(blockIndex: number, targetCol?: number): boolean
  setTableColumnAlignment(blockIndex: number, col: number, align: TableColumnAlign): boolean
  deleteTable(blockIndex: number): boolean
}

export interface TablePasteOverwriteRequest {
  readonly startRow: number
  readonly startColumn: number
  readonly endRow: number
  readonly endColumn: number
  readonly nonEmptyCount: number
}

export interface InkivayaTableToolsOptions {
  readonly container: HTMLElement
  readonly host: EditorHostPort
  readonly getEngine: () => InkivayaTableEngine | null
  readonly isReadOnly: () => boolean
  readonly confirmTableOverwrite: (request: TablePasteOverwriteRequest) => Promise<boolean>
}

export interface InkivayaTableToolsHandle {
  readonly setColumnAlignment: (blockIndex: number, col: number, align: TableColumnAlign) => boolean
  readonly dispose: () => void
}

interface TableMenuActionSpec {
  readonly id: string
  readonly label: string
  readonly isDanger?: boolean
  readonly groupStart?: boolean
  readonly run: (engine: InkivayaTableEngine, blockIndex: number, row: number, col: number) => boolean
}

const TABLE_MENU_ACTIONS: readonly TableMenuActionSpec[] = [
  {
    id: 'row-above',
    label: 'Insert Row Above',
    run: (engine, blockIndex, row) => engine.insertTableRow(blockIndex, 'above', row)
  },
  {
    id: 'row-below',
    label: 'Insert Row Below',
    run: (engine, blockIndex, row) => engine.insertTableRow(blockIndex, 'below', row)
  },
  {
    id: 'col-left',
    label: 'Insert Column Left',
    groupStart: true,
    run: (engine, blockIndex, _row, col) => engine.insertTableColumn(blockIndex, 'left', col)
  },
  {
    id: 'col-right',
    label: 'Insert Column Right',
    run: (engine, blockIndex, _row, col) => engine.insertTableColumn(blockIndex, 'right', col)
  },
  {
    id: 'delete-row',
    label: 'Delete Row',
    isDanger: true,
    groupStart: true,
    run: (engine, blockIndex, row) => engine.deleteTableRow(blockIndex, row)
  },
  {
    id: 'delete-col',
    label: 'Delete Column',
    isDanger: true,
    run: (engine, blockIndex, _row, col) => engine.deleteTableColumn(blockIndex, col)
  },
  {
    id: 'delete-table',
    label: 'Delete Table',
    isDanger: true,
    groupStart: true,
    run: (engine, blockIndex) => engine.deleteTable(blockIndex)
  }
]

const MENU_ESTIMATED_WIDTH = 200
const MENU_ESTIMATED_HEIGHT = 260
const OFFSCREEN_POS = '-10000px'

interface TableCellContext {
  readonly blockIndex: number
  readonly tableIndex: number
  readonly row: number
  readonly col: number
  readonly cellEl: HTMLElement
  readonly tableEl: HTMLElement
}

const escapeTableCellText = (text: string): string => {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length && text[i + 1] === '|') {
      out += '\\|'
      i += 1
      continue
    }
    out += ch === '|' ? '\\|' : ch
  }
  return out
}

const formatAlignDelimiter = (align: TableColumnAlign): string => {
  if (align === 'left') return ':---'
  if (align === 'center') return ':---:'
  if (align === 'right') return '---:'
  return '---'
}

const formatGfmTable = (
  rows: readonly (readonly string[])[],
  alignments: readonly TableColumnAlign[]
): string => {
  const colCount = Math.max(
    1,
    alignments.length,
    ...rows.map((r) => r.length)
  )
  const formatRow = (cells: readonly string[]): string => {
    const padded: string[] = []
    for (let c = 0; c < colCount; c++) {
      padded.push(escapeTableCellText(cells[c] ?? ''))
    }
    return `| ${padded.join(' | ')} |`
  }
  const header = formatRow(rows[0] ?? [])
  const delimParts: string[] = []
  for (let c = 0; c < colCount; c++) {
    delimParts.push(formatAlignDelimiter(alignments[c] ?? null))
  }
  const delimiter = `| ${delimParts.join(' | ')} |`
  const lines = [header, delimiter]
  for (let r = 1; r < rows.length; r++) {
    lines.push(formatRow(rows[r]))
  }
  return lines.join('\n')
}

const isTableDelimiterLine = (line: string): boolean => {
  const trimmed = line.trim()
  if (!trimmed.includes('-')) return false
  const stripped = trimmed.replace(/^\||\|$/g, '').trim()
  if (!stripped) return false
  const parts = stripped.split('|')
  return parts.every((part) => /^\s*:?-{1,}:?\s*$/.test(part))
}

const isTableRowLine = (line: string): boolean => {
  const trimmed = line.trim()
  return trimmed.includes('|') && !trimmed.startsWith('```') && !trimmed.startsWith('~~~')
}

const findGfmTableLineRange = (
  markdown: string,
  targetTableIndex: number
): { startOffset: number; endOffset: number } | null => {
  const lines = markdown.split('\n')
  const lineStarts: number[] = []
  let offset = 0
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(offset)
    offset += lines[i].length + 1
  }

  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let foundCount = 0

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].replace(/\r$/, '')
    if (!activeFenceChar) {
      const fenceMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(rawLine)
      if (fenceMatch) {
        activeFenceChar = fenceMatch[1][0] === '~' ? '~' : '`'
        activeFenceLen = fenceMatch[1].length
        continue
      }
      if (
        i + 1 < lines.length &&
        isTableRowLine(rawLine) &&
        isTableDelimiterLine(lines[i + 1].replace(/\r$/, ''))
      ) {
        let endLine = i + 1
        while (endLine + 1 < lines.length) {
          const next = lines[endLine + 1].replace(/\r$/, '')
          if (!next.trim() || !isTableRowLine(next)) break
          endLine += 1
        }
        if (foundCount === targetTableIndex) {
          const startOffset = lineStarts[i]
          const lastLineNoCr = lines[endLine].replace(/\r$/, '')
          const endOffset = lineStarts[endLine] + lastLineNoCr.length
          return { startOffset, endOffset }
        }
        foundCount += 1
        i = endLine
      }
    } else {
      const trimmed = rawLine.trim()
      if (
        trimmed.length >= activeFenceLen &&
        [...trimmed].every((ch) => ch === activeFenceChar)
      ) {
        activeFenceChar = null
        activeFenceLen = 0
      }
    }
  }
  return null
}

const parseTsvMatrix = (rawText: string): string[][] | null => {
  if (!rawText || !rawText.includes('\t')) return null
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const rawLines = normalized.split('\n')
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop()
  }
  const rows = rawLines.map((line) => line.split('\t'))
  if (rows.length === 0) return null
  const maxCols = Math.max(...rows.map((r) => r.length))
  if (maxCols <= 0) return null
  return rows.map((row) => {
    const padded = [...row]
    while (padded.length < maxCols) padded.push('')
    return padded
  })
}

const resolveTableCellContext = (
  container: HTMLElement,
  target: EventTarget | null
): TableCellContext | null => {
  const el =
    target instanceof HTMLElement
      ? target
      : target instanceof Node
        ? target.parentElement
        : null
  if (!el || !container.contains(el)) return null
  const cellEl = (el.closest('.mu-table-cell-content') ??
    el.closest('.mu-table-cell')) as HTMLElement | null
  if (!cellEl || !container.contains(cellEl)) return null
  const tableEl = cellEl.closest('table.mu-table') as HTMLElement | null
  if (!tableEl || !container.contains(tableEl)) return null

  const rawBlockIdx = tableEl.getAttribute('data-block-index')
  const blockIndex = rawBlockIdx !== null ? Number.parseInt(rawBlockIdx, 10) : 0
  if (!Number.isFinite(blockIndex)) return null

  const rawRow = cellEl.getAttribute('data-table-row')
  const rawCol = cellEl.getAttribute('data-table-col')
  const row = rawRow !== null ? Number.parseInt(rawRow, 10) : 0
  const col = rawCol !== null ? Number.parseInt(rawCol, 10) : 0
  if (!Number.isFinite(row) || !Number.isFinite(col) || row < 0 || col < 0) return null

  const allTables = [...container.querySelectorAll('table.mu-table')]
  const tableIndex = Math.max(0, allTables.indexOf(tableEl))
  return { blockIndex, tableIndex, row, col, cellEl, tableEl }
}

const readMatrixFromTableDom = (tableEl: HTMLElement): string[][] => {
  const rows: string[][] = []
  const trs = tableEl.querySelectorAll('tr')
  for (let r = 0; r < trs.length; r++) {
    const cells: string[] = []
    const tds = trs[r].querySelectorAll('td')
    for (let c = 0; c < tds.length; c++) {
      cells.push((tds[c].textContent ?? '').replace(/\u00a0/g, ' ').trim())
    }
    rows.push(cells)
  }
  return rows
}

const restoreCollapsedCaretInCell = (doc: Document, cellEl: HTMLElement): void => {
  const sel = doc.getSelection?.()
  if (!sel) return
  try {
    const range = doc.createRange()
    range.selectNodeContents(cellEl)
    range.collapse(false)
    sel.removeAllRanges()
    sel.addRange(range)
  } catch {
    // Ignore environments with incomplete Selection/Range APIs.
  }
}

export function attachInkivayaTableTools(
  options: InkivayaTableToolsOptions
): InkivayaTableToolsHandle {
  const { container, host, getEngine, isReadOnly, confirmTableOverwrite } = options
  const doc = container.ownerDocument
  let disposed = false

  let floatWrapper: HTMLDivElement | null = null
  let menuEl: HTMLUListElement | null = null
  let menuItems: HTMLLIElement[] = []
  let activeItemIndex = 0
  let isOpen = false
  let activeCtx: TableCellContext | null = null

  const setActiveMenuItem = (index: number, focusItem: boolean): void => {
    if (menuItems.length === 0) return
    const wrapped = ((index % menuItems.length) + menuItems.length) % menuItems.length
    activeItemIndex = wrapped
    menuItems.forEach((item, idx) => {
      const selected = idx === wrapped
      item.classList.toggle('active', selected)
      item.tabIndex = selected ? 0 : -1
      item.style.background = selected
        ? (item.dataset.danger === 'true'
          ? 'var(--color-danger-soft)'
          : 'var(--surface-hover)')
        : 'transparent'
    })
    if (focusItem) {
      menuItems[wrapped].focus()
    }
  }

  const hideMenu = (restoreFocus: boolean): void => {
    const prevCell = activeCtx?.cellEl ?? null
    isOpen = false
    if (floatWrapper) {
      floatWrapper.style.opacity = '0'
      floatWrapper.style.top = OFFSCREEN_POS
      floatWrapper.style.left = OFFSCREEN_POS
      floatWrapper.style.pointerEvents = 'none'
    }
    if (restoreFocus && !disposed) {
      container.focus()
      if (prevCell && container.contains(prevCell)) {
        restoreCollapsedCaretInCell(doc, prevCell)
      }
    }
  }

  const executeAction = (index: number): void => {
    const spec = TABLE_MENU_ACTIONS[index]
    const ctx = activeCtx
    const engine = getEngine()
    hideMenu(true)
    if (!spec || !ctx || !engine || isReadOnly()) return
    spec.run(engine, ctx.blockIndex, ctx.row, ctx.col)
  }

  const ensureMenuDom = (): void => {
    if (floatWrapper && menuEl) return
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-table-bar-tools'
    wrapper.style.position = 'fixed'
    wrapper.style.zIndex = '10000'
    wrapper.style.opacity = '0'
    wrapper.style.top = OFFSCREEN_POS
    wrapper.style.left = OFFSCREEN_POS
    wrapper.style.pointerEvents = 'none'
    wrapper.style.minWidth = '184px'
    wrapper.style.background = 'var(--surface-elevated)'
    wrapper.style.border = '1px solid var(--border-default)'
    wrapper.style.borderRadius = 'var(--radius-md)'
    wrapper.style.boxShadow = '0 6px 18px rgba(0, 0, 0, 0.14)'
    wrapper.style.overflow = 'hidden'
    wrapper.style.padding = '4px'

    const list = doc.createElement('ul')
    list.setAttribute('role', 'menu')
    list.setAttribute('aria-label', 'Table Block')
    list.style.listStyle = 'none'
    list.style.margin = '0'
    list.style.padding = '0'
    list.style.display = 'flex'
    list.style.flexDirection = 'column'
    list.style.gap = '2px'

    const createdItems: HTMLLIElement[] = []
    TABLE_MENU_ACTIONS.forEach((spec, idx) => {
      const li = doc.createElement('li')
      li.className = 'item'
      if (spec.isDanger) li.classList.add('is-danger')
      if (spec.groupStart) li.classList.add('is-group-start')
      li.setAttribute('role', 'menuitem')
      li.setAttribute('data-action', spec.id)
      li.dataset.danger = spec.isDanger ? 'true' : 'false'
      li.tabIndex = idx === 0 ? 0 : -1
      li.style.display = 'flex'
      li.style.alignItems = 'center'
      li.style.padding = '6px 10px'
      li.style.borderRadius = 'var(--radius-sm)'
      li.style.fontSize = '13px'
      li.style.lineHeight = '1.4'
      li.style.cursor = 'pointer'
      li.style.outline = 'none'
      li.style.userSelect = 'none'
      li.style.color = spec.isDanger ? 'var(--color-danger-text)' : 'var(--text-primary)'
      if (spec.groupStart) {
        li.style.borderTop = '1px solid var(--border-subtle)'
        li.style.marginTop = '2px'
        li.style.paddingTop = '8px'
      }

      const label = doc.createElement('span')
      label.className = 'mu-table-menu-label'
      label.textContent = spec.label
      li.appendChild(label)

      li.addEventListener('mouseenter', () => setActiveMenuItem(idx, false))
      li.addEventListener('focus', () => {
        li.style.boxShadow = '0 0 0 2px var(--color-accent-focus)'
        setActiveMenuItem(idx, false)
      })
      li.addEventListener('blur', () => {
        li.style.boxShadow = 'none'
      })
      li.addEventListener('mousedown', (event) => {
        event.preventDefault()
      })
      li.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        executeAction(idx)
      })
      li.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          event.stopPropagation()
          setActiveMenuItem(idx + 1, true)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          setActiveMenuItem(idx - 1, true)
        } else if (event.key === 'Home') {
          event.preventDefault()
          event.stopPropagation()
          setActiveMenuItem(0, true)
        } else if (event.key === 'End') {
          event.preventDefault()
          event.stopPropagation()
          setActiveMenuItem(menuItems.length - 1, true)
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          executeAction(idx)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          hideMenu(true)
        }
      })

      list.appendChild(li)
      createdItems.push(li)
    })

    wrapper.appendChild(list)
    doc.body.appendChild(wrapper)
    floatWrapper = wrapper
    menuEl = list
    menuItems = createdItems
  }

  const openMenuAt = (ctx: TableCellContext, clientX: number, clientY: number): void => {
    if (disposed || isReadOnly()) return
    ensureMenuDom()
    if (!floatWrapper) return
    activeCtx = ctx
    isOpen = true

    const vw = window.innerWidth || 1280
    const vh = window.innerHeight || 720
    const maxLeft = Math.max(8, Math.min(vw - MENU_ESTIMATED_WIDTH - 24, 1180 - MENU_ESTIMATED_WIDTH - 24))
    const maxTop = Math.max(8, Math.min(vh - MENU_ESTIMATED_HEIGHT - 24, 600 - MENU_ESTIMATED_HEIGHT - 24))
    const cellRect = ctx.cellEl.getBoundingClientRect?.()
    const rawLeft = clientX > 0 ? clientX : (cellRect?.left ?? 16)
    const rawTop = clientY > 0 ? clientY : (cellRect?.bottom ?? 16)
    const left = Math.min(Math.max(8, rawLeft), maxLeft)
    const top = Math.min(Math.max(8, rawTop), maxTop)

    floatWrapper.style.left = `${Math.round(left)}px`
    floatWrapper.style.top = `${Math.round(top)}px`
    floatWrapper.style.opacity = '1'
    floatWrapper.style.pointerEvents = 'auto'
    setActiveMenuItem(0, true)
  }

  const onContextMenu = (event: MouseEvent): void => {
    if (disposed || isReadOnly()) return
    const ctx = resolveTableCellContext(container, event.target)
    if (!ctx) return
    event.preventDefault()
    event.stopPropagation()
    openMenuAt(ctx, event.clientX, event.clientY)
  }

  const onDocOutsidePress = (event: Event): void => {
    if (!isOpen || !floatWrapper) return
    const target = event.target as Node | null
    if (target && floatWrapper.contains(target)) return
    hideMenu(false)
  }

  const onDocKeyDown = (event: KeyboardEvent): void => {
    if (!isOpen) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      hideMenu(true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveMenuItem(activeItemIndex + 1, true)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveMenuItem(activeItemIndex - 1, true)
    }
  }

  const onScroll = (): void => {
    if (isOpen) hideMenu(false)
  }

  const applyTsvPaste = async(ctx: TableCellContext, matrix: string[][]): Promise<void> => {
    const engine = getEngine()
    const info = engine?.getTableInfo(ctx.blockIndex)
    const baseRows = info
      ? info.cells.map((row) => [...row])
      : readMatrixFromTableDom(ctx.tableEl)
    const baseAlignments: TableColumnAlign[] = info
      ? [...info.alignments]
      : new Array(Math.max(1, baseRows[0]?.length ?? 1)).fill(null)

    const pasteRows = matrix.length
    const pasteCols = matrix[0]?.length ?? 0
    const endRow = ctx.row + pasteRows - 1
    const endColumn = ctx.col + pasteCols - 1

    let nonEmptyCount = 0
    for (let r = ctx.row; r <= endRow; r++) {
      for (let c = ctx.col; c <= endColumn; c++) {
        const existing = baseRows[r]?.[c] ?? ''
        if (existing.trim().length > 0) {
          nonEmptyCount += 1
        }
      }
    }

    if (nonEmptyCount > 0) {
      const confirmed = await confirmTableOverwrite({
        startRow: ctx.row,
        startColumn: ctx.col,
        endRow,
        endColumn,
        nonEmptyCount
      })
      if (!confirmed || disposed || isReadOnly()) return
    }

    const totalRows = Math.max(baseRows.length, endRow + 1)
    const totalCols = Math.max(
      1,
      baseAlignments.length,
      endColumn + 1,
      ...baseRows.map((row) => row.length)
    )
    const mergedRows: string[][] = []
    for (let r = 0; r < totalRows; r++) {
      const nextRow: string[] = []
      for (let c = 0; c < totalCols; c++) {
        nextRow.push(baseRows[r]?.[c] ?? '')
      }
      mergedRows.push(nextRow)
    }
    for (let r = 0; r < pasteRows; r++) {
      for (let c = 0; c < pasteCols; c++) {
        mergedRows[ctx.row + r][ctx.col + c] = matrix[r][c]
      }
    }
    const mergedAligns: TableColumnAlign[] = []
    for (let c = 0; c < totalCols; c++) {
      mergedAligns.push(baseAlignments[c] ?? null)
    }

    const snap = host.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }

    const range = findGfmTableLineRange(markdown, ctx.tableIndex)
    if (!range) return
    const formatted = formatGfmTable(mergedRows, mergedAligns)
    const nextMarkdown =
      markdown.slice(0, range.startOffset) +
      formatted +
      markdown.slice(range.endOffset)
    host.replaceContent(nextMarkdown)
  }

  const onPasteCapture = (event: Event): void => {
    if (disposed || isReadOnly()) return
    const clipEvent = event as ClipboardEvent
    const text = clipEvent.clipboardData?.getData?.('text/plain') ?? ''
    const matrix = parseTsvMatrix(text)
    if (!matrix) return
    const ctx = resolveTableCellContext(container, event.target)
    if (!ctx) return
    event.preventDefault()
    event.stopPropagation()
    void applyTsvPaste(ctx, matrix)
  }

  container.addEventListener('contextmenu', onContextMenu)
  container.addEventListener('paste', onPasteCapture, true)
  container.addEventListener('scroll', onScroll, { passive: true })
  doc.addEventListener('pointerdown', onDocOutsidePress, true)
  doc.addEventListener('mousedown', onDocOutsidePress, true)
  doc.addEventListener('keydown', onDocKeyDown)

  return {
    setColumnAlignment: (blockIndex: number, col: number, align: TableColumnAlign): boolean => {
      if (disposed || isReadOnly()) return false
      const engine = getEngine()
      if (!engine) return false
      return engine.setTableColumnAlignment(blockIndex, col, align)
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      container.removeEventListener('contextmenu', onContextMenu)
      container.removeEventListener('paste', onPasteCapture, true)
      container.removeEventListener('scroll', onScroll)
      doc.removeEventListener('pointerdown', onDocOutsidePress, true)
      doc.removeEventListener('mousedown', onDocOutsidePress, true)
      doc.removeEventListener('keydown', onDocKeyDown)
      floatWrapper?.remove()
      floatWrapper = null
      menuEl = null
      menuItems = []
      activeCtx = null
      isOpen = false
    }
  }
}
