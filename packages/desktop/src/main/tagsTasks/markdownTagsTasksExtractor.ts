import {
  detectFrontmatterEnd,
  isFenceClose,
  matchFenceOpen
} from '@inkiva/doc-core'

export interface ExtractedTagMatch {
  tag: string
  line: number
  source: 'inline' | 'frontmatter'
}

export interface ExtractedTaskMatch {
  line: number
  text: string
  checked: boolean
  marker: '-' | '*' | '+'
  indent: string
}

export interface ExtractedDocumentTagsAndTasks {
  tags: ExtractedTagMatch[]
  tasks: ExtractedTaskMatch[]
}

export interface SingleLineToggleOutcome {
  ok: boolean
  reason?: 'not-found' | 'line-mismatch'
  nextText?: string
  checked?: boolean
}

interface LineSpan {
  start: number
  end: number
  text: string
}

const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]+|$)/
const TASK_LINE_RE = /^([ \t]*)([-*+])[ \t]+\[([ xX])\](?:[ \t]+(.*))?$/
const HEX_COLOR_RE = /^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const PURE_DIGITS_RE = /^\d+$/
const TAG_CHAR_RE = /^[\p{L}\p{N}_/.-]+$/u
const INLINE_TAG_RE =
  /(?:^|[\s([{"'：，、（【])#([\p{L}\p{N}_/.-]+)/gu

const stripOuterQuotes = (value: string): string => {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

const normalizeTagCandidate = (raw: string, allowHexLikeFromFrontmatter = false): string | null => {
  const cleaned = stripOuterQuotes(raw).replace(/^#+/, '').replace(/\.+$/, '').trim()
  if (!cleaned) return null
  if (!TAG_CHAR_RE.test(cleaned)) return null
  const segments = cleaned.split('/')
  if (segments.some((seg) => seg.length === 0)) return null
  if (!allowHexLikeFromFrontmatter) {
    if (HEX_COLOR_RE.test(cleaned) || PURE_DIGITS_RE.test(cleaned)) {
      return null
    }
  }
  return cleaned
}

const parseFrontmatterTags = (lines: readonly string[], fmEnd: number): ExtractedTagMatch[] => {
  if (fmEnd <= 0 || lines[0]?.trim() !== '---') return []

  const results: ExtractedTagMatch[] = []
  let inTagsList = false
  let listIndent = 0

  for (let i = 1; i < fmEnd; i++) {
    const rawLine = lines[i]
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }

    const indent = rawLine.length - rawLine.trimStart().length

    if (inTagsList) {
      if (indent >= listIndent && trimmed.startsWith('-')) {
        const itemRaw = trimmed.slice(1).trim()
        const tag = normalizeTagCandidate(itemRaw, true)
        if (tag) {
          results.push({ tag, line: i + 1, source: 'frontmatter' })
        }
        continue
      }
      if (!/^[ \t]+/.test(rawLine) || /^[A-Za-z0-9_-]+[ \t]*:/.test(trimmed)) {
        inTagsList = false
      }
    }

    const keyMatch = rawLine.match(/^[ \t]*(?:tags?|keywords)[ \t]*:(.*)$/)
    if (!keyMatch) continue

    const afterColon = (keyMatch[1] ?? '').trim()
    if (!afterColon) {
      inTagsList = true
      listIndent = indent
      continue
    }

    if (afterColon.startsWith('[') && afterColon.endsWith(']')) {
      const inner = afterColon.slice(1, -1)
      for (const part of inner.split(',')) {
        const tag = normalizeTagCandidate(part, true)
        if (tag) {
          results.push({ tag, line: i + 1, source: 'frontmatter' })
        }
      }
    } else {
      const tag = normalizeTagCandidate(afterColon, true)
      if (tag) {
        results.push({ tag, line: i + 1, source: 'frontmatter' })
      }
    }
  }

  return results
}

const stripInlineCodeAndUrls = (
  line: string,
  state: { inHtmlComment: boolean }
): string => {
  let out = ''
  let i = 0
  let activeBacktickLen = 0

  while (i < line.length) {
    if (state.inHtmlComment) {
      const commentEnd = line.indexOf('-->', i)
      if (commentEnd === -1) {
        return out
      }
      state.inHtmlComment = false
      out += ' '
      i = commentEnd + 3
      continue
    }

    if (line[i] === '`') {
      let ticks = 0
      while (i + ticks < line.length && line[i + ticks] === '`') {
        ticks += 1
      }
      if (activeBacktickLen === 0) {
        activeBacktickLen = ticks
        out += ' '
      } else if (activeBacktickLen === ticks) {
        activeBacktickLen = 0
        out += ' '
      }
      i += ticks
      continue
    }

    if (activeBacktickLen > 0) {
      i += 1
      continue
    }

    if (line.startsWith('<!--', i)) {
      const commentEnd = line.indexOf('-->', i + 4)
      if (commentEnd === -1) {
        state.inHtmlComment = true
        return out
      }
      out += ' '
      i = commentEnd + 3
      continue
    }

    // Mask autolinks `<https://...#anchor>` or bare `https://...#anchor`
    if (line[i] === '<') {
      const autolinkMatch = line.slice(i).match(/^<(?:https?|mailto|file):[^>\s]+>/i)
      if (autolinkMatch) {
        out += ' '
        i += autolinkMatch[0].length
        continue
      }
    }

    const bareUrlMatch = line.slice(i).match(/^https?:\/\/[^\s<>()[\]]+/i)
    if (bareUrlMatch) {
      out += ' '
      i += bareUrlMatch[0].length
      continue
    }

    // Mask Markdown inline link destination `(url#anchor)` following `]`
    if (line[i] === ']' && line[i + 1] === '(') {
      out += ']('
      i += 2
      let depth = 1
      while (i < line.length && depth > 0) {
        const ch = line[i]
        if (ch === '\\' && i + 1 < line.length) {
          i += 2
          continue
        }
        if (ch === '(') depth += 1
        else if (ch === ')') depth -= 1
        i += 1
      }
      out += ')'
      continue
    }

    out += line[i]
    i += 1
  }

  return out
}

const splitLinesWithSpans = (text: string): LineSpan[] => {
  const spans: LineSpan[] = []
  let start = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\r' || ch === '\n') {
      spans.push({
        start,
        end: i,
        text: text.slice(start, i)
      })
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 2
      } else {
        i += 1
      }
      start = i
    } else {
      i += 1
    }
  }
  spans.push({
    start,
    end: text.length,
    text: text.slice(start)
  })
  return spans
}

export const extractTagsAndTasksFromMarkdown = (
  markdown: string
): ExtractedDocumentTagsAndTasks => {
  if (!markdown) {
    return { tags: [], tasks: [] }
  }

  const normalizedText = markdown.startsWith('\uFEFF') ? markdown.slice(1) : markdown
  const lines = normalizedText.replace(/\r\n?/g, '\n').split('\n')
  const fmEnd = detectFrontmatterEnd(lines)

  const tags: ExtractedTagMatch[] = parseFrontmatterTags(lines, fmEnd)
  const tasks: ExtractedTaskMatch[] = []

  let fence: { char: string; len: number } | null = null
  const commentState = { inHtmlComment: false }

  for (let i = fmEnd + 1; i < lines.length; i++) {
    const line = lines[i]
    const lineNumber = i + 1

    if (!commentState.inHtmlComment) {
      if (fence) {
        if (isFenceClose(line, fence.char, fence.len)) {
          fence = null
        }
        continue
      }
      const openFence = matchFenceOpen(line)
      if (openFence) {
        fence = openFence
        continue
      }
    }

    const sanitizedLine = stripInlineCodeAndUrls(line, commentState)

    if (!ATX_HEADING_RE.test(sanitizedLine)) {
      INLINE_TAG_RE.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = INLINE_TAG_RE.exec(sanitizedLine)) !== null) {
        const candidate = normalizeTagCandidate(match[1] ?? '', false)
        if (candidate) {
          tags.push({
            tag: candidate,
            line: lineNumber,
            source: 'inline'
          })
        }
      }
    }

    // Check task checkbox against raw line (using fence/comment guard only,
    // so tasks containing inline code spans or URLs preserve full task text).
    if (!commentState.inHtmlComment) {
      const taskMatch = line.match(TASK_LINE_RE)
      if (taskMatch) {
        const indent = taskMatch[1] ?? ''
        const marker = (taskMatch[2] ?? '-') as '-' | '*' | '+'
        const checkedChar = taskMatch[3] ?? ' '
        const text = (taskMatch[4] ?? '').trim()
        tasks.push({
          line: lineNumber,
          text,
          checked: checkedChar !== ' ',
          marker,
          indent
        })
      }
    }
  }

  return { tags, tasks }
}

export const applySingleLineTaskToggle = (
  rawText: string,
  lineNumber: number,
  expectedChecked: boolean,
  nextChecked: boolean
): SingleLineToggleOutcome => {
  if (!Number.isInteger(lineNumber) || lineNumber < 1) {
    return { ok: false, reason: 'not-found' }
  }

  const spans = splitLinesWithSpans(rawText)
  if (lineNumber > spans.length) {
    return { ok: false, reason: 'not-found' }
  }

  const span = spans[lineNumber - 1]
  // Ignore leading BOM when validating line 1 prefix so character index remains exact.
  const hasLeadingBomOnLine1 = lineNumber === 1 && span.text.startsWith('\uFEFF')
  const lineForMatch = hasLeadingBomOnLine1 ? span.text.slice(1) : span.text
  const bomOffset = hasLeadingBomOnLine1 ? 1 : 0

  const match = lineForMatch.match(TASK_LINE_RE)
  if (!match) {
    return { ok: false, reason: 'line-mismatch' }
  }

  const currentChecked = (match[3] ?? ' ') !== ' '
  if (currentChecked !== expectedChecked) {
    return { ok: false, reason: 'line-mismatch' }
  }

  const bracketIdx = lineForMatch.indexOf('[', (match[1]?.length ?? 0) + 1)
  if (bracketIdx < 0) {
    return { ok: false, reason: 'line-mismatch' }
  }

  const checkCharOffset = span.start + bomOffset + bracketIdx + 1
  const replacementChar = nextChecked ? 'x' : ' '
  const nextText =
    rawText.slice(0, checkCharOffset) +
    replacementChar +
    rawText.slice(checkCharOffset + 1)

  return {
    ok: true,
    nextText,
    checked: nextChecked
  }
}
