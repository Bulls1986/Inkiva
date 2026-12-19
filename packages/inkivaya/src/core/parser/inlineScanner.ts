import {
  type FlatTokenBuffer,
  TOKEN_STRIDE,
  TokenFlag,
  TokenKind,
  pushFlatToken,
  unpackTokenDepth,
  unpackTokenFlags,
  unpackTokenKind
} from './flatTokens'

export interface IncrementalScanRange {
  readonly dirtyStart: number
  readonly dirtyEnd: number
  readonly reparsedStart: number
  readonly reparsedEnd: number
  readonly fullFallback: boolean
}

function findNextByte(text: string, ch: number, from: number, end: number): number {
  for (let i = from; i < end; i++) {
    if (text.charCodeAt(i) === ch) return i
  }
  return -1
}

function findClosingRun(text: string, ch: number, runLen: number, from: number, end: number): number {
  let i = from
  while (i + runLen <= end) {
    const code = text.charCodeAt(i)
    if (code === 0x5c) {
      i += 2
      continue
    }
    if (code === ch) {
      let ok = true
      for (let k = 1; k < runLen; k++) {
        if (text.charCodeAt(i + k) !== ch) {
          ok = false
          break
        }
      }
      if (ok) {
        // Avoid matching *** as ** or vice versa if exact run length differs at boundary
        if (i + runLen === end || text.charCodeAt(i + runLen) !== ch) {
          return i
        }
        while (i < end && text.charCodeAt(i) === ch) i++
        continue
      }
    }
    i++
  }
  return -1
}

/**
 * Single-pass deterministic O(N) linear inline scanner.
 * Strictly zero regexes — immune to catastrophic backtracking on 4,000-char CJK paragraphs.
 * Writes stride-4 Uint32 tuples directly into `out`.
 */
export function scanInlineTokens(text: string, out: FlatTokenBuffer): FlatTokenBuffer {
  out.count = 0
  scanInlineSlice(text, 0, text.length, out, 0)
  return out
}

