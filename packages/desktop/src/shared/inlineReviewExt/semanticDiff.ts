import { parseOutlineWithLines } from '@inkiva/doc-core'
import { normalizeLf } from './sha256Pure'
import type {
  SemanticDiffResult,
  SemanticSectionDiffEntry,
  TableCellDiff
} from '@shared/types/inlineReviewExt'

interface ParsedTable {
  headers: string[]
  rows: string[][]
}

interface ParsedSection {
  index: number
  title: string
  normalizedTitle: string
  level: number
  startLine: number
  endLine: number
  bodyLines: string[]
  nonEmptyLines: string[]
  normalizedBody: string
  tables: ParsedTable[]
}

const TABLE_SEP_RE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/

function splitPipeRow(line: string): string[] {
  const trimmed = line.trim()
  const withoutEdge = trimmed.replace(/^\|/, '').replace(/\|$/, '')
  return withoutEdge.split('|').map((cell) => cell.trim())
}

function isPipeRow(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.includes('|') && trimmed.length > 0
}

function extractTables(lines: readonly string[]): ParsedTable[] {
  const tables: ParsedTable[] = []
  let i = 0
  while (i + 1 < lines.length) {
    if (isPipeRow(lines[i]) && TABLE_SEP_RE.test(lines[i + 1].trim())) {
      const headers = splitPipeRow(lines[i])
      const rows: string[][] = []
      i += 2
      while (i < lines.length && isPipeRow(lines[i])) {
        rows.push(splitPipeRow(lines[i]))
        i++
      }
      tables.push({ headers, rows })
      continue
    }
    i++
  }
  return tables
}

function diffSectionTables(
  oldTables: readonly ParsedTable[],
  newTables: readonly ParsedTable[]
): TableCellDiff[] {
  const diffs: TableCellDiff[] = []
  const maxTables = Math.max(oldTables.length, newTables.length)
  for (let tableIndex = 0; tableIndex < maxTables; tableIndex++) {
    const oldTable = oldTables[tableIndex]
    const newTable = newTables[tableIndex]
    if (!oldTable && newTable) {
      for (let r = 0; r < newTable.rows.length; r++) {
        const row = newTable.rows[r]
        for (let c = 0; c < row.length; c++) {
          diffs.push({
            tableIndex,
            rowIndex: r,
            colIndex: c,
            header: newTable.headers[c] ?? `Col ${c + 1}`,
            changeType: 'added',
            oldValue: '',
            newValue: row[c] ?? ''
          })
        }
      }
      continue
    }
    if (oldTable && !newTable) {
      for (let r = 0; r < oldTable.rows.length; r++) {
        const row = oldTable.rows[r]
        for (let c = 0; c < row.length; c++) {
          diffs.push({
            tableIndex,
            rowIndex: r,
            colIndex: c,
            header: oldTable.headers[c] ?? `Col ${c + 1}`,
            changeType: 'removed',
            oldValue: row[c] ?? '',
            newValue: ''
          })
        }
      }
      continue
    }
    if (!oldTable || !newTable) continue

    const maxRows = Math.max(oldTable.rows.length, newTable.rows.length)
    for (let r = 0; r < maxRows; r++) {
      const oldRow = oldTable.rows[r]
      const newRow = newTable.rows[r]
      const maxCols = Math.max(
        oldRow?.length ?? 0,
        newRow?.length ?? 0,
        oldTable.headers.length,
        newTable.headers.length
      )
      for (let c = 0; c < maxCols; c++) {
        const oldVal = oldRow?.[c] ?? ''
        const newVal = newRow?.[c] ?? ''
        if (oldVal === newVal) continue
        const header = newTable.headers[c] ?? oldTable.headers[c] ?? `Col ${c + 1}`
        const changeType: TableCellDiff['changeType'] =
          !oldRow ? 'added' : !newRow ? 'removed' : 'modified'
        diffs.push({
          tableIndex,
          rowIndex: r,
          colIndex: c,
          header,
          changeType,
          oldValue: oldVal,
          newValue: newVal
        })
      }
    }
  }
  return diffs
}

