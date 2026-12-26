/**
 * Strict, regex-free parser for pure empty anchor tags (`<a id="..."></a>`,
 * `<A NAME="..."> </A>`, `<a id="..." />`, etc.) used by Inkivaya WYSIWYG.
 *
 * Rules (Gate 1 AC-1 / AC-2):
 * - Tag name must be `a` (ASCII case-insensitive).
 * - Must include at least one non-empty `id` or `name` attribute (after trimming).
 * - Must NOT include an `href` attribute (in any case, including empty/boolean).
 * - Must have NO visible text and NO child elements (ASCII/Unicode whitespace only).
 * - Raw source text is NEVER mutated; callers attach validated `data-anchor-id`
 *   attributes without parsing or injecting raw HTML into the DOM.
 */

export interface ParsedEmptyAnchor {
  anchorId: string
  start: number
  end: number
}

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
}

function isAttrNameChar(code: number): boolean {
  return (
    isAsciiAlpha(code) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2d ||
    code === 0x5f ||
    code === 0x3a ||
    code === 0x2e
  )
}

function isWhitespaceOnly(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const ch = text[i]
    if (!/\s/.test(ch)) return false
  }
  return true
}

/**
 * Parse a single `<a ...>` opening or self-closing tag starting at `start`.
 * Returns `{ anchorId, afterTag, selfClosing }` if it is a pure empty-anchor
 * open/self-closing tag (has non-empty `id` or `name`, no `href`), else `null`.
 */
function parseAnchorOpenTag(
  text: string,
  start: number
): { anchorId: string; afterTag: number; selfClosing: boolean } | null {
  const len = text.length
  if (start + 3 > len || text.charCodeAt(start) !== 0x3c) return null
  const nameCh = text.charCodeAt(start + 1)
  if (nameCh !== 0x61 && nameCh !== 0x41) return null // 'a' or 'A'
  if (start + 2 >= len) return null
  const afterName = text.charCodeAt(start + 2)
  // Must have whitespace after `<a` because a pure anchor requires `id` or `name`.
  if (!isAsciiWhitespace(afterName)) return null

  let pos = start + 2
  let anchorId: string | null = null
  let selfClosing = false

  while (pos < len) {
    while (pos < len && isAsciiWhitespace(text.charCodeAt(pos))) pos++
    if (pos >= len) return null

    const ch = text.charCodeAt(pos)
    if (ch === 0x3e) {
      pos++
      break
    }
    if (ch === 0x2f) {
      if (pos + 1 < len && text.charCodeAt(pos + 1) === 0x3e) {
        selfClosing = true
        pos += 2
        break
      }
      return null
    }

    const attrNameStart = pos
    if (!isAttrNameChar(ch)) return null
    while (pos < len && isAttrNameChar(text.charCodeAt(pos))) pos++
    const attrName = text.slice(attrNameStart, pos).toLowerCase()

    while (pos < len && isAsciiWhitespace(text.charCodeAt(pos))) pos++
    let attrValue = ''
    if (pos < len && text.charCodeAt(pos) === 0x3d) {
      pos++
      while (pos < len && isAsciiWhitespace(text.charCodeAt(pos))) pos++
      if (pos >= len) return null
      const q = text.charCodeAt(pos)
      if (q === 0x22 || q === 0x27) {
        pos++
        const valStart = pos
        while (pos < len && text.charCodeAt(pos) !== q) pos++
        if (pos >= len) return null
        attrValue = text.slice(valStart, pos)
        pos++
      } else {
        const valStart = pos
        while (
          pos < len &&
          !isAsciiWhitespace(text.charCodeAt(pos)) &&
          text.charCodeAt(pos) !== 0x3e &&
          text.charCodeAt(pos) !== 0x3c &&
          text.charCodeAt(pos) !== 0x22 &&
          text.charCodeAt(pos) !== 0x27 &&
          text.charCodeAt(pos) !== 0x3d &&
          text.charCodeAt(pos) !== 0x60
        ) {
          if (
            text.charCodeAt(pos) === 0x2f &&
            pos + 1 < len &&
            text.charCodeAt(pos + 1) === 0x3e
          ) {
            break
          }
          pos++
        }
        if (pos === valStart) return null
        attrValue = text.slice(valStart, pos)
      }
    }

    if (attrName === 'href') {
      return null
    }
    if ((attrName === 'id' || attrName === 'name') && anchorId === null) {
      const trimmed = attrValue.trim()
      if (trimmed.length > 0 && !/[\s<>]/.test(trimmed)) {
        anchorId = trimmed
      }
    }
  }

  if (anchorId === null) return null
  return { anchorId, afterTag: pos, selfClosing }
}

/**
 * Find closing `</a>` (case-insensitive, optional internal whitespace before `>`)
 * starting strictly after whitespace-only content from `pos`.
 * Returns end index (exclusive) of `</a>`, or `-1`.
 */
