import type { GutterDecoration } from '@shared/types/contracts'
import { computeLineDiff, type DiffLineRow, type DiffResult } from '@/services/diff/lineDiffEngine'

export type GitGutterChangeType = 'add' | 'mod' | 'del'

export interface GitGutterHunk {
  id: string
  type: GitGutterChangeType
  newStartLine: number
  newEndLine: number
  oldStartLine: number | null
  oldEndLine: number | null
  /** 1-based line in the working document to attach the gutter marker to. */
  anchorLine: number
  /** For deleted hunks, whether to render the marker above line 1 or below anchorLine. */
  delEdge: 'top' | 'bottom'
  /** 0-based line index in working document where removedLines should be re-inserted on revert. */
  insertIndex: number
  removedText: string
  addedText: string
  removedLines: string[]
  addedLines: string[]
  rows: DiffLineRow[]
}

export interface GitGutterSummary {
  hunks: GitGutterHunk[]
  addedLines: number
  removedLines: number
  addedHunks: number
  modifiedHunks: number
  deletedHunks: number
}

const splitEditableLines = (text: string): { lines: string[]; eol: '\n' | '\r\n'; hasTrailingNewline: boolean } => {
  const eol: '\n' | '\r\n' = text.includes('\r\n') ? '\r\n' : '\n'
  if (!text) {
    return { lines: [], eol, hasTrailingNewline: false }
  }
  const hasTrailingNewline = /(?:\r\n|\n|\r)$/.test(text)
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')
  if (hasTrailingNewline && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return { lines, eol, hasTrailingNewline }
}

export function buildGitGutterSummaryFromDiff(diff: DiffResult): GitGutterSummary {
  const hunks: GitGutterHunk[] = []
  let addedHunks = 0
  let modifiedHunks = 0
  let deletedHunks = 0

  for (const hunk of diff.hunks) {
    const hunkRows: DiffLineRow[] = []
    let idx = hunk.firstRowIndex
    while (idx < diff.rows.length && diff.rows[idx]!.type !== 'context') {
      hunkRows.push(diff.rows[idx]!)
      idx += 1
    }

    const delRows = hunkRows.filter((row) => row.type === 'del')
    const addRows = hunkRows.filter((row) => row.type === 'add')
    const removedLines = delRows.map((row) => row.text)
    const addedLines = addRows.map((row) => row.text)

    let type: GitGutterChangeType
    if (delRows.length > 0 && addRows.length > 0) {
      type = 'mod'
      modifiedHunks += 1
    } else if (addRows.length > 0) {
      type = 'add'
      addedHunks += 1
    } else {
      type = 'del'
      deletedHunks += 1
    }

    const prevContext = hunk.firstRowIndex > 0 ? diff.rows[hunk.firstRowIndex - 1] : undefined
    const prevNewLine = prevContext?.newLineNumber ?? null

    const newStartLine = addRows[0]?.newLineNumber ?? prevNewLine ?? 1
    const newEndLine = addRows[addRows.length - 1]?.newLineNumber ?? newStartLine
    const oldStartLine = delRows[0]?.oldLineNumber ?? null
    const oldEndLine = delRows[delRows.length - 1]?.oldLineNumber ?? null

    const insertIndex = prevNewLine ?? 0
    const anchorLine = type === 'del' ? (prevNewLine ?? 1) : newStartLine
    const delEdge: 'top' | 'bottom' = type === 'del' && prevNewLine === null ? 'top' : 'bottom'

    hunks.push({
      id: hunk.id,
      type,
      newStartLine,
      newEndLine,
      oldStartLine,
      oldEndLine,
      anchorLine,
      delEdge,
      insertIndex,
      removedText: hunk.removedText,
      addedText: hunk.addedText,
      removedLines,
      addedLines,
      rows: hunkRows
    })
  }

  return {
    hunks,
    addedLines: diff.addedLines,
    removedLines: diff.removedLines,
    addedHunks,
    modifiedHunks,
    deletedHunks
  }
}

export function buildGitGutterHunks(headMarkdown: string, workingMarkdown: string): GitGutterSummary {
  const diff = computeLineDiff(headMarkdown, workingMarkdown)
  return buildGitGutterSummaryFromDiff(diff)
}

export function toGutterDecorations(hunks: readonly GitGutterHunk[]): GutterDecoration[] {
  return hunks.map((hunk) => ({
    id: hunk.id,
    kind: 'gutter',
    lane: 'git',
    changeType: hunk.type,
    startLine: hunk.type === 'del' ? hunk.anchorLine : hunk.newStartLine,
    endLine: hunk.type === 'del' ? hunk.anchorLine : hunk.newEndLine,
    anchorLine: hunk.anchorLine
  }))
}

/**
 * Reverts a single diff hunk in the in-memory Markdown string without invoking Git.
 */
export function revertGitHunk(currentMarkdown: string, hunk: GitGutterHunk): string {
  const { lines, eol, hasTrailingNewline } = splitEditableLines(currentMarkdown)
  const nextLines = [...lines]

  if (hunk.type === 'mod') {
    const startIdx = Math.max(0, hunk.newStartLine - 1)
    const deleteCount = Math.max(0, hunk.newEndLine - hunk.newStartLine + 1)
    nextLines.splice(startIdx, deleteCount, ...hunk.removedLines)
  } else if (hunk.type === 'add') {
    const startIdx = Math.max(0, hunk.newStartLine - 1)
    const deleteCount = Math.max(0, hunk.newEndLine - hunk.newStartLine + 1)
    nextLines.splice(startIdx, deleteCount)
  } else {
    const insertIdx = Math.max(0, Math.min(nextLines.length, hunk.insertIndex))
    nextLines.splice(insertIdx, 0, ...hunk.removedLines)
  }

  if (nextLines.length === 0) return ''
  const body = nextLines.join(eol)
  return hasTrailingNewline ? `${body}${eol}` : body
}
