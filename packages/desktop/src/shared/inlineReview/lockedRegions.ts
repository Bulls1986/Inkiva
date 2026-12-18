import { computeLineDiff } from '@shared/diff/lineDiffEngine'
import type {
  DocumentMutationGuard,
  LocalChangeSummary,
  LockedRegion,
  LockedRegionViolation,
  TouchedHeadingSummary
} from '@shared/types/inlineReview'
import {
  checkDocumentMutationGuard,
  computeFencedCodeLineSet,
  digestText,
  extractMarkdownHeadings,
  joinLinesWithEnding,
  normalizeLf,
  splitLinesPreserveFinal
} from './markdownHelpers'

const OPEN_LOCK_RE = /^<!--\s*inkiva:lock(?:\s+([^>]*?))?\s*-->$/i
const CLOSE_LOCK_RE = /^<!--\s*\/inkiva:lock\s*-->$/i
const TASK_ITEM_RE = /^\s{0,4}(?:[-*+]|\d+\.)\s+\[[ xX]\]\s+/

const parseLockAttributes = (attrText?: string): { id?: string; label?: string } => {
  if (!attrText) return {}
  const idMatch = attrText.match(/\bid\s*=\s*"([^"]+)"|\bid\s*=\s*'([^']+)'/i)
  const labelMatch = attrText.match(/\blabel\s*=\s*"([^"]+)"|\blabel\s*=\s*'([^']+)'/i)
  return {
    id: (idMatch?.[1] ?? idMatch?.[2])?.trim() || undefined,
    label: (labelMatch?.[1] ?? labelMatch?.[2])?.trim() || undefined
  }
}

/**
 * BL-103: Parses `<!-- inkiva:lock --> ... <!-- /inkiva:lock -->` locked regions
 * while safely ignoring markers placed inside fenced code blocks.
 */
export const parseLockedRegions = (markdown: string): LockedRegion[] => {
  const { lines } = splitLinesPreserveFinal(markdown)
  const fencedSet = computeFencedCodeLineSet(lines)
  const regions: LockedRegion[] = []

  let seq = 0
  let i = 0
  while (i < lines.length) {
    if (fencedSet.has(i)) {
      i += 1
      continue
    }

    const line = (lines[i] ?? '').trim()
    const openMatch = line.match(OPEN_LOCK_RE)
    if (!openMatch) {
      i += 1
      continue
    }

    let closeIdx = -1
    for (let j = i + 1; j < lines.length; j += 1) {
      if (fencedSet.has(j)) continue
      if (CLOSE_LOCK_RE.test((lines[j] ?? '').trim())) {
        closeIdx = j
        break
      }
    }

    if (closeIdx === -1) {
      i += 1
      continue
    }

    const attrs = parseLockAttributes(openMatch[1])
    const bodyLines = lines.slice(i + 1, closeIdx)
    const content = bodyLines.join('\n')
    const id = attrs.id ?? `lock-${seq}`
    seq += 1

    regions.push({
      id,
      ...(attrs.label ? { label: attrs.label } : {}),
      openMarkerLine: i + 1,
      closeMarkerLine: closeIdx + 1,
      contentStartLine: i + 2,
      contentEndLine: closeIdx,
      openMarker: lines[i] ?? '<!-- inkiva:lock -->',
      closeMarker: lines[closeIdx] ?? '<!-- /inkiva:lock -->',
      content,
      digest: digestText(content)
    })

    i = closeIdx + 1
  }

  return regions
}

/**
 * Detects external disk edits or deletions touching any locked region.
 */
export const detectLockedRegionViolations = (
  expectedMarkdown: string,
  externalMarkdown: string
): LockedRegionViolation[] => {
  const expectedRegions = parseLockedRegions(expectedMarkdown)
  if (expectedRegions.length === 0) return []

  const observedRegions = parseLockedRegions(externalMarkdown)
  const violations: LockedRegionViolation[] = []

  expectedRegions.forEach((expected, index) => {
    const match =
      observedRegions.find((r) => r.id === expected.id) ??
      observedRegions[index]

    const fullExpectedBlock = [
      expected.openMarker,
      ...(expected.content.length > 0 ? expected.content.split('\n') : []),
      expected.closeMarker
    ].join('\n')

    if (!match) {
      violations.push({
        regionId: expected.id,
        ...(expected.label ? { label: expected.label } : {}),
        kind: 'deleted',
        expectedContent: expected.content,
        observedContent: '',
        startLine: expected.openMarkerLine,
        endLine: expected.closeMarkerLine,
        restorePatchText: fullExpectedBlock
      })
      return
    }

    if (
      normalizeLf(match.content) !== normalizeLf(expected.content) ||
      match.digest !== expected.digest
    ) {
      violations.push({
        regionId: expected.id,
        ...(expected.label ? { label: expected.label } : {}),
        kind: 'modified',
        expectedContent: expected.content,
        observedContent: match.content,
        startLine: match.openMarkerLine,
        endLine: match.closeMarkerLine,
        restorePatchText: fullExpectedBlock
      })
    }
  })

  return violations
}