function findEmptyAnchorCloseEnd(text: string, pos: number): number {
  const len = text.length
  let cur = pos
  while (cur < len && /\s/.test(text[cur])) cur++
  if (cur + 4 > len) return -1
  if (
    text.charCodeAt(cur) !== 0x3c ||
    text.charCodeAt(cur + 1) !== 0x2f ||
    (text.charCodeAt(cur + 2) !== 0x61 && text.charCodeAt(cur + 2) !== 0x41)
  ) {
    return -1
  }
  let end = cur + 3
  while (end < len && isAsciiWhitespace(text.charCodeAt(end))) end++
  if (end >= len || text.charCodeAt(end) !== 0x3e) return -1
  return end + 1
}

/**
 * Try to parse one pure empty anchor starting exactly at `start`.
 */
export function parsePureEmptyAnchorAt(text: string, start: number): ParsedEmptyAnchor | null {
  const open = parseAnchorOpenTag(text, start)
  if (!open) return null
  if (open.selfClosing) {
    return { anchorId: open.anchorId, start, end: open.afterTag }
  }
  if (!isWhitespaceOnly(text, open.afterTag, text.length)) {
    const closeEnd = findEmptyAnchorCloseEnd(text, open.afterTag)
    if (closeEnd < 0) return null
    return { anchorId: open.anchorId, start, end: closeEnd }
  }
  return null
}

/**
 * If an entire HTML block `rawText` consists strictly of one or more pure empty
 * `<a id/name>` anchors and whitespace/blank lines, return their ordered anchor IDs.
 * Otherwise return `null` so non-anchor HTML blocks stay completely untouched.
 */
export function parsePureEmptyAnchorBlock(rawText: string): string[] | null {
  const len = rawText.length
  const ids: string[] = []
  let pos = 0

  while (pos < len) {
    while (pos < len && /\s/.test(rawText[pos])) pos++
    if (pos >= len) break
    const parsed = parsePureEmptyAnchorAt(rawText, pos)
    if (!parsed) return null
    ids.push(parsed.anchorId)
    pos = parsed.end
  }

  return ids.length > 0 ? ids : null
}

/**
 * Check whether a pure empty anchor tag exists anywhere inside an inline text segment.
 */
export function findNextPureEmptyAnchor(text: string, fromIndex = 0): ParsedEmptyAnchor | null {
  let pos = fromIndex
  while (pos < text.length) {
    const lt = text.indexOf('<', pos)
    if (lt < 0) return null
    const parsed = parsePureEmptyAnchorAt(text, lt)
    if (parsed) return parsed
    pos = lt + 1
  }
  return null
}

/**
 * Return all non-overlapping pure empty anchor spans inside a single line of text.
 */
export function findPureEmptyAnchorsInLine(text: string): ParsedEmptyAnchor[] {
  const result: ParsedEmptyAnchor[] = []
  let pos = 0
  while (pos < text.length) {
    const found = findNextPureEmptyAnchor(text, pos)
    if (!found) break
    result.push(found)
    pos = found.end
  }
  return result
}

/**
 * Convert a raw UTF-16 offset within `text` into a visible column index that
 * treats every pure empty anchor span as zero-width.
 */
export function rawOffsetToVisibleColumn(text: string, rawOffset: number): number {
  const clamped = Math.max(0, Math.min(rawOffset, text.length))
  const anchors = findPureEmptyAnchorsInLine(text)
  if (anchors.length === 0) return clamped
  let hiddenBefore = 0
  for (const anchor of anchors) {
    if (clamped <= anchor.start) break
    if (clamped >= anchor.end) {
      hiddenBefore += anchor.end - anchor.start
    } else {
      hiddenBefore += clamped - anchor.start
      break
    }
  }
  return Math.max(0, clamped - hiddenBefore)
}

/**
 * Convert a visible column index (zero-width pure empty anchors) back into a
 * raw UTF-16 offset strictly outside every hidden anchor interior.
 */
export function visibleColumnToRawOffset(text: string, visibleCol: number): number {
  const target = Math.max(0, visibleCol)
  const anchors = findPureEmptyAnchorsInLine(text)
  if (anchors.length === 0) return Math.min(target, text.length)
  let raw = 0
  let visible = 0
  let anchorIdx = 0
  while (raw < text.length && visible < target) {
    if (anchorIdx < anchors.length && raw === anchors[anchorIdx].start) {
      raw = anchors[anchorIdx].end
      anchorIdx++
      continue
    }
    raw++
    visible++
  }
  // If we stopped right at the start boundary of a hidden anchor, keep it
  // outside (before anchor.start) so typing never enters the tag.
  return raw
}

/**
 * Clamp `offset` so it never lies strictly inside `(anchor.start, anchor.end)`
 * of any pure empty anchor in `text`.
 */
export function clampOffsetOutsideEmptyAnchors(
  text: string,
  offset: number,
  bias: 'left' | 'right' | 'nearest' = 'right'
): number {
  const clamped = Math.max(0, Math.min(offset, text.length))
  const anchors = findPureEmptyAnchorsInLine(text)
  for (const anchor of anchors) {
    if (clamped > anchor.start && clamped < anchor.end) {
      if (bias === 'left') return anchor.start
      if (bias === 'right') return anchor.end
      return (clamped - anchor.start) <= (anchor.end - clamped) ? anchor.start : anchor.end
    }
  }
  return clamped
}