function scanInlineSlice(
  text: string,
  start: number,
  end: number,
  out: FlatTokenBuffer,
  baseOffset: number
): void {
  let i = start
  let textRunStart = start

  const flushText = (runEnd: number): void => {
    if (runEnd > textRunStart) {
      pushFlatToken(out, TokenKind.Text, TokenFlag.None, 0, textRunStart - baseOffset, runEnd - baseOffset, 0)
    }
  }

  while (i < end) {
    const ch = text.charCodeAt(i)

    // Backslash escape
    if (ch === 0x5c && i + 1 < end) {
      i += 2
      continue
    }

    // Inline code span: `...` or ``...``
    if (ch === 0x60) {
      let run = 1
      while (i + run < end && text.charCodeAt(i + run) === 0x60) run++
      const close = findClosingRun(text, 0x60, run, i + run, end)
      if (close !== -1) {
        flushText(i)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, i - baseOffset, i + run - baseOffset, 0)
        if (close > i + run) {
          pushFlatToken(out, TokenKind.Code, TokenFlag.None, 0, i + run - baseOffset, close - baseOffset, 0)
        }
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, close - baseOffset, close + run - baseOffset, 0)
        i = close + run
        textRunStart = i
        continue
      }
      i += run
      continue
    }

    // Strong (** / __) or Em (* / _)
    if (ch === 0x2a || ch === 0x5f) {
      let run = 1
      while (i + run < end && text.charCodeAt(i + run) === ch) run++
      if (run >= 2) {
        const close = findClosingRun(text, ch, 2, i + 2, end)
        if (close !== -1 && close > i + 2) {
          flushText(i)
          pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, i - baseOffset, i + 2 - baseOffset, 0)
          pushFlatToken(out, TokenKind.Strong, TokenFlag.None, 1, i + 2 - baseOffset, close - baseOffset, 0)
          pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, close - baseOffset, close + 2 - baseOffset, 0)
          i = close + 2
          textRunStart = i
          continue
        }
      }
      const close = findClosingRun(text, ch, 1, i + 1, end)
      if (close !== -1 && close > i + 1) {
        flushText(i)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, i - baseOffset, i + 1 - baseOffset, 0)
        pushFlatToken(out, TokenKind.Em, TokenFlag.None, 1, i + 1 - baseOffset, close - baseOffset, 0)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, close - baseOffset, close + 1 - baseOffset, 0)
        i = close + 1
        textRunStart = i
        continue
      }
      i += run
      continue
    }

    // Strikethrough: ~~...~~
    if (ch === 0x7e && i + 1 < end && text.charCodeAt(i + 1) === 0x7e) {
      const close = findClosingRun(text, 0x7e, 2, i + 2, end)
      if (close !== -1 && close > i + 2) {
        flushText(i)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, i - baseOffset, i + 2 - baseOffset, 0)
        pushFlatToken(out, TokenKind.Strike, TokenFlag.None, 1, i + 2 - baseOffset, close - baseOffset, 0)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, close - baseOffset, close + 2 - baseOffset, 0)
        i = close + 2
        textRunStart = i
        continue
      }
      i += 2
      continue
    }

    // Inline math: $...$
    if (ch === 0x24 && i + 1 < end && text.charCodeAt(i + 1) !== 0x20) {
      const close = findNextByte(text, 0x24, i + 1, end)
      if (close !== -1 && close > i + 1 && text.charCodeAt(close - 1) !== 0x20) {
        flushText(i)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, i - baseOffset, i + 1 - baseOffset, 0)
        pushFlatToken(out, TokenKind.Math, TokenFlag.None, 0, i + 1 - baseOffset, close - baseOffset, 0)
        pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, close - baseOffset, close + 1 - baseOffset, 0)
        i = close + 1
        textRunStart = i
        continue
      }
      i++
      continue
    }

    // Image (![alt](url)) or Link ([text](url))
    if (ch === 0x5b || (ch === 0x21 && i + 1 < end && text.charCodeAt(i + 1) === 0x5b)) {
      const isImage = ch === 0x21
      const openBracket = isImage ? i + 1 : i
      const closeBracket = findNextByte(text, 0x5d, openBracket + 1, end)
      if (closeBracket !== -1 && closeBracket + 1 < end && text.charCodeAt(closeBracket + 1) === 0x28) {
        const closeParen = findNextByte(text, 0x29, closeBracket + 2, end)
        if (closeParen !== -1) {
          flushText(i)
          pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, i - baseOffset, openBracket + 1 - baseOffset, 0)
          if (closeBracket > openBracket + 1) {
            pushFlatToken(
              out,
              isImage ? TokenKind.Image : TokenKind.Link,
              TokenFlag.None,
              0,
              openBracket + 1 - baseOffset,
              closeBracket - baseOffset,
              0
            )
          }
          pushFlatToken(out, TokenKind.SyntaxMark, TokenFlag.HiddenSyntax, 0, closeBracket - baseOffset, closeParen + 1 - baseOffset, 0)
          i = closeParen + 1
          textRunStart = i
          continue
        }
      }
      i++
      continue
    }

    i++
  }

  flushText(end)
}

function isDelimiterChar(code: number): boolean {
  return (
    code === 0x2a || // *
    code === 0x5f || // _
    code === 0x60 || // `
    code === 0x7e || // ~
    code === 0x5b || // [
    code === 0x5d || // ]
    code === 0x28 || // (
    code === 0x29 || // )
    code === 0x24 || // $
    code === 0x21 || // !
    code === 0x5c    // \
  )
}

const localScratch: FlatTokenBuffer = {
  data: new Uint32Array(256 * TOKEN_STRIDE),
  count: 0
}

/**
 * Incrementally rescan only the enclosing safe plain-text window around an edit.
 * Falls back cleanly to a full linear O(N) pass only when delimiters are modified.
 */
