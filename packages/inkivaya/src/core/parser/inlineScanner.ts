import {
  type BlockAuxTable,
  CodeHighlightCategory,
  type FlatTokenBuffer,
  TOKEN_STRIDE,
  TokenFlag,
  TokenKind,
  pushBlockAuxSpan,
  pushFlatToken,
  unpackTokenKind
} from './flatTokens'
import { type LinkRefRegistry } from './registries'

export interface IncrementalScanRange {
  readonly dirtyStart: number
  readonly dirtyEnd: number
  readonly reparsedStart: number
  readonly reparsedEnd: number
  readonly fullFallback: boolean
}

export interface InlineScanOptions {
  readonly aux?: BlockAuxTable
  readonly linkRefs?: LinkRefRegistry
  readonly strictDoubleTildeStrikethrough?: boolean
}

function findNextByte(text: string, ch: number, from: number, end: number): number {
  for (let i = from; i < end; i++) {
    if (text.charCodeAt(i) === ch) return i
  }
  return -1
}

function buildBracketMatchMap(text: string, from: number, end: number): Map<number, number> {
  const map = new Map<number, number>()
  const stack: number[] = []
  for (let i = from; i < end; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x5c) {
      i++
      continue
    }
    if (code === 0x5b) {
      stack.push(i)
    } else if (code === 0x5d) {
      const open = stack.pop()
      if (open !== undefined) map.set(open, i)
    }
  }
  return map
}

function findMatchingCloseBracketFast(
  text: string,
  openIdx: number,
  end: number,
  getMap: () => Map<number, number>
): number {
  for (let i = openIdx + 1; i < end; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x5c) {
      i++
      continue
    }
    if (code === 0x5b) {
      return getMap().get(openIdx) ?? -1
    }
    if (code === 0x5d) {
      return i
    }
  }
  return -1
}

type BacktickSkipFn = (runLen: number, from: number) => number

