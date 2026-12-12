export type AiPasteRuleId =
  | 'normalize-invisible-whitespace'
  | 'convert-latex-delimiters'
  | 'repair-broken-table'
  | 'strip-ai-citations'

export interface AiPasteCleanerOptions {
  enabledRules?: Partial<Record<AiPasteRuleId, boolean>>
}

export interface AiPasteCleanResult {
  transformed: string
  changed: boolean
  appliedRules: AiPasteRuleId[]
}

interface TextSegment {
  fenced: boolean
  text: string
}

function isRuleEnabled(options: AiPasteCleanerOptions | undefined, rule: AiPasteRuleId): boolean {
  return options?.enabledRules?.[rule] !== false
}

function splitLinesPreservingOrder(text: string): string[] {
  return text.split('\n')
}

function countLeadingSpaces(line: string): number {
  let i = 0
  while (i < line.length && line[i] === ' ') {
    i++
  }
  return i
}

function parseFenceOpen(line: string): { char: '`' | '~'; length: number } | null {
  const clean = line.endsWith('\r') ? line.slice(0, -1) : line
  const indent = countLeadingSpaces(clean)
  if (indent > 3) return null

  const first = clean[indent]
  if (first !== '`' && first !== '~') return null

  let len = 0
  while (indent + len < clean.length && clean[indent + len] === first) {
    len++
  }
  if (len < 3) return null

  if (first === '`') {
    for (let i = indent + len; i < clean.length; i++) {
      if (clean[i] === '`') return null
    }
  }

  return { char: first, length: len }
}

function isFenceClose(line: string, fenceChar: '`' | '~', openLength: number): boolean {
  const clean = line.endsWith('\r') ? line.slice(0, -1) : line
  const indent = countLeadingSpaces(clean)
  if (indent > 3) return false

  let len = 0
  while (indent + len < clean.length && clean[indent + len] === fenceChar) {
    len++
  }
  if (len < openLength) return false

  for (let i = indent + len; i < clean.length; i++) {
    if (clean[i] !== ' ' && clean[i] !== '\t') return false
  }
  return true
}

function segmentByFencedCode(rawText: string): TextSegment[] {
  const lines = splitLinesPreservingOrder(rawText)
  const segments: TextSegment[] = []
  let activeFence: { char: '`' | '~'; length: number } | null = null
  let currentFenced = false
  let buffer: string[] = []

  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ fenced: currentFenced, text: buffer.join('\n') })
      buffer = []
    }
  }

  for (const line of lines) {
    if (activeFence === null) {
      const open = parseFenceOpen(line)
      if (open !== null) {
        flush()
        currentFenced = true
        activeFence = open
        buffer.push(line)
      } else {
        if (currentFenced) {
          flush()
          currentFenced = false
        }
        buffer.push(line)
      }
    } else {
      buffer.push(line)
      if (isFenceClose(line, activeFence.char, activeFence.length)) {
        flush()
        activeFence = null
        currentFenced = false
      }
    }
  }

  flush()
  return segments
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0
  let i = index - 1
  while (i >= 0 && text[i] === '\\') {
    backslashes++
    i--
  }
  return (backslashes & 1) === 1
}

function findInlineCodeSpanEnd(text: string, start: number): number {
  let tickCount = 0
  while (start + tickCount < text.length && text[start + tickCount] === '`') {
    tickCount++
  }
  const lineEndIdx = text.indexOf('\n', start + tickCount)
  const limit = lineEndIdx === -1 ? text.length : lineEndIdx

  let i = start + tickCount
  while (i < limit) {
    if (text[i] === '`') {
      let run = 0
      while (i + run < limit && text[i + run] === '`') {
        run++
      }
      if (run === tickCount) {
        return i + run
      }
      i += run
    } else {
      i++
    }
  }
  return -1
}

