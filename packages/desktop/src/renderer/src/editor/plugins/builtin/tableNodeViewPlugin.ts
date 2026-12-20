import { BlockKind, type DomElementLike, type DomFactoryLike } from '@inkiva/inkivaya'
import {
  addDomListener,
  clearChildren,
  type BuiltinNodeViewStats,
  type EditorCommandSpec,
  type KeymapBindingSpec,
  type NodeViewInstance,
  type NodeViewMountContext,
  type NodeViewProvider
} from './types'

export type TableAlign = 'left' | 'center' | 'right'

export interface GfmTableModel {
  headers: string[]
  alignments: TableAlign[]
  rows: string[][]
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim()
  const withoutOuter = trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < withoutOuter.length; i++) {
    const ch = withoutOuter[i]
    if (ch === '\\' && i + 1 < withoutOuter.length && withoutOuter[i + 1] === '|') {
      current += '|'
      i += 1
    } else if (ch === '|') {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

function parseAlignmentCell(cell: string): TableAlign | null {
  const t = cell.trim()
  if (!/^:?-{1,}:?$/.test(t)) return null
  const left = t.startsWith(':')
  const right = t.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  return 'left'
}

export function parseGfmTable(rawText: string): GfmTableModel | null {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0)
  if (lines.length < 2) return null

  const headers = splitTableRow(lines[0])
  const sepCells = splitTableRow(lines[1])
  if (headers.length === 0 || sepCells.length !== headers.length) return null

  const alignments: TableAlign[] = []
  for (const cell of sepCells) {
    const align = parseAlignmentCell(cell)
    if (!align) return null
    alignments.push(align)
  }

  const colCount = headers.length
  const rows: string[][] = []
  for (let r = 2; r < lines.length; r++) {
    const rawCells = splitTableRow(lines[r])
    const normalized = Array.from({ length: colCount }, (_, c) => rawCells[c] ?? '')
    rows.push(normalized)
  }

  return { headers, alignments, rows }
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
}

function formatAlignToken(align: TableAlign): string {
  if (align === 'center') return ':---:'
  if (align === 'right') return '---:'
  return ':---'
}

export function serializeGfmTable(model: GfmTableModel): string {
  const headerLine = `| ${model.headers.map(escapeCell).join(' | ')} |`
  const sepLine = `| ${model.alignments.map(formatAlignToken).join(' | ')} |`
  const bodyLines = model.rows.map(
    (row) => `| ${Array.from({ length: model.headers.length }, (_, c) => escapeCell(row[c] ?? '')).join(' | ')} |`
  )
  return [headerLine, sepLine, ...bodyLines].join('\n')
}

export interface TableNodeViewActions {
  insertRowAbove(rowIndex?: number): boolean
  insertRowBelow(rowIndex?: number): boolean
  deleteRow(rowIndex?: number): boolean
  insertColLeft(colIndex?: number): boolean
  insertColRight(colIndex?: number): boolean
  deleteCol(colIndex?: number): boolean
  setAlign(colIndex: number, align: TableAlign): boolean
  focusCell(rowIndex: number, colIndex: number): boolean
}

export interface TableNodeViewPluginHandle {
  readonly provider: NodeViewProvider
  readonly commands: readonly EditorCommandSpec[]
  readonly keymaps: readonly KeymapBindingSpec[]
  readonly actions: TableNodeViewActions
  readonly stats: BuiltinNodeViewStats
}

interface ActiveTableState {
  model: GfmTableModel
  activeRow: number
  activeCol: number
  container: DomElementLike
  factory: DomFactoryLike
  commitBlockText: (nextText: string) => void
  cleanups: Array<() => void>
  surfaceEl: DomElementLike | null
}

/**
 * Built-in GFM 2D table NodeView plugin (M2-ARCH-CONTRACT §2.2, UI-TYPOGRAPHY-TABLE-SPEC §5).
 * Pure DOM creation (createElement + Text nodes only); never reverts to pipe markdown while editing.
 */
export function createTableNodeViewPlugin(): TableNodeViewPluginHandle {
  const stats: BuiltinNodeViewStats = {
    totalMounts: 0,
    totalUnmounts: 0,
    activeMounts: 0,
    firstScreenSyncRender: 0,
    asyncRenderCount: 0
  }

  let activeState: ActiveTableState | null = null

  const runCleanups = (state: ActiveTableState): void => {
    while (state.cleanups.length > 0) {
      const dispose = state.cleanups.pop()!
      dispose()
    }
  }

  const totalRowCount = (model: GfmTableModel): number => 1 + model.rows.length

  const updateActiveCellAttrs = (state: ActiveTableState): void => {
    const root = state.surfaceEl as unknown as { querySelectorAll?: (s: string) => ArrayLike<Element> } | null
    if (!root || typeof root.querySelectorAll !== 'function') return
    const cells = root.querySelectorAll('th, td')
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]
      const r = Number(cell.getAttribute('data-row'))
      const c = Number(cell.getAttribute('data-col'))
      if (r === state.activeRow && c === state.activeCol) {
        cell.setAttribute('data-cell-active', 'true')
      } else {
        cell.removeAttribute('data-cell-active')
      }
    }
  }

  const commitModel = (state: ActiveTableState): void => {
    state.commitBlockText(serializeGfmTable(state.model))
  }

  const focusCellInternal = (state: ActiveTableState, row: number, col: number): boolean => {
    const maxRow = totalRowCount(state.model) - 1
    const maxCol = state.model.headers.length - 1
    if (maxRow < 0 || maxCol < 0) return false
    activeState = state
    state.activeRow = Math.max(0, Math.min(row, maxRow))
    state.activeCol = Math.max(0, Math.min(col, maxCol))
    updateActiveCellAttrs(state)
    const root = state.surfaceEl as unknown as { querySelector?: (s: string) => HTMLElement | null } | null
    const targetInput = root?.querySelector?.(
      `[data-row="${state.activeRow}"][data-col="${state.activeCol}"] [data-table-cell-input="true"]`
    )
    targetInput?.focus?.()
    return true
  }

  const moveCellRelative = (
    state: ActiveTableState,
    rowIdx: number,
    colIdx: number,
    delta: 1 | -1
  ): boolean => {
    const cols = state.model.headers.length
    const rows = totalRowCount(state.model)
    if (cols <= 0 || rows <= 0) return false
    if (delta < 0) {
      if (colIdx > 0) return focusCellInternal(state, rowIdx, colIdx - 1)
      if (rowIdx > 0) return focusCellInternal(state, rowIdx - 1, cols - 1)
      return false
    }
    if (colIdx + 1 < cols) return focusCellInternal(state, rowIdx, colIdx + 1)
    if (rowIdx + 1 < rows) return focusCellInternal(state, rowIdx + 1, 0)
    // Tab on the final cell appends a new empty body row per spec §5.1
    state.model.rows.push(Array.from({ length: cols }, () => ''))
    renderGrid(state)
    focusCellInternal(state, rows, 0)
    commitModel(state)
    return true
  }

  const renderGrid = (state: ActiveTableState): void => {
    runCleanups(state)
    clearChildren(state.container)

    const { factory, model } = state
    const surface = factory.createElement('div')
    surface.setAttribute('class', 'iv-table-surface')
    surface.setAttribute('data-table-plugin', 'true')

    const scrollWrap = factory.createElement('div')
    scrollWrap.setAttribute('class', 'iv-table-scroll')

    const tableEl = factory.createElement('table')
    tableEl.setAttribute('class', 'iv-table')

    const thead = factory.createElement('thead')
    const headerTr = factory.createElement('tr')

    const buildCell = (
      tag: 'th' | 'td',
      rowIdx: number,
      colIdx: number,
      text: string,
      align: TableAlign
    ): DomElementLike => {
      const cell = factory.createElement(tag)
      cell.setAttribute('data-row', String(rowIdx))
      cell.setAttribute('data-col', String(colIdx))
      cell.setAttribute('data-align', align)
      if (rowIdx === state.activeRow && colIdx === state.activeCol) {
        cell.setAttribute('data-cell-active', 'true')
      }

      const input = factory.createElement('input')
      input.setAttribute('type', 'text')
      input.setAttribute('class', 'iv-table-cell-input')
      input.setAttribute('data-table-cell-input', 'true')
      input.setAttribute('value', text)
      const domInput = input as unknown as { value?: string }
      if ('value' in domInput || typeof (input as unknown as HTMLInputElement).value === 'string') {
        domInput.value = text
      } else {
        input.appendChild(factory.createTextNode(text))
      }

      state.cleanups.push(
        addDomListener(cell, 'click', () => {
          focusCellInternal(state, rowIdx, colIdx)
        }),
        addDomListener(input, 'focus', () => {
          activeState = state
          state.activeRow = rowIdx
          state.activeCol = colIdx
          updateActiveCellAttrs(state)
        }),
        addDomListener(input, 'change', (ev) => {
          const target = ev.target as { value?: string } | null
          const nextValue = typeof target?.value === 'string' ? target.value : ''
          if (rowIdx === 0) {
            state.model.headers[colIdx] = nextValue
          } else {
            state.model.rows[rowIdx - 1][colIdx] = nextValue
          }
          commitModel(state)
        }),
        addDomListener(cell, 'keydown', (ev) => {
          const kev = ev as KeyboardEvent
          const rows = totalRowCount(state.model)
          if (kev.key === 'Tab') {
            kev.preventDefault?.()
            moveCellRelative(state, rowIdx, colIdx, kev.shiftKey ? -1 : 1)
          } else if (kev.key === 'ArrowDown' && rowIdx + 1 < rows) {
            kev.preventDefault?.()
            focusCellInternal(state, rowIdx + 1, colIdx)
          } else if (kev.key === 'ArrowUp' && rowIdx > 0) {
            kev.preventDefault?.()
            focusCellInternal(state, rowIdx - 1, colIdx)
          }
        })
      )

      cell.appendChild(input)
      return cell
    }

    for (let c = 0; c < model.headers.length; c++) {
      headerTr.appendChild(buildCell('th', 0, c, model.headers[c], model.alignments[c] ?? 'left'))
    }
    thead.appendChild(headerTr)
    tableEl.appendChild(thead)

    const tbody = factory.createElement('tbody')
    for (let r = 0; r < model.rows.length; r++) {
      const tr = factory.createElement('tr')
      for (let c = 0; c < model.headers.length; c++) {
        tr.appendChild(
          buildCell('td', r + 1, c, model.rows[r][c] ?? '', model.alignments[c] ?? 'left')
        )
      }
      tbody.appendChild(tr)
    }
    tableEl.appendChild(tbody)

    scrollWrap.appendChild(tableEl)
    surface.appendChild(scrollWrap)
    state.surfaceEl = surface
    state.container.appendChild(surface)
  }

  const actions: TableNodeViewActions = {
    insertRowAbove(rowIndex?: number): boolean {
      if (!activeState) return false
      const target = Math.max(0, (rowIndex ?? activeState.activeRow) - 1)
      activeState.model.rows.splice(target, 0, Array.from({ length: activeState.model.headers.length }, () => ''))
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    insertRowBelow(rowIndex?: number): boolean {
      if (!activeState) return false
      const bodyIdx = rowIndex !== undefined ? rowIndex : activeState.activeRow
      const insertAt = Math.max(0, Math.min(activeState.model.rows.length, bodyIdx))
      activeState.model.rows.splice(insertAt, 0, Array.from({ length: activeState.model.headers.length }, () => ''))
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    deleteRow(rowIndex?: number): boolean {
      if (!activeState || activeState.model.rows.length === 0) return false
      const target = rowIndex ?? activeState.activeRow
      const bodyIdx = Math.max(0, Math.min(activeState.model.rows.length - 1, target - 1))
      activeState.model.rows.splice(bodyIdx, 1)
      activeState.activeRow = Math.min(activeState.activeRow, totalRowCount(activeState.model) - 1)
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    insertColLeft(colIndex?: number): boolean {
      if (!activeState) return false
      const at = Math.max(0, Math.min(activeState.model.headers.length, colIndex ?? activeState.activeCol))
      activeState.model.headers.splice(at, 0, '')
      activeState.model.alignments.splice(at, 0, 'left')
      for (const row of activeState.model.rows) row.splice(at, 0, '')
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    insertColRight(colIndex?: number): boolean {
      if (!activeState) return false
      const at = Math.max(0, Math.min(activeState.model.headers.length, (colIndex ?? activeState.activeCol) + 1))
      activeState.model.headers.splice(at, 0, '')
      activeState.model.alignments.splice(at, 0, 'left')
      for (const row of activeState.model.rows) row.splice(at, 0, '')
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    deleteCol(colIndex?: number): boolean {
      if (!activeState || activeState.model.headers.length <= 1) return false
      const at = Math.max(0, Math.min(activeState.model.headers.length - 1, colIndex ?? activeState.activeCol))
      activeState.model.headers.splice(at, 1)
      activeState.model.alignments.splice(at, 1)
      for (const row of activeState.model.rows) row.splice(at, 1)
      activeState.activeCol = Math.min(activeState.activeCol, activeState.model.headers.length - 1)
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    setAlign(colIndex: number, align: TableAlign): boolean {
      if (!activeState || colIndex < 0 || colIndex >= activeState.model.alignments.length) return false
      activeState.model.alignments[colIndex] = align
      renderGrid(activeState)
      commitModel(activeState)
      return true
    },
    focusCell(rowIndex: number, colIndex: number): boolean {
      if (!activeState) return false
      return focusCellInternal(activeState, rowIndex, colIndex)
    }
  }

  const commands: readonly EditorCommandSpec[] = [
    { id: 'inkiva.table.insertRowAbove', execute: (_ctx, args) => actions.insertRowAbove(typeof args === 'number' ? args : undefined) },
    { id: 'inkiva.table.insertRowBelow', execute: (_ctx, args) => actions.insertRowBelow(typeof args === 'number' ? args : undefined) },
    { id: 'inkiva.table.deleteRow', execute: (_ctx, args) => actions.deleteRow(typeof args === 'number' ? args : undefined) },
    { id: 'inkiva.table.insertColLeft', execute: (_ctx, args) => actions.insertColLeft(typeof args === 'number' ? args : undefined) },
    { id: 'inkiva.table.insertColRight', execute: (_ctx, args) => actions.insertColRight(typeof args === 'number' ? args : undefined) },
    { id: 'inkiva.table.deleteCol', execute: (_ctx, args) => actions.deleteCol(typeof args === 'number' ? args : undefined) },
    {
      id: 'inkiva.table.nextCell',
      execute: () => {
        if (!activeState) return false
        const r = activeState.activeRow >= 0 ? activeState.activeRow : 0
        const c = activeState.activeCol >= 0 ? activeState.activeCol : 0
        return moveCellRelative(activeState, r, c, 1)
      }
    },
    {
      id: 'inkiva.table.prevCell',
      execute: () => {
        if (!activeState) return false
        const r = activeState.activeRow >= 0 ? activeState.activeRow : 0
        const c = activeState.activeCol >= 0 ? activeState.activeCol : 0
        return moveCellRelative(activeState, r, c, -1)
      }
    },
    {
      id: 'inkiva.table.setAlign',
      execute: (_ctx, args) => {
        const payload = args as { colIndex?: number; align?: TableAlign } | undefined
        if (!payload || typeof payload.colIndex !== 'number' || !payload.align) return false
        return actions.setAlign(payload.colIndex, payload.align)
      }
    }
  ]

  const keymaps: readonly KeymapBindingSpec[] = [
    { key: 'Tab', commandId: 'inkiva.table.nextCell', priority: 10, whenBlockKind: [BlockKind.Table] },
    { key: 'Shift-Tab', commandId: 'inkiva.table.prevCell', priority: 10, whenBlockKind: [BlockKind.Table] }
  ]

  const provider: NodeViewProvider = {
    id: 'builtin.table',
    blockKinds: [BlockKind.Table],
    priority: 10,
    mount(ctx: NodeViewMountContext): NodeViewInstance | null {
      const parsed = parseGfmTable(ctx.rawText)
      if (!parsed) return null

      const state: ActiveTableState = {
        model: parsed,
        activeRow: -1,
        activeCol: -1,
        container: ctx.container,
        factory: ctx.factory,
        commitBlockText: ctx.commitBlockText,
        cleanups: [],
        surfaceEl: null
      }

      activeState = state
      stats.totalMounts += 1
      stats.activeMounts += 1
      renderGrid(state)

      let unmounted = false
      return {
        update(next): boolean {
          if (unmounted) return false
          const reparsed = parseGfmTable(next.rawText)
          if (!reparsed) return false
          state.model = reparsed
          renderGrid(state)
          return true
        },
        unmount(): void {
          if (unmounted) return
          unmounted = true
          runCleanups(state)
          clearChildren(state.container)
          state.surfaceEl = null
          if (activeState === state) activeState = null
          stats.totalUnmounts += 1
          stats.activeMounts = Math.max(0, stats.activeMounts - 1)
        }
      }
    }
  }

  return {
    provider,
    commands,
    keymaps,
    actions,
    stats
  }
}
