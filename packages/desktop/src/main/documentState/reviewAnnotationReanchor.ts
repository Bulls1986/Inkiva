import type { ReviewAnnotation } from '../../shared/types/reviewAnnotation'

const SLIDING_WINDOW_RADIUS = 80
const FULL_SCAN_MIN_QUOTE_LENGTH = 8
const MAX_FULL_SCAN_CANDIDATES = 20

const normalizeLineEndings = (text: string): string =>
  text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text

const normalizeWhitespace = (text: string): string => text.replace(/\s+/g, ' ').trim()

const buildLineStarts = (normalizedContent: string): number[] => {
  const lineStarts: number[] = [0]
  let idx = normalizedContent.indexOf('\n')
  while (idx !== -1) {
    lineStarts.push(idx + 1)
    idx = normalizedContent.indexOf('\n', idx + 1)
  }
  return lineStarts
}

const getLineEndOffset = (
  normalizedContent: string,
  lineStarts: readonly number[],
  lineNo: number
): number => (lineNo < lineStarts.length ? lineStarts[lineNo] - 1 : normalizedContent.length)

const findLineAtOffset = (lineStarts: readonly number[], charOffset: number): number => {
  let low = 0
  let high = lineStarts.length - 1
  let result = 0
  while (low <= high) {
    const mid = low + ((high - low) >> 1)
    if (lineStarts[mid] <= charOffset) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return result + 1
}

const sliceLines = (
  normalizedContent: string,
  lineStarts: readonly number[],
  startLine: number,
  endLine: number
): string => {
  if (startLine < 1 || endLine < startLine || endLine > lineStarts.length) return ''
  const start = lineStarts[startLine - 1]
  const end = getLineEndOffset(normalizedContent, lineStarts, endLine)
  return normalizedContent.slice(start, end)
}

const countLines = (text: string): number => {
  let count = 1
  let idx = text.indexOf('\n')
  while (idx !== -1) {
    count += 1
    idx = text.indexOf('\n', idx + 1)
  }
  return count
}

const findNearestHeadingText = (
  normalizedContent: string,
  lineStarts: readonly number[],
  startLine: number
): string => {
  const floor = Math.max(0, startLine - 200)
  for (let i = startLine - 2; i >= floor; i -= 1) {
    const start = lineStarts[i]
    if (normalizedContent.charCodeAt(start) !== 35) continue
    const end = getLineEndOffset(normalizedContent, lineStarts, i + 1)
    const line = normalizedContent.slice(start, end)
    const match = line.match(/^#{1,6}\s+(.+?)\s*$/)
    if (match) return match[1]
  }
  return ''
}

const scoreCandidate = (
  normalizedContent: string,
  lineStarts: readonly number[],
  startLine: number,
  endLine: number,
  annotation: ReviewAnnotation
): number => {
  let score = 0
  const { prefixContext, suffixContext, headingPath } = annotation.anchor

  if (prefixContext && prefixContext.length > 0) {
    const prevSlice =
      startLine > 1
        ? sliceLines(normalizedContent, lineStarts, Math.max(1, startLine - 2), startLine - 1)
        : ''
    const startLineText = sliceLines(normalizedContent, lineStarts, startLine, startLine)
    const tail = prefixContext.slice(-24)
    if (prevSlice.includes(tail) || startLineText.includes(tail)) {
      score += 10
    }
  }

  if (suffixContext && suffixContext.length > 0) {
    const nextSlice =
      endLine < lineStarts.length
        ? sliceLines(
          normalizedContent,
          lineStarts,
          endLine + 1,
          Math.min(lineStarts.length, endLine + 2)
        )
        : ''
    const endLineText = sliceLines(normalizedContent, lineStarts, endLine, endLine)
    const head = suffixContext.slice(0, 24)
    if (nextSlice.includes(head) || endLineText.includes(head)) {
      score += 10
    }
  }

  if (headingPath && headingPath.length > 0) {
    const targetHeading = headingPath[headingPath.length - 1]
    if (
      targetHeading &&
      findNearestHeadingText(normalizedContent, lineStarts, startLine) === targetHeading
    ) {
      score += 6
    }
  }

  score -= Math.abs(startLine - annotation.anchor.startLine) * 0.001
  return score
}

const pickBestCandidate = (
  normalizedContent: string,
  lineStarts: readonly number[],
  candidates: ReadonlyArray<{ startLine: number; endLine: number }>,
  annotation: ReviewAnnotation
): { startLine: number; endLine: number } | null => {
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0]

  let best = candidates[0]
  let bestScore = scoreCandidate(
    normalizedContent,
    lineStarts,
    best.startLine,
    best.endLine,
    annotation
  )
  for (let i = 1; i < candidates.length; i += 1) {
    const current = candidates[i]
    const currentScore = scoreCandidate(
      normalizedContent,
      lineStarts,
      current.startLine,
      current.endLine,
      annotation
    )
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
  lineStarts: readonly number[]
): ReviewAnnotation => {
  const quote = normalizeLineEndings(annotation.anchor.quote)
  if (!quote) {
    return { ...annotation, anchorState: 'orphaned' }
  }

  const quoteLineCount = quote.includes('\n') ? countLines(quote) : 1
  const origStart = annotation.anchor.startLine
  const origEnd = annotation.anchor.endLine
  const totalLines = lineStarts.length

  // L1: Exact match at the original line range.
  if (origStart >= 1 && origEnd >= origStart && origEnd <= totalLines) {
    const originalSlice = sliceLines(normalizedContent, lineStarts, origStart, origEnd)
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
  const winEnd = Math.min(totalLines - quoteLineCount + 1, origStart + SLIDING_WINDOW_RADIUS)
  if (winStart <= winEnd) {
    const windowExactCandidates: Array<{ startLine: number; endLine: number }> = []
    const winStartOffset = lineStarts[winStart - 1]
    const winEndOffset = getLineEndOffset(
      normalizedContent,
      lineStarts,
      winEnd + quoteLineCount - 1
    )
    const windowText = normalizedContent.slice(winStartOffset, winEndOffset)
    let searchFrom = 0
    const maxRelStart = windowText.length - quote.length
    while (searchFrom <= maxRelStart) {
      const relIdx = windowText.indexOf(quote, searchFrom)
      if (relIdx === -1) break
      const idx = winStartOffset + relIdx
      const matchedStart = findLineAtOffset(lineStarts, idx)
      if (quoteLineCount === 1) {
        windowExactCandidates.push({
          startLine: matchedStart,
          endLine: matchedStart
        })
      } else {
        const matchedEnd = matchedStart + quoteLineCount - 1
        if (
          idx === lineStarts[matchedStart - 1] &&
          idx + quote.length === getLineEndOffset(normalizedContent, lineStarts, matchedEnd)
        ) {
          windowExactCandidates.push({
            startLine: matchedStart,
            endLine: matchedEnd
          })
        }
      }
      searchFrom =
        matchedStart < totalLines
          ? lineStarts[matchedStart] - winStartOffset
          : windowText.length + 1
    }
    const bestWindowExact = pickBestCandidate(
      normalizedContent,
      lineStarts,
      windowExactCandidates,
      annotation
    )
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
  }

  // L3: Full-document exact fallback (only for quotes >= 8 trimmed chars, no RegExp).
  if (quote.trim().length >= FULL_SCAN_MIN_QUOTE_LENGTH) {
    const fullCandidates: Array<{ startLine: number; endLine: number }> = []
    let searchFrom = 0
    while (fullCandidates.length < MAX_FULL_SCAN_CANDIDATES) {
      const idx = normalizedContent.indexOf(quote, searchFrom)
      if (idx === -1) break
      const matchedStart = findLineAtOffset(lineStarts, idx)
      const matchedEnd = matchedStart + quoteLineCount - 1
      fullCandidates.push({ startLine: matchedStart, endLine: matchedEnd })
      searchFrom = idx + Math.max(1, quote.length)
    }
    const bestFull = pickBestCandidate(normalizedContent, lineStarts, fullCandidates, annotation)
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
  if (normalizedQuote.length > 0 && winStart <= winEnd) {
    const fuzzyCandidates: Array<{ startLine: number; endLine: number }> = []
    for (let lineNo = winStart; lineNo <= winEnd; lineNo += 1) {
      const candidateEnd = lineNo + quoteLineCount - 1
      const candidateNormalized = normalizeWhitespace(
        sliceLines(normalizedContent, lineStarts, lineNo, candidateEnd)
      )
      if (
        candidateNormalized === normalizedQuote ||
        (quoteLineCount === 1 &&
          normalizedQuote.length >= FULL_SCAN_MIN_QUOTE_LENGTH &&
          candidateNormalized.includes(normalizedQuote))
      ) {
        fuzzyCandidates.push({ startLine: lineNo, endLine: candidateEnd })
      }
    }
    const bestFuzzy = pickBestCandidate(normalizedContent, lineStarts, fuzzyCandidates, annotation)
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
  const lineStarts = buildLineStarts(normalizedContent)
  return annotations.map((annotation) =>
    reanchorSingle(annotation, normalizedContent, lineStarts)
  )
}
