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

export interface TableResizeConfirmRequest {
  readonly fromRows: number
  readonly fromColumns: number
  readonly toRows: number
  readonly toColumns: number
  readonly rowsRemoved: number
  readonly columnsRemoved: number
  readonly nonEmptyCount: number
}

export interface InkivayaTableToolsOptions {
  readonly container: HTMLElement
  readonly host: EditorHostPort
  readonly getEngine: () => InkivayaTableEngine | null
  readonly isReadOnly: () => boolean
  readonly confirmTableOverwrite: (request: TablePasteOverwriteRequest) => Promise<boolean>
  readonly confirmTableResize?: (request: TableResizeConfirmRequest) => Promise<boolean>
}

export interface InkivayaTableToolsHandle {
  readonly setColumnAlignment: (blockIndex: number, col: number, align: TableColumnAlign) => boolean
  readonly dismissOverlays?: () => void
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

const parseDelimitedMatrix = (rawText: string, delimiter: string): string[][] | null => {
  if (!rawText) return null
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let atFieldStart = true

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && atFieldStart) {
      inQuotes = true
      atFieldStart = false
      continue
    }
    if (ch === delimiter) {
      row.push(cell.replace(/\n/g, '<br>'))
      cell = ''
      atFieldStart = true
      continue
    }
    if (ch === '\n') {
      row.push(cell.replace(/\n/g, '<br>'))
      rows.push(row)
      row = []
      cell = ''
      atFieldStart = true
      continue
    }
    cell += ch
    atFieldStart = false
  }
  if (inQuotes) return null
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.replace(/\n/g, '<br>'))
    rows.push(row)
  }
  while (rows.length > 0 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop()
  }
  return rows.length > 0 ? rows : null
}

const parseTsvMatrix = (rawText: string): string[][] | null => {
  if (!rawText || !rawText.includes('\t')) return null
  const rows = parseDelimitedMatrix(rawText, '\t')
  if (!rows || rows.length === 0) return null
  const maxCols = Math.max(...rows.map((r) => r.length))
  if (maxCols <= 0) return null
  return rows.map((row) => {
    const padded = [...row]
    while (padded.length < maxCols) padded.push('')
    return padded
  })
}

const parseStrictCsvMatrix = (rawText: string): string[][] | null => {
  if (!rawText || rawText.includes('\t') || !rawText.includes(',')) return null
  const rows = parseDelimitedMatrix(rawText, ',')
  if (!rows || rows.length < 2) return null
  const colCount = rows[0].length
  if (colCount < 2) return null
  for (let r = 1; r < rows.length; r++) {
    if (rows[r].length !== colCount) return null
  }
  return rows
}

const extractCellTextFromHtmlElement = (cellEl: Element): string => {
  const blockTags = new Set(['P', 'DIV', 'LI'])
  const parts: string[] = []
  let current = ''
  const flush = (): void => {
    const trimmed = current.replace(/\r?\n/g, ' ').trim()
    if (trimmed.length > 0) parts.push(trimmed)
    current = ''
  }
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      current += node.textContent ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.tagName.toUpperCase()
    if (tag === 'SCRIPT' || tag === 'STYLE') return
    if (tag === 'BR') {
      flush()
      if (parts.length === 0) parts.push('')
      return
    }
    const isBlock = blockTags.has(tag)
    if (isBlock && current.trim().length > 0) flush()
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i])
    }
    if (isBlock) flush()
  }
  for (let i = 0; i < cellEl.childNodes.length; i++) {
    walk(cellEl.childNodes[i])
  }
  flush()
  return parts.join('<br>')
}

const parseHtmlTableMatrix = (html: string): string[][] | null => {
  if (!html || !/<table[\s>]/i.test(html) || typeof DOMParser === 'undefined') return null
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const tableEl = parsed.querySelector('table')
  if (!tableEl) return null
  const trs = tableEl.querySelectorAll('tr')
  if (trs.length === 0) return null
  const rows: string[][] = []
  for (let r = 0; r < trs.length; r++) {
    const cells = trs[r].querySelectorAll('th, td')
    if (cells.length === 0) continue
    const row: string[] = []
    for (let c = 0; c < cells.length; c++) {
      row.push(extractCellTextFromHtmlElement(cells[c]))
    }
    rows.push(row)
  }
  if (rows.length === 0) return null
  const maxCols = Math.max(...rows.map((r) => r.length))
  if (maxCols <= 0) return null
  return rows.map((row) => {
    const padded = [...row]
    while (padded.length < maxCols) padded.push('')
    return padded
  })
}

const INLINE_MATH_RE = /\$([^$\n]+)\$/g

type KatexRenderFn = (
  tex: string,
  el: HTMLElement,
  opts: { throwOnError: boolean; displayMode: boolean }
) => void

let cachedKatexRender: KatexRenderFn | null = null
let katexLoadPromise: Promise<KatexRenderFn | null> | null = null