/**
 * Generates deterministic Markdown with violated/deleted locked regions restored
 * while leaving all other external edits untouched.
 */
export const restoreLockedRegions = (
  externalMarkdown: string,
  violations: readonly LockedRegionViolation[],
  guard?: DocumentMutationGuard
): {
  ok: boolean
  code?: 'ENCRYPTED_GUARD' | 'READONLY_GUARD'
  error?: string
  nextMarkdown: string
  restoredCount: number
  undoable: boolean
} => {
  const guardCheck = checkDocumentMutationGuard(externalMarkdown, guard)
  if (!guardCheck.ok) {
    return {
      ok: false,
      code: guardCheck.code,
      error: guardCheck.reason,
      nextMarkdown: externalMarkdown,
      restoredCount: 0,
      undoable: false
    }
  }

  if (violations.length === 0) {
    return { ok: true, nextMarkdown: externalMarkdown, restoredCount: 0, undoable: true }
  }

  const { lines, hasTrailingNewline, lineEnding } = splitLinesPreserveFinal(externalMarkdown)
  let currentRegions = parseLockedRegions(externalMarkdown)
  let restoredCount = 0

  const modifiedViolations = violations.filter((v) => v.kind === 'modified')
  const deletedViolations = violations
    .filter((v) => v.kind === 'deleted')
    .sort((a, b) => b.startLine - a.startLine)

  for (const violation of modifiedViolations) {
    const patchLines = violation.restorePatchText.split('\n')
    const target = currentRegions.find((r) => r.id === violation.regionId)
    if (target) {
      const startIdx = target.openMarkerLine - 1
      const deleteCount = target.closeMarkerLine - target.openMarkerLine + 1
      lines.splice(startIdx, deleteCount, ...patchLines)
      restoredCount += 1
      currentRegions = parseLockedRegions(joinLinesWithEnding(lines, '\n', hasTrailingNewline))
    }
  }

  for (const violation of deletedViolations) {
    const patchLines = violation.restorePatchText.split('\n')
    const insertIdx = Math.max(0, Math.min(violation.startLine - 1, lines.length))
    lines.splice(insertIdx, 0, ...patchLines)
    restoredCount += 1
  }

  return {
    ok: true,
    nextMarkdown: joinLinesWithEnding(lines, lineEnding, hasTrailingNewline),
    restoredCount,
    undoable: true
  }
}

/**
 * Maps changed line numbers onto sorted markdown headings in O(C log H) via binary search.
 */
export const resolveTouchedHeadings = (
  changedCurrentLines: readonly number[],
  headings: readonly TouchedHeadingSummary[]
): TouchedHeadingSummary[] => {
  if (changedCurrentLines.length === 0 || headings.length === 0) return []
  const touchedMap = new Map<number, TouchedHeadingSummary>()
  for (const lineNo of changedCurrentLines) {
    let lo = 0
    let hi = headings.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (headings[mid]!.line <= lineNo) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    const idx = lo - 1
    if (idx >= 0) {
      const owner = headings[idx]!
      touchedMap.set(owner.line, owner)
    }
  }
  return Array.from(touchedMap.values()).sort((a, b) => a.line - b.line)
}

/**
 * BL-103: 100% offline zero-network change summary card statistics
 * (`+N / -M`, touched heading list, task additions/removals, and locked violations).
 */
export const computeLocalChangeSummary = (
  baseMarkdown: string,
  currentMarkdown: string
): LocalChangeSummary => {
  const diff = computeLineDiff(baseMarkdown, currentMarkdown)
  const { lines: curLines } = splitLinesPreserveFinal(currentMarkdown)
  const headings = extractMarkdownHeadings(curLines, computeFencedCodeLineSet(curLines))

  let taskItemsAdded = 0
  let taskItemsRemoved = 0
  const changedCurrentLines: number[] = []

  for (const row of diff.rows) {
    if (row.type === 'add') {
      if (TASK_ITEM_RE.test(row.text)) taskItemsAdded += 1
      if (row.newLineNumber !== null) changedCurrentLines.push(row.newLineNumber)
    } else if (row.type === 'del') {
      if (TASK_ITEM_RE.test(row.text)) taskItemsRemoved += 1
      if (row.oldLineNumber !== null) changedCurrentLines.push(row.oldLineNumber)
    }
  }

  const touchedHeadings = resolveTouchedHeadings(changedCurrentLines, headings)
  const violations = detectLockedRegionViolations(baseMarkdown, currentMarkdown)

  return {
    addedLines: diff.addedLines,
    removedLines: diff.removedLines,
    netLines: diff.addedLines - diff.removedLines,
    hunkCount: diff.hunks.length,
    touchedHeadings,
    taskItemsAdded,
    taskItemsRemoved,
    lockedViolationCount: violations.length,
    offlineZeroNetwork: true
  }
}
