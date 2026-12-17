import { computeLineDiff } from '@shared/diff/lineDiffEngine'
import type {
  CriticMarkupKind,
  CriticMarkupSpan,
  DocumentMutationGuard,
  HunkDecisionResult,
  InlineReviewBaselineSource,
  InlineReviewHunk,
  InlineReviewHunkKind
} from '@shared/types/inlineReview'
import {
  checkDocumentMutationGuard,
  computeFencedCodeLineSet,
  joinLinesWithEnding,
  normalizeLf,
  splitLinesPreserveFinal
} from './markdownHelpers'

interface ExcludedInterval {
  start: number
  end: number
}

const collectExcludedCodeIntervals = (text: string): ExcludedInterval[] => {
  const intervals: ExcludedInterval[] = []
  const lines = text.split('\n')
  const fencedSet = computeFencedCodeLineSet(lines)

  let offset = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    const lineStart = offset
    const lineEnd = offset + line.length

    if (fencedSet.has(i)) {
      intervals.push({ start: lineStart, end: lineEnd })
    } else {
      // Mask single-line backtick inline code spans so tags inside `...` are skipped.
      let pos = 0
      while (pos < line.length) {
        if (line[pos] !== '`') {
          pos += 1
          continue
        }
        let tickLen = 1
        while (pos + tickLen < line.length && line[pos + tickLen] === '`') {
          tickLen += 1
        }
        const closeNeedle = '`'.repeat(tickLen)
        let closeIdx = line.indexOf(closeNeedle, pos + tickLen)
        while (closeIdx !== -1 && line[closeIdx + tickLen] === '`') {
          closeIdx = line.indexOf(closeNeedle, closeIdx + tickLen + 1)
        }
        if (closeIdx !== -1) {
          intervals.push({
            start: lineStart + pos,
            end: lineStart + closeIdx + tickLen
          })
          pos = closeIdx + tickLen
        } else {
          pos += tickLen
        }
      }
    }

    offset = lineEnd + 1
  }

  return intervals
}

const isInsideIntervals = (offset: number, intervals: readonly ExcludedInterval[]): boolean => {
  for (const interval of intervals) {
    if (offset >= interval.start && offset < interval.end) return true
    if (interval.start > offset) break
  }
  return false
}

const computeLineStarts = (text: string): number[] => {
  const starts = [0]
  let idx = text.indexOf('\n')
  while (idx !== -1) {
    starts.push(idx + 1)
    idx = text.indexOf('\n', idx + 1)
  }
  return starts
}

const lineNumberAtOffset = (starts: readonly number[], offset: number): number => {
  let low = 0
  let high = starts.length - 1
  let ans = 1
  while (low <= high) {
    const mid = low + ((high - low) >> 1)
    if ((starts[mid] ?? 0) <= offset) {
      ans = mid + 1
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return ans
}

const CRITIC_PATTERNS: Array<{
  kind: CriticMarkupKind
  open: string
  close: string
}> = [
  { kind: 'addition', open: '{++', close: '++}' },
  { kind: 'deletion', open: '{--', close: '--}' },
  { kind: 'substitution', open: '{~~', close: '~~}' },
  { kind: 'highlight', open: '{==', close: '==}' },
  { kind: 'comment', open: '{>>', close: '<<}' }
]

/**
 * Parses open-standard CriticMarkup spans while ignoring fenced code blocks and inline code spans.
 */
export const parseCriticMarkup = (markdown: string): CriticMarkupSpan[] => {
  if (!markdown) return []
  const normalized = normalizeLf(markdown)
  const excluded = collectExcludedCodeIntervals(normalized)
  const lineStarts = computeLineStarts(normalized)
  const spans: CriticMarkupSpan[] = []

  let cursor = 0
  let spanSeq = 0
  while (cursor < normalized.length) {
    if (normalized[cursor] !== '{' || isInsideIntervals(cursor, excluded)) {
      cursor += 1
      continue
    }

    let matched = false
    for (const def of CRITIC_PATTERNS) {
      if (!normalized.startsWith(def.open, cursor)) continue
      const bodyStart = cursor + def.open.length
      const closeIdx = normalized.indexOf(def.close, bodyStart)
      if (closeIdx === -1) continue

      const endOffset = closeIdx + def.close.length
      const raw = normalized.slice(cursor, endOffset)
      const body = normalized.slice(bodyStart, closeIdx)

      let originalText = ''
      let replacementText = ''
      let comment: string | undefined

      if (def.kind === 'addition') {
        replacementText = body
      } else if (def.kind === 'deletion') {
        originalText = body
      } else if (def.kind === 'substitution') {
        const sepIdx = body.indexOf('~>')
        if (sepIdx === -1) {
          cursor = bodyStart
          matched = true
          break
        }
        originalText = body.slice(0, sepIdx)
        replacementText = body.slice(sepIdx + 2)
      } else if (def.kind === 'highlight') {
        originalText = body
        replacementText = body
      } else {
        comment = body
      }

      spans.push({
        id: `critic-${spanSeq++}`,
        kind: def.kind,
        startOffset: cursor,
        endOffset,
        startLine: lineNumberAtOffset(lineStarts, cursor),
        endLine: lineNumberAtOffset(lineStarts, Math.max(cursor, endOffset - 1)),
        originalText,
        replacementText,
        ...(comment !== undefined ? { comment } : {}),
        raw
      })

      cursor = endOffset
      matched = true
      break
    }

    if (!matched) {
      cursor += 1
    }
  }

  return spans
}

/**
 * Strips CriticMarkup markers by accepting or rejecting all parsed revisions deterministically,
 * leaving fenced code blocks and inline code completely intact.
 */
export const stripCriticMarkup = (
  markdown: string,
  resolution: 'accept-all' | 'reject-all'
): string => {
  const spans = parseCriticMarkup(markdown)
  if (spans.length === 0) return markdown

  const lineEnding = markdown.includes('\r\n') ? '\r\n' : '\n'
  let normalized = normalizeLf(markdown)

  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]!
    let replacement = ''
    if (span.kind === 'addition') {
      replacement = resolution === 'accept-all' ? span.replacementText : ''
    } else if (span.kind === 'deletion') {
      replacement = resolution === 'accept-all' ? '' : span.originalText
    } else if (span.kind === 'substitution') {
      replacement = resolution === 'accept-all' ? span.replacementText : span.originalText
    } else if (span.kind === 'highlight') {
      replacement = span.originalText
    } else if (span.kind === 'comment') {
      replacement = ''
    }
    normalized = `${normalized.slice(0, span.startOffset)}${replacement}${normalized.slice(span.endOffset)}`
  }

  return lineEnding === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized
}

