import {
  LANGUAGETOOL_MAX_REPLACEMENTS,
  type LanguagetoolDiagnostic,
  type LanguagetoolRawMatch
} from '@shared/types/languagetool'

export interface PreparedLanguageToolDocument {
  originalMarkdown: string
  plainText: string
  plainToOrig: number[]
  lineStarts: number[]
}

export interface ParagraphSegment {
  id: string
  plainText: string
  hash: string
  startOffset: number
  endOffset: number
  plainToOrig: number[]
}

interface TextSpan {
  start: number
  end: number
}

function computeLineStarts(text: string): number[] {
  const starts = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      starts.push(i + 1)
    }
  }
  return starts
}

function offsetToLineColumn(
  lineStarts: readonly number[],
  offset: number
): { line: number; column: number } {
  let low = 0
  let high = lineStarts.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if ((lineStarts[mid] ?? 0) <= offset) {
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  const lineIdx = Math.max(0, high)
  const lineStart = lineStarts[lineIdx] ?? 0
  return {
    line: lineIdx + 1,
    column: offset - lineStart + 1
  }
}

function fnv1aHash(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16)
}

function findExcludedBlockSpans(markdown: string): TextSpan[] {
  const spans: TextSpan[] = []
  let pos = 0

  // Strip leading YAML frontmatter only when starting at offset 0.
  const fmMatch = markdown.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)
  if (fmMatch) {
    spans.push({ start: 0, end: fmMatch[0].length })
    pos = fmMatch[0].length
  }

  const len = markdown.length
  let inFence: { char: string; count: number; start: number } | null = null
  let inBlockMathStart: number | null = null

  while (pos < len) {
    const nlIdx = markdown.indexOf('\n', pos)
    const lineEnd = nlIdx === -1 ? len : nlIdx + 1
    const rawLine = markdown.slice(pos, nlIdx === -1 ? len : nlIdx)
    const trimmed = rawLine.replace(/\r$/, '').trimStart()

    if (inFence) {
      const closeRe = new RegExp(`^${inFence.char}{${inFence.count},}[ \\t]*$`)
      if (closeRe.test(trimmed)) {
        spans.push({ start: inFence.start, end: lineEnd })
        inFence = null
      }
      pos = lineEnd
      continue
    }

    if (inBlockMathStart !== null) {
      if (trimmed.startsWith('$$')) {
        spans.push({ start: inBlockMathStart, end: lineEnd })
        inBlockMathStart = null
      }
      pos = lineEnd
      continue
    }

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      inFence = { char: marker[0]!, count: marker.length, start: pos }
      pos = lineEnd
      continue
    }

    if (trimmed.startsWith('$$')) {
      const rest = trimmed.slice(2)
      const secondIdx = rest.indexOf('$$')
      if (secondIdx !== -1 && rest.slice(secondIdx + 2).trim() === '') {
        spans.push({ start: pos, end: lineEnd })
      } else {
        inBlockMathStart = pos
      }
      pos = lineEnd
      continue
    }

    pos = lineEnd
  }

  if (inFence) {
    spans.push({ start: inFence.start, end: len })
  }
  if (inBlockMathStart !== null) {
    spans.push({ start: inBlockMathStart, end: len })
  }

  return spans
}

function findInlineCodeEnd(text: string, openIdx: number, lineEnd: number): number | null {
  let tickCount = 0
  while (openIdx + tickCount < lineEnd && text[openIdx + tickCount] === '`') {
    tickCount += 1
  }
  if (tickCount === 0) return null
  let i = openIdx + tickCount
  while (i < lineEnd) {
    if (text[i] === '`') {
      let run = 0
      while (i + run < lineEnd && text[i + run] === '`') {
        run += 1
      }
      if (run === tickCount) {
        return i + run
      }
      i += run
      continue
    }
    i += 1
  }
  return null
}

function findInlineMathEnd(text: string, openIdx: number, lineEnd: number): number | null {
  if (text[openIdx] !== '$' || text[openIdx + 1] === '$') return null
  if (openIdx > 0 && text[openIdx - 1] === '\\') return null
  const nextChar = text[openIdx + 1]
  if (!nextChar || nextChar === ' ' || nextChar === '\t') return null

  for (let i = openIdx + 1; i < lineEnd; i += 1) {
    if (text[i] === '\\') {
      i += 1
      continue
    }
    if (text[i] === '$') {
      const prevChar = text[i - 1]
      if (prevChar && prevChar !== ' ' && prevChar !== '\t' && text[i + 1] !== '$') {
        return i + 1
      }
      return null
    }
  }
  return null
}

function pushPlaceholder(chars: string[], map: number[], token = 'it'): void {
  for (let i = 0; i < token.length; i += 1) {
    chars.push(token[i]!)
    map.push(-1)
  }
}