function findMathSpanEnd(text: string, start: number): number {
  if (isEscaped(text, start)) return -1

  if (text[start + 1] === '$') {
    let i = start + 2
    while (i + 1 < text.length) {
      if (text[i] === '$' && text[i + 1] === '$' && !isEscaped(text, i)) {
        return i + 2
      }
      i++
    }
    return -1
  }

  const nextChar = text[start + 1]
  if (nextChar === undefined || nextChar === ' ' || nextChar === '\t' || nextChar === '\n' || nextChar === '\r') {
    return -1
  }

  const lineEndIdx = text.indexOf('\n', start + 1)
  const limit = lineEndIdx === -1 ? text.length : lineEndIdx

  for (let i = start + 1; i < limit; i++) {
    if (text[i] === '$' && text[i + 1] !== '$' && !isEscaped(text, i)) {
      const prev = text[i - 1]
      const after = text[i + 1]
      if (prev === ' ' || prev === '\t') continue
      if (after !== undefined && after >= '0' && after <= '9') continue
      return i + 1
    }
  }
  return -1
}

function mapPlainTextOutsideProtected(
  text: string,
  protectMath: boolean,
  transformPlain: (plain: string) => string
): string {
  const parts: string[] = []
  let plainStart = 0
  let i = 0

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      parts.push(transformPlain(text.slice(plainStart, end)))
    }
  }

  while (i < text.length) {
    const ch = text[i]
    if (ch === '`') {
      const spanEnd = findInlineCodeSpanEnd(text, i)
      if (spanEnd !== -1) {
        flushPlain(i)
        parts.push(text.slice(i, spanEnd))
        i = spanEnd
        plainStart = i
        continue
      }
      while (i < text.length && text[i] === '`') {
        i++
      }
      continue
    }

    if (protectMath && ch === '$') {
      const mathEnd = findMathSpanEnd(text, i)
      if (mathEnd !== -1) {
        flushPlain(i)
        parts.push(text.slice(i, mathEnd))
        i = mathEnd
        plainStart = i
        continue
      }
    }

    i++
  }

  flushPlain(text.length)
  return parts.join('')
}

function normalizeInvisibleWhitespaceInPlain(plain: string): string {
  let out = ''
  let lastCopy = 0

  for (let i = 0; i < plain.length; i++) {
    const code = plain.charCodeAt(i)
    if (
      code === 0xfeff ||
      code === 0x200b ||
      code === 0x200c ||
      code === 0x200d ||
      code === 0x2060
    ) {
      if (i > lastCopy) out += plain.slice(lastCopy, i)
      lastCopy = i + 1
    } else if (code === 0x00a0) {
      if (i > lastCopy) out += plain.slice(lastCopy, i)
      out += ' '
      lastCopy = i + 1
    }
  }

  if (lastCopy === 0) return plain
  if (lastCopy < plain.length) out += plain.slice(lastCopy)
  return out
}

function isHorizontalSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t'
}

function isOnlySpacesBeforeNewline(text: string, index: number): boolean {
  let i = index - 1
  while (i >= 0 && text[i] !== '\n') {
    if (!isHorizontalSpace(text[i])) return false
    i--
  }
  return true
}

function isOnlySpacesUntilNewline(text: string, index: number): boolean {
  let i = index
  while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
    if (!isHorizontalSpace(text[i])) return false
    i++
  }
  return true
}

function findClosingDelimiter(
  text: string,
  from: number,
  closeSeq: '\\]' | '\\)',
  stopOnBlankLine: boolean
): number {
  let i = from
  while (i + 1 < text.length) {
    if (text[i] === '`') {
      const spanEnd = findInlineCodeSpanEnd(text, i)
      if (spanEnd !== -1) {
        i = spanEnd
        continue
      }
    }
    if (stopOnBlankLine && text[i] === '\n') {
      let next = i + 1
      if (text[next] === '\r') next++
      if (text[next] === '\n') return -1
    }
    if (text[i] === '\\' && text[i + 1] === closeSeq[1] && !isEscaped(text, i)) {
      return i
    }
    i++
  }
  return -1
}