function parseSections(markdown: string): ParsedSection[] {
  const normalized = normalizeLf(markdown)
  const lines = normalized.split('\n')
  const outline = parseOutlineWithLines(normalized)
  if (outline.length === 0) {
    const nonEmpty = lines.map((l) => l.trim()).filter(Boolean)
    return [
      {
        index: 0,
        title: '(document)',
        normalizedTitle: '(document)',
        level: 0,
        startLine: 1,
        endLine: lines.length,
        bodyLines: lines,
        nonEmptyLines: nonEmpty,
        normalizedBody: nonEmpty.join('\n'),
        tables: extractTables(lines)
      }
    ]
  }

  return outline.map((sec, index) => {
    const bodySlice = lines.slice(sec.startLine, sec.ownContentEndLine)
    const nonEmpty = bodySlice.map((l) => l.trim()).filter(Boolean)
    return {
      index,
      title: sec.title,
      normalizedTitle: sec.title.trim().toLowerCase(),
      level: sec.level,
      startLine: sec.startLine,
      endLine: sec.ownContentEndLine,
      bodyLines: bodySlice,
      nonEmptyLines: nonEmpty,
      normalizedBody: nonEmpty.join('\n'),
      tables: extractTables(bodySlice)
    }
  })
}

function computeLineSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 1
  if (a.length === 0 || b.length === 0) return 0
  const countsB = new Map<string, number>()
  for (const line of b) {
    countsB.set(line, (countsB.get(line) ?? 0) + 1)
  }
  let matches = 0
  for (const line of a) {
    const remain = countsB.get(line) ?? 0
    if (remain > 0) {
      matches++
      countsB.set(line, remain - 1)
    }
  }
  return (2 * matches) / (a.length + b.length)
}

function computeStationaryOldIndices(orderedOldIndices: readonly number[]): Set<number> {
  if (orderedOldIndices.length === 0) return new Set()
  const tails: number[] = []
  const tailIndices: number[] = []
  const prev = new Array<number>(orderedOldIndices.length).fill(-1)

  for (let i = 0; i < orderedOldIndices.length; i++) {
    const val = orderedOldIndices[i]
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (tails[mid] < val) lo = mid + 1
      else hi = mid
    }
    tails[lo] = val
    tailIndices[lo] = i
    if (lo > 0) prev[i] = tailIndices[lo - 1]
  }

  const stationary = new Set<number>()
  let k = tailIndices[tails.length - 1]
  while (k !== -1) {
    stationary.add(orderedOldIndices[k])
    k = prev[k]
  }
  return stationary
}

/**
 * Compute AST-level semantic Markdown diff covering moved sections,
 * renamed headings, and pipe-table cell-level changes while suppressing move noise.
 */
