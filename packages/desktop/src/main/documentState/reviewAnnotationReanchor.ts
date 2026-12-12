import type { ReviewAnnotation } from '../../shared/types/reviewAnnotation'

const SLIDING_WINDOW_RADIUS = 80
const FULL_SCAN_MIN_QUOTE_LENGTH = 8
const MAX_FULL_SCAN_CANDIDATES = 20

const normalizeLineEndings = (text: string): string =>
  text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text

const normalizeWhitespace = (text: string): string => text.replace(/\s+/g, ' ').trim()

const buildLineIndex = (normalizedContent: string): {
  lines: string[]
  lineOffsets: number[]
} => {
  const lines = normalizedContent.split('\n')
  const lineOffsets = new Array<number>(lines.length)
  let offset = 0
  for (let i = 0; i < lines.length; i += 1) {
    lineOffsets[i] = offset
    offset += lines[i].length + 1
  }
  return { lines, lineOffsets }
}

const findLineAtOffset = (lineOffsets: readonly number[], charOffset: number): number => {
  let low = 0
  let high = lineOffsets.length - 1
  let result = 0
  while (low <= high) {
    const mid = low + Math.floor((high - low) / 2)
    if (lineOffsets[mid] <= charOffset) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return result + 1
}

const sliceLines = (lines: readonly string[], startLine: number, endLine: number): string => {
  if (startLine === endLine) return lines[startLine - 1] ?? ''
  return lines.slice(startLine - 1, endLine).join('\n')
}

const matchesExactAtLine = (
  lines: readonly string[],
  startLine: number,
  quoteLines: readonly string[],
  quote: string
): boolean => {
  if (quoteLines.length === 1) {
    const line = lines[startLine - 1]
    return line !== undefined && (line === quote || line.includes(quote))
  }
  if (startLine - 1 + quoteLines.length > lines.length) return false
  for (let i = 0; i < quoteLines.length; i += 1) {
    if (lines[startLine - 1 + i] !== quoteLines[i]) return false
  }
  return true
}

const findNearestHeadingText = (lines: readonly string[], startLine: number): string => {
  const floor = Math.max(0, startLine - 200)
  for (let i = startLine - 2; i >= floor; i -= 1) {
    const line = lines[i]
    if (!line || line[0] !== '#') continue
    const match = line.match(/^#{1,6}\s+(.+?)\s*$/)
    if (match) return match[1]
  }
  return ''
}

const scoreCandidate = (
  lines: readonly string[],
  startLine: number,
  endLine: number,
  annotation: ReviewAnnotation
): number => {
  let score = 0
  const { prefixContext, suffixContext, headingPath } = annotation.anchor

  if (prefixContext && prefixContext.length > 0) {
    const prevSlice = lines
      .slice(Math.max(0, startLine - 3), startLine - 1)
      .join('\n')
    const tail = prefixContext.slice(-24)
    if (prevSlice.includes(tail) || (lines[startLine - 1] ?? '').includes(tail)) {
      score += 10
    }
  }

  if (suffixContext && suffixContext.length > 0) {
    const nextSlice = lines
      .slice(endLine, Math.min(lines.length, endLine + 2))
      .join('\n')
    const head = suffixContext.slice(0, 24)
    if (nextSlice.includes(head) || (lines[endLine - 1] ?? '').includes(head)) {
      score += 10
    }
  }

  if (headingPath && headingPath.length > 0) {
    const targetHeading = headingPath[headingPath.length - 1]
    if (targetHeading && findNearestHeadingText(lines, startLine) === targetHeading) {
      score += 6
    }
  }

  score -= Math.abs(startLine - annotation.anchor.startLine) * 0.001
  return score
}

const pickBestCandidate = (
  lines: readonly string[],
  candidates: ReadonlyArray<{ startLine: number; endLine: number }>,
  annotation: ReviewAnnotation
): { startLine: number; endLine: number } | null => {
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0]

  let best = candidates[0]
  let bestScore = scoreCandidate(lines, best.startLine, best.endLine, annotation)
  for (let i = 1; i < candidates.length; i += 1) {
    const current = candidates[i]
    const currentScore = scoreCandidate(lines, current.startLine, current.endLine, annotation)
    if (currentScore > bestScore) {
      bestScore = currentScore
      best = current
    }
  }
  return best
}

const reanchorSingle = (
  annotation: ReviewAnnotation,
  normalizedContent: string,
  lines: readonly string[],
  lineOffsets: readonly number[]
): ReviewAnnotation => {
  const quote = normalizeLineEndings(annotation.anchor.quote)
  if (!quote) {
    return { ...annotation, anchorState: 'orphaned' }
  }

  const quoteLines = quote.split('\n')
  const quoteLineCount = quoteLines.length
  const origStart = annotation.anchor.startLine
  const origEnd = annotation.anchor.endLine

  // L1: Exact match at the original line range.
  if (origStart >= 1 && origEnd >= origStart && origEnd <= lines.length) {
    const originalSlice = sliceLines(lines, origStart, origEnd)
    if (originalSlice === quote || (quoteLineCount === 1 && originalSlice.includes(quote))) {
      return {
        ...annotation,
        anchorState: 'exact',
        lastKnownStartLine: origStart,
        lastKnownEndLine: origEnd
      }
    }
  }

  // L2: Exact match within +/-80 line sliding window, ranked by context & heading.
  const winStart = Math.max(1, origStart - SLIDING_WINDOW_RADIUS)
  const winEnd = Math.min(lines.length - quoteLineCount + 1, origStart + SLIDING_WINDOW_RADIUS)
  const windowExactCandidates: Array<{ startLine: number; endLine: number }> = []
  for (let lineNo = winStart; lineNo <= winEnd; lineNo += 1) {
    if (matchesExactAtLine(lines, lineNo, quoteLines, quote)) {
      windowExactCandidates.push({
        startLine: lineNo,
        endLine: lineNo + quoteLineCount - 1
      })
    }
  }
  const bestWindowExact = pickBestCandidate(lines, windowExactCandidates, annotation)
  if (bestWindowExact) {
    return {
      ...annotation,
      anchorState: 'reanchored',
      anchor: {
        ...annotation.anchor,
        startLine: bestWindowExact.startLine,
        endLine: bestWindowExact.endLine
      },
      lastKnownStartLine: bestWindowExact.startLine,
      lastKnownEndLine: bestWindowExact.endLine
    }
  }

  // L3: Full-document exact fallback (only for quotes >= 8 trimmed chars, no RegExp).
  if (quote.trim().length >= FULL_SCAN_MIN_QUOTE_LENGTH) {
    const fullCandidates: Array<{ startLine: number; endLine: number }> = []
    let searchFrom = 0
    while (fullCandidates.length < MAX_FULL_SCAN_CANDIDATES) {
      const idx = normalizedContent.indexOf(quote, searchFrom)
      if (idx === -1) break
      const matchedStart = findLineAtOffset(lineOffsets, idx)
      const matchedEnd = matchedStart + quoteLineCount - 1
      fullCandidates.push({ startLine: matchedStart, endLine: matchedEnd })
      searchFrom = idx + Math.max(1, quote.length)
    }
    const bestFull = pickBestCandidate(lines, fullCandidates, annotation)
    if (bestFull) {
      return {
        ...annotation,
        anchorState: 'reanchored',
        anchor: {
          ...annotation.anchor,
          startLine: bestFull.startLine,
          endLine: bestFull.endLine
        },
        lastKnownStartLine: bestFull.startLine,
        lastKnownEndLine: bestFull.endLine
      }
    }
  }

  // L4: Whitespace-normalized match within +/-80 line sliding window.
  const normalizedQuote = normalizeWhitespace(quote)
  if (normalizedQuote.length > 0) {
    const fuzzyCandidates: Array<{ startLine: number; endLine: number }> = []
    for (let lineNo = winStart; lineNo <= winEnd; lineNo += 1) {
      const candidateEnd = lineNo + quoteLineCount - 1
      const candidateNormalized = normalizeWhitespace(sliceLines(lines, lineNo, candidateEnd))
      if (
        candidateNormalized === normalizedQuote ||
        (quoteLineCount === 1 &&
          normalizedQuote.length >= FULL_SCAN_MIN_QUOTE_LENGTH &&
          candidateNormalized.includes(normalizedQuote))
      ) {
        fuzzyCandidates.push({ startLine: lineNo, endLine: candidateEnd })
      }
    }
    const bestFuzzy = pickBestCandidate(lines, fuzzyCandidates, annotation)
    if (bestFuzzy) {
      return {
        ...annotation,
        anchorState: 'fuzzy-reanchored',
        anchor: {
          ...annotation.anchor,
          startLine: bestFuzzy.startLine,
          endLine: bestFuzzy.endLine
        },
        lastKnownStartLine: bestFuzzy.startLine,
        lastKnownEndLine: bestFuzzy.endLine
      }
    }
  }

  // L5: Orphaned fallback — preserve annotation and lastKnown* lines without silent loss.
  return {
    ...annotation,
    anchorState: 'orphaned',
    lastKnownStartLine: annotation.lastKnownStartLine || origStart,
    lastKnownEndLine: annotation.lastKnownEndLine || origEnd
  }
}

export const reanchorReviewAnnotations = (
  annotations: readonly ReviewAnnotation[],
  content: string
): ReviewAnnotation[] => {
  if (annotations.length === 0) return []
  const normalizedContent = normalizeLineEndings(content)
  const { lines, lineOffsets } = buildLineIndex(normalizedContent)
  return annotations.map((annotation) =>
    reanchorSingle(annotation, normalizedContent, lines, lineOffsets)
  )
}
