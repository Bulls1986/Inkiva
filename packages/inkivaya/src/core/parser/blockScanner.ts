import { type PieceBTree } from '../buffer/pieceTree'
import { measureUtf8Range, sharedTextDecoder } from '../buffer/utf8'
import {
  BlockFlag,
  BlockIndexTree,
  BlockKind,
  CalloutType,
  type RawBlockRecord,
  packBlockFlags,
  unpackBlockFlags
} from '../index/blockTree'
import type {
  FootnoteDefEntry,
  FootnoteRegistry,
  LinkRefEntry,
  LinkRefRegistry
} from './registries'

export const DEFAULT_INITIAL_SCAN_BYTES = 48 * 1024

export interface ScanProgress {
  readonly scannedBytes: number
  readonly blockCount: number
  readonly complete: boolean
  readonly cursorByte: number
  readonly inFence: boolean
}

export interface LazyBlockScannerOptions {
  readonly linkRefs?: LinkRefRegistry
  readonly footnotes?: FootnoteRegistry
}

export interface RescanEditPatch {
  readonly byteOffset: number
  readonly deleteLength?: number
  readonly insertBytes?: Uint8Array
  readonly oldLength?: number
  readonly newLength?: number
}

export interface RescanStats {
  readonly startBlock: number
  readonly rescannedBlocks: number
  readonly convergedEarly: boolean
  readonly byteDelta: number
  readonly deletedCount: number
  readonly insertedCount: number
}

interface ScannerState {
  inFence: boolean
  fenceChar: number
  fenceLen: number
  inMathBlock: boolean
  inFrontmatter: boolean
  frontmatterChar: number
  inHtmlType: number // 0 = none, 1..7 = CommonMark HTML block type
  quoteDepth: number
  prevKind: BlockKind
  atDocStart: boolean
}

const HEADING_HEIGHTS = [0, 44, 38, 32, 28, 26, 24]
const measureScratch = new Uint32Array(2)

const CALLOUT_LABELS: ReadonlyArray<readonly [string, CalloutType]> = [
  ['NOTE', CalloutType.Note],
  ['TIP', CalloutType.Tip],
  ['IMPORTANT', CalloutType.Important],
  ['WARNING', CalloutType.Warning],
  ['CAUTION', CalloutType.Caution]
]

const HTML_TYPE1_TAGS = ['pre', 'script', 'style', 'textarea']
const HTML_TYPE6_TAGS = [
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body',
  'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dialog', 'dir',
  'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header',
  'hr', 'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu', 'menuitem',
  'nav', 'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'search',
  'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'title', 'tr', 'track', 'ul'
]
const HTML_TYPE6_SET = new Set(HTML_TYPE6_TAGS)
const HTML_TYPE1_SET = new Set(HTML_TYPE1_TAGS)

function packState(s: ScannerState): number {
  const fenceBit = s.inFence ? 1 : 0
  const fenceCharBit = s.fenceChar === 0x7e ? 1 : 0
  const fenceLenClamped = Math.min(15, s.fenceLen)
  const mathBit = s.inMathBlock ? 1 : 0
  const fmBit = s.inFrontmatter ? 1 : 0
  const fmCharBit = s.frontmatterChar === 0x2b ? 1 : 0
  const htmlBits = Math.min(7, s.inHtmlType)
  const qBits = Math.min(15, s.quoteDepth)
  const prevKindBits = Math.min(15, s.prevKind)
  const docStartBit = s.atDocStart ? 1 : 0
  return (
    fenceBit |
    (fenceCharBit << 1) |
    (fenceLenClamped << 2) |
    (mathBit << 6) |
    (fmBit << 7) |
    (fmCharBit << 8) |
    (htmlBits << 9) |
    (qBits << 12) |
    (prevKindBits << 16) |
    (docStartBit << 20)
  ) >>> 0
}

function unpackState(packed: number, out: ScannerState): ScannerState {
  out.inFence = (packed & 1) !== 0
  out.fenceChar = ((packed >>> 1) & 1) !== 0 ? 0x7e : 0x60
  out.fenceLen = (packed >>> 2) & 0xf
  out.inMathBlock = ((packed >>> 6) & 1) !== 0
  out.inFrontmatter = ((packed >>> 7) & 1) !== 0
  out.frontmatterChar = ((packed >>> 8) & 1) !== 0 ? 0x2b : 0x2d
  out.inHtmlType = (packed >>> 9) & 0x7
  out.quoteDepth = (packed >>> 12) & 0xf
  out.prevKind = ((packed >>> 16) & 0xf) as BlockKind
  out.atDocStart = ((packed >>> 20) & 1) !== 0
  return out
}

function statesConverged(a: number, b: number): boolean {
  // Compare all parser-continuation bits (ignore prevKind only when both are non-continuing)
  return a === b
}

function estimateHeight(kind: BlockKind, level: number, byteLen: number): number {
  switch (kind) {
    case BlockKind.Heading:
      return HEADING_HEIGHTS[level] ?? 28
    case BlockKind.Blank:
      return 12
    case BlockKind.ThematicBreak:
      return 24
    case BlockKind.Code:
    case BlockKind.MathBlock:
      return 22
    case BlockKind.Table:
      return 34
    case BlockKind.Frontmatter:
      return 22
    case BlockKind.Callout:
      return 32
    default: {
      const lines = Math.max(1, Math.ceil(byteLen / 72))
      return lines * 26
    }
  }
}

function isBlankSlice(buf: Uint8Array, from: number, to: number): boolean {
  for (let i = from; i < to; i++) {
    const c = buf[i]
    if (c !== 0x20 && c !== 0x09) return false
  }
  return true
}

function isThematicBreak(buf: Uint8Array, pos: number, trimmedEnd: number): boolean {
  const ch = buf[pos]
  if (ch !== 0x2d && ch !== 0x2a && ch !== 0x5f) return false
  let count = 0
  for (let k = pos; k < trimmedEnd; k++) {
    const c = buf[k]
    if (c === ch) count++
    else if (c !== 0x20 && c !== 0x09) return false
  }
  return count >= 3
}