export function rescanInlineRegion(
  prevText: string,
  nextText: string,
  editStart: number,
  editOldEnd: number,
  editNewEnd: number,
  out: FlatTokenBuffer
): IncrementalScanRange {
  // Check whether any edited character is a delimiter; if so, fall back to linear full scan
  let touchesDelimiter = false
  for (let i = editStart; i < editOldEnd; i++) {
    if (isDelimiterChar(prevText.charCodeAt(i))) {
      touchesDelimiter = true
      break
    }
  }
  if (!touchesDelimiter) {
    for (let i = editStart; i < editNewEnd; i++) {
      if (isDelimiterChar(nextText.charCodeAt(i))) {
        touchesDelimiter = true
        break
      }
    }
  }

  if (touchesDelimiter || out.count === 0) {
    scanInlineTokens(nextText, out)
    return {
      dirtyStart: editStart,
      dirtyEnd: editNewEnd,
      reparsedStart: 0,
      reparsedEnd: nextText.length,
      fullFallback: true
    }
  }

  const delta = editNewEnd - editOldEnd
  // Find the token covering [editStart, editOldEnd]
  let firstTok = -1
  let lastTok = -1
  for (let t = 0; t < out.count; t++) {
    const off = t * TOKEN_STRIDE
    const s = out.data[off + 1]
    const e = out.data[off + 2]
    if (e >= editStart && s <= editOldEnd) {
      if (firstTok === -1) firstTok = t
      lastTok = t
    }
  }

  if (firstTok === -1 || lastTok === -1) {
    scanInlineTokens(nextText, out)
    return {
      dirtyStart: editStart,
      dirtyEnd: editNewEnd,
      reparsedStart: 0,
      reparsedEnd: nextText.length,
      fullFallback: true
    }
  }

  // Fast single-token text edit: zero rescan, just shift trailing token offsets!
  if (firstTok === lastTok) {
    const off = firstTok * TOKEN_STRIDE
    const meta = out.data[off]
    const kind = unpackTokenKind(meta)
    const tokStart = out.data[off + 1]
    const tokEnd = out.data[off + 2]
    if (kind === TokenKind.Text && editStart >= tokStart && editOldEnd <= tokEnd) {
      out.data[off + 2] = tokEnd + delta
      for (let t = firstTok + 1; t < out.count; t++) {
        const to = t * TOKEN_STRIDE
        out.data[to + 1] += delta
        out.data[to + 2] += delta
      }
      return {
        dirtyStart: editStart,
        dirtyEnd: editNewEnd,
        reparsedStart: tokStart,
        reparsedEnd: tokEnd + delta,
        fullFallback: false
      }
    }
  }

  // Rescan only the narrow token window [windowStart, windowEnd]
  const windowStart = out.data[firstTok * TOKEN_STRIDE + 1]
  const windowEnd = out.data[lastTok * TOKEN_STRIDE + 2] + delta
  localScratch.count = 0
  scanInlineSlice(nextText, windowStart, windowEnd, localScratch, 0)

  // Rebuild only if count changed, preserving exact flags/depth
  const removedCount = lastTok - firstTok + 1
  const addedCount = localScratch.count
  const newCount = out.count - removedCount + addedCount

  if (addedCount === removedCount) {
    for (let t = 0; t < addedCount; t++) {
      const dst = (firstTok + t) * TOKEN_STRIDE
      const src = t * TOKEN_STRIDE
      out.data[dst] = localScratch.data[src]
      out.data[dst + 1] = localScratch.data[src + 1]
      out.data[dst + 2] = localScratch.data[src + 2]
      out.data[dst + 3] = localScratch.data[src + 3]
    }
    for (let t = lastTok + 1; t < out.count; t++) {
      const to = t * TOKEN_STRIDE
      out.data[to + 1] += delta
      out.data[to + 2] += delta
    }
  } else {
    const required = newCount * TOKEN_STRIDE
    if (required > out.data.length) {
      const grown = new Uint32Array(Math.max(out.data.length * 2, required))
      grown.set(out.data.subarray(0, out.count * TOKEN_STRIDE))
      out.data = grown
    }
    // Shift tail
    const tailStart = (lastTok + 1) * TOKEN_STRIDE
    const tailEnd = out.count * TOKEN_STRIDE
    const tailDest = (firstTok + addedCount) * TOKEN_STRIDE
    out.data.copyWithin(tailDest, tailStart, tailEnd)
    // Apply offset shift to moved tail
    for (let t = firstTok + addedCount; t < newCount; t++) {
      const to = t * TOKEN_STRIDE
      out.data[to + 1] += delta
      out.data[to + 2] += delta
    }
    // Write rescanned window
    for (let t = 0; t < addedCount; t++) {
      const dst = (firstTok + t) * TOKEN_STRIDE
      const src = t * TOKEN_STRIDE
      out.data[dst] = localScratch.data[src]
      out.data[dst + 1] = localScratch.data[src + 1]
      out.data[dst + 2] = localScratch.data[src + 2]
      out.data[dst + 3] = localScratch.data[src + 3]
    }
    out.count = newCount
  }

  void unpackTokenFlags
  void unpackTokenDepth
  return {
    dirtyStart: editStart,
    dirtyEnd: editNewEnd,
    reparsedStart: windowStart,
    reparsedEnd: windowEnd,
    fullFallback: false
  }
}
