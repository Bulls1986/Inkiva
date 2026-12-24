export type HeadingShiftDirection = 'promote' | 'demote'

export interface HeadingShiftResult {
  markdown: string
  changed: boolean
  shiftedCount: number
  clampedCount: number
}

export interface HeadingShiftRangeResult extends HeadingShiftResult {
  nextStartOffset: number
  nextEndOffset: number
}

interface FenceState {
  char: '`' | '~'
  length: number
}

interface FrontmatterState {
  delimiter: '---' | '+++' | ';;;'
  lineIndex: number
}

interface DocumentLine {
  start: number
  end: number
  content: string
  eol: string
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const ATX_HEADING_RE = /^( {0,3})(#{1,6})(?=[ \t]|$)(.*)$/
const FRONTMATTER_OPEN_RE = /^(---|\+\+\+|;;;)[ \t]*$/

const splitLinesWithOffsets = (markdown: string): DocumentLine[] => {
  const lines: DocumentLine[] = []
  let start = 0
  while (start < markdown.length) {
    let end = start
    while (end < markdown.length && markdown.charCodeAt(end) !== 10 && markdown.charCodeAt(end) !== 13) {
      end++
    }
    let eolEnd = end
    if (end < markdown.length) {
      if (markdown.charCodeAt(end) === 13 && markdown.charCodeAt(end + 1) === 10) {
        eolEnd = end + 2
      } else {
        eolEnd = end + 1
      }
    }
    lines.push({
      start,
      end,
      content: markdown.slice(start, end),
      eol: markdown.slice(end, eolEnd)
    })
    start = eolEnd
  }
  return lines
}

const updateFenceState = (content: string, fence: FenceState | null): { fence: FenceState | null; isFenceLine: boolean } => {
  if (!fence) {
    const openMatch = FENCE_OPEN_RE.exec(content)
    if (openMatch) {
      const marker = openMatch[1]
      const char: '`' | '~' = marker[0] === '~' ? '~' : '`'
      // Backtick info strings may not contain backticks in CommonMark.
      if (char === '`' && content.slice(openMatch[0].length).includes('`')) {
        return { fence: null, isFenceLine: false }
      }
      return { fence: { char, length: marker.length }, isFenceLine: true }
    }
    return { fence: null, isFenceLine: false }
  }
  const closeMatch = FENCE_CLOSE_RE.exec(content)
  if (closeMatch && closeMatch[1][0] === fence.char && closeMatch[1].length >= fence.length) {
    return { fence: null, isFenceLine: true }
  }
  return { fence, isFenceLine: false }
}

const transformHeadingLine = (
  content: string,
  direction: HeadingShiftDirection
): { content: string; shifted: boolean; clamped: boolean } => {
  const match = ATX_HEADING_RE.exec(content)
  if (!match) {
    return { content, shifted: false, clamped: false }
  }
  const indent = match[1]
  const hashes = match[2]
  const rest = match[3]
  const currentLevel = hashes.length
  const nextLevel =
    direction === 'promote'
      ? Math.max(1, currentLevel - 1)
      : Math.min(6, currentLevel + 1)

  if (nextLevel === currentLevel) {
    return { content, shifted: false, clamped: true }
  }

  return {
    content: `${indent}${'#'.repeat(nextLevel)}${rest}`,
    shifted: true,
    clamped: false
  }
}

const detectFrontmatter = (lines: readonly DocumentLine[]): number => {
  if (lines.length === 0) return -1
  // Support optional UTF-8 BOM on line 0
  const firstLine = lines[0].content.replace(/^\uFEFF/, '')
  const openMatch = FRONTMATTER_OPEN_RE.exec(firstLine)
  if (!openMatch) return -1
  const delim: FrontmatterState['delimiter'] =
    openMatch[1] === '+++' ? '+++' : openMatch[1] === ';;;' ? ';;;' : '---'
  const fm: FrontmatterState = {
    delimiter: delim,
    lineIndex: 0
  }
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].content.trim()
    if (trimmed === fm.delimiter || (fm.delimiter === '---' && trimmed === '...')) {
      // Do not treat two opening `---` thematic breaks enclosing Markdown headings
      // (with no YAML key-value/list entries) as YAML frontmatter.
      if (fm.delimiter === '---') {
        const inner = lines.slice(1, i).map((l) => l.content.trim()).filter(Boolean)
        const hasYamlEntry = inner.some((l) => /^[A-Za-z0-9_.-]+\s*:/.test(l))
        if (inner.length > 0 && !hasYamlEntry && inner.some((l) => ATX_HEADING_RE.test(l))) {
          return -1
        }
      }
      return i
    }
  }
  return -1
}