function convertLatexDelimitersInSegment(segment: string): string {
  const out: string[] = []
  let plainStart = 0
  let i = 0

  const flush = (end: number) => {
    if (end > plainStart) out.push(segment.slice(plainStart, end))
  }

  while (i < segment.length) {
    const ch = segment[i]
    if (ch === '`') {
      const spanEnd = findInlineCodeSpanEnd(segment, i)
      if (spanEnd !== -1) {
        i = spanEnd
        continue
      }
      while (i < segment.length && segment[i] === '`') i++
      continue
    }

    if (ch === '$') {
      const mathEnd = findMathSpanEnd(segment, i)
      if (mathEnd !== -1) {
        i = mathEnd
        continue
      }
    }

    if (ch === '\\' && !isEscaped(segment, i)) {
      const next = segment[i + 1]
      if (next === '[') {
        const closeIdx = findClosingDelimiter(segment, i + 2, '\\]', false)
        if (closeIdx !== -1) {
          const inner = segment.slice(i + 2, closeIdx).trim()
          if (inner.length > 0) {
            const isBlock =
              inner.includes('\n') ||
              (isOnlySpacesBeforeNewline(segment, i) && isOnlySpacesUntilNewline(segment, closeIdx + 2))
            if (isBlock) {
              // Trim leading spaces before \[ on the opening line so $$ starts cleanly
              let lineStart = i
              while (lineStart > plainStart && isHorizontalSpace(segment[lineStart - 1])) {
                lineStart--
              }
              flush(lineStart)
              out.push(`$$\n${inner}\n$$`)
              let afterClose = closeIdx + 2
              while (afterClose < segment.length && isHorizontalSpace(segment[afterClose])) {
                afterClose++
              }
              i = afterClose
              plainStart = i
              continue
            } else {
              flush(i)
              out.push(`$$${inner}$$`)
              i = closeIdx + 2
              plainStart = i
              continue
            }
          }
        }
      } else if (next === '(') {
        const closeIdx = findClosingDelimiter(segment, i + 2, '\\)', true)
        if (closeIdx !== -1) {
          const inner = segment.slice(i + 2, closeIdx).trim()
          if (inner.length > 0) {
            flush(i)
            out.push(`$${inner}$`)
            i = closeIdx + 2
            plainStart = i
            continue
          }
        }
      }
    }

    i++
  }

  flush(segment.length)
  return out.join('')
}

interface ParsedTableRow {
  hasLeadingPipe: boolean
  hasTrailingPipe: boolean
  cells: string[]
}

function parseTableRow(line: string): ParsedTableRow | null {
  const clean = line.endsWith('\r') ? line.slice(0, -1) : line
  const trimmed = clean.trim()
  if (trimmed.length === 0 || !trimmed.includes('|')) return null

  const pipePositions: number[] = []
  let i = 0
  while (i < trimmed.length) {
    if (trimmed[i] === '`') {
      const spanEnd = findInlineCodeSpanEnd(trimmed, i)
      if (spanEnd !== -1) {
        i = spanEnd
        continue
      }
    }
    if (trimmed[i] === '|' && !isEscaped(trimmed, i)) {
      pipePositions.push(i)
    }
    i++
  }

  if (pipePositions.length === 0) return null

  const hasLeadingPipe = pipePositions[0] === 0
  const hasTrailingPipe = pipePositions[pipePositions.length - 1] === trimmed.length - 1

  const rawParts: string[] = []
  let prev = 0
  for (const pos of pipePositions) {
    rawParts.push(trimmed.slice(prev, pos))
    prev = pos + 1
  }
  rawParts.push(trimmed.slice(prev))

  if (hasLeadingPipe) rawParts.shift()
  if (hasTrailingPipe) rawParts.pop()

  if (rawParts.length === 0) return null

  return {
    hasLeadingPipe,
    hasTrailingPipe,
    cells: rawParts
  }
}

function isDelimiterCell(cell: string): boolean {
  const t = cell.trim()
  if (t.length === 0) return false
  let start = 0
  let end = t.length
  if (t[start] === ':') start++
  if (end > start && t[end - 1] === ':') end--
  if (end <= start) return false
  for (let i = start; i < end; i++) {
    if (t[i] !== '-') return false
  }
  return true
}

function isTableBlockCandidateLine(line: string): boolean {
  const t = line.trimStart()
  if (t.startsWith('#') || t.startsWith('>') || t.startsWith('- ') || t.startsWith('* ') || t.startsWith('+ ')) {
    return false
  }
  return true
}

function appendTrailingPipe(line: string): string {
  const hasCr = line.endsWith('\r')
  const body = (hasCr ? line.slice(0, -1) : line).trimEnd()
  return `${body} |${hasCr ? '\r' : ''}`
}

