import { computeLineDiff } from '@shared/diff/lineDiffEngine'
import type {
  FollowEditTarget,
  ThreeWayBlock,
  ThreeWayConflictChoice,
  ThreeWayMergeResult
} from '@shared/types/inlineReview'
import {
  computeFencedCodeLineSet,
  extractMarkdownHeadings,
  joinLinesWithEnding,
  normalizeLf,
  splitLinesPreserveFinal
} from './markdownHelpers'

interface BaseReplacementSpan {
  /** 0-based start line in base */
  baseStart: number
  /** 0-based exclusive end line in base */
  baseEnd: number
  text: string
}

const extractBaseEditSpans = (baseMarkdown: string, targetMarkdown: string): BaseReplacementSpan[] => {
  const diff = computeLineDiff(baseMarkdown, targetMarkdown)
  const spans: BaseReplacementSpan[] = []

  let baseCursor = 0
  let i = 0
  while (i < diff.rows.length) {
    const row = diff.rows[i]!
    if (row.type === 'context') {
      baseCursor = row.oldLineNumber ?? baseCursor + 1
      i += 1
      continue
    }

    const delLines: string[] = []
    const addLines: string[] = []
    const spanStart = baseCursor

    while (i < diff.rows.length && diff.rows[i]?.type !== 'context') {
      const cur = diff.rows[i]!
      if (cur.type === 'del') {
        delLines.push(cur.text)
        baseCursor = cur.oldLineNumber ?? baseCursor + 1
      } else {
        addLines.push(cur.text)
      }
      i += 1
    }

    spans.push({
      baseStart: spanStart,
      baseEnd: spanStart + delLines.length,
      text: addLines.join('\n')
    })
  }

  return spans
}

const spansConflict = (a: BaseReplacementSpan, b: BaseReplacementSpan): boolean => {
  // Two pure inserts at different offsets cannot overlap, at the same offset conflict unless identical.
  if (a.baseStart === a.baseEnd && b.baseStart === b.baseEnd) {
    return a.baseStart === b.baseStart && a.text !== b.text
  }
  if (a.baseStart === a.baseEnd) {
    return a.baseStart > b.baseStart && a.baseStart < b.baseEnd
  }
  if (b.baseStart === b.baseEnd) {
    return b.baseStart > a.baseStart && b.baseStart < a.baseEnd
  }
  return Math.max(a.baseStart, b.baseStart) < Math.min(a.baseEnd, b.baseEnd)
}

const finalizeBlocks = (
  blocks: ThreeWayBlock[],
  lineEnding: '\n' | '\r\n',
  hasTrailingNewline: boolean
): ThreeWayMergeResult => {
  let cursorLine = 1
  const normalizedBlocks = blocks.map((block) => {
    const nextBlock = { ...block, startLineAfterMerge: cursorLine }
    if (nextBlock.resolvedText.length > 0) {
      cursorLine += nextBlock.resolvedText.split('\n').length
    }
    return nextBlock
  })

  const unresolvedBlockIds = normalizedBlocks
    .filter((b) => !b.resolved)
    .map((b) => b.id)

  const mergedLf = normalizedBlocks
    .map((b) => b.resolvedText)
    .filter((text, idx, arr) => text.length > 0 || (arr.length === 1 && idx === 0))
    .join('\n')

  const mergedLines = mergedLf ? mergedLf.split('\n') : []
  const mergedMarkdown = joinLinesWithEnding(mergedLines, lineEnding, hasTrailingNewline)

  return {
    hasConflicts: unresolvedBlockIds.length > 0,
    conflictCount: unresolvedBlockIds.length,
    unresolvedBlockIds,
    blocks: normalizedBlocks,
    mergedMarkdown,
    undoable: true
  }
}

/**
 * BL-102: Computes block-level 3-way merge relative to a shared baseline snapshot.
 * Non-overlapping edits auto-merge cleanly; overlapping differing edits become resolvable conflict blocks.
 */