function detectSetextUnderline(buf: Uint8Array, pos: number, trimmedEnd: number): number {
  const ch = buf[pos]
  if (ch !== 0x3d && ch !== 0x2d) return 0
  let k = pos
  while (k < trimmedEnd && buf[k] === ch) k++
  if (k === pos) return 0
  if (!isBlankSlice(buf, k, trimmedEnd)) return 0
  return ch === 0x3d ? 1 : 2
}

function detectCalloutType(buf: Uint8Array, pos: number, trimmedEnd: number): CalloutType {
  // Expect "[!TYPE]"
  if (pos + 4 >= trimmedEnd || buf[pos] !== 0x5b || buf[pos + 1] !== 0x21) return CalloutType.None
  let close = -1
  const limit = Math.min(trimmedEnd, pos + 16)
  for (let i = pos + 2; i < limit; i++) {
    if (buf[i] === 0x5d) {
      close = i
      break
    }
  }
  if (close === -1) return CalloutType.None
  const len = close - (pos + 2)
  for (let t = 0; t < CALLOUT_LABELS.length; t++) {
    const [name, ctype] = CALLOUT_LABELS[t]
    if (name.length !== len) continue
    let match = true
    for (let j = 0; j < len; j++) {
      let c = buf[pos + 2 + j]
      if (c >= 0x61 && c <= 0x7a) c -= 32
      if (c !== name.charCodeAt(j)) {
        match = false
        break
      }
    }
    if (match) return ctype
  }
  return CalloutType.None
}

function readAsciiLowerTag(buf: Uint8Array, start: number, end: number): string {
  let out = ''
  const limit = Math.min(end, start + 16)
  for (let i = start; i < limit; i++) {
    let c = buf[i]
    if (c >= 0x41 && c <= 0x5a) c += 32
    if ((c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x2d) {
      out += String.fromCharCode(c)
    } else {
      break
    }
  }
  return out
}

function isAsciiAlpha(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)
}

function isTagNameChar(c: number): boolean {
  return isAsciiAlpha(c) || (c >= 0x30 && c <= 0x39) || c === 0x2d
}

function isAttrNameStart(c: number): boolean {
  return isAsciiAlpha(c) || c === 0x5f || c === 0x3a
}

function isAttrNameChar(c: number): boolean {
  return isAttrNameStart(c) || (c >= 0x30 && c <= 0x39) || c === 0x2e || c === 0x2d
}

function findOpenTagCloseGt(
  buf: Uint8Array,
  nameEnd: number,
  end: number,
  allowSelfClosing: boolean
): number {
  let i = nameEnd
  while (i < end) {
    const wsStart = i
    while (i < end && (buf[i] === 0x20 || buf[i] === 0x09)) i++
    if (i >= end) return -1

    const c = buf[i]
    if (c === 0x3e) {
      return i
    }
    if (c === 0x2f) {
      if (allowSelfClosing && i + 1 < end && buf[i + 1] === 0x3e) {
        return i + 1
      }
      return -1
    }
    // Attributes must be preceded by whitespace
    if (i === wsStart || !isAttrNameStart(c)) return -1
    i++
    while (i < end && isAttrNameChar(buf[i])) i++

    // Optional attribute value specification
    let k = i
    while (k < end && (buf[k] === 0x20 || buf[k] === 0x09)) k++
    if (k < end && buf[k] === 0x3d) {
      k++
      while (k < end && (buf[k] === 0x20 || buf[k] === 0x09)) k++
      if (k >= end) return -1
      const vc = buf[k]
      if (vc === 0x22 || vc === 0x27) {
        const quote = vc
        k++
        while (k < end && buf[k] !== quote) k++
        if (k >= end) return -1
        k++
      } else {
        const valStart = k
        while (k < end) {
          const uc = buf[k]
          if (
            uc === 0x20 || uc === 0x09 || uc === 0x22 || uc === 0x27 ||
            uc === 0x3d || uc === 0x3c || uc === 0x3e || uc === 0x60
          ) {
            break
          }
          k++
        }
        if (k === valStart) return -1
      }
      i = k
    }
  }
  return -1
}

function isCompleteSingleHtmlTag(
  buf: Uint8Array,
  nameStart: number,
  end: number,
  isClosing: boolean
): boolean {
  let i = nameStart
  while (i < end && isTagNameChar(buf[i])) i++
  if (i === nameStart) return false

  if (isClosing) {
    while (i < end && (buf[i] === 0x20 || buf[i] === 0x09)) i++
    if (i >= end || buf[i] !== 0x3e) return false
    return isBlankSlice(buf, i + 1, end)
  }

  const gt = findOpenTagCloseGt(buf, i, end, true)
  return gt >= 0 && isBlankSlice(buf, gt + 1, end)
}

function isSingleLineClosedAnchor(
  buf: Uint8Array,
  nameStart: number,
  end: number
): boolean {
  const gt = findOpenTagCloseGt(buf, nameStart + 1, end, false)
  if (gt < 0) return false

  let r = end - 1
  while (r > gt && (buf[r] === 0x20 || buf[r] === 0x09)) r--
  if (r <= gt || buf[r] !== 0x3e) return false
  r--
  while (r > gt && (buf[r] === 0x20 || buf[r] === 0x09)) r--
  if (r <= gt || (buf[r] !== 0x61 && buf[r] !== 0x41)) return false
  if (r - 2 <= gt || buf[r - 1] !== 0x2f || buf[r - 2] !== 0x3c) return false
  const closeStart = r - 2

  // Reject lines containing an earlier </a> (e.g. multiple inline links on one line)
  for (let j = gt + 1; j + 3 <= closeStart; j++) {
    if (
      buf[j] === 0x3c &&
      buf[j + 1] === 0x2f &&
      (buf[j + 2] === 0x61 || buf[j + 2] === 0x41)
    ) {
      const next = buf[j + 3]
      if (next === 0x3e || next === 0x20 || next === 0x09) return false
    }
  }
  return true
}