const loadKatexRender = (): Promise<KatexRenderFn | null> => {
  if (cachedKatexRender) return Promise.resolve(cachedKatexRender)
  if (!katexLoadPromise) {
    katexLoadPromise = import('katex')
      .then((mod) => {
        const candidate = mod as { default?: { render?: KatexRenderFn }; render?: KatexRenderFn }
        const fn = candidate.default?.render ?? candidate.render ?? null
        cachedKatexRender = typeof fn === 'function' ? fn : null
        return cachedKatexRender
      })
      .catch(() => null)
  }
  return katexLoadPromise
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
    el.closest('.mu-table-cell') ??
    el.closest('td, th')) as HTMLElement | null
  if (!cellEl || !container.contains(cellEl)) return null
  const tableEl = cellEl.closest('table.mu-table') as HTMLElement | null
  if (!tableEl || !container.contains(tableEl)) return null

  const rawBlockIdx = tableEl.getAttribute('data-block-index')
  const blockIndex = rawBlockIdx !== null ? Number.parseInt(rawBlockIdx, 10) : 0
  if (!Number.isFinite(blockIndex)) return null

  const rawRow = cellEl.getAttribute('data-table-row')
  const rawCol = cellEl.getAttribute('data-table-col')
  let row = rawRow !== null ? Number.parseInt(rawRow, 10) : Number.NaN
  let col = rawCol !== null ? Number.parseInt(rawCol, 10) : Number.NaN
  if (!Number.isFinite(row) || !Number.isFinite(col)) {
    const domCell = cellEl.closest('td, th')
    const tr = domCell?.closest('tr')
    if (domCell && tr) {
      row = [...tableEl.querySelectorAll('tr')].indexOf(tr)
      col = [...tr.querySelectorAll('th, td')].indexOf(domCell)
    }
  }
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
    const tds = trs[r].querySelectorAll('th, td')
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
  const { container, host, getEngine, isReadOnly, confirmTableOverwrite, confirmTableResize } = options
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

  const markUiChrome = (el: HTMLElement): void => {
    el.setAttribute('data-inkiva-ui-chrome', 'true')
    el.setAttribute('data-inkiva-print-hide', 'true')
  }

  const MIN_TABLE_COL_WIDTH_PX = 48
  const COL_RESIZE_HIT_HALF_PX = 5

  const ensureMenuDom = (): void => {
    if (floatWrapper && menuEl) return
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-table-bar-tools'
    markUiChrome(wrapper)
    wrapper.style.position = 'fixed'
    wrapper.style.zIndex = 'var(--z-floating, 100)'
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

  const hasOpenModalDialog = (): boolean => {
    const modals = doc.querySelectorAll('.el-dialog, [aria-modal="true"]')
    for (let i = 0; i < modals.length; i++) {
      const el = modals[i] as HTMLElement
      const overlay = el.closest('.el-overlay') as HTMLElement | null
      if (overlay) {
        const overlayStyle = doc.defaultView?.getComputedStyle?.(overlay)
        if (overlayStyle && (overlayStyle.display === 'none' || overlayStyle.visibility === 'hidden')) {
          continue
        }
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) continue
      }
      const style = doc.defaultView?.getComputedStyle?.(el)
      if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
        continue
      }
      return true
    }
    return false
  }

  const openMenuAt = (ctx: TableCellContext, clientX: number, clientY: number): void => {
    if (disposed || isReadOnly()) return
    if (hasOpenModalDialog()) {
      hideMenu(false)
      hidePropsToolbar()
      hideDragBars()
      return
    }
    ensureMenuDom()
    if (!floatWrapper) return
    activeCtx = ctx
    isOpen = true

    const vw = window.innerWidth || 1280
    const vh = window.innerHeight || 720
    const menuWidth = floatWrapper.offsetWidth || MENU_ESTIMATED_WIDTH
    const menuHeight = floatWrapper.offsetHeight || MENU_ESTIMATED_HEIGHT
    const maxLeft = Math.max(8, vw - menuWidth - 12)
    const maxTop = Math.max(8, vh - menuHeight - 12)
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
    if (activeDrag) {
      activeDrag = null
      clearDragClasses()
    }
    if (activeColResize) {
      stopColResize()
    }
    rectDragging = false
    hidePropsToolbar()
    hideDragBars()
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

  const isTargetEmptyParagraph = (): boolean => {
    const snap = host.captureSnapshot()
    try {
      return snap.toMarkdownString().trim().length === 0
    } finally {
      snap.release()
    }
  }

  let mathRenderQueued = false
  const renderTableCellMath = (): void => {
    if (disposed) return
    const cells = container.querySelectorAll('.mu-table-cell-content')
    if (cells.length === 0) return
    let hasMath = false
    for (let i = 0; i < cells.length; i++) {
      if ((cells[i].textContent ?? '').includes('$')) {
        hasMath = true
        break
      }
    }
    if (!hasMath) return
    void loadKatexRender().then((renderFn) => {
      if (!renderFn || disposed) return
      const liveCells = container.querySelectorAll('.mu-table-cell-content')
      for (let i = 0; i < liveCells.length; i++) {
        const cellEl = liveCells[i]
        if (cellEl.querySelector('.mu-math-render')) continue
        const walker = doc.createTreeWalker(cellEl, NodeFilter.SHOW_TEXT)
        const textNodes: Text[] = []
        let n: Node | null
        while ((n = walker.nextNode())) {
          if ((n.textContent ?? '').includes('$')) {
            textNodes.push(n as Text)
          }
        }
        for (const tn of textNodes) {
          const raw = tn.data
          INLINE_MATH_RE.lastIndex = 0
          let match: RegExpExecArray | null
          let lastIdx = 0
          const frag = doc.createDocumentFragment()
          let replaced = false
          while ((match = INLINE_MATH_RE.exec(raw)) !== null) {
            if (match.index > lastIdx) {
              frag.appendChild(doc.createTextNode(raw.slice(lastIdx, match.index)))
            }
            const tex = match[1].replace(/\\\|/g, '|')
            const mathSpan = doc.createElement('span')
            mathSpan.className = 'mu-math-render'
            mathSpan.setAttribute('data-math-raw', match[0])
            renderFn(tex, mathSpan, { throwOnError: false, displayMode: false })
            frag.appendChild(mathSpan)
            lastIdx = match.index + match[0].length
            replaced = true
          }
          if (replaced) {
            if (lastIdx < raw.length) {
              frag.appendChild(doc.createTextNode(raw.slice(lastIdx)))
            }
            tn.parentNode?.replaceChild(frag, tn)
          }
        }
      }
    })
  }

  const scheduleMathRender = (): void => {
    if (mathRenderQueued || disposed) return
    mathRenderQueued = true
    queueMicrotask(() => {
      mathRenderQueued = false
      renderTableCellMath()
    })
  }

  const replaceTableMatrix = (
    ctx: Pick<TableCellContext, 'tableIndex'>,
    nextRows: readonly (readonly string[])[],
    nextAligns: readonly TableColumnAlign[]
  ): boolean => {
    const snap = host.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const range = findGfmTableLineRange(markdown, ctx.tableIndex)
    if (!range) return false
    const formatted = formatGfmTable(nextRows, nextAligns)
    const nextMarkdown =
      markdown.slice(0, range.startOffset) +
      formatted +
      markdown.slice(range.endOffset)
    host.replaceContent(nextMarkdown)
    return true
  }

  const readTableData = (
    ctx: Pick<TableCellContext, 'blockIndex' | 'tableEl'>
  ): { rows: string[][]; aligns: TableColumnAlign[] } => {
    const engine = getEngine()
    const info = engine?.getTableInfo(ctx.blockIndex)
    const rows = info
      ? info.cells.map((row) => [...row])
      : readMatrixFromTableDom(ctx.tableEl)
    const colCount = Math.max(1, info?.cols ?? rows[0]?.length ?? 1)
    const aligns: TableColumnAlign[] = info
      ? [...info.alignments]
      : new Array(colCount).fill(null)
    while (aligns.length < colCount) aligns.push(null)
    return { rows, aligns }
  }

  // --- Rectangular cell selection state ---
  let rectSel: {
    ctx: TableCellContext
    startRow: number
    startCol: number
    endRow: number
    endCol: number
  } | null = null
  let rectDragging = false

  const clearRectSelection = (): void => {
    const prev = container.querySelectorAll('.mu-table-cell-selected')
    for (let i = 0; i < prev.length; i++) {
      prev[i].classList.remove('mu-table-cell-selected')
    }
    rectSel = null
    rectDragging = false
  }

  const paintRectSelection = (): void => {
    const prev = container.querySelectorAll('.mu-table-cell-selected')
    for (let i = 0; i < prev.length; i++) {
      prev[i].classList.remove('mu-table-cell-selected')
    }
    if (!rectSel) return
    const minR = Math.min(rectSel.startRow, rectSel.endRow)
    const maxR = Math.max(rectSel.startRow, rectSel.endRow)
    const minC = Math.min(rectSel.startCol, rectSel.endCol)
    const maxC = Math.max(rectSel.startCol, rectSel.endCol)
    if (minR === maxR && minC === maxC) return
    const trs = rectSel.ctx.tableEl.querySelectorAll('tr')
    for (let r = minR; r <= maxR && r < trs.length; r++) {
      const tds = trs[r].querySelectorAll('th, td')
      for (let c = minC; c <= maxC && c < tds.length; c++) {
        tds[c].classList.add('mu-table-cell-selected')
      }
    }
  }

  const clearSelectedRectCells = (copyToClipboard: boolean): boolean => {
    if (!rectSel || isReadOnly()) return false
    const minR = Math.min(rectSel.startRow, rectSel.endRow)
    const maxR = Math.max(rectSel.startRow, rectSel.endRow)
    const minC = Math.min(rectSel.startCol, rectSel.endCol)
    const maxC = Math.max(rectSel.startCol, rectSel.endCol)
    if (minR === maxR && minC === maxC) return false
    const { rows, aligns } = readTableData(rectSel.ctx)
    if (copyToClipboard) {
      const tsvLines: string[] = []
      for (let r = minR; r <= maxR; r++) {
        const line: string[] = []
        for (let c = minC; c <= maxC; c++) {
          line.push(rows[r]?.[c] ?? '')
        }
        tsvLines.push(line.join('\t'))
      }
      navigator.clipboard?.writeText?.(tsvLines.join('\n'))?.catch?.(() => {})
    }
    for (let r = minR; r <= maxR && r < rows.length; r++) {
      for (let c = minC; c <= maxC && c < (rows[r]?.length ?? 0); c++) {
        rows[r][c] = ''
      }
    }
    const targetCtx = rectSel.ctx
    clearRectSelection()
    return replaceTableMatrix(targetCtx, rows, aligns)
  }

  // --- Properties toolbar & size picker (.mu-table-column-tools-container) ---
  let propWrapper: HTMLDivElement | null = null
  let propToolbarEl: HTMLUListElement | null = null
  let propSizeLabel: HTMLSpanElement | null = null
  let propPickerEl: HTMLDivElement | null = null
  let propRowInput: HTMLInputElement | null = null
  let propColInput: HTMLInputElement | null = null
  let propCtx: TableCellContext | null = null
  let propOpen = false

  const hidePropsToolbar = (): void => {
    propOpen = false
    if (propPickerEl) propPickerEl.style.display = 'none'
    if (propWrapper) {
      propWrapper.style.opacity = '0'
      propWrapper.style.top = OFFSCREEN_POS
      propWrapper.style.left = OFFSCREEN_POS
      propWrapper.style.pointerEvents = 'none'
    }
  }

  const applyTableResize = async(targetRows: number, targetCols: number): Promise<void> => {
    const ctx = propCtx
    if (!ctx || isReadOnly()) return
    if (!Number.isInteger(targetRows) || !Number.isInteger(targetCols) || targetRows < 1 || targetCols < 1) {
      return
    }
    const { rows, aligns } = readTableData(ctx)
    const fromRows = rows.length
    const fromColumns = Math.max(1, aligns.length, ...rows.map((r) => r.length))
    if (targetRows === fromRows && targetCols === fromColumns) {
      hidePropsToolbar()
      return
    }
    const rowsRemoved = Math.max(0, fromRows - targetRows)
    const columnsRemoved = Math.max(0, fromColumns - targetCols)
    let nonEmptyCount = 0
    if (rowsRemoved > 0 || columnsRemoved > 0) {
      for (let r = 0; r < fromRows; r++) {
        for (let c = 0; c < fromColumns; c++) {
          if (r >= targetRows || c >= targetCols) {
            if ((rows[r]?.[c] ?? '').trim().length > 0) nonEmptyCount += 1
          }
        }
      }
      if (confirmTableResize) {
        hidePropsToolbar()
        const ok = await confirmTableResize({
          fromRows,
          fromColumns,
          toRows: targetRows,
          toColumns: targetCols,
          rowsRemoved,
          columnsRemoved,
          nonEmptyCount
        })
        if (!ok || disposed || isReadOnly()) return
      }
    }
    const nextRows: string[][] = []
    for (let r = 0; r < targetRows; r++) {
      const nextRow: string[] = []
      for (let c = 0; c < targetCols; c++) {
        nextRow.push(rows[r]?.[c] ?? '')
      }
      nextRows.push(nextRow)
    }
    const nextAligns: TableColumnAlign[] = []
    for (let c = 0; c < targetCols; c++) {
      nextAligns.push(aligns[c] ?? null)
    }
    hidePropsToolbar()
    replaceTableMatrix(ctx, nextRows, nextAligns)
  }

  const ensurePropsDom = (): void => {
    if (propWrapper && propToolbarEl) return
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-table-column-tools-container'
    markUiChrome(wrapper)
    wrapper.style.position = 'fixed'
    wrapper.style.zIndex = 'var(--z-floating, 100)'
    wrapper.style.opacity = '0'
    wrapper.style.top = OFFSCREEN_POS
    wrapper.style.left = OFFSCREEN_POS
    wrapper.style.pointerEvents = 'none'
    wrapper.style.width = 'max-content'
    wrapper.style.background = 'var(--surface-elevated)'
    wrapper.style.border = '1px solid var(--border-default)'
    wrapper.style.borderRadius = 'var(--radius-md)'
    wrapper.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.12)'
    wrapper.style.overflow = 'visible'

    const list = doc.createElement('ul')
    list.setAttribute('role', 'toolbar')
    list.setAttribute('aria-label', 'Table properties')
    list.style.display = 'flex'
    list.style.alignItems = 'center'
    list.style.gap = '4px'
    list.style.listStyle = 'none'
    list.style.margin = '0'
    list.style.padding = '4px 6px'

    const makeToolbarItem = (cls: string, labelText: string, onActivate: () => void): HTMLLIElement => {
      const li = doc.createElement('li')
      li.className = `item ${cls}`
      li.setAttribute('role', 'button')
      li.tabIndex = 0
      li.style.display = 'inline-flex'
      li.style.alignItems = 'center'
      li.style.padding = '4px 8px'
      li.style.borderRadius = 'var(--radius-sm)'
      li.style.fontSize = '12px'
      li.style.color = 'var(--text-primary)'
      li.style.cursor = 'pointer'
      li.style.whiteSpace = 'nowrap'
      const span = doc.createElement('span')
      span.textContent = labelText
      li.appendChild(span)
      if (cls === 'size') propSizeLabel = span
      li.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        onActivate()
      })
      li.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault()
          ev.stopPropagation()
          onActivate()
        } else if (ev.key === 'Escape') {
          ev.preventDefault()
          hidePropsToolbar()
        }
      })
      return li
    }

    const openPicker = (): void => {
      if (!propPickerEl || !propCtx || !propRowInput || !propColInput) return
      const { rows, aligns } = readTableData(propCtx)
      const colCount = Math.max(1, aligns.length, ...rows.map((r) => r.length))
      propRowInput.value = String(rows.length)
      propColInput.value = String(colCount)
      propPickerEl.style.display = 'flex'
      propRowInput.focus()
    }

    const alignAction = (align: TableColumnAlign): void => {
      const ctx = propCtx
      const engine = getEngine()
      if (!ctx || !engine || isReadOnly()) return
      engine.setTableColumnAlignment(ctx.blockIndex, ctx.col, align)
      hidePropsToolbar()
    }

    list.append(
      makeToolbarItem('size', '2 × 2', openPicker),
      makeToolbarItem('left', 'Left', () => alignAction('left')),
      makeToolbarItem('center', 'Center', () => alignAction('center')),
      makeToolbarItem('right', 'Right', () => alignAction('right')),
      makeToolbarItem('none', 'Default', () => alignAction(null))
    )

    const picker = doc.createElement('div')
    picker.className = 'mu-table-picker'
    picker.style.display = 'none'
    picker.style.alignItems = 'center'
    picker.style.gap = '6px'
    picker.style.padding = '6px 8px'
    picker.style.borderTop = '1px solid var(--border-subtle)'
    picker.style.background = 'var(--surface-elevated)'

    const rowInput = doc.createElement('input')
    rowInput.className = 'row-input'
    rowInput.type = 'text'
    rowInput.setAttribute('aria-label', 'Rows')
    rowInput.style.width = '44px'
    rowInput.style.color = 'var(--text-primary)'
    rowInput.style.border = '1px solid var(--border-default)'
    rowInput.style.borderRadius = 'var(--radius-sm)'
    rowInput.style.padding = '2px 4px'

    const sep = doc.createElement('span')
    sep.textContent = '×'
    sep.style.color = 'var(--text-secondary)'

    const colInput = doc.createElement('input')
    colInput.className = 'column-input'
    colInput.type = 'text'
    colInput.setAttribute('aria-label', 'Columns')
    colInput.style.width = '44px'
    colInput.style.color = 'var(--text-primary)'
    colInput.style.border = '1px solid var(--border-default)'
    colInput.style.borderRadius = 'var(--radius-sm)'
    colInput.style.padding = '2px 4px'

    const submitPicker = (): void => {
      const r = Number.parseInt(rowInput.value, 10)
      const c = Number.parseInt(colInput.value, 10)
      void applyTableResize(r, c)
    }
    const onPickerKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        ev.stopPropagation()
        submitPicker()
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        hidePropsToolbar()
      }
    }
    rowInput.addEventListener('keydown', onPickerKey)
    colInput.addEventListener('keydown', onPickerKey)
    picker.append(rowInput, sep, colInput)

    wrapper.append(list, picker)
    doc.body.appendChild(wrapper)
    propWrapper = wrapper
    propToolbarEl = list
    propPickerEl = picker
    propRowInput = rowInput
    propColInput = colInput
  }

  const openPropsToolbar = (ctx: TableCellContext, focusFirst: boolean): void => {
    if (disposed || isReadOnly()) return
    if (hasOpenModalDialog()) {
      hidePropsToolbar()
      hideMenu(false)
      return
    }
    ensurePropsDom()
    if (!propWrapper || !propToolbarEl) return
    propCtx = ctx
    propOpen = true
    const { rows, aligns } = readTableData(ctx)
    const cols = Math.max(1, aligns.length, ...rows.map((r) => r.length))
    if (propSizeLabel) {
      propSizeLabel.textContent = `${rows.length} × ${cols}`
    }
    const rect = ctx.tableEl.getBoundingClientRect?.()
    const left = Math.max(8, Math.round(rect?.left ?? 40))
    const top = Math.max(8, Math.round((rect?.top ?? 80) - 40))
    propWrapper.style.left = `${left}px`
    propWrapper.style.top = `${top}px`
    propWrapper.style.opacity = '1'
    propWrapper.style.pointerEvents = 'auto'
    if (focusFirst) {
      ;(propToolbarEl.querySelector('li.item') as HTMLElement | null)?.focus()
    }
  }

  // --- Border drag handles (.mu-table-drag-bar[data-drag="right|bottom|col-resize"]) ---
  let rightDragBar: HTMLDivElement | null = null
  let bottomDragBar: HTMLDivElement | null = null
  let colResizeBar: HTMLDivElement | null = null
  let colResizeBadge: HTMLDivElement | null = null
  let colResizeHover: {
    tableEl: HTMLElement
    col: number
    colCount: number
    dividerX: number
  } | null = null
  let activeColResize: {
    tableEl: HTMLElement
    col: number
    colCount: number
    startX: number
    startWidth: number
    tableWidth: number
  } | null = null
  let colResizeListenersBound = false
  let colResizeWindow: Window | null = null
  let dragHoverCtx: TableCellContext | null = null
  let activeDrag: {
    type: 'right' | 'bottom'
    ctx: TableCellContext
    startX: number
    startY: number
    crossedThreshold: boolean
  } | null = null

  const clearDragClasses = (): void => {
    const marked = container.querySelectorAll('.mu-cell-transform, .mu-drag-cell')
    for (let i = 0; i < marked.length; i++) {
      marked[i].classList.remove('mu-cell-transform', 'mu-drag-cell')
    }
  }

  const hideColResizeBadge = (): void => {
    if (!colResizeBadge) return
    colResizeBadge.style.display = 'none'
    colResizeBadge.setAttribute('data-visible', 'false')
  }

  const showColResizeBadge = (clientX: number, clientY: number, widthPx: number, tableWidth: number): void => {
    if (!colResizeBadge) {
      const badge = doc.createElement('div')
      badge.className = 'mu-table-col-resize-badge'
      markUiChrome(badge)
      badge.style.position = 'fixed'
      badge.style.zIndex = 'calc(var(--z-floating, 100) + 1)'
      badge.style.pointerEvents = 'none'
      badge.style.padding = '2px 6px'
      badge.style.borderRadius = 'var(--radius-sm)'
      badge.style.border = '1px solid var(--border-default)'
      badge.style.background = 'var(--surface-elevated)'
      badge.style.color = 'var(--text-primary)'
      badge.style.fontFamily = 'var(--font-family-mono)'
      badge.style.fontSize = '11px'
      badge.style.lineHeight = '1.3'
      badge.setAttribute('data-visible', 'false')
      doc.body.appendChild(badge)
      colResizeBadge = badge
    }
    const pct = tableWidth > 0 ? Math.round((widthPx / tableWidth) * 100) : 0
    colResizeBadge.textContent = pct > 0 ? `${widthPx}px · ${pct}%` : `${widthPx}px`
    colResizeBadge.style.left = `${Math.round(Math.max(8, clientX + 10))}px`
    colResizeBadge.style.top = `${Math.round(Math.max(8, clientY - 28))}px`
    colResizeBadge.style.display = 'block'
    colResizeBadge.setAttribute('data-visible', 'true')
  }

  const ensureTableColgroup = (tableEl: HTMLElement, colCount: number): HTMLTableColElement[] => {
    let colgroup = tableEl.querySelector(':scope > colgroup') as HTMLTableColElement | null
    if (!colgroup) {
      colgroup = doc.createElement('colgroup')
      for (let i = 0; i < colCount; i++) {
        colgroup.appendChild(doc.createElement('col'))
      }
      tableEl.insertBefore(colgroup, tableEl.firstChild)
    } else {
      while (colgroup.children.length < colCount) {
        colgroup.appendChild(doc.createElement('col'))
      }
    }
    return Array.from(colgroup.querySelectorAll('col'))
  }

  const onColResizeMove = (ev: MouseEvent | PointerEvent): void => {
    if (!activeColResize || disposed || isReadOnly()) {
      stopColResize()
      return
    }
    const { tableEl, col, colCount, startX, startWidth, tableWidth } = activeColResize
    if (!tableEl.isConnected) {
      stopColResize()
      return
    }
    const delta = ev.clientX - startX
    const nextWidth = Math.max(MIN_TABLE_COL_WIDTH_PX, Math.round(startWidth + delta))
    const cols = ensureTableColgroup(tableEl, colCount)
    tableEl.style.tableLayout = 'fixed'
    if (cols[col]) {
      cols[col].style.width = `${nextWidth}px`
    }
    if (colResizeBar) {
      colResizeBar.style.left = `${Math.round(startX + (nextWidth - startWidth) - 3)}px`
    }
    showColResizeBadge(ev.clientX, ev.clientY, nextWidth, tableWidth)
  }

  const detachColResizeListeners = (): void => {
    if (!colResizeListenersBound) return
    colResizeListenersBound = false
    doc.removeEventListener('pointermove', onColResizeMove)
    doc.removeEventListener('pointerup', onColResizeEnd)
    doc.removeEventListener('pointercancel', onColResizeEnd)
    doc.removeEventListener('mousemove', onColResizeMove)
    doc.removeEventListener('mouseup', onColResizeEnd)
    colResizeWindow?.removeEventListener('blur', onColResizeEnd)
    colResizeWindow = null
  }

  const stopColResize = (): void => {
    detachColResizeListeners()
    activeColResize = null
    hideColResizeBadge()
  }

  const onColResizeEnd = (): void => {
    stopColResize()
  }

  const resetColumnWidth = (tableEl: HTMLElement, col: number): void => {
    const colgroup = tableEl.querySelector(':scope > colgroup')
    if (!colgroup) return
    const cols = Array.from(colgroup.querySelectorAll('col'))
    if (cols[col]) {
      cols[col].style.width = ''
    }
    const hasExplicit = cols.some((c) => Boolean(c.style.width))
    if (!hasExplicit) {
      tableEl.style.tableLayout = ''
      colgroup.remove()
    }
  }

  const startColResize = (ev: MouseEvent | PointerEvent): void => {
    if (!colResizeHover || disposed || isReadOnly()) return
    ev.preventDefault()
    ev.stopPropagation()
    const { tableEl, col, colCount, dividerX } = colResizeHover
    const firstRow = tableEl.querySelector('tr')
    const targetCell = firstRow?.querySelectorAll('th, td')[col] as HTMLElement | undefined
    const cellRect = targetCell?.getBoundingClientRect?.()
    const tableRect = tableEl.getBoundingClientRect?.()
    const cols = tableEl.querySelectorAll(':scope > colgroup > col')
    const existingW = cols[col] ? Number.parseFloat((cols[col] as HTMLElement).style.width) : Number.NaN
    const startWidth = Number.isFinite(existingW) && existingW > 0
      ? existingW
      : Math.max(MIN_TABLE_COL_WIDTH_PX, Math.round(cellRect?.width || 120))

    hidePropsToolbar()
    hideMenu(false)
    activeColResize = {
      tableEl,
      col,
      colCount,
      startX: ev.clientX || dividerX,
      startWidth,
      tableWidth: Math.round(tableRect?.width || 0)
    }
    if (!colResizeListenersBound) {
      colResizeListenersBound = true
      doc.addEventListener('pointermove', onColResizeMove)
      doc.addEventListener('pointerup', onColResizeEnd)
      doc.addEventListener('pointercancel', onColResizeEnd)
      doc.addEventListener('mousemove', onColResizeMove)
      doc.addEventListener('mouseup', onColResizeEnd)
      colResizeWindow = doc.defaultView ?? null
      colResizeWindow?.addEventListener('blur', onColResizeEnd)
    }
    showColResizeBadge(ev.clientX, ev.clientY, startWidth, activeColResize.tableWidth)
  }

  const ensureColResizeBar = (): HTMLDivElement => {
    if (colResizeBar) return colResizeBar
    const bar = doc.createElement('div')
    bar.className = 'mu-table-drag-bar mu-table-col-resize-bar'
    bar.setAttribute('data-drag', 'col-resize')
    markUiChrome(bar)
    bar.style.position = 'fixed'
    bar.style.zIndex = 'calc(var(--z-floating, 100) - 1)'
    bar.style.display = 'none'
    bar.style.width = '6px'
    bar.style.background = 'var(--color-accent)'
    bar.style.borderRadius = 'var(--radius-sm)'
    bar.style.cursor = 'col-resize'
    bar.addEventListener('mousedown', startColResize)
    bar.addEventListener('pointerdown', startColResize)
    bar.addEventListener('dblclick', (ev) => {
      if (!colResizeHover || disposed || isReadOnly()) return
      ev.preventDefault()
      ev.stopPropagation()
      stopColResize()
      resetColumnWidth(colResizeHover.tableEl, colResizeHover.col)
    })
    doc.body.appendChild(bar)
    colResizeBar = bar
    return bar
  }

  const hideDragBars = (): void => {
    if (activeDrag || activeColResize) return
    if (rightDragBar) rightDragBar.style.display = 'none'
    if (bottomDragBar) bottomDragBar.style.display = 'none'
    if (colResizeBar) colResizeBar.style.display = 'none'
    colResizeHover = null
  }

  const createDragBar = (type: 'right' | 'bottom'): HTMLDivElement => {
    const bar = doc.createElement('div')
    bar.className = 'mu-table-drag-bar'
    bar.setAttribute('data-drag', type)
    markUiChrome(bar)
    bar.style.position = 'fixed'
    bar.style.zIndex = 'calc(var(--z-floating, 100) - 1)'
    bar.style.display = 'none'
    bar.style.background = 'var(--color-accent)'
    bar.style.borderRadius = 'var(--radius-sm)'
    bar.style.cursor = type === 'right' ? 'grab' : 'grab'
    bar.addEventListener('mousedown', (ev) => {
      if (!dragHoverCtx || isReadOnly()) return
      ev.preventDefault()
      ev.stopPropagation()
      activeDrag = {
        type,
        ctx: dragHoverCtx,
        startX: ev.clientX,
        startY: ev.clientY,
        crossedThreshold: false
      }
      const trs = dragHoverCtx.tableEl.querySelectorAll('tr')
      for (let r = 0; r < trs.length; r++) {
        const tds = trs[r].querySelectorAll('th, td')
        for (let c = 0; c < tds.length; c++) {
          const isTarget = type === 'right' ? r === dragHoverCtx.row : c === dragHoverCtx.col
          if (!isTarget) tds[c].classList.add('mu-cell-transform')
        }
      }
    })
    doc.body.appendChild(bar)
    return bar
  }

  const resolveLiveTableEl = (ctx: TableCellContext): HTMLElement | null => {
    if (ctx.tableEl.isConnected) return ctx.tableEl
    const allTables = container.querySelectorAll('table.mu-table')
    return (allTables[ctx.tableIndex] as HTMLElement | undefined) ?? null
  }

  const dismissOverlays = (): void => {
    hidePropsToolbar()
    hideMenu(false)
    hideDragBars()
  }

  const onTablePointerMove = (ev: MouseEvent): void => {
    if (disposed || isReadOnly()) {
      hideDragBars()
      return
    }
    if (hasOpenModalDialog()) {
      dismissOverlays()
      return
    }
    if (activeColResize) return
    if (activeDrag) {
      const dist = Math.hypot(ev.clientX - activeDrag.startX, ev.clientY - activeDrag.startY)
      if (!activeDrag.crossedThreshold && dist > 5) {
        const liveTableEl = resolveLiveTableEl(activeDrag.ctx)
        if (!liveTableEl) return
        activeDrag.crossedThreshold = true
        const trs = liveTableEl.querySelectorAll('tr')
        for (let r = 0; r < trs.length; r++) {
          const tds = trs[r].querySelectorAll('th, td')
          for (let c = 0; c < tds.length; c++) {
            const isTarget = activeDrag.type === 'right' ? r === activeDrag.ctx.row : c === activeDrag.ctx.col
            if (isTarget) tds[c].classList.add('mu-drag-cell')
          }
        }
      }
      return
    }
    const tables = container.querySelectorAll('table.mu-table')
    for (let t = 0; t < tables.length; t++) {
      const tableEl = tables[t] as HTMLElement
      const tRect = tableEl.getBoundingClientRect()
      const firstCell = tableEl.querySelector('th, td')
      const firstCellRect = firstCell ? firstCell.getBoundingClientRect() : null
      const hoverBottom = Math.max(tRect.top + 2, firstCellRect ? firstCellRect.top + 8 : tRect.top + 8)
      // Hover above table or in table top strip above/on header row -> properties toolbar
      if (
        ev.clientX >= tRect.left &&
        ev.clientX <= tRect.right - 6 &&
        ev.clientY >= tRect.top - 22 &&
        ev.clientY <= hoverBottom
      ) {
        const ctx = firstCell ? resolveTableCellContext(container, firstCell) : null
        if (ctx) openPropsToolbar(ctx, false)
        return
      }
      // Hover internal vertical column divider -> column width resize bar
      const headerRow = tableEl.querySelector('tr')
      if (headerRow && ev.clientY >= tRect.top && ev.clientY <= tRect.bottom) {
        const headerCells = headerRow.querySelectorAll('th, td')
        for (let c = 0; c < headerCells.length - 1; c++) {
          const cRect = headerCells[c].getBoundingClientRect()
          if (Math.abs(ev.clientX - cRect.right) <= COL_RESIZE_HIT_HALF_PX) {
            colResizeHover = {
              tableEl,
              col: c,
              colCount: headerCells.length,
              dividerX: cRect.right
            }
            const bar = ensureColResizeBar()
            bar.style.display = 'block'
            bar.style.left = `${Math.round(cRect.right - 3)}px`
            bar.style.top = `${Math.round(tRect.top)}px`
            bar.style.height = `${Math.max(16, Math.round(tRect.height))}px`
            if (rightDragBar) rightDragBar.style.display = 'none'
            if (bottomDragBar) bottomDragBar.style.display = 'none'
            return
          }
        }
      }
      // Hover right edge of a row -> right drag handle
      const trs = tableEl.querySelectorAll('tr')
      for (let r = 0; r < trs.length; r++) {
        const cells = trs[r].querySelectorAll('th, td')
        const lastCell = cells[cells.length - 1]
        if (!lastCell) continue
        const rRect = lastCell.getBoundingClientRect()
        const effectiveRight =
          tRect.width > 0 && rRect.right > tRect.right + 2 ? tRect.right : rRect.right
        if (
          ev.clientX >= effectiveRight - 4 &&
          ev.clientX <= effectiveRight + 20 &&
          ev.clientY >= rRect.top &&
          ev.clientY <= rRect.bottom
        ) {
          const ctx = resolveTableCellContext(container, lastCell)
          if (ctx) {
            dragHoverCtx = ctx
            if (!rightDragBar) rightDragBar = createDragBar('right')
            rightDragBar.style.display = 'block'
            rightDragBar.style.left = `${Math.round(effectiveRight + 4)}px`
            rightDragBar.style.top = `${Math.round(rRect.top + 2)}px`
            rightDragBar.style.width = '10px'
            rightDragBar.style.height = `${Math.max(12, Math.round(rRect.height - 4))}px`
            if (bottomDragBar) bottomDragBar.style.display = 'none'
            return
          }
        }
      }
      // Hover bottom edge of last row -> bottom drag handle
      const lastRow = trs[trs.length - 1]
      if (lastRow) {
        const cells = lastRow.querySelectorAll('th, td')
        for (let c = 0; c < cells.length; c++) {
          const bRect = cells[c].getBoundingClientRect()
          if (
            ev.clientX >= bRect.left &&
            ev.clientX <= bRect.right &&
            ev.clientY >= bRect.bottom - 4 &&
            ev.clientY <= bRect.bottom + 20
          ) {
            const ctx = resolveTableCellContext(container, cells[c])
            if (ctx) {
              dragHoverCtx = ctx
              if (!bottomDragBar) bottomDragBar = createDragBar('bottom')
              bottomDragBar.style.display = 'block'
              bottomDragBar.style.left = `${Math.round(bRect.left + 2)}px`
              bottomDragBar.style.top = `${Math.round(bRect.bottom + 4)}px`
              bottomDragBar.style.width = `${Math.max(12, Math.round(bRect.width - 4))}px`
              bottomDragBar.style.height = '10px'
              if (rightDragBar) rightDragBar.style.display = 'none'
              return
            }
          }
        }
      }
    }
    hideDragBars()
  }

  const onDocMouseUp = (ev: MouseEvent): void => {
    if (rectDragging) {
      rectDragging = false
    }
    if (!activeDrag) return
    const drag = activeDrag
    activeDrag = null
    clearDragClasses()
    hideDragBars()
    if (!drag.crossedThreshold || isReadOnly()) return

    const liveTableEl = resolveLiveTableEl(drag.ctx)
    if (!liveTableEl) return
    const liveCtx: TableCellContext = { ...drag.ctx, tableEl: liveTableEl }
    const { rows, aligns } = readTableData(liveCtx)
    const trs = liveTableEl.querySelectorAll('tr')
    if (drag.type === 'right') {
      let targetRow = -1
      for (let r = 0; r < trs.length; r++) {
        const rect = trs[r].getBoundingClientRect()
        if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
          targetRow = r
          break
        }
      }
      if (targetRow >= 0 && targetRow !== liveCtx.row && targetRow < rows.length) {
        const [moved] = rows.splice(liveCtx.row, 1)
        rows.splice(targetRow, 0, moved)
        replaceTableMatrix(liveCtx, rows, aligns)
      }
    } else {
      const refRow = trs[trs.length - 1]
      const cells = refRow?.querySelectorAll('th, td') ?? []
      let targetCol = -1
      for (let c = 0; c < cells.length; c++) {
        const rect = cells[c].getBoundingClientRect()
        if (ev.clientX >= rect.left && ev.clientX <= rect.right) {
          targetCol = c
          break
        }
      }
      if (targetCol >= 0 && targetCol !== liveCtx.col && targetCol < aligns.length) {
        const [movedAlign] = aligns.splice(liveCtx.col, 1)
        aligns.splice(targetCol, 0, movedAlign)
        for (let r = 0; r < rows.length; r++) {
          const [movedCell] = rows[r].splice(liveCtx.col, 1)
          rows[r].splice(targetCol, 0, movedCell)
        }
        replaceTableMatrix(liveCtx, rows, aligns)
      }
    }
  }

  const resolveTableCellAtPoint = (
    tableEl: HTMLElement,
    clientX: number,
    clientY: number
  ): { row: number; col: number } | null => {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null
    const trs = tableEl.querySelectorAll('tr')
    for (let r = 0; r < trs.length; r++) {
      const cells = trs[r].querySelectorAll('th, td')
      for (let c = 0; c < cells.length; c++) {
        const rect = cells[c].getBoundingClientRect()
        if (
          rect.width > 0 &&
          rect.height > 0 &&
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          return { row: r, col: c }
        }
      }
    }
    return null
  }

  const onTableMouseDown = (ev: MouseEvent): void => {
    if (ev.button !== 0 || isReadOnly()) return
    const ctx = resolveTableCellContext(container, ev.target)
    if (!ctx) {
      clearRectSelection()
      return
    }
    activeCtx = ctx
    rectSel = {
      ctx,
      startRow: ctx.row,
      startCol: ctx.col,
      endRow: ctx.row,
      endCol: ctx.col
    }
    rectDragging = true
    paintRectSelection()
  }

  const onTableMouseMoveSelect = (ev: MouseEvent): void => {
    if (!rectDragging || !rectSel) return
    const liveTable = resolveLiveTableEl(rectSel.ctx)
    if (!liveTable) return
    const ctx = resolveTableCellContext(container, ev.target)
    if (ctx && (ctx.tableEl === liveTable || ctx.tableIndex === rectSel.ctx.tableIndex)) {
      rectSel.endRow = ctx.row
      rectSel.endCol = ctx.col
    } else {
      const hit = resolveTableCellAtPoint(liveTable, ev.clientX, ev.clientY)
      if (!hit) return
      rectSel.endRow = hit.row
      rectSel.endCol = hit.col
    }
    if (rectSel.ctx.tableEl !== liveTable) {
      rectSel.ctx = { ...rectSel.ctx, tableEl: liveTable }
    }
    if (rectSel.startRow !== rectSel.endRow || rectSel.startCol !== rectSel.endCol) {
      const sel = doc.getSelection?.()
      if (sel && !sel.isCollapsed && sel.anchorNode && liveTable.contains(sel.anchorNode)) {
        sel.removeAllRanges?.()
      }
    }
    paintRectSelection()
  }

  const onDragStartGuard = (ev: Event): void => {
    if (rectDragging) {
      ev.preventDefault()
    }
  }

  const onContainerKeyDownCapture = (ev: KeyboardEvent): void => {
    if (disposed || isReadOnly()) return
    if (ev.altKey && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.key === 'Enter') {
      const ctx = resolveTableCellContext(container, ev.target) ?? activeCtx
      if (ctx) {
        ev.preventDefault()
        ev.stopPropagation()
        openPropsToolbar(ctx, true)
        return
      }
    }
    if (rectSel && (ev.key === 'Delete' || ev.key === 'Backspace')) {
      if (clearSelectedRectCells(false)) {
        ev.preventDefault()
        ev.stopPropagation()
        return
      }
    }
    if (rectSel && (ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'x') {
      if (clearSelectedRectCells(true)) {
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
  }

  const onPasteCapture = (event: Event): void => {
    if (disposed || isReadOnly()) return
    const clipEvent = event as ClipboardEvent
    const text = clipEvent.clipboardData?.getData?.('text/plain') ?? ''
    const html = clipEvent.clipboardData?.getData?.('text/html') ?? ''
    const activeRect = rectSel
    const isMultiRect = Boolean(
      activeRect &&
      (activeRect.startRow !== activeRect.endRow || activeRect.startCol !== activeRect.endCol)
    )
    const ctx =
      resolveTableCellContext(container, event.target) ??
      (isMultiRect && activeRect ? activeRect.ctx : null)

    if (ctx) {
      const htmlMatrix = parseHtmlTableMatrix(html)
      const tsvMatrix = parseTsvMatrix(text)
      if (isMultiRect && activeRect) {
        const minR = Math.min(activeRect.startRow, activeRect.endRow)
        const maxR = Math.max(activeRect.startRow, activeRect.endRow)
        const minC = Math.min(activeRect.startCol, activeRect.endCol)
        const maxC = Math.max(activeRect.startCol, activeRect.endCol)
        let fillScalar: string | null = null
        let pasteMatrix: string[][] | null = htmlMatrix
        if (!pasteMatrix && tsvMatrix) {
          const rawRows = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
          while (rawRows.length > 0 && rawRows[rawRows.length - 1] === '') rawRows.pop()
          const rawCols = rawRows.map((line) => line.split('\t').length)
          const uniform = rawCols.length > 0 && rawCols.every((c) => c === rawCols[0])
          if (uniform) {
            pasteMatrix = tsvMatrix
          } else {
            fillScalar = rawRows.join('<br>')
          }
        } else if (!pasteMatrix && text.length > 0) {
          fillScalar = text.replace(/\r\n/g, '\n').replace(/\n/g, '<br>')
        }
        if (fillScalar !== null) {
          const rectRows = maxR - minR + 1
          const rectCols = maxC - minC + 1
          pasteMatrix = Array.from({ length: rectRows }, () =>
            Array.from({ length: rectCols }, () => fillScalar as string)
          )
        }
        if (pasteMatrix) {
          event.preventDefault()
          event.stopPropagation()
          const startCtx: TableCellContext = { ...ctx, row: minR, col: minC }
          clearRectSelection()
          void applyTsvPaste(startCtx, pasteMatrix).then(() => scheduleMathRender())
          return
        }
      }
      const matrix = htmlMatrix ?? tsvMatrix
      if (!matrix) return
      event.preventDefault()
      event.stopPropagation()
      void applyTsvPaste(ctx, matrix).then(() => scheduleMathRender())
      return
    }

    const matrix =
      parseHtmlTableMatrix(html) ??
      parseTsvMatrix(text) ??
      parseStrictCsvMatrix(text)
    if (!matrix || !isTargetEmptyParagraph()) return
    event.preventDefault()
    event.stopPropagation()
    const formatted = formatGfmTable(matrix, [])
    host.replaceContent(`${formatted}\n`)
    scheduleMathRender()
  }

  const onDocOutsidePressExt = (ev: Event): void => {
    const target = ev.target as Node | null
    if (propOpen && propWrapper && !(target && propWrapper.contains(target))) {
      hidePropsToolbar()
    }
    onDocOutsidePress(ev)
  }

  container.addEventListener('contextmenu', onContextMenu)
  container.addEventListener('paste', onPasteCapture, true)
  container.addEventListener('keydown', onContainerKeyDownCapture, true)
  container.addEventListener('mousedown', onTableMouseDown)
  container.addEventListener('scroll', onScroll, { passive: true })
  doc.addEventListener('mousemove', onTableMouseMoveSelect)
  doc.addEventListener('dragstart', onDragStartGuard, true)
  doc.addEventListener('mousemove', onTablePointerMove)
  doc.addEventListener('mouseup', onDocMouseUp)
  doc.addEventListener('pointerdown', onDocOutsidePressExt, true)
  doc.addEventListener('mousedown', onDocOutsidePressExt, true)
  doc.addEventListener('keydown', onDocKeyDown)
  const getContainerInnerWidth = (): number => {
    const cs = doc.defaultView?.getComputedStyle?.(container)
    const padL = cs ? Number.parseFloat(cs.paddingLeft) || 0 : 0
    const padR = cs ? Number.parseFloat(cs.paddingRight) || 0 : 0
    return Math.max(0, container.clientWidth - padL - padR)
  }

  let tableFitRafId: number | null = null
  let tableFitMicrotaskQueued = false

  const getRaf = (): (((cb: FrameRequestCallback) => number) | null) => {
    const win = doc.defaultView
    if (win && typeof win.requestAnimationFrame === 'function') {
      return (cb) => win.requestAnimationFrame(cb)
    }
    return typeof requestAnimationFrame === 'function' ? (cb) => requestAnimationFrame(cb) : null
  }

  const getCancelRaf = (): (((id: number) => void) | null) => {
    const win = doc.defaultView
    if (win && typeof win.cancelAnimationFrame === 'function') {
      return (id) => win.cancelAnimationFrame(id)
    }
    return typeof cancelAnimationFrame === 'function' ? (id) => cancelAnimationFrame(id) : null
  }

  const syncTableOverflowFit = (): void => {
    if (disposed) return
    const tables = container.querySelectorAll('table.mu-table')
    if (tables.length === 0) return
    const availWidth = getContainerInnerWidth()
    if (availWidth <= 0) return
    const threshold = availWidth + 1

    // Phase 1 (batch read): capture current fit state and rects for full-fit tables.
    const fullToRemove: HTMLElement[] = []
    const fullToRecheck: HTMLElement[] = []
    const nonFull: HTMLElement[] = []
    for (let i = 0; i < tables.length; i++) {
      const table = tables[i] as HTMLElement
      if (table.getAttribute('data-table-fit') === 'full') {
        // Measure natural width briefly in scrollable block layout so grown tables revert cleanly.
        if (table.getBoundingClientRect().width > threshold) {
          fullToRemove.push(table)
        } else {
          fullToRecheck.push(table)
        }
      } else {
        nonFull.push(table)
      }
    }

    // Phase 2 (batch write): drop data-table-fit from all previously full-fit tables.
    for (let i = 0; i < fullToRemove.length; i++) {
      fullToRemove[i].removeAttribute('data-table-fit')
    }
    for (let i = 0; i < fullToRecheck.length; i++) {
      fullToRecheck[i].removeAttribute('data-table-fit')
    }

    // Phase 3 (batch read): read natural scrollWidth once per candidate table.
    const toSetFull: HTMLElement[] = []
    for (let i = 0; i < nonFull.length; i++) {
      const table = nonFull[i]
      if (table.scrollWidth <= threshold) {
        toSetFull.push(table)
      }
    }
    for (let i = 0; i < fullToRecheck.length; i++) {
      const table = fullToRecheck[i]
      if (table.scrollWidth <= threshold) {
        toSetFull.push(table)
      }
    }

    // Phase 4 (batch write): restore data-table-fit="full" for tables fitting naturally.
    for (let i = 0; i < toSetFull.length; i++) {
      toSetFull[i].setAttribute('data-table-fit', 'full')
    }
  }

  const scheduleTableOverflowFit = (): void => {
    if (disposed || tableFitRafId !== null || tableFitMicrotaskQueued) return
    const raf = getRaf()
    if (raf) {
      tableFitRafId = raf(() => {
        tableFitRafId = null
        syncTableOverflowFit()
      })
    } else {
      tableFitMicrotaskQueued = true
      queueMicrotask(() => {
        tableFitMicrotaskQueued = false
        syncTableOverflowFit()
      })
    }
  }

  const syncActiveTableCellDomSelection = (tableEl: HTMLElement): void => {
    const hasMultiRectSel = Boolean(
      rectSel && (rectSel.startRow !== rectSel.endRow || rectSel.startCol !== rectSel.endCol)
    )
    if (disposed || rectDragging || hasMultiRectSel) return
    const sel = doc.getSelection?.()
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !sel.anchorNode) return
    const anchorEl =
      sel.anchorNode.nodeType === 1
        ? (sel.anchorNode as Element)
        : sel.anchorNode.parentElement
    const anchorCell = anchorEl?.closest?.('td, th') as HTMLElement | null
    if (!anchorCell || !tableEl.contains(anchorCell)) return
    const rowAttr = tableEl.getAttribute('data-active-table-row')
    const colAttr = tableEl.getAttribute('data-active-table-col')
    if (rowAttr === null || colAttr === null) return
    const activeRow = Number.parseInt(rowAttr, 10)
    const activeCol = Number.parseInt(colAttr, 10)
    if (!Number.isInteger(activeRow) || !Number.isInteger(activeCol) || activeRow < 0 || activeCol < 0) return
    const rows = tableEl.querySelectorAll('tr')
    const targetRow = rows[activeRow]
    const targetCell = targetRow?.querySelectorAll('th, td')[activeCol] as HTMLElement | undefined
    if (!targetCell || targetCell === anchorCell) return
    const targetHost = (targetCell.querySelector('.mu-table-cell-content') as HTMLElement | null) ?? targetCell
    if (typeof doc.createRange !== 'function') return
    const range = doc.createRange()
    range.setStart(targetHost, 0)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
  }

  const NON_TABLE_CONTAINER_TAGS = new Set([
    'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'CODE', 'HR',
    'SPAN', 'STRONG', 'EM', 'DEL', 'A', 'I', 'BUTTON', 'IMG', 'BR', 'SVG', 'PATH'
  ])

  const touchesTableNode = (node: Node): boolean => {
    if (node.nodeType === 1) {
      const el = node as Element
      if (el.tagName === 'TABLE') return el.classList.contains('mu-table')
      if (el.closest?.('table.mu-table')) return true
      if (NON_TABLE_CONTAINER_TAGS.has(el.tagName)) return false
      return Boolean(el.querySelector?.('table.mu-table'))
    }
    return Boolean(node.parentElement?.closest?.('table.mu-table'))
  }

  const tableObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver((mutations) => {
        if (disposed) return
        let needsFitSync = false
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i]
          if (m.type === 'attributes' && m.target instanceof HTMLElement && m.target.matches('table.mu-table')) {
            if (m.attributeName === 'data-active-table-row' || m.attributeName === 'data-active-table-col') {
              syncActiveTableCellDomSelection(m.target)
            }
          } else if (m.type === 'childList') {
            if (m.target !== container && touchesTableNode(m.target)) {
              needsFitSync = true
            } else {
              for (let j = 0; j < m.addedNodes.length; j++) {
                if (touchesTableNode(m.addedNodes[j])) {
                  needsFitSync = true
                  break
                }
              }
            }
          } else if (m.type === 'characterData' && touchesTableNode(m.target)) {
            needsFitSync = true
          }
        }
        if (needsFitSync) {
          scheduleTableOverflowFit()
          scheduleMathRender()
        }
      })
      : null

  tableObserver?.observe(container, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-active-table-row', 'data-active-table-col']
  })

  const ResizeObserverCtor =
    doc.defaultView?.ResizeObserver ?? (typeof ResizeObserver === 'function' ? ResizeObserver : null)
  const tableResizeObserver = ResizeObserverCtor
    ? new ResizeObserverCtor(() => scheduleTableOverflowFit())
    : null
  tableResizeObserver?.observe(container)

  const disposeContentListener =
    typeof host.on === 'function'
      ? host.on('content-change', () => {
        scheduleMathRender()
        if (!tableObserver) {
          scheduleTableOverflowFit()
        }
      })
      : null
  scheduleMathRender()
  scheduleTableOverflowFit()

  return {
    setColumnAlignment: (blockIndex: number, col: number, align: TableColumnAlign): boolean => {
      if (disposed || isReadOnly()) return false
      const engine = getEngine()
      if (!engine) return false
      return engine.setTableColumnAlignment(blockIndex, col, align)
    },
    dismissOverlays,
    dispose: () => {
      if (disposed) return
      disposed = true
      if (tableFitRafId !== null) {
        getCancelRaf()?.(tableFitRafId)
        tableFitRafId = null
      }
      tableFitMicrotaskQueued = false
      tableObserver?.disconnect()
      tableResizeObserver?.disconnect()
      disposeContentListener?.()
      container.removeEventListener('contextmenu', onContextMenu)
      container.removeEventListener('paste', onPasteCapture, true)
      container.removeEventListener('keydown', onContainerKeyDownCapture, true)
      container.removeEventListener('mousedown', onTableMouseDown)
      container.removeEventListener('scroll', onScroll)
      doc.removeEventListener('mousemove', onTableMouseMoveSelect)
      doc.removeEventListener('dragstart', onDragStartGuard, true)
      doc.removeEventListener('mousemove', onTablePointerMove)
      doc.removeEventListener('mouseup', onDocMouseUp)
      doc.removeEventListener('pointerdown', onDocOutsidePressExt, true)
      doc.removeEventListener('mousedown', onDocOutsidePressExt, true)
      doc.removeEventListener('keydown', onDocKeyDown)
      clearDragClasses()
      clearRectSelection()
      stopColResize()
      floatWrapper?.remove()
      propWrapper?.remove()
      rightDragBar?.remove()
      bottomDragBar?.remove()
      colResizeBar?.remove()
      colResizeBadge?.remove()
      floatWrapper = null
      propWrapper = null
      propToolbarEl = null
      propSizeLabel = null
      propPickerEl = null
      propRowInput = null
      propColInput = null
      rightDragBar = null
      bottomDragBar = null
      colResizeBar = null
      colResizeBadge = null
      colResizeHover = null
      menuEl = null
      menuItems = []
      activeCtx = null
      propCtx = null
      dragHoverCtx = null
      activeDrag = null
      isOpen = false
      propOpen = false
    }
  }
}
