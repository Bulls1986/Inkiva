import type { EditorHostPort } from './EditorHostPort'

export interface HostLineCh {
  readonly line: number
  readonly ch: number
}

export interface HostLineChCursor {
  readonly anchor: HostLineCh
  readonly focus: HostLineCh
}

export type InkivayaCommandHost = EditorHostPort & {
  getCursorOffset?: () => HostLineChCursor | null
  setCursorByOffset?: (cursor: HostLineChCursor) => boolean
  getSelectedText?: () => string
}

export interface NavigateHostToLineOptions {
  readonly hasCollapsedHeadings?: () => boolean
  readonly expandAllHeadings?: () => void
}

const FRONT_MATTER_OPEN_RE = /^(?:---|\+\+\+|;;;)[ \t]*\r?\n/

function readSnapshot(host: EditorHostPort): string {
  const snap = host.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

function writeMarkdown(host: EditorHostPort, markdown: string): void {
  if (typeof host.replaceContent === 'function') {
    host.replaceContent(markdown)
  } else {
    host.setContent(markdown)
  }
}

/**
 * Returns true if the markdown starts with a closed YAML (`---`),
 * TOML (`+++`), or JSON (`;;;`) frontmatter block.
 */
export function hasMarkdownFrontMatter(markdown: string): boolean {
  if (!markdown) return false
  const openMatch = FRONT_MATTER_OPEN_RE.exec(markdown)
  if (!openMatch) return false
  const delimiter = openMatch[0].slice(0, 3)
  let pos = openMatch[0].length
  while (pos < markdown.length) {
    const nl = markdown.indexOf('\n', pos)
    const rawLineEnd = nl === -1 ? markdown.length : nl
    const lineEnd = rawLineEnd > pos && markdown.charCodeAt(rawLineEnd - 1) === 13
      ? rawLineEnd - 1
      : rawLineEnd
    const line = markdown.slice(pos, lineEnd)
    if (line.trim() === delimiter || (delimiter === '---' && line.trim() === '...')) {
      return true
    }
    if (nl === -1) break
    pos = nl + 1
  }
  return false
}

/**
 * Converts a 0-based `{ line, ch }` coordinate to a UTF-16 offset in `markdown`.
 * Supports both LF (`\n`) and CRLF (`\r\n`) line endings.
 */
export function lineChToUtf16Offset(markdown: string, line: number, ch: number): number {
  const targetLine = Math.max(0, Math.trunc(line))
  const targetCh = Math.max(0, Math.trunc(ch))
  let currentLine = 0
  let pos = 0
  while (currentLine < targetLine && pos < markdown.length) {
    const nl = markdown.indexOf('\n', pos)
    if (nl === -1) {
      return markdown.length
    }
    pos = nl + 1
    currentLine += 1
  }
  const nl = markdown.indexOf('\n', pos)
  const rawEnd = nl === -1 ? markdown.length : nl
  const lineEnd = rawEnd > pos && markdown.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd
  return Math.min(pos + targetCh, lineEnd)
}

/**
 * Converts a UTF-16 offset in `markdown` back to a 0-based `{ line, ch }` coordinate.
 */
export function utf16OffsetToLineCh(markdown: string, offset: number): { line: number; ch: number } {
  const clamped = Math.max(0, Math.min(markdown.length, Math.trunc(offset)))
  let line = 0
  let lineStart = 0
  for (let i = 0; i < clamped; i++) {
    if (markdown.charCodeAt(i) === 10) {
      line += 1
      lineStart = i + 1
    }
  }
  return { line, ch: clamped - lineStart }
}

export function replaceMarkdownRange(
  markdown: string,
  startOffset: number,
  endOffset: number,
  replacement: string
): { markdown: string; nextOffset: number } {
  const safeStart = Math.max(0, Math.min(markdown.length, Math.trunc(startOffset)))
  const safeEnd = Math.max(safeStart, Math.min(markdown.length, Math.trunc(endOffset)))
  return {
    markdown: `${markdown.slice(0, safeStart)}${replacement}${markdown.slice(safeEnd)}`,
    nextOffset: safeStart + replacement.length
  }
}

/**
 * Replaces the occurrence of `word` around `cursorOffset` with `replacement`.
 * Returns null if `word` is empty or cannot be found adjacent to `cursorOffset`.
 */
export function replaceCurrentWordInMarkdown(
  markdown: string,
  cursorOffset: number,
  word: string,
  replacement: string
): { markdown: string; nextOffset: number } | null {
  if (!word || !markdown) return null
  const clamped = Math.max(0, Math.min(markdown.length, Math.trunc(cursorOffset)))
  const searchStart = Math.max(0, clamped - word.length - 1)
  const searchEnd = Math.min(markdown.length, clamped + word.length + 1)

  let foundIndex = -1
  let from = searchStart
  while (from <= searchEnd - word.length) {
    const idx = markdown.indexOf(word, from)
    if (idx === -1 || idx + word.length > searchEnd) break
    if (clamped >= idx && clamped <= idx + word.length) {
      foundIndex = idx
      break
    }
    if (foundIndex === -1) {
      foundIndex = idx
    }
    from = idx + 1
  }

  if (foundIndex === -1) return null
  return replaceMarkdownRange(markdown, foundIndex, foundIndex + word.length, replacement)
}

/**
 * Inserts an isolated blank Markdown paragraph before or after `lineIndex`,
 * preserving existing LF/CRLF line endings and returning the new cursor line.
 */
export function insertBlankParagraphAtLine(
  markdown: string,
  lineIndex: number,
  location: 'before' | 'after'
): { markdown: string; cursorLine: number; cursorCh: number } {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.split(/\r?\n/)
  const clamped = Math.max(0, Math.min(lines.length - 1, Math.trunc(lineIndex)))
  const insertAt = location === 'before' ? clamped : clamped + 1
  const prevNonEmpty = insertAt > 0 && lines[insertAt - 1].trim().length > 0
  const nextNonEmpty = insertAt < lines.length && lines[insertAt].trim().length > 0

  const inserted: string[] = []
  if (prevNonEmpty) inserted.push('')
  const cursorOffsetInInsert = inserted.length
  inserted.push('')
  if (nextNonEmpty) inserted.push('')

  lines.splice(insertAt, 0, ...inserted)
  return {
    markdown: lines.join(eol),
    cursorLine: insertAt + cursorOffsetInInsert,
    cursorCh: 0
  }
}

/**
 * Formats a Markdown image destination per CommonMark §6.3, wrapping paths that
 * contain whitespace, parentheses, or angle brackets in `<...>` and escaping
 * unescaped inner angle brackets.
 */
export function formatMarkdownImageDestination(src: string): string {
  const safeSrc = src.trim()
  if (!safeSrc) return ''
  if (
    safeSrc.startsWith('<') &&
    safeSrc.endsWith('>') &&
    !/(?<!\\)[<>]/.test(safeSrc.slice(1, -1))
  ) {
    return safeSrc
  }
  if (/[\s()<>]/.test(safeSrc)) {
    return `<${safeSrc.replace(/(?<!\\)[<>]/g, '\\$&')}>`
  }
  return safeSrc
}

/**
 * Inserts a CommonMark image reference at `cursorOffset`, wrapping paths that
 * contain whitespace, parentheses, or angle brackets in `<...>`.
 */
export function buildMarkdownImageInsert(
  markdown: string,
  cursorOffset: number,
  src: string
): { markdown: string; cursorOffset: number } {
  const dest = formatMarkdownImageDestination(src)
  const token = `![](${dest})`
  const res = replaceMarkdownRange(markdown, cursorOffset, cursorOffset, token)
  return { markdown: res.markdown, cursorOffset: res.nextOffset }
}

/**
 * Applies `transform` to the currently selected range in an Inkivaya host,
 * keeping the edit as a single undoable `replaceContent` step.
 */
export function applyHostTransformSelectedText(
  host: InkivayaCommandHost | null | undefined,
  transform: (text: string) => string
): boolean {
  if (!host) return false
  const cursor = host.getCursorOffset?.() ?? null
  if (!cursor) return false
  const markdown = readSnapshot(host)
  const startRaw = lineChToUtf16Offset(markdown, cursor.anchor.line, cursor.anchor.ch)
  const endRaw = lineChToUtf16Offset(markdown, cursor.focus.line, cursor.focus.ch)
  const startOffset = Math.min(startRaw, endRaw)
  const endOffset = Math.max(startRaw, endRaw)
  if (startOffset === endOffset) return false

  const selected = markdown.slice(startOffset, endOffset)
  const transformed = transform(selected)
  if (transformed === selected) return false

  const { markdown: nextMd, nextOffset } = replaceMarkdownRange(
    markdown,
    startOffset,
    endOffset,
    transformed
  )
  writeMarkdown(host, nextMd)
  host.setCursorByOffset?.({
    anchor: utf16OffsetToLineCh(nextMd, startOffset),
    focus: utf16OffsetToLineCh(nextMd, nextOffset)
  })
  host.focus()
  return true
}

/**
 * Replaces a document UTF-16 range on an Inkivaya host (used by link, citation,
 * snippet, and LaTeX completions) and moves the caret to `cursorOffset`.
 */
export function applyHostInlineReplacement(
  host: InkivayaCommandHost | null | undefined,
  replaceStartOffset: number,
  endOffset: number,
  insertedText: string,
  cursorOffset?: number
): boolean {
  if (!host) return false
  const markdown = readSnapshot(host)
  const res = replaceMarkdownRange(markdown, replaceStartOffset, endOffset, insertedText)
  writeMarkdown(host, res.markdown)
  const finalOffset = typeof cursorOffset === 'number'
    ? Math.max(0, Math.min(res.markdown.length, Math.trunc(cursorOffset)))
    : res.nextOffset
  const pos = utf16OffsetToLineCh(res.markdown, finalOffset)
  host.setCursorByOffset?.({ anchor: pos, focus: pos })
  host.focus()
  return true
}

/**
 * Navigates an Inkivaya host to a 1-based `{ line, column }` position, expanding
 * collapsed headings first when requested so the target line is reachable.
 */
export function navigateHostToLine(
  host: InkivayaCommandHost | null | undefined,
  target: { line: number; column?: number },
  collapseOpts?: NavigateHostToLineOptions
): boolean {
  if (!host || typeof target.line !== 'number' || !Number.isFinite(target.line)) {
    return false
  }
  if (collapseOpts?.hasCollapsedHeadings?.()) {
    collapseOpts.expandAllHeadings?.()
  }
  const line = Math.max(0, Math.trunc(target.line) - 1)
  const ch = Math.max(
    0,
    typeof target.column === 'number' && Number.isFinite(target.column) && target.column > 0
      ? Math.trunc(target.column) - 1
      : 0
  )
  const ok = host.setCursorByOffset?.({
    anchor: { line, ch },
    focus: { line, ch }
  }) ?? false
  host.focus()
  return ok
}