function detectHtmlBlockStart(
  buf: Uint8Array,
  pos: number,
  end: number,
  prevKind: BlockKind
): number {
  if (pos + 1 >= end || buf[pos] !== 0x3c) return 0
  const next = buf[pos + 1]
  // Type 2: <!--
  if (next === 0x21 && pos + 3 < end && buf[pos + 2] === 0x2d && buf[pos + 3] === 0x2d) return 2
  // Type 3: <?
  if (next === 0x3f) return 3
  // Type 5: <![CDATA[
  if (next === 0x21 && pos + 8 < end && buf[pos + 2] === 0x5b) return 5
  // Type 4: <!A-Z
  if (next === 0x21 && pos + 2 < end && buf[pos + 2] >= 0x41 && buf[pos + 2] <= 0x5a) return 4

  const isClosing = next === 0x2f
  const nameStart = isClosing ? pos + 2 : pos + 1
  if (nameStart >= end) return 0
  if (!isAsciiAlpha(buf[nameStart])) return 0

  const tag = readAsciiLowerTag(buf, nameStart, end)
  const afterName = nameStart + tag.length
  const boundaryOk =
    afterName >= end ||
    buf[afterName] === 0x20 ||
    buf[afterName] === 0x09 ||
    buf[afterName] === 0x3e ||
    (buf[afterName] === 0x2f && afterName + 1 < end && buf[afterName + 1] === 0x3e)

  if (!isClosing && HTML_TYPE1_SET.has(tag) && boundaryOk) return 1
  if (HTML_TYPE6_SET.has(tag) && boundaryOk) return 6

  // Type 7: complete single-line open/close tag (except lone <img> which lowers as a paragraph).
  // Per CommonMark §4.6, Type 7 HTML blocks cannot interrupt a paragraph.
  if (prevKind === BlockKind.Paragraph) return 0
  if (!isClosing && tag === 'img' && boundaryOk) return 0
  if (isCompleteSingleHtmlTag(buf, nameStart, end, isClosing)) {
    return 7
  }
  // Preserve standalone single-line closed anchor HTML blocks (e.g. `<a id="sd-01"></a>`,
  // `<a href="...">text</a>`) as HtmlBlock without continuing onto subsequent lines.
  // Negative return signals single-line close (do not set `state.inHtmlType`).
  if (!isClosing && tag === 'a' && boundaryOk && isSingleLineClosedAnchor(buf, nameStart, end)) {
    return -7
  }
  return 0
}

function htmlBlockEndsOnLine(type: number, buf: Uint8Array, pos: number, end: number): boolean {
  if (type === 6 || type === 7) return isBlankSlice(buf, pos, end)
  if (type === 2) {
    for (let i = pos; i + 2 < end; i++) {
      if (buf[i] === 0x2d && buf[i + 1] === 0x2d && buf[i + 2] === 0x3e) return true
    }
    return false
  }
  if (type === 3) {
    for (let i = pos; i + 1 < end; i++) {
      if (buf[i] === 0x3f && buf[i + 1] === 0x3e) return true
    }
    return false
  }
  if (type === 4) {
    for (let i = pos; i < end; i++) {
      if (buf[i] === 0x3e) return true
    }
    return false
  }
  if (type === 5) {
    for (let i = pos; i + 2 < end; i++) {
      if (buf[i] === 0x5d && buf[i + 1] === 0x5d && buf[i + 2] === 0x3e) return true
    }
    return false
  }
  if (type === 1) {
    for (let i = pos; i + 3 < end; i++) {
      if (buf[i] === 0x3c && buf[i + 1] === 0x2f) {
        const tag = readAsciiLowerTag(buf, i + 2, end)
        if (HTML_TYPE1_SET.has(tag)) return true
      }
    }
    return false
  }
  return false
}

function tryExtractFootnoteDef(buf: Uint8Array, pos: number, end: number): string | null {
  if (pos + 4 >= end || buf[pos] !== 0x5b || buf[pos + 1] !== 0x5e) return null
  let close = -1
  for (let i = pos + 2; i < end; i++) {
    const c = buf[i]
    if (c === 0x5d) {
      close = i
      break
    }
    if (c === 0x20 || c === 0x09) return null
  }
  if (close === -1 || close === pos + 2 || close + 1 >= end || buf[close + 1] !== 0x3a) return null
  return sharedTextDecoder.decode(buf.subarray(pos + 2, close))
}

function tryExtractLinkRefDef(
  buf: Uint8Array,
  pos: number,
  end: number
): { label: string; url: string; title: string } | null {
  if (pos + 4 >= end || buf[pos] !== 0x5b || buf[pos + 1] === 0x5e) return null
  let close = -1
  for (let i = pos + 1; i < end; i++) {
    if (buf[i] === 0x5c) {
      i++
      continue
    }
    if (buf[i] === 0x5d) {
      close = i
      break
    }
  }
  if (close === -1 || close === pos + 1 || close + 1 >= end || buf[close + 1] !== 0x3a) return null
  const label = sharedTextDecoder.decode(buf.subarray(pos + 1, close))
  let k = close + 2
  while (k < end && (buf[k] === 0x20 || buf[k] === 0x09)) k++
  if (k >= end) return null

  let urlStart = k
  let urlEnd: number
  if (buf[k] === 0x3c) {
    urlStart = k + 1
    let c = urlStart
    while (c < end && buf[c] !== 0x3e) c++
    if (c >= end) return null
    urlEnd = c
    k = c + 1
  } else {
    while (k < end && buf[k] !== 0x20 && buf[k] !== 0x09) k++
    urlEnd = k
  }
  if (urlEnd <= urlStart) return null
  const url = sharedTextDecoder.decode(buf.subarray(urlStart, urlEnd))

  while (k < end && (buf[k] === 0x20 || buf[k] === 0x09)) k++
  let title = ''
  if (k < end && (buf[k] === 0x22 || buf[k] === 0x27 || buf[k] === 0x28)) {
    const q = buf[k]
    const closeQ = q === 0x28 ? 0x29 : q
    const tStart = k + 1
    let tEnd = tStart
    while (tEnd < end && buf[tEnd] !== closeQ) {
      if (buf[tEnd] === 0x5c && tEnd + 1 < end) tEnd++
      tEnd++
    }
    if (tEnd < end && buf[tEnd] === closeQ) {
      title = sharedTextDecoder.decode(buf.subarray(tStart, tEnd))
    }
  }
  return { label, url, title }
}