function shiftLineSlice(
  markdown: string,
  direction: HeadingShiftDirection,
  rangeStartLine: number,
  rangeEndLine: number
): { markdown: string; changed: boolean; shiftedCount: number; clampedCount: number; deltaChars: number } {
  if (!markdown) {
    return { markdown, changed: false, shiftedCount: 0, clampedCount: 0, deltaChars: 0 }
  }

  const lines = splitLinesWithOffsets(markdown)
  const frontmatterEndLine = detectFrontmatter(lines)

  let fence: FenceState | null = null
  let shiftedCount = 0
  let clampedCount = 0
  let deltaChars = 0
  let changed = false
  const out: string[] = new Array(lines.length)

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (i <= frontmatterEndLine) {
      out[i] = line.content + line.eol
      continue
    }

    const wasInFence = fence !== null
    const fenceStep = updateFenceState(line.content, fence)
    fence = fenceStep.fence

    const inTargetRange = i >= rangeStartLine && i <= rangeEndLine
    if (inTargetRange && !wasInFence && !fenceStep.isFenceLine) {
      const transformed = transformHeadingLine(line.content, direction)
      if (transformed.shifted) {
        shiftedCount++
        changed = true
        deltaChars += transformed.content.length - line.content.length
      } else if (transformed.clamped) {
        clampedCount++
      }
      out[i] = transformed.content + line.eol
    } else {
      out[i] = line.content + line.eol
    }
  }

  return {
    markdown: changed ? out.join('') : markdown,
    changed,
    shiftedCount,
    clampedCount,
    deltaChars
  }
}

export function shiftMarkdownHeadings(
  markdown: string,
  direction: HeadingShiftDirection
): HeadingShiftResult {
  if (!markdown) {
    return { markdown, changed: false, shiftedCount: 0, clampedCount: 0 }
  }
  const lines = splitLinesWithOffsets(markdown)
  const res = shiftLineSlice(markdown, direction, 0, Math.max(0, lines.length - 1))
  return {
    markdown: res.markdown,
    changed: res.changed,
    shiftedCount: res.shiftedCount,
    clampedCount: res.clampedCount
  }
}

export function shiftHeadingsInRange(
  markdown: string,
  startOffset: number,
  endOffset: number,
  direction: HeadingShiftDirection
): HeadingShiftRangeResult {
  const clampedStart = Math.max(0, Math.min(markdown.length, Math.min(startOffset, endOffset)))
  const clampedEnd = Math.max(0, Math.min(markdown.length, Math.max(startOffset, endOffset)))

  if (clampedStart === clampedEnd) {
    const full = shiftMarkdownHeadings(markdown, direction)
    return {
      ...full,
      nextStartOffset: clampedStart,
      nextEndOffset: clampedEnd
    }
  }

  const lines = splitLinesWithOffsets(markdown)
  if (lines.length === 0) {
    return {
      markdown,
      changed: false,
      shiftedCount: 0,
      clampedCount: 0,
      nextStartOffset: clampedStart,
      nextEndOffset: clampedEnd
    }
  }

  let startLine = 0
  let endLine = lines.length - 1
  for (let i = 0; i < lines.length; i++) {
    const lineEndWithEol = lines[i].end + lines[i].eol.length
    if (clampedStart >= lines[i].start && clampedStart < lineEndWithEol) {
      startLine = i
    }
    if (clampedEnd > lines[i].start && clampedEnd <= lineEndWithEol) {
      endLine = i
      break
    }
  }

  // If the selection ends strictly on a line boundary (right after \n), do not
  // include the following unselected line.
  if (endLine > startLine && clampedEnd === lines[endLine].start) {
    endLine -= 1
  }

  const res = shiftLineSlice(markdown, direction, startLine, endLine)
  // Shift selection left boundary when it sits after the ATX `#` marker on a modified startLine.
  let startDelta = 0
  if (res.changed) {
    const origStartLine = lines[startLine]
    const nextStartLineMatch = ATX_HEADING_RE.exec(origStartLine.content)
    if (nextStartLineMatch) {
      const markerEnd = origStartLine.start + nextStartLineMatch[1].length + nextStartLineMatch[2].length
      if (clampedStart > markerEnd) {
        const transformed = transformHeadingLine(origStartLine.content, direction)
        if (transformed.shifted) {
          startDelta = transformed.content.length - origStartLine.content.length
        }
      }
    }
  }
  const nextStartOffset = Math.max(0, clampedStart + startDelta)
  return {
    markdown: res.markdown,
    changed: res.changed,
    shiftedCount: res.shiftedCount,
    clampedCount: res.clampedCount,
    nextStartOffset,
    nextEndOffset: Math.max(nextStartOffset, clampedEnd + res.deltaChars)
  }
}
