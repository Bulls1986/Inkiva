import type { ReviewAnchorState, ReviewAnnotation } from '@shared/types/reviewAnnotation'
import type {
  AnnotatedVerificationItem,
  AnnotationVerificationReport,
  BatchResolveAnnotationsResult
} from '@shared/types/inlineReview'
import {
  computeFencedCodeLineSet,
  extractMarkdownHeadings,
  normalizeLf,
  splitLinesPreserveFinal
} from './markdownHelpers'

const normalizeWs = (text: string): string => text.replace(/\s+/g, ' ').trim()

const findAllExactQuoteRanges = (
  lines: readonly string[],
  quote: string
): Array<{ startLine: number; endLine: number; text: string }> => {
  const normalizedQuote = normalizeLf(quote)
  const quoteLines = normalizedQuote.split('\n')
  const count = quoteLines.length
  const results: Array<{ startLine: number; endLine: number; text: string }> = []

  if (count === 1) {
    const needle = quoteLines[0]!
    if (!needle) return results
    for (let i = 0; i < lines.length; i += 1) {
      if ((lines[i] ?? '').includes(needle)) {
        results.push({ startLine: i + 1, endLine: i + 1, text: lines[i] ?? '' })
      }
    }
    return results
  }

  for (let i = 0; i <= lines.length - count; i += 1) {
    let matches = true
    for (let j = 0; j < count; j += 1) {
      if ((lines[i + j] ?? '') !== quoteLines[j]) {
        matches = false
        break
      }
    }
    if (matches) {
      results.push({
        startLine: i + 1,
        endLine: i + count,
        text: lines.slice(i, i + count).join('\n')
      })
    }
  }
  return results
}

const scoreLocationContext = (
  lines: readonly string[],
  headings: readonly { line: number; title: string }[],
  startLine: number,
  endLine: number,
  annotation: ReviewAnnotation
): number => {
  let score = 0
  const { prefixContext, suffixContext, headingPath } = annotation.anchor
  if (prefixContext) {
    const tail = prefixContext.slice(-24)
    const beforeSlice = lines.slice(Math.max(0, startLine - 3), Math.max(0, startLine - 1)).join('\n')
    if (beforeSlice.includes(tail)) score += 3
  }
  if (suffixContext) {
    const head = suffixContext.slice(0, 24)
    const afterSlice = lines.slice(endLine, Math.min(lines.length, endLine + 2)).join('\n')
    if (afterSlice.includes(head)) score += 3
  }
  if (headingPath && headingPath.length > 0) {
    const expectedHeading = headingPath[headingPath.length - 1]
    let nearestTitle: string | null = null
    for (const h of headings) {
      if (h.line <= startLine) nearestTitle = h.title
      else break
    }
    if (nearestTitle === expectedHeading) score += 2
  }
  return score
}

const findFramedContextReplacement = (
  lines: readonly string[],
  headings: readonly { line: number; title: string }[],
  annotation: ReviewAnnotation
): { startLine: number; endLine: number; text: string } | null => {
  const { prefixContext, suffixContext, headingPath } = annotation.anchor
  const tail = prefixContext?.trim() ? prefixContext.trim().slice(-24) : ''
  const head = suffixContext?.trim() ? suffixContext.trim().slice(0, 24) : ''

  if (tail && head) {
    for (let p = 0; p < lines.length; p += 1) {
      if (!(lines[p] ?? '').includes(tail)) continue
      const maxEnd = Math.min(lines.length - 1, p + 12)
      for (let s = p + 1; s <= maxEnd; s += 1) {
        if ((lines[s] ?? '').includes(head)) {
          if (s > p + 1) {
            return {
              startLine: p + 2,
              endLine: s,
              text: lines.slice(p + 1, s).join('\n')
            }
          }
          // Replacement happened on same framing lines
          return {
            startLine: p + 1,
            endLine: s + 1,
            text: lines.slice(p, s + 1).join('\n')
          }
        }
      }
    }
  }

  // Fallback: single-sided framing prefix inside the expected heading section
  if (tail && headingPath && headingPath.length > 0) {
    const targetHeading = headingPath[headingPath.length - 1]
    const headingInfo = headings.find((h) => h.title === targetHeading)
    if (headingInfo) {
      const scanStart = Math.max(0, headingInfo.line - 1)
      const scanEnd = Math.min(lines.length - 1, scanStart + 40)
      for (let p = scanStart; p <= scanEnd; p += 1) {
        if ((lines[p] ?? '').includes(tail) && p + 1 < lines.length) {
          return {
            startLine: p + 2,
            endLine: p + 2,
            text: lines[p + 1] ?? ''
          }
        }
      }
    }
  }

  return null
}