function classifyLine(
  lineBuf: Uint8Array,
  trimmedEnd: number,
  state: ScannerState,
  outInfo: {
    kind: BlockKind
    level: number
    rawFlags: number
    promotePrevSetextLevel: number
    footnoteId: string | null
    linkRef: { label: string; url: string; title: string } | null
  }
): void {
  outInfo.kind = BlockKind.Paragraph
  outInfo.level = 0
  outInfo.rawFlags = 0
  outInfo.promotePrevSetextLevel = 0
  outInfo.footnoteId = null
  outInfo.linkRef = null

  // Count leading indent (space=1, tab expands to next 4-space stop)
  let pos = 0
  let indentCols = 0
  while (pos < trimmedEnd) {
    const c = lineBuf[pos]
    if (c === 0x20) {
      indentCols++
      pos++
      if (indentCols >= 4) break
    } else if (c === 0x09) {
      indentCols += 4 - (indentCols % 4)
      pos++
      if (indentCols >= 4) break
    } else {
      break
    }
  }

  // Frontmatter continuation
  if (state.inFrontmatter) {
    outInfo.kind = BlockKind.Frontmatter
    if (indentCols < 4 && pos + 2 < trimmedEnd && lineBuf[pos] === state.frontmatterChar) {
      let run = 0
      while (pos + run < trimmedEnd && lineBuf[pos + run] === state.frontmatterChar) run++
      if (run === 3 && isBlankSlice(lineBuf, pos + run, trimmedEnd)) {
        outInfo.rawFlags = packBlockFlags(BlockFlag.ClosedFence)
        state.inFrontmatter = false
      }
    }
    state.prevKind = BlockKind.Frontmatter
    state.atDocStart = false
    return
  }

  // Fenced code continuation
  if (state.inFence) {
    outInfo.kind = BlockKind.Code
    if (indentCols < 4 && pos < trimmedEnd && lineBuf[pos] === state.fenceChar) {
      let run = 0
      while (pos + run < trimmedEnd && lineBuf[pos + run] === state.fenceChar) run++
      if (run >= state.fenceLen && isBlankSlice(lineBuf, pos + run, trimmedEnd)) {
        outInfo.rawFlags = packBlockFlags(BlockFlag.ClosedFence)
        state.inFence = false
        state.fenceChar = 0
        state.fenceLen = 0
      }
    }
    state.prevKind = BlockKind.Code
    state.atDocStart = false
    return
  }

  // Math block continuation
  if (state.inMathBlock) {
    outInfo.kind = BlockKind.MathBlock
    if (
      indentCols < 4 &&
      pos + 1 < trimmedEnd &&
      lineBuf[pos] === 0x24 &&
      lineBuf[pos + 1] === 0x24 &&
      isBlankSlice(lineBuf, pos + 2, trimmedEnd)
    ) {
      outInfo.rawFlags = packBlockFlags(BlockFlag.ClosedFence)
      state.inMathBlock = false
    }
    state.prevKind = BlockKind.MathBlock
    state.atDocStart = false
    return
  }

  // HTML block continuation
  if (state.inHtmlType !== 0) {
    if ((state.inHtmlType === 6 || state.inHtmlType === 7) && pos >= trimmedEnd) {
      state.inHtmlType = 0
      outInfo.kind = BlockKind.Blank
      state.prevKind = BlockKind.Blank
      state.atDocStart = false
      return
    }
    outInfo.kind = BlockKind.HtmlBlock
    outInfo.level = state.inHtmlType
    if (htmlBlockEndsOnLine(state.inHtmlType, lineBuf, pos, trimmedEnd)) {
      state.inHtmlType = 0
    }
    state.prevKind = BlockKind.HtmlBlock
    state.atDocStart = false
    return
  }

  // Blank line
  if (pos >= trimmedEnd || isBlankSlice(lineBuf, pos, trimmedEnd)) {
    outInfo.kind = BlockKind.Blank
    state.quoteDepth = 0
    state.prevKind = BlockKind.Blank
    state.atDocStart = false
    return
  }

  // Frontmatter opening at document start (--- or +++)
  if (state.atDocStart && indentCols < 4 && pos + 2 < trimmedEnd) {
    const ch = lineBuf[pos]
    if ((ch === 0x2d || ch === 0x2b) && lineBuf[pos + 1] === ch && lineBuf[pos + 2] === ch) {
      if (isBlankSlice(lineBuf, pos + 3, trimmedEnd)) {
        outInfo.kind = BlockKind.Frontmatter
        state.inFrontmatter = true
        state.frontmatterChar = ch
        state.prevKind = BlockKind.Frontmatter
        state.atDocStart = false
        return
      }
    }
  }
  state.atDocStart = false

  // Indented code block (4+ columns when not continuing a paragraph)
  if (indentCols >= 4 && state.prevKind !== BlockKind.Paragraph) {
    outInfo.kind = BlockKind.Code
    outInfo.rawFlags = packBlockFlags(BlockFlag.IndentedCode, 0, Math.min(15, indentCols))
    state.prevKind = BlockKind.Code
    return
  }

  const ch = lineBuf[pos]

  // Fenced code opening (``` or ~~~)
  if (ch === 0x60 || ch === 0x7e) {
    let run = 0
    while (pos + run < trimmedEnd && lineBuf[pos + run] === ch) run++
    if (run >= 3) {
      // CommonMark §4.5: backtick fence info strings cannot contain backticks
      let validFence = true
      if (ch === 0x60) {
        for (let k = pos + run; k < trimmedEnd; k++) {
          if (lineBuf[k] === 0x60) {
            validFence = false
            break
          }
        }
      }
      if (validFence) {
        outInfo.kind = BlockKind.Code
        outInfo.level = run
        state.inFence = true
        state.fenceChar = ch
        state.fenceLen = run
        state.prevKind = BlockKind.Code
        return
      }
    }
  }

  // Math block opening ($$)
  if (ch === 0x24 && pos + 1 < trimmedEnd && lineBuf[pos + 1] === 0x24) {
    outInfo.kind = BlockKind.MathBlock
    if (isBlankSlice(lineBuf, pos + 2, trimmedEnd)) {
      state.inMathBlock = true
    } else {
      outInfo.rawFlags = packBlockFlags(BlockFlag.ClosedFence)
    }
    state.prevKind = BlockKind.MathBlock
    return
  }

  // ATX Heading (#..######)
  if (ch === 0x23) {
    let run = 0
    while (pos + run < trimmedEnd && run <= 6 && lineBuf[pos + run] === 0x23) run++
    if (
      run >= 1 &&
      run <= 6 &&
      (pos + run === trimmedEnd || lineBuf[pos + run] === 0x20 || lineBuf[pos + run] === 0x09)
    ) {
      outInfo.kind = BlockKind.Heading
      outInfo.level = run
      state.quoteDepth = 0
      state.prevKind = BlockKind.Heading
      return
    }
  }

  // Setext heading underline (=== / ---) right after Paragraph
  if (state.prevKind === BlockKind.Paragraph && (ch === 0x3d || ch === 0x2d)) {
    const sLevel = detectSetextUnderline(lineBuf, pos, trimmedEnd)
    if (sLevel > 0) {
      outInfo.kind = BlockKind.Heading
      outInfo.level = sLevel
      outInfo.rawFlags = packBlockFlags(BlockFlag.SetextHeading)
      outInfo.promotePrevSetextLevel = sLevel
      state.prevKind = BlockKind.Heading
      return
    }
  }

  // Blockquote / Nested Blockquote / GitHub Callout (> [!NOTE])
  if (ch === 0x3e) {
    let depth = 0
    let p = pos
    while (p < trimmedEnd && lineBuf[p] === 0x3e) {
      depth++
      p++
      if (p < trimmedEnd && lineBuf[p] === 0x20) p++
    }
    const callout = depth === 1 ? detectCalloutType(lineBuf, p, trimmedEnd) : CalloutType.None
    if (callout !== CalloutType.None) {
      outInfo.kind = BlockKind.Callout
      outInfo.level = 1
      outInfo.rawFlags = packBlockFlags(BlockFlag.None, callout, 0)
      state.quoteDepth = 1
      state.prevKind = BlockKind.Callout
      return
    }
    outInfo.kind = BlockKind.BlockQuote
    outInfo.level = Math.min(255, depth)
    outInfo.rawFlags = packBlockFlags(BlockFlag.None, Math.min(15, depth), 0)
    state.quoteDepth = depth
    state.prevKind = BlockKind.BlockQuote
    return
  }

  // GFM Pipe Table line
  if (ch === 0x7c) {
    outInfo.kind = BlockKind.Table
    state.quoteDepth = 0
    state.prevKind = BlockKind.Table
    return
  }

  // List items & thematic breaks
  if (ch === 0x2d || ch === 0x2a || ch === 0x5f) {
    if (isThematicBreak(lineBuf, pos, trimmedEnd)) {
      outInfo.kind = BlockKind.ThematicBreak
      state.quoteDepth = 0
      state.prevKind = BlockKind.ThematicBreak
      return
    }
    if (ch !== 0x5f && pos + 1 < trimmedEnd && (lineBuf[pos + 1] === 0x20 || lineBuf[pos + 1] === 0x09)) {
      let flags = BlockFlag.None
      let p = pos + 2
      while (p < trimmedEnd && (lineBuf[p] === 0x20 || lineBuf[p] === 0x09)) p++
      if (
        p + 3 < trimmedEnd &&
        lineBuf[p] === 0x5b &&
        lineBuf[p + 2] === 0x5d &&
        (lineBuf[p + 1] === 0x20 || lineBuf[p + 1] === 0x78 || lineBuf[p + 1] === 0x58) &&
        (lineBuf[p + 3] === 0x20 || lineBuf[p + 3] === 0x09)
      ) {
        flags |= BlockFlag.TaskList
        if (lineBuf[p + 1] === 0x78 || lineBuf[p + 1] === 0x58) {
          flags |= BlockFlag.TaskChecked
        }
      }
      outInfo.kind = BlockKind.ListItem
      outInfo.rawFlags = packBlockFlags(flags, 0, Math.min(15, indentCols))
      state.quoteDepth = 0
      state.prevKind = BlockKind.ListItem
      return
    }
  } else if (ch === 0x2b && pos + 1 < trimmedEnd && (lineBuf[pos + 1] === 0x20 || lineBuf[pos + 1] === 0x09)) {
    let flags = BlockFlag.None
    const p = pos + 2
    if (
      p + 3 < trimmedEnd &&
      lineBuf[p] === 0x5b &&
      lineBuf[p + 2] === 0x5d &&
      (lineBuf[p + 1] === 0x20 || lineBuf[p + 1] === 0x78 || lineBuf[p + 1] === 0x58) &&
      (lineBuf[p + 3] === 0x20 || lineBuf[p + 3] === 0x09)
    ) {
      flags |= BlockFlag.TaskList
      if (lineBuf[p + 1] === 0x78 || lineBuf[p + 1] === 0x58) {
        flags |= BlockFlag.TaskChecked
      }
    }
    outInfo.kind = BlockKind.ListItem
    outInfo.rawFlags = packBlockFlags(flags, 0, Math.min(15, indentCols))
    state.quoteDepth = 0
    state.prevKind = BlockKind.ListItem
    return
  } else if (ch >= 0x30 && ch <= 0x39) {
    let k = pos
    while (k < trimmedEnd && lineBuf[k] >= 0x30 && lineBuf[k] <= 0x39) k++
    if (
      k > pos &&
      k - pos <= 9 &&
      k + 1 < trimmedEnd &&
      (lineBuf[k] === 0x2e || lineBuf[k] === 0x29) &&
      (lineBuf[k + 1] === 0x20 || lineBuf[k + 1] === 0x09)
    ) {
      outInfo.kind = BlockKind.ListItem
      outInfo.rawFlags = packBlockFlags(BlockFlag.OrderedList, 0, Math.min(15, indentCols))
      state.quoteDepth = 0
      state.prevKind = BlockKind.ListItem
      return
    }
  }

  // Footnote definition / link reference definition
  if (ch === 0x5b) {
    const fnId = tryExtractFootnoteDef(lineBuf, pos, trimmedEnd)
    if (fnId) {
      outInfo.kind = BlockKind.FootnoteDef
      outInfo.footnoteId = fnId
      state.quoteDepth = 0
      state.prevKind = BlockKind.FootnoteDef
      return
    }
    const ref = tryExtractLinkRefDef(lineBuf, pos, trimmedEnd)
    if (ref) {
      outInfo.linkRef = ref
    }
  }

  // CommonMark HTML block (types 1..7)
  if (ch === 0x3c) {
    const rawHtmlType = detectHtmlBlockStart(lineBuf, pos, trimmedEnd, state.prevKind)
    if (rawHtmlType !== 0) {
      const htmlType = rawHtmlType < 0 ? -rawHtmlType : rawHtmlType
      outInfo.kind = BlockKind.HtmlBlock
      outInfo.level = htmlType
      if (rawHtmlType > 0 && !htmlBlockEndsOnLine(htmlType, lineBuf, pos, trimmedEnd)) {
        state.inHtmlType = htmlType
      }
      state.quoteDepth = 0
      state.prevKind = BlockKind.HtmlBlock
      return
    }
  }

  // Default: Paragraph
  outInfo.kind = BlockKind.Paragraph
  state.quoteDepth = 0
  state.prevKind = BlockKind.Paragraph
}