function findClosingRun(
  text: string,
  ch: number,
  runLen: number,
  from: number,
  end: number,
  findBacktick?: BacktickSkipFn
): number {
  let i = from
  while (i + runLen <= end) {
    const code = text.charCodeAt(i)
    if (code === 0x5c) {
      i += 2
      continue
    }
    if (code === 0x60 && ch !== 0x60 && findBacktick) {
      let bRun = 1
      while (i + bRun < end && text.charCodeAt(i + bRun) === 0x60) bRun++
      const bClose = findBacktick(bRun, i + bRun)
      if (bClose !== -1) {
        i = bClose + bRun
        continue
      }
      i += bRun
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
        if (
          i + runLen === end ||
          text.charCodeAt(i + runLen) !== ch ||
          (ch === 0x2a && runLen === 2)
        ) {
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

function findNextByteOutsideCodeSpan(
  text: string,
  ch: number,
  from: number,
  end: number,
  findBacktick: BacktickSkipFn
): number {
  let i = from
  while (i < end) {
    const code = text.charCodeAt(i)
    if (code === 0x5c) {
      i += 2
      continue
    }
    if (code === 0x60) {
      let bRun = 1
      while (i + bRun < end && text.charCodeAt(i + bRun) === 0x60) bRun++
      const bClose = findBacktick(bRun, i + bRun)
      if (bClose !== -1) {
        i = bClose + bRun
        continue
      }
      i += bRun
      continue
    }
    if (code === ch) return i
    i++
  }
  return -1
}

function findClosingBacktickRun(text: string, runLen: number, from: number, end: number): number {
  let i = from
  while (i < end) {
    if (text.charCodeAt(i) === 0x60) {
      let len = 1
      while (i + len < end && text.charCodeAt(i + len) === 0x60) len++
      if (len === runLen) return i
      i += len
      continue
    }
    i++
  }
  return -1
}

function isAsciiAlpha(ch: number): boolean {
  return (ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a)
}

function isAsciiAlnum(ch: number): boolean {
  return isAsciiAlpha(ch) || (ch >= 0x30 && ch <= 0x39)
}

function isIdentChar(ch: number): boolean {
  return isAsciiAlnum(ch) || ch === 0x5f || ch === 0x24
}

function isEmphasisWhitespace(ch: number): boolean {
  return ch === 0 || ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x0c || ch === 0xa0
}

function isAsciiPunctuation(ch: number): boolean {
  return (
    (ch >= 0x21 && ch <= 0x2f) ||
    (ch >= 0x3a && ch <= 0x40) ||
    (ch >= 0x5b && ch <= 0x60) ||
    (ch >= 0x7b && ch <= 0x7e)
  )
}

/**
 * CommonMark §6.2 left/right-flanking delimiter rules for `_` runs.
 * Intraword underscores (e.g. `foo_bar_baz`, `a_b_`, `_a_b`) return false.
 */
function canOpenUnderscore(text: string, pos: number, runLen: number, start: number, end: number): boolean {
  const before = pos > start ? text.charCodeAt(pos - 1) : 0
  const after = pos + runLen < end ? text.charCodeAt(pos + runLen) : 0
  const beforeWs = isEmphasisWhitespace(before)
  const afterWs = isEmphasisWhitespace(after)
  const beforePunct = !beforeWs && isAsciiPunctuation(before)
  const afterPunct = !afterWs && isAsciiPunctuation(after)
  const leftFlanking = !afterWs && (!afterPunct || beforeWs || beforePunct)
  const rightFlanking = !beforeWs && (!beforePunct || afterWs || afterPunct)
  return leftFlanking && (!rightFlanking || beforePunct)
}

function canCloseUnderscore(text: string, pos: number, runLen: number, start: number, end: number): boolean {
  const before = pos > start ? text.charCodeAt(pos - 1) : 0
  const after = pos + runLen < end ? text.charCodeAt(pos + runLen) : 0
  const beforeWs = isEmphasisWhitespace(before)
  const afterWs = isEmphasisWhitespace(after)
  const beforePunct = !beforeWs && isAsciiPunctuation(before)
  const afterPunct = !afterWs && isAsciiPunctuation(after)
  const leftFlanking = !afterWs && (!afterPunct || beforeWs || beforePunct)
  const rightFlanking = !beforeWs && (!beforePunct || afterWs || afterPunct)
  return rightFlanking && (!leftFlanking || afterPunct)
}

function findClosingUnderscoreRun(
  text: string,
  runLen: number,
  from: number,
  start: number,
  end: number,
  findBacktick?: BacktickSkipFn
): number {
  let pos = from
  while (pos < end) {
    const candidate = findClosingRun(text, 0x5f, runLen, pos, end, findBacktick)
    if (candidate === -1) return -1
    if (canCloseUnderscore(text, candidate, runLen, start, end)) {
      return candidate
    }
    pos = candidate + runLen
  }
  return -1
}

/**
 * Finds the closing `)` for a CommonMark inline link destination allowing balanced parens.
 */
function parseLinkDestBounds(
  text: string,
  from: number,
  end: number
): { urlStart: number; urlEnd: number; titleStart: number; titleEnd: number; closeParen: number } | null {
  let k = from
  while (k < end && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09 || text.charCodeAt(k) === 0x0a)) k++
  if (k >= end) return null

  let urlStart = k
  let urlEnd: number
  if (text.charCodeAt(k) === 0x3c) {
    urlStart = k + 1
    let c = urlStart
    while (c < end && text.charCodeAt(c) !== 0x3e && text.charCodeAt(c) !== 0x0a) {
      if (text.charCodeAt(c) === 0x5c && c + 1 < end) c++
      c++
    }
    if (c >= end || text.charCodeAt(c) !== 0x3e) return null
    urlEnd = c
    k = c + 1
  } else {
    let depth = 0
    while (k < end) {
      const c = text.charCodeAt(k)
      if (c === 0x5c && k + 1 < end) {
        k += 2
        continue
      }
      if (c === 0x28) {
        depth++
        k++
        continue
      }
      if (c === 0x29) {
        if (depth === 0) break
        depth--
        k++
        continue
      }
      if (c === 0x20 || c === 0x09 || c === 0x0a) break
      k++
    }
    urlEnd = k
  }

  let titleStart = 0
  let titleEnd = 0
  while (k < end && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09 || text.charCodeAt(k) === 0x0a)) k++
  if (k < end && (text.charCodeAt(k) === 0x22 || text.charCodeAt(k) === 0x27 || text.charCodeAt(k) === 0x28)) {
    const q = text.charCodeAt(k)
    const closeQ = q === 0x28 ? 0x29 : q
    titleStart = k + 1
    let t = titleStart
    while (t < end && text.charCodeAt(t) !== closeQ) {
      if (text.charCodeAt(t) === 0x5c && t + 1 < end) t++
      t++
    }
    if (t >= end || text.charCodeAt(t) !== closeQ) return null
    titleEnd = t
    k = t + 1
    while (k < end && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09 || text.charCodeAt(k) === 0x0a)) k++
  }

  if (k >= end || text.charCodeAt(k) !== 0x29) return null
  return { urlStart, urlEnd, titleStart, titleEnd, closeParen: k }
}

/**
 * Matches `<scheme:...>` / `<email>` autolinks or `<br>` / `<br/>` / simple inline HTML tags.
 */
function tryParseAngleConstruct(
  text: string,
  pos: number,
  end: number
): { kind: TokenKind; endPos: number } | null {
  // Check `<br>` / `<br/>` / `<br />`
  if (pos + 3 < end) {
    const c1 = text.charCodeAt(pos + 1) | 0x20
    const c2 = text.charCodeAt(pos + 2) | 0x20
    if (c1 === 0x62 && c2 === 0x72) {
      let k = pos + 3
      while (k < end && text.charCodeAt(k) === 0x20) k++
      if (k < end && text.charCodeAt(k) === 0x2f) k++
      if (k < end && text.charCodeAt(k) === 0x3e) {
        return { kind: TokenKind.HardBreak, endPos: k + 1 }
      }
    }
  }

  const close = findNextByte(text, 0x3e, pos + 1, Math.min(end, pos + 256))
  if (close === -1 || close === pos + 1) return null

  const innerStart = pos + 1
  const innerLen = close - innerStart
  const first = text.charCodeAt(innerStart)

  // Autolink URL: scheme://... or scheme:...
  if (isAsciiAlpha(first)) {
    let colon = -1
    let hasAt = false
    let hasWs = false
    for (let k = innerStart; k < close; k++) {
      const c = text.charCodeAt(k)
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x3c) {
        hasWs = true
        break
      }
      if (c === 0x3a && colon === -1) colon = k
      if (c === 0x40) hasAt = true
    }
    if (!hasWs && colon > innerStart + 1 && colon - innerStart <= 32) {
      let validScheme = true
      for (let k = innerStart + 1; k < colon; k++) {
        const c = text.charCodeAt(k)
        if (!isAsciiAlnum(c) && c !== 0x2b && c !== 0x2e && c !== 0x2d) {
          validScheme = false
          break
        }
      }
      if (validScheme) {
        return { kind: TokenKind.Autolink, endPos: close + 1 }
      }
    }
    if (!hasWs && hasAt && innerLen >= 5) {
      return { kind: TokenKind.Autolink, endPos: close + 1 }
    }
  }

  // Inline HTML open/close tag (e.g. `<kbd>`, `</kbd>`, `<mark>`)
  const isCloseTag = first === 0x2f
  const tagStart = isCloseTag ? innerStart + 1 : innerStart
  if (tagStart < close && isAsciiAlpha(text.charCodeAt(tagStart))) {
    let k = tagStart + 1
    while (k < close && (isAsciiAlnum(text.charCodeAt(k)) || text.charCodeAt(k) === 0x2d)) k++
    if (k === close || text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x2f) {
      return { kind: TokenKind.HtmlInline, endPos: close + 1 }
    }
  }

  return null
}