function appendLineToPlain(
  markdown: string,
  lineStart: number,
  lineContentEnd: number,
  chars: string[],
  map: number[]
): void {
  let i = lineStart
  const slice = markdown.slice(lineStart, lineContentEnd)

  // Skip block-level markdown prefix markers (headings, blockquotes, lists) cleanly.
  const prefixMatch = slice.match(
    /^(?:#{1,6}[ \t]+|(?:>[ \t]?)+|[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/
  )
  if (prefixMatch) {
    i += prefixMatch[0].length
  }

  while (i < lineContentEnd) {
    const ch = markdown[i]!

    // Escaped character: keep escaped literal
    if (ch === '\\' && i + 1 < lineContentEnd) {
      chars.push(markdown[i + 1]!)
      map.push(i + 1)
      i += 2
      continue
    }

    // Inline code span `...`
    if (ch === '`') {
      const end = findInlineCodeEnd(markdown, i, lineContentEnd)
      if (end !== null) {
        pushPlaceholder(chars, map)
        i = end
        continue
      }
    }

    // Inline math $...$
    if (ch === '$') {
      const end = findInlineMathEnd(markdown, i, lineContentEnd)
      if (end !== null) {
        pushPlaceholder(chars, map)
        i = end
        continue
      }
    }

    // Inline image ![alt](url) -> replace with neutral placeholder to skip asset paths
    if (ch === '!' && markdown[i + 1] === '[') {
      const closeBracket = markdown.indexOf(']', i + 2)
      if (closeBracket !== -1 && closeBracket < lineContentEnd && markdown[closeBracket + 1] === '(') {
        const closeParen = markdown.indexOf(')', closeBracket + 2)
        if (closeParen !== -1 && closeParen < lineContentEnd) {
          pushPlaceholder(chars, map)
          i = closeParen + 1
          continue
        }
      }
    }

    // Inline link [text](url) -> keep link label text, strip URL
    if (ch === '[') {
      const closeBracket = markdown.indexOf(']', i + 1)
      if (closeBracket !== -1 && closeBracket < lineContentEnd && markdown[closeBracket + 1] === '(') {
        const closeParen = markdown.indexOf(')', closeBracket + 2)
        if (closeParen !== -1 && closeParen < lineContentEnd) {
          for (let k = i + 1; k < closeBracket; k += 1) {
            chars.push(markdown[k]!)
            map.push(k)
          }
          i = closeParen + 1
          continue
        }
      }
    }

    // Emphasis / strikethrough delimiters (** / __ / ~~ / * / _)
    if ((ch === '*' || ch === '_' || ch === '~') && markdown[i + 1] === ch) {
      i += 2
      continue
    }
    if (ch === '*' || (ch === '_' && (i === lineStart || markdown[i - 1] === ' ' || markdown[i + 1] === ' '))) {
      i += 1
      continue
    }

    chars.push(ch)
    map.push(i)
    i += 1
  }
}

export function prepareLanguageToolDocument(markdown: string): PreparedLanguageToolDocument {
  const lineStarts = computeLineStarts(markdown)
  const excluded = findExcludedBlockSpans(markdown)
  const chars: string[] = []
  const map: number[] = []

  let spanIdx = 0
  let pos = 0
  const len = markdown.length

  const ensureSeparator = (): void => {
    if (chars.length === 0) return
    const last = chars[chars.length - 1]
    const prev = chars[chars.length - 2]
    if (last === '\n' && prev === '\n') return
    if (last !== '\n') {
      chars.push('\n')
      map.push(-1)
    }
    chars.push('\n')
    map.push(-1)
  }

  while (pos < len) {
    const activeSpan = excluded[spanIdx]
    if (activeSpan && pos >= activeSpan.start && pos < activeSpan.end) {
      pos = activeSpan.end
      spanIdx += 1
      ensureSeparator()
      continue
    }
    if (activeSpan && pos >= activeSpan.end) {
      spanIdx += 1
      continue
    }

    const nlIdx = markdown.indexOf('\n', pos)
    const contentEnd = nlIdx === -1 ? len : (markdown[nlIdx - 1] === '\r' ? nlIdx - 1 : nlIdx)
    const nextPos = nlIdx === -1 ? len : nlIdx + 1

    appendLineToPlain(markdown, pos, contentEnd, chars, map)
    if (nlIdx !== -1) {
      chars.push('\n')
      map.push(nlIdx)
    }
    pos = nextPos
  }

  return {
    originalMarkdown: markdown,
    plainText: chars.join(''),
    plainToOrig: map,
    lineStarts
  }
}

export function extractParagraphSegments(markdown: string): ParagraphSegment[] {
  const prepared = prepareLanguageToolDocument(markdown)
  const { plainText, plainToOrig } = prepared
  const segments: ParagraphSegment[] = []

  let segStart = -1
  let segIndex = 0
  const flush = (segEnd: number): void => {
    if (segStart === -1 || segEnd <= segStart) return
    const rawSlice = plainText.slice(segStart, segEnd).trim()
    if (!rawSlice) {
      segStart = -1
      return
    }
    const leadingTrim = plainText.slice(segStart, segEnd).search(/\S/)
    const actualStart = segStart + Math.max(0, leadingTrim)
    const actualEnd = actualStart + rawSlice.length
    const segMap = plainToOrig.slice(actualStart, actualEnd)
    const origOffsets = segMap.filter((idx) => idx >= 0)
    const startOffset = origOffsets.length > 0 ? origOffsets[0]! : 0
    const endOffset = origOffsets.length > 0 ? origOffsets[origOffsets.length - 1]! + 1 : startOffset
    segments.push({
      id: `seg-${segIndex}`,
      plainText: rawSlice,
      hash: fnv1aHash(rawSlice),
      startOffset,
      endOffset,
      plainToOrig: segMap
    })
    segIndex += 1
    segStart = -1
  }

  const lines = plainText.split('\n')
  let cursor = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (line.trim().length === 0) {
      flush(cursor)
    } else if (segStart === -1) {
      segStart = cursor
    }
    cursor += line.length + (i < lines.length - 1 ? 1 : 0)
  }
  flush(plainText.length)

  return segments
}