export const computeThreeWayMerge = (
  baseMarkdown: string,
  mineMarkdown: string,
  theirsMarkdown: string
): ThreeWayMergeResult => {
  const { lines: baseLines, hasTrailingNewline, lineEnding } = splitLinesPreserveFinal(baseMarkdown)
  const mineSpans = extractBaseEditSpans(baseMarkdown, mineMarkdown)
  const theirsSpans = extractBaseEditSpans(baseMarkdown, theirsMarkdown)

  const blocks: ThreeWayBlock[] = []
  let baseIdx = 0
  let mi = 0
  let ti = 0
  let seq = 0

  const pushCleanBase = (from: number, to: number): void => {
    if (to <= from) return
    const slice = baseLines.slice(from, to).join('\n')
    blocks.push({
      id: `merge-block-${seq++}`,
      kind: 'clean-base',
      baseStartLine: from + 1,
      baseEndLine: to,
      baseText: slice,
      mineText: slice,
      theirsText: slice,
      resolvedText: slice,
      resolved: true,
      startLineAfterMerge: 1
    })
  }

  while (mi < mineSpans.length || ti < theirsSpans.length) {
    const nextMine = mineSpans[mi]
    const nextTheirs = theirsSpans[ti]

    if (nextMine && (!nextTheirs || (nextMine.baseEnd <= nextTheirs.baseStart && !spansConflict(nextMine, nextTheirs)))) {
      pushCleanBase(baseIdx, nextMine.baseStart)
      const baseText = baseLines.slice(nextMine.baseStart, nextMine.baseEnd).join('\n')
      blocks.push({
        id: `merge-block-${seq++}`,
        kind: 'clean-mine',
        baseStartLine: nextMine.baseStart + 1,
        baseEndLine: Math.max(nextMine.baseStart + 1, nextMine.baseEnd),
        baseText,
        mineText: nextMine.text,
        theirsText: baseText,
        resolvedText: nextMine.text,
        resolved: true,
        startLineAfterMerge: 1
      })
      baseIdx = nextMine.baseEnd
      mi += 1
      continue
    }

    if (nextTheirs && (!nextMine || (nextTheirs.baseEnd <= nextMine.baseStart && !spansConflict(nextTheirs, nextMine)))) {
      pushCleanBase(baseIdx, nextTheirs.baseStart)
      const baseText = baseLines.slice(nextTheirs.baseStart, nextTheirs.baseEnd).join('\n')
      blocks.push({
        id: `merge-block-${seq++}`,
        kind: 'clean-theirs',
        baseStartLine: nextTheirs.baseStart + 1,
        baseEndLine: Math.max(nextTheirs.baseStart + 1, nextTheirs.baseEnd),
        baseText,
        mineText: baseText,
        theirsText: nextTheirs.text,
        resolvedText: nextTheirs.text,
        resolved: true,
        startLineAfterMerge: 1
      })
      baseIdx = nextTheirs.baseEnd
      ti += 1
      continue
    }

    if (!nextMine || !nextTheirs) continue

    // Group any chained overlapping edits into a single deterministic conflict region.
    let regionStart = Math.min(nextMine.baseStart, nextTheirs.baseStart)
    let regionEnd = Math.max(nextMine.baseEnd, nextTheirs.baseEnd)
    const groupedMine: BaseReplacementSpan[] = [nextMine]
    const groupedTheirs: BaseReplacementSpan[] = [nextTheirs]
    mi += 1
    ti += 1

    let expanded = true
    while (expanded) {
      expanded = false
      const mCandidate = mineSpans[mi]
      if (mCandidate && mCandidate.baseStart < regionEnd) {
        groupedMine.push(mCandidate)
        regionEnd = Math.max(regionEnd, mCandidate.baseEnd)
        regionStart = Math.min(regionStart, mCandidate.baseStart)
        mi += 1
        expanded = true
      }
      const tCandidate = theirsSpans[ti]
      if (tCandidate && tCandidate.baseStart < regionEnd) {
        groupedTheirs.push(tCandidate)
        regionEnd = Math.max(regionEnd, tCandidate.baseEnd)
        regionStart = Math.min(regionStart, tCandidate.baseStart)
        ti += 1
        expanded = true
      }
    }

    pushCleanBase(baseIdx, regionStart)

    const applyGroup = (spans: readonly BaseReplacementSpan[]): string => {
      const chunks: string[] = []
      let pos = regionStart
      for (const s of spans) {
        if (s.baseStart > pos) {
          chunks.push(...baseLines.slice(pos, s.baseStart))
        }
        if (s.text.length > 0) {
          chunks.push(...s.text.split('\n'))
        }
        pos = s.baseEnd
      }
      if (pos < regionEnd) {
        chunks.push(...baseLines.slice(pos, regionEnd))
      }
      return chunks.join('\n')
    }

    const baseText = baseLines.slice(regionStart, regionEnd).join('\n')
    const mineText = applyGroup(groupedMine)
    const theirsText = applyGroup(groupedTheirs)

    if (mineText === theirsText) {
      blocks.push({
        id: `merge-block-${seq++}`,
        kind: 'both-same',
        baseStartLine: regionStart + 1,
        baseEndLine: Math.max(regionStart + 1, regionEnd),
        baseText,
        mineText,
        theirsText,
        resolvedText: mineText,
        resolved: true,
        startLineAfterMerge: 1
      })
    } else {
      blocks.push({
        id: `merge-block-${seq++}`,
        kind: 'conflict',
        baseStartLine: regionStart + 1,
        baseEndLine: Math.max(regionStart + 1, regionEnd),
        baseText,
        mineText,
        theirsText,
        resolvedText: mineText,
        resolved: false,
        startLineAfterMerge: 1
      })
    }

    baseIdx = regionEnd
  }

  pushCleanBase(baseIdx, baseLines.length)

  return finalizeBlocks(
    blocks,
    lineEnding,
    hasTrailingNewline || detectExtraTrailingNewline(mineMarkdown, theirsMarkdown)
  )
}