export const buildInlineReviewHunks = (
  baseMarkdown: string,
  currentMarkdown: string,
  baselineSource: InlineReviewBaselineSource = 'pre-ai'
): InlineReviewHunk[] => {
  const diff = computeLineDiff(baseMarkdown, currentMarkdown)
  const result: InlineReviewHunk[] = []

  for (const hunk of diff.hunks) {
    let rowCursor = hunk.firstRowIndex
    const delRows = []
    const addRows = []

    while (rowCursor < diff.rows.length && diff.rows[rowCursor]?.type !== 'context') {
      const row = diff.rows[rowCursor]!
      if (row.type === 'del') delRows.push(row)
      else addRows.push(row)
      rowCursor += 1
    }

    const prevContext =
      hunk.firstRowIndex > 0 ? diff.rows[hunk.firstRowIndex - 1] : undefined

    const baseStartLine =
      delRows.length > 0
        ? (delRows[0]!.oldLineNumber ?? 1)
        : ((prevContext?.oldLineNumber ?? 0) + 1)
    const baseEndLine =
      delRows.length > 0
        ? (delRows[delRows.length - 1]!.oldLineNumber ?? baseStartLine)
        : baseStartLine

    const currentStartLine =
      addRows.length > 0
        ? (addRows[0]!.newLineNumber ?? 1)
        : ((prevContext?.newLineNumber ?? 0) + 1)
    const currentEndLine =
      addRows.length > 0
        ? (addRows[addRows.length - 1]!.newLineNumber ?? currentStartLine)
        : currentStartLine

    const kind: InlineReviewHunkKind =
      delRows.length > 0 && addRows.length > 0
        ? 'replace'
        : addRows.length > 0
          ? 'insert'
          : 'delete'

    const inlineParts: NonNullable<InlineReviewHunk['inlineParts']> = []
    const pairs = Math.min(delRows.length, addRows.length)
    for (let p = 0; p < pairs; p += 1) {
      const d = delRows[p]!
      const a = addRows[p]!
      if (d.inlineParts || a.inlineParts) {
        inlineParts.push({
          oldParts: d.inlineParts ?? [{ text: d.text, changed: false }],
          newParts: a.inlineParts ?? [{ text: a.text, changed: false }]
        })
      }
    }

    result.push({
      id: hunk.id,
      baselineSource,
      kind,
      baseStartLine,
      baseEndLine,
      currentStartLine,
      currentEndLine,
      removedText: hunk.removedText,
      addedText: hunk.addedText,
      ...(inlineParts.length > 0 ? { inlineParts } : {}),
      status: 'pending'
    })
  }

  return result
}

/**
 * Generates an open-standard CriticMarkup representation from baseline + diff hunks without
 * touching the source `.md` file unless user exports/saves in CriticMarkup mode.
 */