/**
 * Single-pass deterministic O(N) linear inline scanner.
 * Strictly zero regexes — immune to catastrophic backtracking on 4,000-char CJK paragraphs.
 * Writes stride-4 Uint32 tuples directly into `out`.
 */
export function scanInlineTokens(
  text: string,
  out: FlatTokenBuffer,
  options?: InlineScanOptions
): FlatTokenBuffer {
  out.count = 0
  scanInlineSlice(
    text,
    0,
    text.length,
    out,
    0,
    options?.aux,
    options?.linkRefs,
    options?.strictDoubleTildeStrikethrough === true
  )
  return out
}

function scanInlineSlice(
  text: string,
  start: number,
  end: number,
  out: FlatTokenBuffer,
  baseOffset: number,
  aux?: BlockAuxTable,
  linkRefs?: LinkRefRegistry,
  strictDoubleTilde = false
): void {
  let i = start
  let textRunStart = start

  // Monotonic per-slice sentinel caches guarantee strictly O(L) worst-case scanning
  // on pathological unclosed *, _, ~~, `, $, and [ inputs without changing token semantics.
  let closeStar1 = -2
  let closeStar2 = -2
  let closeStar3 = -2
  let closeUnderscore1 = -2
  let closeUnderscore2 = -2
  let closeUnderscore3 = -2
  let closeTilde2 = -2
  let closeEq2 = -2
  let cachedDollar = -2
  let lastCloseBracketInRange: number | null = null
  let bracketMatchMap: Map<number, number> | null = null
  let cachedCloseRef = -2
  let lastFailedDestCloseBracket = -1
  let backtickIndex: Map<number, number[]> | null = null
  let missingBacktickMask = 0

  const findNextBacktickRun = (runLen: number, from: number): number => {
    if (backtickIndex !== null) {
      const positions = backtickIndex.get(runLen)
      if (!positions || positions.length === 0) return -1
      let lo = 0
      let hi = positions.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (positions[mid] < from) lo = mid + 1
        else hi = mid
      }
      return lo < positions.length ? positions[lo] : -1
    }
    if (runLen < 32 && (missingBacktickMask & (1 << runLen)) !== 0) return -1

    // Fast bounded probe for typical short code spans (avoids Map alloc on common inputs)
    const probeEnd = Math.min(end, from + 64)
    const quick = findClosingBacktickRun(text, runLen, from, probeEnd)
    if (quick !== -1 && (quick + runLen >= end || text.charCodeAt(quick + runLen) !== 0x60)) {
      return quick
    }
    if (probeEnd >= end) {
      if (runLen < 32) missingBacktickMask |= 1 << runLen
      return -1
    }

    // Build exact-run-length index once over the full slice so arbitrary `from` binary-searches work
    const index = new Map<number, number[]>()
    let k = start
    while (k < end) {
      if (text.charCodeAt(k) === 0x60) {
        let len = 1
        while (k + len < end && text.charCodeAt(k + len) === 0x60) len++
        let arr = index.get(len)
        if (!arr) {
          arr = []
          index.set(len, arr)
        }
        arr.push(k)
        k += len
        continue
      }
      k++
    }
    backtickIndex = index
    const positions = index.get(runLen)
    if (!positions || positions.length === 0) return -1
    let lo = 0
    let hi = positions.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (positions[mid] < from) lo = mid + 1
      else hi = mid
    }
    return lo < positions.length ? positions[lo] : -1
  }

  const findNextCachedRun = (ch: number, runLen: number, from: number): number => {
    if (ch === 0x2a) {
      if (runLen === 3) {
        if (closeStar3 === -1) return -1
        if (closeStar3 === -2 || closeStar3 < from) {
          closeStar3 = findClosingRun(text, 0x2a, 3, from, end, findNextBacktickRun)
        }
        return closeStar3
      }
      if (runLen === 2) {
        if (closeStar2 === -1) return -1
        if (closeStar2 === -2 || closeStar2 < from) {
          closeStar2 = findClosingRun(text, 0x2a, 2, from, end, findNextBacktickRun)
        }
        return closeStar2
      }
      if (closeStar1 === -1) return -1
      if (closeStar1 === -2 || closeStar1 < from) {
        closeStar1 = findClosingRun(text, 0x2a, 1, from, end, findNextBacktickRun)
      }
      return closeStar1
    }
    if (ch === 0x5f) {
      if (runLen === 3) {
        if (closeUnderscore3 === -1) return -1
        if (closeUnderscore3 === -2 || closeUnderscore3 < from) {
          closeUnderscore3 = findClosingRun(text, 0x5f, 3, from, end, findNextBacktickRun)
        }
        return closeUnderscore3
      }
      if (runLen === 2) {
        if (closeUnderscore2 === -1) return -1
        if (closeUnderscore2 === -2 || closeUnderscore2 < from) {
          closeUnderscore2 = findClosingRun(text, 0x5f, 2, from, end, findNextBacktickRun)
        }
        return closeUnderscore2
      }
      if (closeUnderscore1 === -1) return -1
      if (closeUnderscore1 === -2 || closeUnderscore1 < from) {
        closeUnderscore1 = findClosingRun(text, 0x5f, 1, from, end, findNextBacktickRun)
      }
      return closeUnderscore1
    }
    if (ch === 0x3d) {
      if (closeEq2 === -1) return -1
      if (closeEq2 === -2 || closeEq2 < from) {
        closeEq2 = findClosingRun(text, 0x3d, 2, from, end, findNextBacktickRun)
      }
      return closeEq2
    }
    if (closeTilde2 === -1) return -1
    if (closeTilde2 === -2 || closeTilde2 < from) {
      closeTilde2 = findClosingRun(text, 0x7e, 2, from, end, findNextBacktickRun)
    }
    return closeTilde2
  }

  const findNextCachedUnderscoreRun = (runLen: number, from: number): number => {
    if (runLen === 3) {
      if (closeUnderscore3 === -1) return -1
      if (closeUnderscore3 === -2 || closeUnderscore3 < from) {
        closeUnderscore3 = findClosingUnderscoreRun(text, 3, from, start, end, findNextBacktickRun)
      }
      return closeUnderscore3
    }
    if (runLen === 2) {
      if (closeUnderscore2 === -1) return -1
      if (closeUnderscore2 === -2 || closeUnderscore2 < from) {
        closeUnderscore2 = findClosingUnderscoreRun(text, 2, from, start, end, findNextBacktickRun)
      }
      return closeUnderscore2
    }
    if (closeUnderscore1 === -1) return -1
    if (closeUnderscore1 === -2 || closeUnderscore1 < from) {
      closeUnderscore1 = findClosingUnderscoreRun(text, 1, from, start, end, findNextBacktickRun)
    }
    return closeUnderscore1
  }

  const flushText = (runEnd: number): void => {
    if (runEnd > textRunStart) {
      pushFlatToken(out, TokenKind.Text, TokenFlag.None, 0, textRunStart - baseOffset, runEnd - baseOffset, 0)
    }
  }

  while (i < end) {
    const ch = text.charCodeAt(i)

    // Backslash escape or hard line break (`\` + `\n`)
    if (ch === 0x5c && i + 1 < end) {
      if (text.charCodeAt(i + 1) === 0x0a) {
        flushText(i)
        pushFlatToken(out, TokenKind.HardBreak, TokenFlag.None, 0, i - baseOffset, i + 2 - baseOffset, 0)
        i += 2
        textRunStart = i
        continue
      }
      i += 2
      continue
    }

    // Two or more trailing spaces before `\n` -> HardBreak
    if (ch === 0x20 && i + 2 < end && text.charCodeAt(i + 1) === 0x20) {
      let sp = i + 2
      while (sp < end && text.charCodeAt(sp) === 0x20) sp++
      if (sp < end && text.charCodeAt(sp) === 0x0a) {
        flushText(i)
        pushFlatToken(out, TokenKind.HardBreak, TokenFlag.None, 0, i - baseOffset, sp + 1 - baseOffset, 0)
        i = sp + 1
        textRunStart = i
        continue
      }
    }

    // Angle-bracket constructs: <br>, <https://...>, <email>, inline HTML tags
    if (ch === 0x3c) {
      const parsed = tryParseAngleConstruct(text, i, end)
      if (parsed) {
        flushText(i)
        pushFlatToken(out, parsed.kind, TokenFlag.None, 0, i - baseOffset, parsed.endPos - baseOffset, 0)
        i = parsed.endPos
        textRunStart = i
        continue
      }
      i++
      continue
    }

    // Inline code span: `...` or ``...`` (exact N-backtick match)
    if (ch === 0x60) {
      let run = 1
      while (i + run < end && text.charCodeAt(i + run) === 0x60) run++
      const close = findNextBacktickRun(run, i + run)
      if (close !== -1) {
        flushText(i)
        pushFlatToken(
          out,
          TokenKind.SyntaxMark,
          TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
          0,
          i - baseOffset,
          i + run - baseOffset,
          0
        )
        if (close > i + run) {
          pushFlatToken(out, TokenKind.Code, TokenFlag.None, 0, i + run - baseOffset, close - baseOffset, 0)
        }
        pushFlatToken(
          out,
          TokenKind.SyntaxMark,
          TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
          0,
          close - baseOffset,
          close + run - baseOffset,
          0
        )
        i = close + run
        textRunStart = i
        continue
      }
      i += run
      continue
    }

    // Strong+Em (***/___), Strong (** / __), or Em (* / _)
    if (ch === 0x2a || ch === 0x5f) {
      let run = 1
      while (i + run < end && text.charCodeAt(i + run) === ch) run++
      const isUnderscore = ch === 0x5f
      if (run >= 3 && (!isUnderscore || canOpenUnderscore(text, i, 3, start, end))) {
        const close = isUnderscore
          ? findNextCachedUnderscoreRun(3, i + 3)
          : findNextCachedRun(ch, 3, i + 3)
        if (close !== -1 && close > i + 3) {
          flushText(i)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
            1,
            i - baseOffset,
            i + 3 - baseOffset,
            0
          )
          pushFlatToken(
            out,
            TokenKind.Strong,
            TokenFlag.NestedEm,
            1,
            i + 3 - baseOffset,
            close - baseOffset,
            0
          )
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
            1,
            close - baseOffset,
            close + 3 - baseOffset,
            0
          )
          i = close + 3
          textRunStart = i
          continue
        }
      }
      if (run >= 2 && (!isUnderscore || canOpenUnderscore(text, i, 2, start, end))) {
        const close = isUnderscore
          ? findNextCachedUnderscoreRun(2, i + 2)
          : findNextCachedRun(ch, 2, i + 2)
        if (close !== -1 && close > i + 2) {
          flushText(i)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
            1,
            i - baseOffset,
            i + 2 - baseOffset,
            0
          )
          pushFlatToken(out, TokenKind.Strong, TokenFlag.None, 1, i + 2 - baseOffset, close - baseOffset, 0)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
            1,
            close - baseOffset,
            close + 2 - baseOffset,
            0
          )
          i = close + 2
          textRunStart = i
          continue
        }
      }
      if (!isUnderscore || canOpenUnderscore(text, i, 1, start, end)) {
        const close = isUnderscore
          ? findNextCachedUnderscoreRun(1, i + 1)
          : findNextCachedRun(ch, 1, i + 1)
        if (close !== -1 && close > i + 1) {
          flushText(i)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
            1,
            i - baseOffset,
            i + 1 - baseOffset,
            0
          )
          pushFlatToken(out, TokenKind.Em, TokenFlag.None, 1, i + 1 - baseOffset, close - baseOffset, 0)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
            1,
            close - baseOffset,
            close + 1 - baseOffset,
            0
          )
          i = close + 1
          textRunStart = i
          continue
        }
      }
      i += run
      continue
    }

    // Strikethrough (~~...~~) or Subscript (~...~)
    if (ch === 0x7e) {
      let tildeRun = 1
      while (i + tildeRun < end && text.charCodeAt(i + tildeRun) === 0x7e) {
        tildeRun++
      }
      // GFM aligns with CommonMark/cmGfmParser: tilde runs > 2 are literal text,
      // never asymmetric ~~...~~~ strikethrough or fallback ~...~ subscript.
      if (tildeRun > 2) {
        i += tildeRun
        continue
      }
      if (tildeRun === 2) {
        const close = findNextCachedRun(0x7e, 2, i + 2)
        if (close !== -1 && close > i + 2) {
          flushText(i)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
            1,
            i - baseOffset,
            i + 2 - baseOffset,
            0
          )
          pushFlatToken(out, TokenKind.Strike, TokenFlag.None, 1, i + 2 - baseOffset, close - baseOffset, 0)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
            1,
            close - baseOffset,
            close + 2 - baseOffset,
            0
          )
          i = close + 2
          textRunStart = i
          continue
        }
        i += 2
        continue
      }
      // Single-tilde subscript: ~sub~ (no spaces inside), disabled in strict double-tilde mode
      if (!strictDoubleTilde && i + 1 < end && text.charCodeAt(i + 1) !== 0x20 && text.charCodeAt(i + 1) !== 0x7e) {
        let close = -1
        for (let k = i + 1; k < Math.min(end, i + 64); k++) {
          const c = text.charCodeAt(k)
          if (c === 0x20 || c === 0x0a) break
          if (c === 0x7e) {
            close = k
            break
          }
        }
        if (close > i + 1) {
          flushText(i)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
            0,
            i - baseOffset,
            i + 1 - baseOffset,
            0
          )
          pushFlatToken(out, TokenKind.Sub, TokenFlag.None, 0, i + 1 - baseOffset, close - baseOffset, 0)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
            0,
            close - baseOffset,
            close + 1 - baseOffset,
            0
          )
          i = close + 1
          textRunStart = i
          continue
        }
      }
      i++
      continue
    }

    // Superscript: ^sup^
    if (ch === 0x5e && i + 1 < end && text.charCodeAt(i + 1) !== 0x20 && text.charCodeAt(i + 1) !== 0x5e) {
      let close = -1
      for (let k = i + 1; k < Math.min(end, i + 64); k++) {
        const c = text.charCodeAt(k)
        if (c === 0x20 || c === 0x0a) break
        if (c === 0x5e) {
          close = k
          break
        }
      }
      if (close > i + 1) {
        flushText(i)
        pushFlatToken(
          out,
          TokenKind.SyntaxMark,
          TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
          0,
          i - baseOffset,
          i + 1 - baseOffset,
          0
        )
        pushFlatToken(out, TokenKind.Sup, TokenFlag.None, 0, i + 1 - baseOffset, close - baseOffset, 0)
        pushFlatToken(
          out,
          TokenKind.SyntaxMark,
          TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
          0,
          close - baseOffset,
          close + 1 - baseOffset,
          0
        )
        i = close + 1
        textRunStart = i
        continue
      }
      i++
      continue
    }

    // Highlight (==...==)
    if (ch === 0x3d && i + 1 < end && text.charCodeAt(i + 1) === 0x3d) {
      const close = findNextCachedRun(0x3d, 2, i + 2)
      if (close !== -1 && close > i + 2) {
        flushText(i)
        pushFlatToken(
          out,
          TokenKind.SyntaxMark,
          TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
          1,
          i - baseOffset,
          i + 2 - baseOffset,
          0
        )
        pushFlatToken(
          out,
          TokenKind.HighlightToken,
          TokenFlag.None,
          1,
          i + 2 - baseOffset,
          close - baseOffset,
          0
        )
        pushFlatToken(
          out,
          TokenKind.SyntaxMark,
          TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
          1,
          close - baseOffset,
          close + 2 - baseOffset,
          0
        )
        i = close + 2
        textRunStart = i
        continue
      }
      i += 2
      continue
    }

    // Inline math: $...$
    if (ch === 0x24 && i + 1 < end) {
      if (text.charCodeAt(i + 1) === 0x24) {
        let dRun = 2
        while (i + dRun < end && text.charCodeAt(i + dRun) === 0x24) dRun++
        i += dRun
        continue
      }
      if (text.charCodeAt(i + 1) !== 0x20) {
        if (cachedDollar !== -1 && (cachedDollar === -2 || cachedDollar < i + 1)) {
          cachedDollar = findNextByteOutsideCodeSpan(text, 0x24, i + 1, end, findNextBacktickRun)
        }
        const close = cachedDollar
        if (close !== -1 && close > i + 1 && text.charCodeAt(close - 1) !== 0x20) {
          flushText(i)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
            0,
            i - baseOffset,
            i + 1 - baseOffset,
            0
          )
          pushFlatToken(out, TokenKind.Math, TokenFlag.None, 0, i + 1 - baseOffset, close - baseOffset, 0)
          pushFlatToken(
            out,
            TokenKind.SyntaxMark,
            TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
            0,
            close - baseOffset,
            close + 1 - baseOffset,
            0
          )
          i = close + 1
          textRunStart = i
          continue
        }
      }
      i++
      continue
    }

    // FootnoteRef ([^id]), Image (![alt](url)), Link ([text](url) or reference link)
    if (ch === 0x5b || (ch === 0x21 && i + 1 < end && text.charCodeAt(i + 1) === 0x5b)) {
      const isImage = ch === 0x21
      const openBracket = isImage ? i + 1 : i

      // FootnoteRef: [^id]
      if (!isImage && openBracket + 2 < end && text.charCodeAt(openBracket + 1) === 0x5e) {
        const closeFn = findNextByte(text, 0x5d, openBracket + 2, Math.min(end, openBracket + 64))
        if (closeFn > openBracket + 2) {
          let validId = true
          for (let k = openBracket + 2; k < closeFn; k++) {
            const c = text.charCodeAt(k)
            if (c === 0x20 || c === 0x09 || c === 0x0a) {
              validId = false
              break
            }
          }
          if (validId) {
            flushText(i)
            pushFlatToken(out, TokenKind.FootnoteRef, TokenFlag.None, 0, i - baseOffset, closeFn + 1 - baseOffset, 0)
            i = closeFn + 1
            textRunStart = i
            continue
          }
        }
      }

      if (lastCloseBracketInRange === null) {
        lastCloseBracketInRange = -1
        for (let k = end - 1; k >= openBracket + 1; k--) {
          if (text.charCodeAt(k) === 0x5d) {
            lastCloseBracketInRange = k
            break
          }
        }
      }
      const searchEnd = lastCloseBracketInRange + 1
      const closeBracket =
        openBracket + 1 <= lastCloseBracketInRange
          ? findMatchingCloseBracketFast(text, openBracket, searchEnd, () => {
            if (!bracketMatchMap) {
              bracketMatchMap = buildBracketMatchMap(text, openBracket, searchEnd)
            }
            return bracketMatchMap
          })
          : -1
      if (closeBracket !== -1) {
        if (closeBracket + 1 < end && text.charCodeAt(closeBracket + 1) === 0x28) {
          const dest =
            closeBracket === lastFailedDestCloseBracket
              ? null
              : parseLinkDestBounds(text, closeBracket + 2, end)
          if (!dest) {
            lastFailedDestCloseBracket = closeBracket
          } else {
            const auxIdx = aux
              ? pushBlockAuxSpan(aux, dest.urlStart, dest.urlEnd, dest.titleStart, dest.titleEnd)
              : 0
            flushText(i)
            pushFlatToken(
              out,
              TokenKind.SyntaxMark,
              TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
              0,
              i - baseOffset,
              openBracket + 1 - baseOffset,
              0
            )
            if (closeBracket > openBracket + 1) {
              pushFlatToken(
                out,
                isImage ? TokenKind.Image : TokenKind.Link,
                TokenFlag.None,
                0,
                openBracket + 1 - baseOffset,
                closeBracket - baseOffset,
                auxIdx
              )
            }
            pushFlatToken(
              out,
              TokenKind.SyntaxMark,
              TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
              0,
              closeBracket - baseOffset,
              dest.closeParen + 1 - baseOffset,
              auxIdx
            )
            i = dest.closeParen + 1
            textRunStart = i
            continue
          }
        } else if (linkRefs && linkRefs.size > 0) {
          // Reference link: [text][ref] / [text][] / [text]
          let refEnd = closeBracket + 1
          let refLabel = text.slice(openBracket + 1, closeBracket)
          if (closeBracket + 1 < end && text.charCodeAt(closeBracket + 1) === 0x5b) {
            if (cachedCloseRef !== -1 && (cachedCloseRef === -2 || cachedCloseRef < closeBracket + 2)) {
              cachedCloseRef = findNextByte(text, 0x5d, closeBracket + 2, end)
            }
            const closeRef = cachedCloseRef
            if (closeRef !== -1) {
              if (closeRef > closeBracket + 2) {
                refLabel = text.slice(closeBracket + 2, closeRef)
              }
              refEnd = closeRef + 1
            }
          }
          if (linkRefs.has(refLabel)) {
            flushText(i)
            pushFlatToken(
              out,
              TokenKind.SyntaxMark,
              TokenFlag.HiddenSyntax | TokenFlag.OpenMark,
              0,
              i - baseOffset,
              openBracket + 1 - baseOffset,
              0
            )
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
            pushFlatToken(
              out,
              TokenKind.SyntaxMark,
              TokenFlag.HiddenSyntax | TokenFlag.CloseMark,
              0,
              closeBracket - baseOffset,
              refEnd - baseOffset,
              0
            )
            i = refEnd
            textRunStart = i
            continue
          }
        }
      }
      i++
      continue
    }

    i++
  }

  flushText(end)
}