function repairBrokenTablesInSegment(segment: string): string {
  const lines = splitLinesPreservingOrder(segment)
  const out: string[] = []
  let i = 0

  while (i < lines.length) {
    const headerRow = parseTableRow(lines[i])
    if (headerRow !== null && isTableBlockCandidateLine(lines[i])) {
      let j = i + 1
      while (j < lines.length && lines[j].trim() === '') {
        j++
      }

      if (j < lines.length) {
        const delimRow = parseTableRow(lines[j])
        if (
          delimRow !== null &&
          delimRow.cells.length === headerRow.cells.length &&
          delimRow.cells.every(isDelimiterCell)
        ) {
          const expectedCols = delimRow.cells.length
          out.push(
            headerRow.hasLeadingPipe && !headerRow.hasTrailingPipe
              ? appendTrailingPipe(lines[i])
              : lines[i]
          )
          out.push(
            delimRow.hasLeadingPipe && !delimRow.hasTrailingPipe
              ? appendTrailingPipe(lines[j])
              : lines[j]
          )

          let k = j + 1
          while (k < lines.length) {
            const blanks: string[] = []
            let lookahead = k
            while (lookahead < lines.length && lines[lookahead].trim() === '') {
              blanks.push(lines[lookahead])
              lookahead++
            }
            if (lookahead >= lines.length) {
              out.push(...blanks)
              k = lookahead
              break
            }

            const bodyRow = parseTableRow(lines[lookahead])
            if (
              bodyRow !== null &&
              isTableBlockCandidateLine(lines[lookahead]) &&
              bodyRow.cells.length === expectedCols &&
              bodyRow.hasLeadingPipe === delimRow.hasLeadingPipe
            ) {
              out.push(
                bodyRow.hasLeadingPipe && !bodyRow.hasTrailingPipe
                  ? appendTrailingPipe(lines[lookahead])
                  : lines[lookahead]
              )
              k = lookahead + 1
            } else {
              out.push(...blanks)
              k = lookahead
              break
            }
          }

          i = k
          continue
        }
      }
    }

    out.push(lines[i])
    i++
  }

  return out.join('\n')
}

function collectDefinedRefNumbers(segments: readonly TextSegment[]): Set<string> {
  const defined = new Set<string>()
  for (const seg of segments) {
    if (seg.fenced) continue
    for (const line of splitLinesPreservingOrder(seg.text)) {
      const indent = countLeadingSpaces(line)
      if (indent > 3 || line[indent] !== '[') continue
      let p = indent + 1
      while (p < line.length && line[p] >= '0' && line[p] <= '9') {
        p++
      }
      if (p > indent + 1 && line[p] === ']' && line[p + 1] === ':') {
        const afterColon = line[p + 2]
        if (afterColon === undefined || afterColon === ' ' || afterColon === '\t') {
          defined.add(line.slice(indent + 1, p))
        }
      }
    }
  }
  return defined
}

function isAsciiDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9'
}

function isIdentifierChar(ch: string | undefined): boolean {
  if (ch === undefined) return false
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    (ch >= '0' && ch <= '9') ||
    ch === '_' ||
    ch === '$'
  )
}

function matchCiteTurnToken(text: string, start: number): number {
  if (!text.startsWith('citeturn', start)) return -1
  let i = start + 8
  const digitStart = i
  while (i < text.length && isAsciiDigit(text[i])) i++
  if (i === digitStart) return -1

  const kinds = ['search', 'view', 'news', 'file'] as const
  let matchedKind = false
  for (const kind of kinds) {
    if (text.startsWith(kind, i)) {
      i += kind.length
      matchedKind = true
      break
    }
  }
  if (!matchedKind) return -1

  const idxStart = i
  while (i < text.length && isAsciiDigit(text[i])) i++
  if (i === idxStart) return -1

  return i
}

function matchCjkBracketCitation(text: string, start: number): number {
  if (text[start] !== '【') return -1
  let i = start + 1
  const d1 = i
  while (i < text.length && isAsciiDigit(text[i])) i++
  if (i === d1) return -1

  if (text[i] === ':') {
    i++
    const d2 = i
    while (i < text.length && isAsciiDigit(text[i])) i++
    if (i === d2) return -1
  }

  if (text[i] !== '†') return -1
  i++
  const bodyStart = i
  while (i < text.length && text[i] !== '】' && text[i] !== '\n') i++
  if (i === bodyStart || text[i] !== '】') return -1
  return i + 1
}