const detectExtraTrailingNewline = (mine: string, theirs: string): boolean =>
  mine.endsWith('\n') || theirs.endsWith('\n')

/**
 * Resolves a single conflict block (`keep-mine` / `accept-theirs` / `keep-both`) and rebuilds the merge result.
 */
export const resolveConflictBlock = (
  blocks: readonly ThreeWayBlock[],
  blockId: string,
  choice: ThreeWayConflictChoice,
  lineEnding: '\n' | '\r\n' = '\n',
  hasTrailingNewline = false
): ThreeWayMergeResult => {
  const updated = blocks.map((block) => {
    if (block.id !== blockId) return block
    let resolvedText = block.mineText
    if (choice === 'accept-theirs') {
      resolvedText = block.theirsText
    } else if (choice === 'keep-both') {
      resolvedText = [block.mineText, block.theirsText].filter(Boolean).join('\n')
    }
    return {
      ...block,
      choice,
      resolvedText,
      resolved: true
    }
  })

  return finalizeBlocks(updated, lineEnding, hasTrailingNewline)
}

/**
 * BL-102 Follow Edit: computes the first changed 1-based line and enclosing heading
 * after an external non-conflicting reload so views can scroll gently without stealing focus.
 */
export const computeFollowEditTarget = (
  previousMarkdown: string,
  reloadedMarkdown: string
): FollowEditTarget => {
  if (normalizeLf(previousMarkdown) === normalizeLf(reloadedMarkdown)) {
    return {
      changed: false,
      firstChangedLine: 1,
      nearestHeadingText: null,
      nearestHeadingLine: null,
      headingOffsetLines: 0
    }
  }

  const diff = computeLineDiff(previousMarkdown, reloadedMarkdown)
  const firstChangeRow = diff.rows.find((row) => row.type !== 'context')
  const firstChangedLine =
    firstChangeRow?.newLineNumber ??
    Math.max(1, (firstChangeRow?.oldLineNumber ?? 1))

  const { lines } = splitLinesPreserveFinal(reloadedMarkdown)
  const headings = extractMarkdownHeadings(lines, computeFencedCodeLineSet(lines))
  let nearest: { line: number; title: string } | null = null
  for (const h of headings) {
    if (h.line <= firstChangedLine) {
      nearest = { line: h.line, title: h.title }
    } else {
      break
    }
  }

  return {
    changed: true,
    firstChangedLine,
    nearestHeadingText: nearest?.title ?? null,
    nearestHeadingLine: nearest?.line ?? null,
    headingOffsetLines: nearest ? Math.max(0, firstChangedLine - nearest.line) : Math.max(0, firstChangedLine - 1)
  }
}