export class LazyBlockScanner {
  private readonly _index: BlockIndexTree
  private readonly _linkRefs: LinkRefRegistry | null
  private readonly _footnotes: FootnoteRegistry | null
  private _cursorByte = 0
  private _cursorUtf16 = 0
  private _state: ScannerState = {
    inFence: false,
    fenceChar: 0,
    fenceLen: 0,
    inMathBlock: false,
    inFrontmatter: false,
    frontmatterChar: 0x2d,
    inHtmlType: 0,
    quoteDepth: 0,
    prevKind: BlockKind.Blank,
    atDocStart: true
  }

  private _complete = false

  constructor(index?: BlockIndexTree, options?: LazyBlockScannerOptions) {
    this._index = index ?? new BlockIndexTree(128)
    this._linkRefs = options?.linkRefs ?? null
    this._footnotes = options?.footnotes ?? null
  }

  get index(): BlockIndexTree {
    return this._index
  }

  get linkRefs(): LinkRefRegistry | null {
    return this._linkRefs
  }

  get footnotes(): FootnoteRegistry | null {
    return this._footnotes
  }

  get progress(): ScanProgress {
    return {
      scannedBytes: this._cursorByte,
      blockCount: this._index.count,
      complete: this._complete,
      cursorByte: this._cursorByte,
      inFence: this._state.inFence
    }
  }

