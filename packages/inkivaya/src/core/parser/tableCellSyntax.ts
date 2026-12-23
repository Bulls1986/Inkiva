/**
 * Counts contiguous ASCII backslashes immediately preceding `index`,
 * stopping at `minIndex` (inclusive).
 */
export function countPrecedingBackslashes(line: string, index: number, minIndex = 0): number {
  let count = 0
  for (let k = index - 1; k >= minIndex && line.charCodeAt(k) === 0x5c; k--) {
    count++
  }
  return count
}

/**
 * Computes `[start, end)` bounds of a GFM table row after trimming ASCII spaces/tabs
 * and stripping an optional leading `|` and trailing unescaped `|`.
 */
export function stripOuterTablePipes(line: string): { start: number; end: number } {
  let start = 0
  let end = line.length
  while (start < end && (line.charCodeAt(start) === 0x20 || line.charCodeAt(start) === 0x09)) start++
  while (end > start && (line.charCodeAt(end - 1) === 0x20 || line.charCodeAt(end - 1) === 0x09)) end--
  if (start < end && line.charCodeAt(start) === 0x7c) start++
  if (end > start && line.charCodeAt(end - 1) === 0x7c && (countPrecedingBackslashes(line, end - 1, start) & 1) === 0) {
    end--
  }
  return { start, end }
}

/**
 * Escapes unescaped pipe characters (`|`) inside a GFM table cell value
 * while preserving existing `\\` and `\|` escape pairs.
 */
export function escapeTableCellPipes(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1]
      if (next === '\\') {
        out += '\\\\'
        i++
        continue
      }
      if (next === '|') {
        out += '\\|'
        i++
        continue
      }
    }
    if (ch === '|') {
      out += '\\|'
      continue
    }
    out += ch
  }
  return out
}

/**
 * Splits a GFM table row into trimmed cell texts, handling both `\|` (escaped pipe)
 * and `\\` (escaped backslash followed by a real pipe delimiter).
 */
export function splitTableRowCells(line: string): string[] {
  const s = line.trim()
  const { start, end } = stripOuterTablePipes(s)
  const cells: string[] = []
  let cur = ''
  for (let i = start; i < end; i++) {
    const ch = s.charCodeAt(i)
    if (ch === 0x5c && i + 1 < end) {
      const next = s.charCodeAt(i + 1)
      if (next === 0x7c) {
        cur += '|'
        i++
        continue
      }
      if (next === 0x5c) {
        cur += '\\\\'
        i++
        continue
      }
    }
    if (ch === 0x7c) {
      cells.push(cur.trim())
      cur = ''
      continue
    }
    cur += s[i]
  }
  cells.push(cur.trim())
  return cells
}