const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
  'switch', 'case', 'break', 'continue', 'import', 'export', 'from', 'default',
  'class', 'interface', 'type', 'enum', 'extends', 'implements', 'new', 'async',
  'await', 'try', 'catch', 'finally', 'throw', 'true', 'false', 'null', 'undefined',
  'def', 'fn', 'pub', 'struct', 'impl', 'match', 'in', 'of', 'typeof', 'void'
])

/**
 * Lightweight single-line O(N) lexical code highlighter (keyword / string / comment / number).
 * Writes `TokenKind.HighlightToken` with `auxIndex` = `CodeHighlightCategory`.
 */
export function scanCodeLineTokens(line: string, _lang: string, out: FlatTokenBuffer): FlatTokenBuffer {
  out.count = 0
  const n = line.length
  let i = 0
  while (i < n) {
    const ch = line.charCodeAt(i)
    // Line comment `//` or `#` (Python/Shell)
    if (
      (ch === 0x2f && i + 1 < n && line.charCodeAt(i + 1) === 0x2f) ||
      (ch === 0x23 && (i === 0 || line.charCodeAt(i - 1) === 0x20))
    ) {
      pushFlatToken(out, TokenKind.HighlightToken, TokenFlag.None, 0, i, n, CodeHighlightCategory.Comment)
      return out
    }
    // String literal
    if (ch === 0x22 || ch === 0x27 || ch === 0x60) {
      let j = i + 1
      while (j < n) {
        if (line.charCodeAt(j) === 0x5c && j + 1 < n) {
          j += 2
          continue
        }
        if (line.charCodeAt(j) === ch) {
          j++
          break
        }
        j++
      }
      pushFlatToken(out, TokenKind.HighlightToken, TokenFlag.None, 0, i, j, CodeHighlightCategory.String)
      i = j
      continue
    }
    // Number literal
    if (ch >= 0x30 && ch <= 0x39) {
      let j = i + 1
      while (j < n && (isAsciiAlnum(line.charCodeAt(j)) || line.charCodeAt(j) === 0x2e || line.charCodeAt(j) === 0x5f)) {
        j++
      }
      pushFlatToken(out, TokenKind.HighlightToken, TokenFlag.None, 0, i, j, CodeHighlightCategory.Number)
      i = j
      continue
    }
    // Identifier / keyword
    if (isAsciiAlpha(ch) || ch === 0x5f || ch === 0x24) {
      let j = i + 1
      while (j < n && isIdentChar(line.charCodeAt(j))) j++
      const word = line.slice(i, j)
      if (CODE_KEYWORDS.has(word)) {
        pushFlatToken(out, TokenKind.HighlightToken, TokenFlag.None, 0, i, j, CodeHighlightCategory.Keyword)
      } else {
        pushFlatToken(out, TokenKind.Text, TokenFlag.None, 0, i, j, CodeHighlightCategory.Plain)
      }
      i = j
      continue
    }
    const start = i
    i++
    while (
      i < n &&
      line.charCodeAt(i) !== 0x2f &&
      line.charCodeAt(i) !== 0x23 &&
      line.charCodeAt(i) !== 0x22 &&
      line.charCodeAt(i) !== 0x27 &&
      line.charCodeAt(i) !== 0x60 &&
      !(line.charCodeAt(i) >= 0x30 && line.charCodeAt(i) <= 0x39) &&
      !isAsciiAlpha(line.charCodeAt(i))
    ) {
      i++
    }
    pushFlatToken(out, TokenKind.Text, TokenFlag.None, 0, start, i, CodeHighlightCategory.Plain)
  }
  return out
}