  scanInitialSync(tree: PieceBTree, maxBytes = DEFAULT_INITIAL_SCAN_BYTES): ScanProgress {
    return this.scanRange(tree, maxBytes, Infinity)
  }

  scanTailSlice(tree: PieceBTree, budgetMs = 4, maxBytes = 64 * 1024): ScanProgress {
    if (this._complete) return this.progress
    const deadline = performance.now() + budgetMs
    return this.scanRange(tree, maxBytes, deadline)
  }

  /**
   * Incrementally rescans affected blocks starting at the edited byte range
   * and stops as soon as the parser state converges with an untouched block boundary.
   */
  rescanAfterEdit(tree: PieceBTree, patch: RescanEditPatch): RescanStats {
    const docLen = tree.byteLength
    const oldLen = patch.deleteLength ?? patch.oldLength ?? 0
    const newLen = patch.insertBytes ? patch.insertBytes.byteLength : (patch.newLength ?? 0)
    const byteDelta = newLen - oldLen

    if (this._index.count === 0) {
      this._cursorByte = 0
      this._cursorUtf16 = 0
      this._state = {
        inFence: false,
        fenceChar: 0,
        fenceLen: 0,
        inMathBlock: false,
        inFrontmatter: false,
        frontmatterChar: 0x2d,
        inHtmlType: 0,
        quoteDepth: 0,
        prevKind: BlockKind.Blank,
        atDocStart: true
      }
      this._complete = false
      this._footnotes?.clear()
      this._linkRefs?.clear()
      this.scanInitialSync(tree, docLen + 1)
      return {
        startBlock: 0,
        rescannedBlocks: this._index.count,
        convergedEarly: false,
        byteDelta,
        deletedCount: 0,
        insertedCount: this._index.count
      }
    }

    const oldCount = this._index.count
    const rawStartIdx = this._index.findBlockAtByte(patch.byteOffset)
    const startIdx = Math.max(0, rawStartIdx)
    const startByte = this._index.getBlockByteStart(startIdx)
    const startUtf16 = this._index.getBlockUtf16Start(startIdx)

    const localState: ScannerState = {
      inFence: false,
      fenceChar: 0,
      fenceLen: 0,
      inMathBlock: false,
      inFrontmatter: false,
      frontmatterChar: 0x2d,
      inHtmlType: 0,
      quoteDepth: 0,
      prevKind: BlockKind.Blank,
      atDocStart: startIdx === 0
    }
    if (startIdx < oldCount) {
      unpackState(this._index.getEntryState(startIdx), localState)
    }

    const oldEditEnd = patch.byteOffset + oldLen
    const newEditEnd = patch.byteOffset + newLen

    // Collect old block end boundaries in NEW document coordinates lazily by advancing oldIdx
    let oldIdx = startIdx
    const replacements: RawBlockRecord[] = []
    const pendingFootnotes: FootnoteDefEntry[] | null = this._footnotes ? [] : null
    const pendingLinkRefs: LinkRefEntry[] | null = this._linkRefs ? [] : null
    let convergedEarly = false

    let lineBuf = new Uint8Array(256)
    let lineLen = 0
    let lineStartByte = startByte
    let lineStartUtf16 = startUtf16
    let lastConsumedOldEndUtf16 = startUtf16
    let docCursor = startByte
    const info = {
      kind: BlockKind.Paragraph,
      level: 0,
      rawFlags: 0,
      promotePrevSetextLevel: 0,
      footnoteId: null as string | null,
      linkRef: null as { label: string; url: string; title: string } | null
    }

    const commitLine = (contentEndByte: number, totalEndByte: number): boolean => {
      const entryPacked = packState(localState)
      let trimmedEnd = lineLen
      if (trimmedEnd > 0 && lineBuf[trimmedEnd - 1] === 0x0d) trimmedEnd--
      classifyLine(lineBuf, trimmedEnd, localState, info)

      if (info.promotePrevSetextLevel > 0 && replacements.length > 0) {
        const prev = replacements[replacements.length - 1]
        replacements[replacements.length - 1] = {
          ...prev,
          kind: BlockKind.Heading,
          level: info.promotePrevSetextLevel,
          rawFlags: packBlockFlags(BlockFlag.SetextHeading),
          height: HEADING_HEIGHTS[info.promotePrevSetextLevel] ?? 28
        }
      }

      const lineByteLen = totalEndByte - lineStartByte
      const lineUtf16 = measureUtf8Range(lineBuf, 0, lineLen, measureScratch)[0]
      const hasLf = totalEndByte > contentEndByte ? 1 : 0
      const blockUtf16End = lineStartUtf16 + lineUtf16 + hasLf

      replacements.push({
        kind: info.kind,
        level: info.level,
        rawFlags: info.rawFlags,
        byteStart: lineStartByte,
        byteEnd: totalEndByte,
        utf16Start: lineStartUtf16,
        utf16End: blockUtf16End,
        height: estimateHeight(info.kind, info.level, lineByteLen),
        entryState: entryPacked
      })

      if (info.footnoteId && pendingFootnotes) {
        pendingFootnotes.push({
          id: info.footnoteId,
          blockIndex: startIdx + replacements.length - 1,
          byteStart: lineStartByte,
          byteEnd: totalEndByte
        })
      }
      if (info.linkRef && pendingLinkRefs) {
        pendingLinkRefs.push({
          ...info.linkRef,
          byteStart: lineStartByte,
          byteEnd: totalEndByte
        })
      }

      lineStartByte = totalEndByte
      lineStartUtf16 = blockUtf16End
      lineLen = 0

      // Advance oldIdx past any old blocks whose NEW shifted end <= totalEndByte
      if (totalEndByte >= newEditEnd) {
        while (oldIdx < oldCount) {
          const oldEnd = this._index.getBlockByteEnd(oldIdx)
          if (oldEnd < oldEditEnd) {
            oldIdx++
            continue
          }
          const shiftedOldEnd = oldEnd + byteDelta
          if (shiftedOldEnd < totalEndByte) {
            oldIdx++
            continue
          }
          if (shiftedOldEnd === totalEndByte) {
            lastConsumedOldEndUtf16 = this._index.getBlockUtf16End(oldIdx)
            oldIdx++
            const nextStatePacked = packState(localState)
            if (
              oldIdx < oldCount &&
              this._index.getBlockByteEnd(oldIdx) > this._index.getBlockByteStart(oldIdx) &&
              statesConverged(nextStatePacked, this._index.getEntryState(oldIdx))
            ) {
              const nextKind = this._index.getBlockKind(oldIdx)
              const nextFlags = unpackBlockFlags(this._index.getBlockRawFlags(oldIdx))
              const nextIsSetext =
                nextKind === BlockKind.Heading && (nextFlags & BlockFlag.SetextHeading) !== 0
              if (!nextIsSetext) {
                convergedEarly = true
                return true
              }
            }
          }
          break
        }
      }
      return false
    }

    let lastByteWasLf = false
    tree.forEachChunk(startByte, docLen, (buf, s, e) => {
      for (let i = s; i < e; i++) {
        const b = buf[i]
        docCursor++
        if (b === 0x0a) {
          lastByteWasLf = true
          if (commitLine(docCursor - 1, docCursor)) {
            return false
          }
        } else {
          lastByteWasLf = false
          if (lineLen >= lineBuf.length) {
            const next = new Uint8Array(lineBuf.length * 2)
            next.set(lineBuf)
            lineBuf = next
          }
          lineBuf[lineLen++] = b
        }
      }
      return true
    })

    if (!convergedEarly && lineLen === 0 && !lastByteWasLf && startByte === docLen && docLen > 0) {
      const prevByte = tree.readSlice(docLen - 1, docLen)
      if (prevByte[0] === 0x0a) {
        lastByteWasLf = true
      }
    }

    if (!convergedEarly && (lineLen > 0 || lastByteWasLf)) {
      commitLine(docCursor, docCursor)
    }

    const deleteCount = convergedEarly ? oldIdx - startIdx : oldCount - startIdx
    const blockDelta = replacements.length - deleteCount
    const oldRangeEnd = convergedEarly
      ? deleteCount > 0
        ? this._index.getBlockByteEnd(startIdx + deleteCount - 1)
        : startByte
      : Infinity
    const tailUtf16Delta = convergedEarly ? lineStartUtf16 - lastConsumedOldEndUtf16 : 0
    const tailByteDelta = convergedEarly ? byteDelta : 0

    if (this._footnotes) {
      this._footnotes.removeInByteRange(startByte, oldRangeEnd)
      if (convergedEarly && (byteDelta !== 0 || blockDelta !== 0)) {
        this._footnotes.shiftAfter(oldRangeEnd, byteDelta, blockDelta)
      }
      if (pendingFootnotes) {
        for (let i = 0; i < pendingFootnotes.length; i++) {
          this._footnotes.define(pendingFootnotes[i])
        }
      }
    }
    if (this._linkRefs) {
      this._linkRefs.removeInByteRange(startByte, oldRangeEnd)
      if (convergedEarly && byteDelta !== 0) {
        this._linkRefs.shiftAfter(oldRangeEnd, byteDelta)
      }
      if (pendingLinkRefs) {
        for (let i = 0; i < pendingLinkRefs.length; i++) {
          this._linkRefs.define(pendingLinkRefs[i])
        }
      }
    }

    // Replace blocks (entryStates live directly inside BlockIndexTree leaves)
    this._index.replaceRange(startIdx, deleteCount, replacements, tailByteDelta, tailUtf16Delta)
    if (convergedEarly) {
      this._cursorByte += byteDelta
      this._cursorUtf16 += tailUtf16Delta
    } else {
      this._cursorByte = lineStartByte
      this._cursorUtf16 = lineStartUtf16
      this._state = localState
      this._complete = lineStartByte >= docLen
    }

    return {
      startBlock: startIdx,
      rescannedBlocks: replacements.length,
      convergedEarly,
      byteDelta,
      deletedCount: deleteCount,
      insertedCount: replacements.length
    }
  }