/**
 * BL-083: Verifies open BL-038 AI review annotations after an external reload (`BL-029`):
 * - If the quoted text at the anchored location changed inside intact context -> `resolved-candidate`
 * - If the quoted text remains verbatim (even if line-shifted) -> `unresolved`
 * - If neither quote nor framing context can be found -> `orphaned`
 */
export const verifyAnnotationsAfterExternalReload = (
  annotations: readonly ReviewAnnotation[],
  _beforeMarkdown: string,
  afterMarkdown: string
): AnnotationVerificationReport => {
  const { lines: afterLines } = splitLinesPreserveFinal(afterMarkdown)
  const headings = extractMarkdownHeadings(afterLines, computeFencedCodeLineSet(afterLines))

  const items: AnnotatedVerificationItem[] = []
  const resolvedCandidateIds: string[] = []
  const unresolvedIds: string[] = []
  const orphanedIds: string[] = []

  for (const annotation of annotations) {
    const previousQuote = annotation.anchor.quote
    if (annotation.status === 'resolved') {
      continue
    }

    const candidates = findAllExactQuoteRanges(afterLines, previousQuote)
    if (candidates.length > 0) {
      let best = candidates[0]!
      let bestScore = -1
      for (const candidate of candidates) {
        const sc =
          scoreLocationContext(afterLines, headings, candidate.startLine, candidate.endLine, annotation) -
          Math.abs(candidate.startLine - annotation.anchor.startLine) * 0.01
        if (sc > bestScore) {
          bestScore = sc
          best = candidate
        }
      }
      const shifted = best.startLine !== annotation.anchor.startLine
      const anchorState: ReviewAnchorState = shifted ? 'reanchored' : 'exact'
      items.push({
        annotationId: annotation.id,
        status: 'unresolved',
        previousQuote,
        currentQuote: best.text,
        reanchoredStartLine: best.startLine,
        reanchoredEndLine: best.endLine,
        anchorState
      })
      unresolvedIds.push(annotation.id)
      continue
    }

    const framed = findFramedContextReplacement(afterLines, headings, annotation)
    if (framed && normalizeWs(framed.text) !== normalizeWs(previousQuote)) {
      items.push({
        annotationId: annotation.id,
        status: 'resolved-candidate',
        previousQuote,
        currentQuote: framed.text,
        reanchoredStartLine: framed.startLine,
        reanchoredEndLine: framed.endLine,
        anchorState: 'reanchored'
      })
      resolvedCandidateIds.push(annotation.id)
      continue
    }

    items.push({
      annotationId: annotation.id,
      status: 'orphaned',
      previousQuote,
      currentQuote: '',
      reanchoredStartLine: annotation.lastKnownStartLine,
      reanchoredEndLine: annotation.lastKnownEndLine,
      anchorState: 'orphaned'
    })
    orphanedIds.push(annotation.id)
  }

  return {
    items,
    resolvedCandidateIds,
    unresolvedIds,
    orphanedIds
  }
}

/**
 * BL-083: Pure batch resolution updating all specified `resolved-candidate` annotations to `resolved`.
 */
export const batchResolveAnnotatedCandidates = (
  annotations: readonly ReviewAnnotation[],
  targetIds: readonly string[],
  now = Date.now()
): BatchResolveAnnotationsResult => {
  const idSet = new Set(targetIds)
  let resolvedCount = 0
  let skippedCount = 0

  const nextAnnotations = annotations.map((ann) => {
    if (idSet.has(ann.id) && ann.status !== 'resolved') {
      resolvedCount += 1
      return {
        ...ann,
        status: 'resolved' as const,
        updatedAt: now
      }
    }
    skippedCount += 1
    return ann
  })

  return {
    nextAnnotations,
    resolvedCount,
    skippedCount
  }
}