function isDelimiterChar(code: number): boolean {
  return (
    code === 0x2a || // *
    code === 0x5f || // _
    code === 0x60 || // `
    code === 0x7e || // ~
    code === 0x3d || // =
    code === 0x5e || // ^
    code === 0x5b || // [
    code === 0x5d || // ]
    code === 0x28 || // (
    code === 0x29 || // )
    code === 0x24 || // $
    code === 0x21 || // !
    code === 0x3c || // <
    code === 0x3e || // >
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
  out: FlatTokenBuffer,
  options?: InlineScanOptions
): IncrementalScanRange {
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

  if (!touchesDelimiter) {
    let touchesWhitespace = false
    for (let i = editStart; i < editOldEnd; i++) {
      const c = prevText.charCodeAt(i)
      if (c === 0x20 || c === 0x09 || c === 0x0a) {
        touchesWhitespace = true
        break
      }
    }
    if (!touchesWhitespace) {
      for (let i = editStart; i < editNewEnd; i++) {
        const c = nextText.charCodeAt(i)
        if (c === 0x20 || c === 0x09 || c === 0x0a) {
          touchesWhitespace = true
          break
        }
      }
    }
    if (touchesWhitespace) {
      if (editStart > 0 && isDelimiterChar(prevText.charCodeAt(editStart - 1))) {
        touchesDelimiter = true
      } else if (editOldEnd < prevText.length && isDelimiterChar(prevText.charCodeAt(editOldEnd))) {
        touchesDelimiter = true
      } else if (editStart > 0 && isDelimiterChar(nextText.charCodeAt(editStart - 1))) {
        touchesDelimiter = true
      } else if (editNewEnd < nextText.length && isDelimiterChar(nextText.charCodeAt(editNewEnd))) {
        touchesDelimiter = true
      }
    }
  }

  if (touchesDelimiter || out.count === 0) {
    scanInlineTokens(nextText, out, options)
    return {
      dirtyStart: editStart,
      dirtyEnd: editNewEnd,
      reparsedStart: 0,
      reparsedEnd: nextText.length,
      fullFallback: true
    }
  }

  const delta = editNewEnd - editOldEnd
  let firstTok = -1
  let lastTok = -1
  let touchesWhitespaceInNonText = false
  let editHasWhitespace = false
  for (let i = editStart; i < editOldEnd; i++) {
    const c = prevText.charCodeAt(i)
    if (c === 0x20 || c === 0x09 || c === 0x0a) {
      editHasWhitespace = true
      break
    }
  }
  if (!editHasWhitespace) {
    for (let i = editStart; i < editNewEnd; i++) {
      const c = nextText.charCodeAt(i)
      if (c === 0x20 || c === 0x09 || c === 0x0a) {
        editHasWhitespace = true
        break
      }
    }
  }
  for (let t = 0; t < out.count; t++) {
    const off = t * TOKEN_STRIDE
    const s = out.data[off + 1]
    const e = out.data[off + 2]
    if (e >= editStart && s <= editOldEnd) {
      if (firstTok === -1) firstTok = t
      lastTok = t
      if (editHasWhitespace && unpackTokenKind(out.data[off]) !== TokenKind.Text) {
        touchesWhitespaceInNonText = true
      }
    }
  }

  if (firstTok === -1 || lastTok === -1 || touchesWhitespaceInNonText) {
    scanInlineTokens(nextText, out, options)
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

  const windowStart = out.data[firstTok * TOKEN_STRIDE + 1]
  const windowEnd = out.data[lastTok * TOKEN_STRIDE + 2] + delta
  localScratch.count = 0
  scanInlineSlice(
    nextText,
    windowStart,
    windowEnd,
    localScratch,
    0,
    options?.aux,
    options?.linkRefs,
    options?.strictDoubleTildeStrikethrough === true
  )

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
    const tailStart = (lastTok + 1) * TOKEN_STRIDE
    const tailEnd = out.count * TOKEN_STRIDE
    const tailDest = (firstTok + addedCount) * TOKEN_STRIDE
    out.data.copyWithin(tailDest, tailStart, tailEnd)
    for (let t = firstTok + addedCount; t < newCount; t++) {
      const to = t * TOKEN_STRIDE
      out.data[to + 1] += delta
      out.data[to + 2] += delta
    }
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

  return {
    dirtyStart: editStart,
    dirtyEnd: editNewEnd,
    reparsedStart: windowStart,
    reparsedEnd: windowEnd,
    fullFallback: false
  }
}
