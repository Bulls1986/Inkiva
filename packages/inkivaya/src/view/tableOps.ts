import {
  escapeTableCellPipes,
  splitTableRowCells,
  stripOuterTablePipes
} from '../core/parser/tableCellSyntax'

export type TableColumnAlign = 'left' | 'center' | 'right' | null

export interface TableCellPosition {
  readonly row: number
  readonly col: number
}

export interface TableCellRange {
  readonly start: number
  readonly end: number
  readonly innerStart: number
  readonly innerEnd: number
  readonly text: string
}

export interface TableInfo {
  readonly startIndex: number
  readonly endIndex: number
  readonly rows: number
  readonly cols: number
  readonly alignments: TableColumnAlign[]
  readonly cells: string[][]
  readonly activeCell: TableCellPosition | null
}

/**
 * Escapes unescaped pipe characters (`|`) inside a GFM table cell value
 * without double-escaping existing `\|` sequences.
 */
export function escapeTableCellText(text: string): string {
  return escapeTableCellPipes(text)
}

export function parseTableCells(line: string): string[] {
  return splitTableRowCells(line)
}

/**
 * Computes UTF-16 ranges for every cell within a raw GFM table row line.
 * `start`/`end` cover the full segment between pipe delimiters;
 * `innerStart`/`innerEnd` cover the trimmed content (or midpoint when empty).
 */
export function parseTableCellRanges(line: string): TableCellRange[] {
  const { start, end } = stripOuterTablePipes(line)

  const ranges: TableCellRange[] = []
  let segStart = start
  let cur = ''
  const pushSegment = (segEnd: number): void => {
    let innerStart = segStart
    let innerEnd = segEnd
    while (innerStart < innerEnd && (line.charCodeAt(innerStart) === 0x20 || line.charCodeAt(innerStart) === 0x09)) {
      innerStart++
    }
    while (innerEnd > innerStart && (line.charCodeAt(innerEnd - 1) === 0x20 || line.charCodeAt(innerEnd - 1) === 0x09)) {
      innerEnd--
    }
    if (innerStart === innerEnd && segEnd > segStart) {
      const mid = segStart + Math.floor((segEnd - segStart) / 2)
      innerStart = mid
      innerEnd = mid
    }
    ranges.push({
      start: segStart,
      end: segEnd,
      innerStart,
      innerEnd,
      text: cur.trim()
    })
  }

  for (let i = start; i < end; i++) {
    if (line[i] === '\\' && i + 1 < end) {
      const next = line[i + 1]
      if (next === '|') {
        cur += '|'
        i++
        continue
      }
      if (next === '\\') {
        cur += '\\\\'
        i++
        continue
      }
    }
    if (line[i] === '|') {
      pushSegment(i)
      segStart = i + 1
      cur = ''
      continue
    }
    cur += line[i]
  }
  pushSegment(end)
  return ranges
}

export function locateTableCellAtOffset(line: string, utf16Offset: number): number {
  const ranges = parseTableCellRanges(line)
  if (ranges.length === 0) return 0
  for (let i = 0; i < ranges.length; i++) {
    if (utf16Offset <= ranges[i].end) return i
  }
  return ranges.length - 1
}

export function parseTableDelimiterAlignments(line: string): TableColumnAlign[] | null {
  const cells = parseTableCells(line)
  if (cells.length === 0) return null
  const alignments: TableColumnAlign[] = []
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]
    if (!/^:?-{1,}:?$/.test(c)) return null
    const left = c.startsWith(':')
    const right = c.endsWith(':')
    alignments.push(left && right ? 'center' : left ? 'left' : right ? 'right' : null)
  }
  return alignments
}

export function normalizeRowCells(cells: readonly string[], colCount: number): string[] {
  const out: string[] = new Array(colCount)
  for (let i = 0; i < colCount; i++) {
    out[i] = i < cells.length ? cells[i] : ''
  }
  return out
}

export function formatTableRow(cells: readonly string[]): string {
  return `| ${cells.map((c) => escapeTableCellText(c)).join(' | ')} |`
}

export function formatTableDelimiterRow(alignments: readonly TableColumnAlign[]): string {
  const parts = alignments.map((a) => {
    if (a === 'left') return ':---'
    if (a === 'center') return ':---:'
    if (a === 'right') return '---:'
    return '---'
  })
  return `| ${parts.join(' | ')} |`
}

export function formatTableLines(
  rows: readonly (readonly string[])[],
  alignments: readonly TableColumnAlign[]
): string {
  const colCount = Math.max(1, alignments.length, ...rows.map((r) => r.length))
  const normAligns: TableColumnAlign[] = new Array(colCount)
  for (let c = 0; c < colCount; c++) {
    normAligns[c] = alignments[c] ?? null
  }
  const header = formatTableRow(normalizeRowCells(rows[0] ?? [], colCount))
  const delim = formatTableDelimiterRow(normAligns)
  const lines = [header, delim]
  for (let r = 1; r < rows.length; r++) {
    lines.push(formatTableRow(normalizeRowCells(rows[r], colCount)))
  }
  return lines.join('\n')
}