function matchBareNumericCitationChain(
  text: string,
  start: number,
  definedRefNumbers: ReadonlySet<string>
): number {
  if (text[start] !== '[') return -1
  const prev = text[start - 1]
  if (prev === '^' || isIdentifierChar(prev)) return -1

  let pos = start
  let count = 0
  while (pos < text.length && text[pos] === '[') {
    let p = pos + 1
    while (p < text.length && isAsciiDigit(text[p])) p++
    if (p === pos + 1 || text[p] !== ']') {
      // If we hit a non-numeric bracket like [1][docs], the whole chain is a ref link
      return -1
    }
    const num = text.slice(pos + 1, p)
    if (definedRefNumbers.has(num)) {
      return -1
    }
    const afterClose = text[p + 1]
    if (afterClose === '(') return -1
    if (count === 0 && afterClose === ':' && isOnlySpacesBeforeNewline(text, start)) {
      return -1
    }
    count++
    pos = p + 1
  }

  return count > 0 ? pos : -1
}

function isTidyPunctuationAfterCitation(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    ch === '.' ||
    ch === ',' ||
    ch === ';' ||
    ch === ':' ||
    ch === '!' ||
    ch === '?' ||
    ch === ')' ||
    ch === '。' ||
    ch === '，' ||
    ch === '；' ||
    ch === '：' ||
    ch === '！' ||
    ch === '？' ||
    ch === '）' ||
    ch === '\n' ||
    ch === '\r'
  )
}

function stripAiCitationsInPlain(plain: string, definedRefNumbers: ReadonlySet<string>): string {
  const spans: Array<{ start: number; end: number }> = []
  let i = 0

  while (i < plain.length) {
    const ch = plain[i]

    if (ch === '\uE200') {
      const end = plain.indexOf('\uE201', i + 1)
      if (end !== -1 && plain.indexOf('\n', i + 1) === -1) {
        spans.push({ start: i, end: end + 1 })
        i = end + 1
        continue
      }
      const lineEnd = plain.indexOf('\n', i + 1)
      if (end !== -1 && (lineEnd === -1 || end < lineEnd)) {
        spans.push({ start: i, end: end + 1 })
        i = end + 1
        continue
      }
    }

    if (ch === 'c') {
      const citeEnd = matchCiteTurnToken(plain, i)
      if (citeEnd !== -1) {
        spans.push({ start: i, end: citeEnd })
        i = citeEnd
        continue
      }
    }

    if (ch === '【') {
      const cjkEnd = matchCjkBracketCitation(plain, i)
      if (cjkEnd !== -1) {
        spans.push({ start: i, end: cjkEnd })
        i = cjkEnd
        continue
      }
    }

    if (ch === '[') {
      const bareEnd = matchBareNumericCitationChain(plain, i, definedRefNumbers)
      if (bareEnd !== -1) {
        spans.push({ start: i, end: bareEnd })
        i = bareEnd
        continue
      }
    }

    i++
  }

  if (spans.length === 0) return plain

  // Merge adjacent spans separated only by single spaces if multiple citations were adjacent
  let result = ''
  let cursor = 0

  for (const span of spans) {
    let start = span.start
    let end = span.end

    const hasLeadingSpace = start > cursor && plain[start - 1] === ' '
    const charAfter = plain[end]

    if (hasLeadingSpace && isTidyPunctuationAfterCitation(charAfter)) {
      start--
    } else if (hasLeadingSpace && charAfter === ' ') {
      start--
    } else if (!hasLeadingSpace && charAfter === ' ' && (start === cursor || plain[start - 1] === '\n')) {
      end++
    }

    if (start > cursor) {
      result += plain.slice(cursor, start)
    }
    cursor = end
  }

  if (cursor < plain.length) {
    result += plain.slice(cursor)
  }

  return result
}