  private scanRange(tree: PieceBTree, maxBytes: number, deadline: number): ScanProgress {
    const docLen = tree.byteLength
    if (docLen === 0) {
      this._complete = true
      return this.progress
    }

    const startByte = this._cursorByte
    if (startByte >= docLen) {
      this._complete = true
      return this.progress
    }

    const targetEnd = Math.min(docLen, startByte + maxBytes)
    let lineBuf = new Uint8Array(256)
    let lineLen = 0
    let lineStartByte = startByte
    let lineStartUtf16 = this._cursorUtf16

    const info = {
      kind: BlockKind.Paragraph,
      level: 0,
      rawFlags: 0,
      promotePrevSetextLevel: 0,
      footnoteId: null as string | null,
      linkRef: null as { label: string; url: string; title: string } | null
    }

    const flushLine = (
      contentEndByte: number,
      totalEndByte: number,
      srcBuf: Uint8Array = lineBuf,
      srcLen: number = lineLen
    ): void => {
      const entryPacked = packState(this._state)

      let trimmedEnd = srcLen
      if (trimmedEnd > 0 && srcBuf[trimmedEnd - 1] === 0x0d) trimmedEnd--

      classifyLine(srcBuf, trimmedEnd, this._state, info)

      if (info.promotePrevSetextLevel > 0 && this._index.count > 0) {
        const prevIdx = this._index.count - 1
        this._index.updateBlockClassification(
          prevIdx,
          BlockKind.Heading,
          info.promotePrevSetextLevel,
          packBlockFlags(BlockFlag.SetextHeading),
          HEADING_HEIGHTS[info.promotePrevSetextLevel] ?? 28
        )
      }

      const lineByteLen = totalEndByte - lineStartByte
      const lineUtf16 = measureUtf8Range(srcBuf, 0, srcLen, measureScratch)[0]
      const hasLf = totalEndByte > contentEndByte ? 1 : 0
      const blockUtf16End = lineStartUtf16 + lineUtf16 + hasLf
      const blockIdx = this._index.appendBlock(
        info.kind,
        info.level,
        lineStartByte,
        totalEndByte,
        lineStartUtf16,
        blockUtf16End,
        estimateHeight(info.kind, info.level, lineByteLen),
        info.rawFlags,
        entryPacked
      )

      if (info.footnoteId && this._footnotes) {
        this._footnotes.define({
          id: info.footnoteId,
          blockIndex: blockIdx,
          byteStart: lineStartByte,
          byteEnd: totalEndByte
        })
      }
      if (info.linkRef && this._linkRefs) {
        this._linkRefs.define({
          ...info.linkRef,
          byteStart: lineStartByte,
          byteEnd: totalEndByte
        })
      }

      lineStartByte = totalEndByte
      lineStartUtf16 = blockUtf16End
      lineLen = 0
    }

    let docCursor = startByte
    let stoppedEarly = false

    tree.forEachChunk(startByte, docLen, (buf, s, e) => {
      let i = s
      while (i < e) {
        const nl = buf.indexOf(0x0a, i)
        if (nl === -1 || nl >= e) {
          const tailLen = e - i
          if (lineLen + tailLen > lineBuf.length) {
            let nextCap = lineBuf.length * 2
            while (nextCap < lineLen + tailLen) nextCap *= 2
            const next = new Uint8Array(nextCap)
            next.set(lineBuf.subarray(0, lineLen))
            lineBuf = next
          }
          lineBuf.set(buf.subarray(i, e), lineLen)
          lineLen += tailLen
          docCursor += tailLen
          break
        }
        const segLen = nl - i
        if (lineLen === 0) {
          docCursor += segLen + 1
          flushLine(docCursor - 1, docCursor, buf.subarray(i, nl), segLen)
        } else {
          if (lineLen + segLen > lineBuf.length) {
            let nextCap = lineBuf.length * 2
            while (nextCap < lineLen + segLen) nextCap *= 2
            const next = new Uint8Array(nextCap)
            next.set(lineBuf.subarray(0, lineLen))
            lineBuf = next
          }
          lineBuf.set(buf.subarray(i, nl), lineLen)
          lineLen += segLen
          docCursor += segLen + 1
          flushLine(docCursor - 1, docCursor)
        }
        i = nl + 1
        if (
          docCursor >= targetEnd ||
          (deadline !== Infinity && (docCursor & 0xfff) === 0 && performance.now() >= deadline)
        ) {
          stoppedEarly = true
          return false
        }
      }
      return true
    })

    if (!stoppedEarly && lineLen > 0) {
      flushLine(docCursor, docCursor)
    }

    this._cursorByte = lineStartByte
    this._cursorUtf16 = lineStartUtf16
    this._complete = this._cursorByte >= docLen
    return this.progress
  }
}