export function computeSemanticMarkdownDiff(
  oldMarkdown: string,
  newMarkdown: string
): SemanticDiffResult {
  const oldSections = parseSections(oldMarkdown)
  const newSections = parseSections(newMarkdown)

  const pairedOldToNew = new Map<number, number>()
  const pairedNewToOld = new Map<number, number>()

  // Pass 1: exact heading level + title matches
  for (let ni = 0; ni < newSections.length; ni++) {
    const newSec = newSections[ni]
    const matchedOi = oldSections.findIndex(
      (oldSec, oi) =>
        !pairedOldToNew.has(oi) &&
        oldSec.level === newSec.level &&
        oldSec.normalizedTitle === newSec.normalizedTitle
    )
    if (matchedOi !== -1) {
      pairedOldToNew.set(matchedOi, ni)
      pairedNewToOld.set(ni, matchedOi)
    }
  }

  // Pass 2: high-similarity body matches (detects renamed headings)
  for (let ni = 0; ni < newSections.length; ni++) {
    if (pairedNewToOld.has(ni)) continue
    const newSec = newSections[ni]
    let bestOi = -1
    let bestSim = 0
    for (let oi = 0; oi < oldSections.length; oi++) {
      if (pairedOldToNew.has(oi)) continue
      const oldSec = oldSections[oi]
      if (oldSec.level !== newSec.level) continue
      const sim = computeLineSimilarity(oldSec.nonEmptyLines, newSec.nonEmptyLines)
      if (sim >= 0.7 && sim > bestSim) {
        bestSim = sim
        bestOi = oi
      }
    }
    if (bestOi !== -1) {
      pairedOldToNew.set(bestOi, ni)
      pairedNewToOld.set(ni, bestOi)
    }
  }

  // Determine stationary paired sections using LIS over matched old indices in new order
  const orderedMatchedOldIndices: number[] = []
  for (let ni = 0; ni < newSections.length; ni++) {
    const oi = pairedNewToOld.get(ni)
    if (oi !== undefined) orderedMatchedOldIndices.push(oi)
  }
  const stationaryOldIndices = computeStationaryOldIndices(orderedMatchedOldIndices)

  const entries: SemanticSectionDiffEntry[] = []
  const allTableCellDiffs: TableCellDiff[] = []
  let movedCount = 0
  let renamedHeadingCount = 0
  let suppressedMoveNoiseLines = 0

  for (let oi = 0; oi < oldSections.length; oi++) {
    if (pairedOldToNew.has(oi)) continue
    const oldSec = oldSections[oi]
    entries.push({
      kind: 'removed-section',
      headingTitle: oldSec.title,
      level: oldSec.level,
      oldStartLine: oldSec.startLine,
      oldEndLine: oldSec.endLine,
      newStartLine: null,
      newEndLine: null,
      similarity: 0,
      tableCellDiffs: []
    })
  }

  for (let ni = 0; ni < newSections.length; ni++) {
    const newSec = newSections[ni]
    const oi = pairedNewToOld.get(ni)
    if (oi === undefined) {
      entries.push({
        kind: 'added-section',
        headingTitle: newSec.title,
        level: newSec.level,
        oldStartLine: null,
        oldEndLine: null,
        newStartLine: newSec.startLine,
        newEndLine: newSec.endLine,
        similarity: 0,
        tableCellDiffs: []
      })
      continue
    }

    const oldSec = oldSections[oi]
    const similarity = computeLineSimilarity(oldSec.nonEmptyLines, newSec.nonEmptyLines)
    const tableCellDiffs = diffSectionTables(oldSec.tables, newSec.tables)
    allTableCellDiffs.push(...tableCellDiffs)

    const isRenamed = oldSec.normalizedTitle !== newSec.normalizedTitle
    const isMoved = !stationaryOldIndices.has(oi)
    const isBodyUnchanged = oldSec.normalizedBody === newSec.normalizedBody

    if (isRenamed) {
      renamedHeadingCount++
      entries.push({
        kind: 'renamed-heading',
        headingTitle: newSec.title,
        previousHeadingTitle: oldSec.title,
        level: newSec.level,
        oldStartLine: oldSec.startLine,
        oldEndLine: oldSec.endLine,
        newStartLine: newSec.startLine,
        newEndLine: newSec.endLine,
        similarity,
        tableCellDiffs
      })
    } else if (isMoved && (isBodyUnchanged || similarity >= 0.85)) {
      movedCount++
      suppressedMoveNoiseLines += Math.min(oldSec.nonEmptyLines.length, newSec.nonEmptyLines.length)
      entries.push({
        kind: 'moved-section',
        headingTitle: newSec.title,
        level: newSec.level,
        oldStartLine: oldSec.startLine,
        oldEndLine: oldSec.endLine,
        newStartLine: newSec.startLine,
        newEndLine: newSec.endLine,
        similarity,
        tableCellDiffs
      })
    } else if (!isBodyUnchanged || tableCellDiffs.length > 0) {
      entries.push({
        kind: 'modified-section',
        headingTitle: newSec.title,
        level: newSec.level,
        oldStartLine: oldSec.startLine,
        oldEndLine: oldSec.endLine,
        newStartLine: newSec.startLine,
        newEndLine: newSec.endLine,
        similarity,
        tableCellDiffs
      })
    }
  }

  return {
    entries,
    tableCellDiffs: allTableCellDiffs,
    movedCount,
    renamedHeadingCount,
    tableCellDiffCount: allTableCellDiffs.length,
    suppressedMoveNoiseLines
  }
}