export function cleanAiPasteMarkdown(
  rawText: string,
  options?: AiPasteCleanerOptions
): AiPasteCleanResult {
  if (rawText.length === 0) {
    return { transformed: '', changed: false, appliedRules: [] }
  }

  const segments = segmentByFencedCode(rawText)
  const definedRefNumbers = isRuleEnabled(options, 'strip-ai-citations')
    ? collectDefinedRefNumbers(segments)
    : new Set<string>()

  const appliedSet = new Set<AiPasteRuleId>()
  const appliedRules: AiPasteRuleId[] = []
  const recordRule = (rule: AiPasteRuleId) => {
    if (!appliedSet.has(rule)) {
      appliedSet.add(rule)
      appliedRules.push(rule)
    }
  }

  const outputSegments: string[] = []

  for (const seg of segments) {
    if (seg.fenced) {
      outputSegments.push(seg.text)
      continue
    }

    let current = seg.text

    if (isRuleEnabled(options, 'normalize-invisible-whitespace')) {
      const next = mapPlainTextOutsideProtected(current, false, normalizeInvisibleWhitespaceInPlain)
      if (next !== current) {
        recordRule('normalize-invisible-whitespace')
        current = next
      }
    }

    if (isRuleEnabled(options, 'convert-latex-delimiters')) {
      const next = convertLatexDelimitersInSegment(current)
      if (next !== current) {
        recordRule('convert-latex-delimiters')
        current = next
      }
    }

    if (isRuleEnabled(options, 'repair-broken-table')) {
      const next = repairBrokenTablesInSegment(current)
      if (next !== current) {
        recordRule('repair-broken-table')
        current = next
      }
    }

    if (isRuleEnabled(options, 'strip-ai-citations')) {
      const next = mapPlainTextOutsideProtected(current, true, (plain) =>
        stripAiCitationsInPlain(plain, definedRefNumbers)
      )
      if (next !== current) {
        recordRule('strip-ai-citations')
        current = next
      }
    }

    outputSegments.push(current)
  }

  const transformed = outputSegments.join('\n')
  return {
    transformed,
    changed: transformed !== rawText,
    appliedRules
  }
}

export interface ComputeAiPasteReplacementParams {
  beforePasteMarkdown: string | null
  currentMarkdown: string
  normalizedRawText: string
  cleanedText: string
}

/**
 * Locate the pasted region in `currentMarkdown` (preferring exact LF match, falling back to
 * common prefix/suffix diff against `beforePasteMarkdown` when Muya re-serializes pasted blocks)
 * and replace it with `cleanedText`.
 */
export function computeAiPasteCleanedMarkdown({
  beforePasteMarkdown,
  currentMarkdown,
  normalizedRawText,
  cleanedText
}: ComputeAiPasteReplacementParams): string | null {
  if (!normalizedRawText) return null

  const normalizedCurrent = currentMarkdown.replace(/\r\n?/g, '\n')
  const directIdx = normalizedCurrent.lastIndexOf(normalizedRawText)
  if (directIdx !== -1) {
    return (
      normalizedCurrent.slice(0, directIdx) +
      cleanedText +
      normalizedCurrent.slice(directIdx + normalizedRawText.length)
    )
  }

  if (beforePasteMarkdown === null) return null

  const normalizedBefore = beforePasteMarkdown.replace(/\r\n?/g, '\n')
  if (normalizedBefore === normalizedCurrent) return null

  const minLen = Math.min(normalizedBefore.length, normalizedCurrent.length)
  let prefixLen = 0
  while (prefixLen < minLen && normalizedBefore[prefixLen] === normalizedCurrent[prefixLen]) {
    prefixLen++
  }

  let suffixLen = 0
  while (
    suffixLen < minLen - prefixLen &&
    normalizedBefore[normalizedBefore.length - 1 - suffixLen] ===
      normalizedCurrent[normalizedCurrent.length - 1 - suffixLen]
  ) {
    suffixLen++
  }

  const inserted = normalizedCurrent.slice(prefixLen, normalizedCurrent.length - suffixLen)
  if (inserted.length === 0) return null

  // Preserve block-separator newlines added by Muya around the pasted region
  // if the original pasted text did not start/end with newlines.
  let trimStart = 0
  if (!normalizedRawText.startsWith('\n')) {
    while (trimStart < inserted.length && inserted[trimStart] === '\n') {
      trimStart++
    }
  }
  let trimEnd = 0
  if (!normalizedRawText.endsWith('\n')) {
    while (
      trimEnd < inserted.length - trimStart &&
      inserted[inserted.length - 1 - trimEnd] === '\n'
    ) {
      trimEnd++
    }
  }

  return (
    normalizedCurrent.slice(0, prefixLen + trimStart) +
    cleanedText +
    normalizedCurrent.slice(normalizedCurrent.length - suffixLen - trimEnd)
  )
}