export const serializeWithCriticMarkup = (
  baseMarkdown: string,
  hunks: readonly InlineReviewHunk[]
): string => {
  const { lines, hasTrailingNewline, lineEnding } = splitLinesPreserveFinal(baseMarkdown)
  const pendingOrAccepted = [...hunks]
    .filter((h) => h.status !== 'rejected')
    .sort((a, b) => b.baseStartLine - a.baseStartLine)

  const out = [...lines]
  for (const hunk of pendingOrAccepted) {
    const startIdx = Math.max(0, hunk.baseStartLine - 1)
    if (hunk.kind === 'insert') {
      const markupLines = `{++${hunk.addedText}++}`.split('\n')
      out.splice(startIdx, 0, ...markupLines)
    } else if (hunk.kind === 'delete') {
      const delCount = hunk.removedText ? hunk.removedText.split('\n').length : 0
      const markupLines = `{--${hunk.removedText}--}`.split('\n')
      out.splice(startIdx, delCount, ...markupLines)
    } else {
      const delCount = hunk.removedText ? hunk.removedText.split('\n').length : 0
      const markupLines = `{~~${hunk.removedText}~>${hunk.addedText}~~}`.split('\n')
      out.splice(startIdx, delCount, ...markupLines)
    }
  }

  return joinLinesWithEnding(out, lineEnding, hasTrailingNewline)
}

const findSubarrayNear = (
  haystack: readonly string[],
  needle: readonly string[],
  preferredStartIdx: number
): number => {
  if (needle.length === 0) return preferredStartIdx
  const clampedStart = Math.max(0, Math.min(preferredStartIdx, haystack.length - needle.length))
  const matchesAt = (idx: number): boolean => {
    if (idx < 0 || idx + needle.length > haystack.length) return false
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[idx + j] !== needle[j]) return false
    }
    return true
  }

  if (matchesAt(clampedStart)) return clampedStart
  for (let delta = 1; delta < haystack.length; delta += 1) {
    if (matchesAt(clampedStart + delta)) return clampedStart + delta
    if (matchesAt(clampedStart - delta)) return clampedStart - delta
  }
  return -1
}

/**
 * Deterministic hunk-level transaction returning a single-step undo-friendly nextMarkdown
 * without mutating disk directly.
 */
export const applyHunkDecision = (
  currentMarkdown: string,
  hunks: readonly InlineReviewHunk[],
  hunkId: string,
  decision: 'accept' | 'reject',
  guard?: DocumentMutationGuard
): HunkDecisionResult => {
  const guardCheck = checkDocumentMutationGuard(currentMarkdown, guard)
  if (!guardCheck.ok) {
    return {
      ok: false,
      code: guardCheck.code,
      error: guardCheck.reason,
      nextMarkdown: currentMarkdown,
      undoable: false
    }
  }

  const target = hunks.find((h) => h.id === hunkId)
  if (!target) {
    return {
      ok: false,
      code: 'HUNK_NOT_FOUND',
      error: `Inline review hunk "${hunkId}" not found.`,
      nextMarkdown: currentMarkdown,
      undoable: false
    }
  }

  if (target.status !== 'pending') {
    return {
      ok: false,
      code: 'ALREADY_SETTLED',
      error: `Inline review hunk "${hunkId}" is already ${target.status}.`,
      nextMarkdown: currentMarkdown,
      hunk: target,
      undoable: false
    }
  }

  if (decision === 'accept') {
    return {
      ok: true,
      nextMarkdown: currentMarkdown,
      hunk: { ...target, status: 'accepted' },
      undoable: true
    }
  }

  const { lines, hasTrailingNewline, lineEnding } = splitLinesPreserveFinal(currentMarkdown)
  const addedLines = target.addedText ? normalizeLf(target.addedText).split('\n') : []
  const removedLines = target.removedText ? normalizeLf(target.removedText).split('\n') : []
  const preferredIdx = Math.max(0, target.currentStartLine - 1)

  if (addedLines.length > 0) {
    const matchIdx = findSubarrayNear(lines, addedLines, preferredIdx)
    if (matchIdx === -1) {
      return {
        ok: false,
        code: 'HUNK_NOT_FOUND',
        error: `Added lines for hunk "${hunkId}" could not be matched in current document.`,
        nextMarkdown: currentMarkdown,
        undoable: false
      }
    }
    lines.splice(matchIdx, addedLines.length, ...removedLines)
  } else {
    const insertIdx = Math.max(0, Math.min(preferredIdx, lines.length))
    lines.splice(insertIdx, 0, ...removedLines)
  }

  return {
    ok: true,
    nextMarkdown: joinLinesWithEnding(lines, lineEnding, hasTrailingNewline),
    hunk: { ...target, status: 'rejected' },
    undoable: true
  }
}
