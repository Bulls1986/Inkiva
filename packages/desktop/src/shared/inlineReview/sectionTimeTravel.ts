import { computeLineDiff } from '@shared/diff/lineDiffEngine'
import type {
  DocumentMutationGuard,
  ParagraphSliceResult,
  SectionAnchorSpec,
  SectionHistorySnapshotInput,
  SectionHistoryVersionDiff,
  SectionRestoreTransactionResult
} from '@shared/types/inlineReview'
import {
  checkDocumentMutationGuard,
  computeFencedCodeLineSet,
  extractMarkdownHeadings,
  joinLinesWithEnding,
  normalizeLf,
  splitLinesPreserveFinal
} from './markdownHelpers'

interface ParagraphRange {
  startLine: number
  endLine: number
  text: string
}

const collectParagraphRanges = (
  lines: readonly string[],
  fencedSet: ReadonlySet<number>
): ParagraphRange[] => {
  const paragraphs: ParagraphRange[] = []
  let blockStart = -1

  for (let i = 0; i < lines.length; i += 1) {
    const isBlank = !fencedSet.has(i) && (lines[i] ?? '').trim().length === 0
    if (isBlank) {
      if (blockStart !== -1) {
        paragraphs.push({
          startLine: blockStart + 1,
          endLine: i,
          text: lines.slice(blockStart, i).join('\n')
        })
        blockStart = -1
      }
    } else if (blockStart === -1) {
      blockStart = i
    }
  }

  if (blockStart !== -1) {
    paragraphs.push({
      startLine: blockStart + 1,
      endLine: lines.length,
      text: lines.slice(blockStart).join('\n')
    })
  }

  return paragraphs
}

const resolveSectionRange = (
  markdown: string,
  anchor: SectionAnchorSpec
):
  | {
    found: true
    sectionTitle: string | null
    startLine: number
    endLine: number
    text: string
    bodyOnly: string
    lines: string[]
    hasTrailingNewline: boolean
    lineEnding: '\r\n' | '\n'
  }
  | { found: false } => {
  const { lines, hasTrailingNewline, lineEnding } = splitLinesPreserveFinal(markdown)
  const fencedSet = computeFencedCodeLineSet(lines)

  if (anchor.headingText !== undefined) {
    const targetTitle = normalizeLf(anchor.headingText).trim().toLowerCase()
    const headings = extractMarkdownHeadings(lines, fencedSet)
    const matching = headings.filter((h) => {
      if (h.title.toLowerCase() !== targetTitle) return false
      if (anchor.headingLevel !== undefined && h.level !== anchor.headingLevel) return false
      return true
    })

    const occIdx = anchor.occurrenceIndex ?? 0
    const selected = matching[occIdx]
    if (!selected) return { found: false }

    let endLine = lines.length
    for (const h of headings) {
      if (h.line > selected.line && h.level <= selected.level) {
        endLine = h.line - 1
        break
      }
    }

    // Trim trailing blank lines from the slice boundary cleanly
    while (endLine > selected.line && (lines[endLine - 1] ?? '').trim() === '') {
      endLine -= 1
    }

    const sliceLines = lines.slice(selected.line - 1, endLine)
    const bodyLines = lines.slice(selected.line, endLine)
    return {
      found: true,
      sectionTitle: selected.title,
      startLine: selected.line,
      endLine,
      text: sliceLines.join('\n'),
      bodyOnly: bodyLines.join('\n'),
      lines,
      hasTrailingNewline,
      lineEnding
    }
  }

  if (anchor.paragraphIndex !== undefined && anchor.paragraphIndex >= 0) {
    const paragraphs = collectParagraphRanges(lines, fencedSet)
    const target = paragraphs[anchor.paragraphIndex]
    if (!target) return { found: false }
    return {
      found: true,
      sectionTitle: null,
      startLine: target.startLine,
      endLine: target.endLine,
      text: target.text,
      bodyOnly: target.text,
      lines,
      hasTrailingNewline,
      lineEnding
    }
  }

  return { found: false }
}

/**
 * BL-084: Extracts a single heading-bounded section or indexed paragraph slice.
 * Refuses encrypted content explicitly when encrypted/locked flags are detected.
 */