export function mapMatchesToDiagnostics(
  prepared: PreparedLanguageToolDocument,
  matches: readonly LanguagetoolRawMatch[],
  ignoredRules: ReadonlySet<string> = new Set()
): LanguagetoolDiagnostic[] {
  const diagnostics: LanguagetoolDiagnostic[] = []
  const { originalMarkdown, plainToOrig, lineStarts } = prepared

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]!
    const ruleId = match.rule?.id || `RULE_${i}`
    if (ignoredRules.has(ruleId)) continue
    if (match.offset < 0 || match.length <= 0 || match.offset + match.length > plainToOrig.length) {
      continue
    }

    // Reject matches touching stripped code/math/image placeholder characters (-1).
    let touchesMasked = false
    let minOrig = Number.POSITIVE_INFINITY
    let maxOrig = -1
    for (let p = match.offset; p < match.offset + match.length; p += 1) {
      const origIdx = plainToOrig[p] ?? -1
      if (origIdx < 0) {
        touchesMasked = true
        break
      }
      if (origIdx < minOrig) minOrig = origIdx
      if (origIdx > maxOrig) maxOrig = origIdx
    }
    if (touchesMasked || !Number.isFinite(minOrig) || maxOrig < minOrig) {
      continue
    }

    const startOffset = minOrig
    const endOffset = maxOrig + 1
    const startPos = offsetToLineColumn(lineStarts, startOffset)
    const endPos = offsetToLineColumn(lineStarts, Math.max(startOffset, endOffset - 1))
    const issueType = match.rule?.issueType || 'grammar'
    const severity: 'error' | 'warning' =
      issueType === 'grammar' || issueType === 'typographical' ? 'error' : 'warning'

    diagnostics.push({
      id: `lt-${ruleId}-${startOffset}-${endOffset}`,
      ruleId,
      categoryId: match.rule?.category?.id || 'GENERAL',
      categoryName: match.rule?.category?.name || 'Grammar & Style',
      issueType,
      severity,
      message: match.message,
      shortMessage: match.shortMessage,
      replacements: (match.replacements ?? [])
        .map((r) => r.value)
        .filter((v): v is string => typeof v === 'string')
        .slice(0, LANGUAGETOOL_MAX_REPLACEMENTS),
      startOffset,
      endOffset,
      startLine: startPos.line,
      endLine: endPos.line,
      startColumn: startPos.column,
      endColumn: endPos.column + 1,
      matchedText: originalMarkdown.slice(startOffset, endOffset)
    })
  }

  return diagnostics
}

export function applyDiagnosticReplacement(
  markdown: string,
  diagnostic: Pick<LanguagetoolDiagnostic, 'startOffset' | 'endOffset' | 'matchedText'>,
  replacement: string
): string | null {
  const { startOffset, endOffset, matchedText } = diagnostic
  if (
    !Number.isInteger(startOffset) ||
    !Number.isInteger(endOffset) ||
    startOffset < 0 ||
    endOffset > markdown.length ||
    endOffset < startOffset
  ) {
    return null
  }
  if (markdown.slice(startOffset, endOffset) !== matchedText) {
    return null
  }
  return markdown.slice(0, startOffset) + replacement + markdown.slice(endOffset)
}