export const extractSectionSlice = (
  markdown: string,
  anchor: SectionAnchorSpec,
  guard?: DocumentMutationGuard
): ParagraphSliceResult => {
  const guardCheck = checkDocumentMutationGuard(markdown, {
    isEncrypted: guard?.isEncrypted,
    isLockedEncrypted: guard?.isLockedEncrypted
  })
  if (!guardCheck.ok) {
    return { ok: false, code: guardCheck.code, reason: guardCheck.reason }
  }

  const resolved = resolveSectionRange(markdown, anchor)
  if (!resolved.found) {
    return {
      ok: false,
      code: 'SECTION_NOT_FOUND',
      reason: 'Target heading or paragraph anchor could not be found in document.'
    }
  }

  return {
    ok: true,
    anchor,
    sectionTitle: resolved.sectionTitle,
    startLine: resolved.startLine,
    endLine: resolved.endLine,
    text: resolved.text,
    bodyOnly: resolved.bodyOnly
  }
}

/**
 * BL-084: Slices historical Local History snapshots (`BL-002`) by section/paragraph anchor
 * and computes per-version diff against the current section.
 */
export const computeSectionHistoryTimeline = (
  snapshots: readonly SectionHistorySnapshotInput[],
  currentMarkdown: string,
  anchor: SectionAnchorSpec,
  guard?: DocumentMutationGuard
): SectionHistoryVersionDiff[] => {
  const guardCheck = checkDocumentMutationGuard(currentMarkdown, {
    isEncrypted: guard?.isEncrypted,
    isLockedEncrypted: guard?.isLockedEncrypted
  })
  if (!guardCheck.ok) {
    return []
  }

  const currentSlice = resolveSectionRange(currentMarkdown, anchor)
  const currentText = currentSlice.found ? currentSlice.text : ''

  return snapshots.map((snapshot) => {
    if (checkDocumentMutationGuard(snapshot.content).ok === false) {
      return {
        snapshotId: snapshot.id,
        createdAt: snapshot.createdAt,
        ...(snapshot.label ? { label: snapshot.label } : {}),
        found: false,
        sectionText: '',
        addedLines: 0,
        removedLines: 0,
        hunks: []
      }
    }

    const histSlice = resolveSectionRange(snapshot.content, anchor)
    if (!histSlice.found) {
      return {
        snapshotId: snapshot.id,
        createdAt: snapshot.createdAt,
        ...(snapshot.label ? { label: snapshot.label } : {}),
        found: false,
        sectionText: '',
        addedLines: 0,
        removedLines: 0,
        hunks: []
      }
    }

    const diff = computeLineDiff(histSlice.text, currentText)
    return {
      snapshotId: snapshot.id,
      createdAt: snapshot.createdAt,
      ...(snapshot.label ? { label: snapshot.label } : {}),
      found: true,
      sectionText: histSlice.text,
      addedLines: diff.addedLines,
      removedLines: diff.removedLines,
      hunks: diff.hunks
    }
  })
}

/**
 * BL-084: Restores only the targeted heading/paragraph section from a snapshot,
 * leaving every other chapter untouched and honoring BL-075 encrypted + BL-058 readonly guards.
 */
export const restoreSectionFromSnapshot = (
  currentMarkdown: string,
  snapshotContent: string,
  anchor: SectionAnchorSpec,
  guard?: DocumentMutationGuard
): SectionRestoreTransactionResult => {
  const currentGuard = checkDocumentMutationGuard(currentMarkdown, guard)
  if (!currentGuard.ok) {
    return { ok: false, code: currentGuard.code, reason: currentGuard.reason }
  }

  const snapGuard = checkDocumentMutationGuard(snapshotContent, {
    isEncrypted: guard?.isEncrypted,
    isLockedEncrypted: guard?.isLockedEncrypted
  })
  if (!snapGuard.ok) {
    return { ok: false, code: snapGuard.code, reason: snapGuard.reason }
  }

  const currentRange = resolveSectionRange(currentMarkdown, anchor)
  if (!currentRange.found) {
    return {
      ok: false,
      code: 'SECTION_NOT_FOUND',
      reason: 'Target section does not exist in current document.'
    }
  }

  const snapshotRange = resolveSectionRange(snapshotContent, anchor)
  if (!snapshotRange.found) {
    return {
      ok: false,
      code: 'SECTION_NOT_FOUND',
      reason: 'Target section does not exist in selected history snapshot.'
    }
  }

  const nextLines = [...currentRange.lines]
  const deleteCount = currentRange.endLine - currentRange.startLine + 1
  const replacementLines = snapshotRange.text ? normalizeLf(snapshotRange.text).split('\n') : []
  nextLines.splice(currentRange.startLine - 1, deleteCount, ...replacementLines)

  return {
    ok: true,
    nextMarkdown: joinLinesWithEnding(
      nextLines,
      currentRange.lineEnding,
      currentRange.hasTrailingNewline
    ),
    replacedRange: {
      startLine: currentRange.startLine,
      endLine: currentRange.startLine + Math.max(0, replacementLines.length - 1)
    },
    undoable: true
  }
}
