import { BlockFlag, BlockKind } from '../index/blockTree'
import { DELIM_CAN_CLOSE, DELIM_CAN_OPEN } from './delimiterStack'
import { LinkRefRegistry, normalizeLinkLabel } from './registries'
import { splitTableRowCells } from './tableCellSyntax'

export interface ParseOptions {
  readonly gfm?: boolean
  readonly strictDoubleTildeStrikethrough?: boolean
}

interface BlockNode {
  type:
    | 'document'
    | 'block_quote'
    | 'list'
    | 'item'
    | 'code_block'
    | 'html_block'
    | 'paragraph'
    | 'heading'
    | 'thematic_break'
    | 'table'
    | 'table_row'
    | 'table_cell'
  kind: BlockKind
  flags: BlockFlag
  open: boolean
  lastLineBlank: boolean
  lastLineChecked: boolean
  children: BlockNode[]
  parent: BlockNode | null
  // Content buffer for leaf blocks
  stringContent: string
  // Heading
  level: number
  // Code block
  isFenced: boolean
  fenceChar: number
  fenceLength: number
  fenceOffset: number
  info: string
  // HTML block
  htmlBlockType: number
  // List
  listType: 'bullet' | 'ordered'
  listTight: boolean
  listStart: number
  listDelimiter: string
  listBulletChar: string
  listMarkerOffset: number
  listPadding: number
  // Task list item
  isTask: boolean
  taskChecked: boolean
  // Table
  tableAlignments: Array<'left' | 'center' | 'right' | null>
  isHeader: boolean
}

const ASCII_WHITESPACE = (c: number): boolean =>
  c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c

const ASCII_ALPHA = (c: number): boolean =>
  (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)

const ASCII_DIGIT = (c: number): boolean => c >= 0x30 && c <= 0x39

const ASCII_ALNUM = (c: number): boolean => ASCII_ALPHA(c) || ASCII_DIGIT(c)

const ASCII_PUNCT = (c: number): boolean =>
  (c >= 0x21 && c <= 0x2f) ||
  (c >= 0x3a && c <= 0x40) ||
  (c >= 0x5b && c <= 0x60) ||
  (c >= 0x7b && c <= 0x7e)

// Common HTML5 named character references + full numeric ref decoding
const HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  laquo: '\u00ab',
  raquo: '\u00bb',
  bull: '\u2022',
  middot: '\u00b7',
  times: '\u00d7',
  divide: '\u00f7',
  plusmn: '\u00b1',
  deg: '\u00b0',
  sect: '\u00a7',
  para: '\u00b6',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  auml: '\u00e4',
  ouml: '\u00f6',
  uuml: '\u00fc',
  Auml: '\u00c4',
  Ouml: '\u00d6',
  Uuml: '\u00dc',
  szlig: '\u00df',
  eacute: '\u00e9',
  egrave: '\u00e8',
  ecirc: '\u00ea',
  agrave: '\u00e0',
  aacute: '\u00e1',
  ccedil: '\u00e7',
  ntilde: '\u00f1',
  copy_: '\u00a9',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  sup1: '\u00b9',
  sup2: '\u00b2',
  sup3: '\u00b3',
  larr: '\u2190',
  rarr: '\u2192',
  uarr: '\u2191',
  darr: '\u2193',
  harr: '\u2194',
  alpha: '\u03b1',
  beta: '\u03b2',
  gamma: '\u03b3',
  delta: '\u03b4',
  pi: '\u03c0',
  sigma: '\u03c3',
  omega: '\u03c9',
  infin: '\u221e',
  ne: '\u2260',
  le: '\u2264',
  ge: '\u2265',
  Dagger: '\u2021',
  dagger: '\u2020',
  AElig: '\u00c6',
  aelig: '\u00e6',
  Dcaron: '\u010e',
  dcaron: '\u010f',
  OElig: '\u0152',
  oelig: '\u0153',
  Scaron: '\u0160',
  scaron: '\u0161',
  Yuml: '\u0178',
  circ: '\u02c6',
  tilde: '\u02dc',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  zwnj: '\u200c',
  zwj: '\u200d',
  lrm: '\u200e',
  rlm: '\u200f',
  iexcl: '\u00a1',
  iquest: '\u00bf',
  curren: '\u00a4',
  brvbar: '\u00a6',
  uml: '\u00a8',
  ordf: '\u00aa',
  not: '\u00ac',
  shy: '\u00ad',
  macr: '\u00af',
  acute: '\u00b4',
  micro: '\u00b5',
  cedil: '\u00b8',
  ordm: '\u00ba',
  HilbertSpace: '\u210b',
  DifferentialD: '\u2146',
  ClockwiseContourIntegral: '\u2232',
  ngE: '\u2267\u0338',
  ngeq: '\u2271',
  nleqq: '\u2266\u0338',
  fjlig: 'fj',
  backsimeq: '\u22cd',
  xcup: '\u22c3',
  diam: '\u22c4',
  frasl: '\u2044',
  oline: '\u203e',
  rsaquo: '\u203a',
  lsaquo: '\u2039',
  prime: '\u2032',
  Prime: '\u2033',
  bdquo: '\u201e',
  sbquo: '\u201a',
  fnof: '\u0192',
  clubs: '\u2663',
  diams: '\u2666',
  hearts: '\u2665',
  spades: '\u2660',
  loz: '\u25ca',
  crarr: '\u21b5',
  lArr: '\u21d0',
  uArr: '\u21d1',
  rArr: '\u21d2',
  dArr: '\u21d3',
  hArr: '\u21d4',
  forall: '\u2200',
  part: '\u2202',
  exist: '\u2203',
  empty: '\u2205',
  nabla: '\u2207',
  isin: '\u2208',
  notin: '\u2209',
  ni: '\u220b',
  prod: '\u220f',
  sum: '\u2211',
  minus: '\u2212',
  lowast: '\u2217',
  radic: '\u221a',
  prop: '\u221d',
  ang: '\u2220',
  and: '\u2227',
  or: '\u2228',
  cap: '\u2229',
  cup: '\u222a',
  int: '\u222b',
  there4: '\u2234',
  sim: '\u223c',
  cong: '\u2245',
  asymp: '\u2248',
  equiv: '\u2261',
  sub: '\u2282',
  sup: '\u2283',
  nsub: '\u2284',
  sube: '\u2286',
  supe: '\u2287',
  oplus: '\u2295',
  otimes: '\u2297',
  perp: '\u22a5',
  sdot: '\u22c5',
  lceil: '\u2308',
  rceil: '\u2309',
  lfloor: '\u230a',
  rfloor: '\u230b',
  lang: '\u27e8',
  rang: '\u27e9'
}

const HTML_BLOCK_TYPE1_TAGS = new Set(['pre', 'script', 'style', 'textarea'])
const HTML_BLOCK_TYPE6_TAGS = new Set([
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body',
  'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dialog', 'dir',
  'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header',
  'hr', 'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu', 'menuitem',
  'nav', 'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'search',
  'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'title', 'tr', 'track', 'ul'
])

const GFM_DISALLOWED_HTML_TAGS = new Set([
  'title', 'textarea', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'script', 'plaintext'
])

function createNode(type: BlockNode['type'], kind: BlockKind): BlockNode {
  return {
    type,
    kind,
    flags: BlockFlag.None,
    open: true,
    lastLineBlank: false,
    lastLineChecked: false,
    children: [],
    parent: null,
    stringContent: '',
    level: 0,
    isFenced: false,
    fenceChar: 0,
    fenceLength: 0,
    fenceOffset: 0,
    info: '',
    htmlBlockType: 0,
    listType: 'bullet',
    listTight: true,
    listStart: 1,
    listDelimiter: '.',
    listBulletChar: '-',
    listMarkerOffset: 0,
    listPadding: 0,
    isTask: false,
    taskChecked: false,
    tableAlignments: [],
    isHeader: false
  }
}

function appendChild(parent: BlockNode, child: BlockNode): void {
  child.parent = parent
  parent.children.push(child)
}

function removeNode(node: BlockNode): void {
  if (!node.parent) return
  const idx = node.parent.children.indexOf(node)
  if (idx >= 0) node.parent.children.splice(idx, 1)
  node.parent = null
}

function canContain(parentType: BlockNode['type'], childType: BlockNode['type']): boolean {
  return (
    parentType === 'document' ||
    parentType === 'block_quote' ||
    parentType === 'item' ||
    (parentType === 'list' && childType === 'item')
  )
}

function acceptsLines(type: BlockNode['type']): boolean {
  return type === 'paragraph' || type === 'code_block' || type === 'html_block'
}

function endsWithBlankLine(block: BlockNode): boolean {
  let cur: BlockNode | null = block
  while (cur) {
    if (cur.lastLineBlank) return true
    if ((cur.type === 'list' || cur.type === 'item') && cur.children.length > 0) {
      cur = cur.children[cur.children.length - 1]
    } else {
      break
    }
  }
  return false
}

function escapeHtml(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c === 0x26) out += '&amp;'
    else if (c === 0x3c) out += '&lt;'
    else if (c === 0x3e) out += '&gt;'
    else if (c === 0x22) out += '&quot;'
    else out += s[i]
  }
  return out
}

function percentEncodeUrl(url: string): string {
  // CommonMark href/src normalization: encode non-ASCII and unsafe chars while preserving existing %XX
  const SAFE = new Set(
    "!#$%&'()*+,-./0123456789:;=?@ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz~"
  )
  let out = ''
  for (let i = 0; i < url.length; i++) {
    const ch = url[i]
    if (ch === '%' && i + 2 < url.length) {
      const h1 = url.charCodeAt(i + 1)
      const h2 = url.charCodeAt(i + 2)
      const isHex = (x: number): boolean =>
        (x >= 0x30 && x <= 0x39) || (x >= 0x41 && x <= 0x46) || (x >= 0x61 && x <= 0x66)
      if (isHex(h1) && isHex(h2)) {
        out += url.slice(i, i + 3)
        i += 2
        continue
      }
    }
    if (SAFE.has(ch)) {
      out += ch
    } else {
      // Properly handle surrogate pairs
      const cp = url.codePointAt(i)!
      if (cp > 0xffff) i++
      const encoded = encodeURIComponent(String.fromCodePoint(cp))
      out += encoded
    }
  }
  return escapeHtml(out)
}

function decodeEntityAt(text: string, pos: number): { value: string; nextPos: number } | null {
  if (text.charCodeAt(pos) !== 0x26) return null
  const limit = Math.min(text.length, pos + 35)
  const semi = text.indexOf(';', pos + 1)
  if (semi === -1 || semi > limit || semi === pos + 1) return null

  const body = text.slice(pos + 1, semi)
  if (body.charCodeAt(0) === 0x23) {
    // Numeric character reference
    if (body.length < 2) return null
    const second = body.charCodeAt(1)
    let cp: number
    if (second === 0x78 || second === 0x58) {
      if (body.length < 3 || body.length > 8) return null
      for (let k = 2; k < body.length; k++) {
        const c = body.charCodeAt(k)
        if (!((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66))) {
          return null
        }
      }
      cp = parseInt(body.slice(2), 16)
    } else {
      if (body.length > 8) return null
      for (let k = 1; k < body.length; k++) {
        if (!ASCII_DIGIT(body.charCodeAt(k))) return null
      }
      cp = parseInt(body.slice(1), 10)
    }
    if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      return { value: '\ufffd', nextPos: semi + 1 }
    }
    return { value: String.fromCodePoint(cp), nextPos: semi + 1 }
  }

  // Named entity
  for (let k = 0; k < body.length; k++) {
    if (!ASCII_ALNUM(body.charCodeAt(k))) return null
  }
  const hit = HTML_ENTITIES[body]
  if (hit !== undefined) {
    return { value: hit, nextPos: semi + 1 }
  }
  return null
}

function unescapeString(s: string): string {
  let out = ''
  let i = 0
  const n = s.length
  while (i < n) {
    const ch = s.charCodeAt(i)
    if (ch === 0x5c && i + 1 < n && ASCII_PUNCT(s.charCodeAt(i + 1))) {
      out += s[i + 1]
      i += 2
      continue
    }
    if (ch === 0x26) {
      const ent = decodeEntityAt(s, i)
      if (ent) {
        out += ent.value
        i = ent.nextPos
        continue
      }
    }
    out += s[i]
    i++
  }
  return out
}

function isUnicodeWs(text: string, idx: number): boolean {
  if (idx < 0 || idx >= text.length) return true
  const ch = text.charCodeAt(idx)
  if (ch <= 0x20) return ASCII_WHITESPACE(ch)
  return (
    ch === 0xa0 ||
    ch === 0x1680 ||
    (ch >= 0x2000 && ch <= 0x200a) ||
    ch === 0x202f ||
    ch === 0x205f ||
    ch === 0x3000
  )
}

function isUnicodePunct(text: string, idx: number): boolean {
  if (idx < 0 || idx >= text.length) return false
  const ch = text.charCodeAt(idx)
  if (ch < 0x80) return ASCII_PUNCT(ch)
  // Fast common punctuation ranges
  return (
    (ch >= 0x00a1 && ch <= 0x00bf && ch !== 0x00aa && ch !== 0x00b2 && ch !== 0x00b3 && ch !== 0x00b5 && ch !== 0x00b9 && ch !== 0x00ba && ch !== 0x00bc && ch !== 0x00bd && ch !== 0x00be) ||
    (ch >= 0x2000 && ch <= 0x206f) ||
    (ch >= 0x3001 && ch <= 0x303f) ||
    (ch >= 0xff01 && ch <= 0xff0f) ||
    (ch >= 0xff1a && ch <= 0xff20) ||
    (ch >= 0xff3b && ch <= 0xff40) ||
    (ch >= 0xff5b && ch <= 0xff65) ||
    ch === 0x00d7 ||
    ch === 0x00f7
  )
}

function isGfmDisallowedTag(rawTag: string): boolean {
  if (!rawTag.startsWith('<')) return false
  let i = 1
  if (i < rawTag.length && rawTag.charCodeAt(i) === 0x2f) i++
  const start = i
  while (i < rawTag.length && (ASCII_ALNUM(rawTag.charCodeAt(i)) || rawTag.charCodeAt(i) === 0x2d)) i++
  if (i === start) return false
  const name = rawTag.slice(start, i).toLowerCase()
  if (!GFM_DISALLOWED_HTML_TAGS.has(name)) return false
  if (i >= rawTag.length) return true
  const next = rawTag.charCodeAt(i)
  return next === 0x20 || next === 0x09 || next === 0x0a || next === 0x2f || next === 0x3e
}

function sanitizeGfmRawHtml(raw: string): string {
  let out = ''
  let i = 0
  const n = raw.length
  while (i < n) {
    if (raw.charCodeAt(i) === 0x3c) {
      let j = i + 1
      if (j < n && raw.charCodeAt(j) === 0x2f) j++
      const nameStart = j
      while (j < n && (ASCII_ALNUM(raw.charCodeAt(j)) || raw.charCodeAt(j) === 0x2d)) j++
      const name = raw.slice(nameStart, j).toLowerCase()
      const boundary =
        j >= n ||
        raw.charCodeAt(j) === 0x20 ||
        raw.charCodeAt(j) === 0x09 ||
        raw.charCodeAt(j) === 0x0a ||
        raw.charCodeAt(j) === 0x2f ||
        raw.charCodeAt(j) === 0x3e
      if (name && boundary && GFM_DISALLOWED_HTML_TAGS.has(name)) {
        out += '&lt;'
        i++
        continue
      }
    }
    out += raw[i]
    i++
  }
  return out
}

// =========================================================================
// Phase 1: Block Structure Parser (CommonMark 0.31.2 Appendix A)
// =========================================================================

class BlockParser {
  readonly doc: BlockNode
  readonly linkRefs = new LinkRefRegistry()
  readonly gfm: boolean
  private tip: BlockNode
  private oldTip: BlockNode
  private currentLine = ''
  private lineOffset = 0
  private column = 0
  private partiallyConsumedTab = false
  private nextNonspace = 0
  private nextNonspaceColumn = 0
  private indent = 0
  private blank = false
  private allClosed = true
  private lastMatchedContainer: BlockNode

  constructor(gfm: boolean) {
    this.gfm = gfm
    this.doc = createNode('document', BlockKind.Blank)
    this.tip = this.doc
    this.oldTip = this.doc
    this.lastMatchedContainer = this.doc
  }

  private advanceOffset(count: number, columns = false): void {
    const line = this.currentLine
    let charsToTab: number
    let remaining = count
    while (remaining > 0 && this.lineOffset < line.length) {
      const ch = line.charCodeAt(this.lineOffset)
      if (ch === 0x09) {
        charsToTab = 4 - (this.column % 4)
        if (columns) {
          this.partiallyConsumedTab = charsToTab > remaining
          const advance = charsToTab > remaining ? remaining : charsToTab
          this.column += advance
          this.lineOffset += this.partiallyConsumedTab ? 0 : 1
          remaining -= advance
        } else {
          this.partiallyConsumedTab = false
          this.column += charsToTab
          this.lineOffset++
          remaining--
        }
      } else {
        this.partiallyConsumedTab = false
        this.lineOffset++
        this.column++
        remaining--
      }
    }
  }

  private advanceNextNonspace(): void {
    this.lineOffset = this.nextNonspace
    this.column = this.nextNonspaceColumn
    this.partiallyConsumedTab = false
  }

  private findNextNonspace(): void {
    const line = this.currentLine
    let i = this.lineOffset
    let cols = this.column
    while (i < line.length) {
      const c = line.charCodeAt(i)
      if (c === 0x20) {
        i++
        cols++
      } else if (c === 0x09) {
        i++
        cols += 4 - (cols % 4)
      } else {
        break
      }
    }
    this.blank = i >= line.length
    this.nextNonspace = i
    this.nextNonspaceColumn = cols
    this.indent = this.nextNonspaceColumn - this.column
  }

  private addLine(): void {
    if (this.partiallyConsumedTab) {
      this.lineOffset++
      const charsToTab = 4 - (this.column % 4)
      this.tip.stringContent += ' '.repeat(charsToTab)
    }
    this.tip.stringContent += this.currentLine.slice(this.lineOffset) + '\n'
  }

  private addChild(type: BlockNode['type'], kind: BlockKind, offset: number): BlockNode {
    while (!canContain(this.tip.type, type)) {
      this.finalize(this.tip)
    }
    const columnNumber = offset + 1
    void columnNumber
    const newBlock = createNode(type, kind)
    appendChild(this.tip, newBlock)
    this.tip = newBlock
    return newBlock
  }

  private closeUnmatchedBlocks(): void {
    if (!this.allClosed) {
      while (this.oldTip !== this.lastMatchedContainer) {
        const parent = this.oldTip.parent!
        this.finalize(this.oldTip)
        this.oldTip = parent
      }
      this.allClosed = true
    }
  }

  private parseLinkReferenceDefinitions(text: string): number {
    let pos = 0
    const len = text.length
    while (pos < len) {
      const consumed = this.parseSingleLinkRefDef(text, pos)
      if (consumed === 0) break
      pos += consumed
    }
    return pos
  }

  private parseSingleLinkRefDef(text: string, start: number): number {
    const len = text.length
    let i = start
    // Skip up to 3 leading spaces
    let spaces = 0
    while (i < len && text.charCodeAt(i) === 0x20 && spaces < 3) {
      i++
      spaces++
    }
    if (i >= len || text.charCodeAt(i) !== 0x5b) return 0

    // Parse label
    const labelStart = i + 1
    let j = labelStart
    let hasNonSpace = false
    while (j < len) {
      const c = text.charCodeAt(j)
      if (c === 0x5c && j + 1 < len) {
        hasNonSpace = true
        j += 2
        continue
      }
      if (c === 0x5b) return 0
      if (c === 0x5d) break
      if (!ASCII_WHITESPACE(c)) hasNonSpace = true
      j++
    }
    if (j >= len || text.charCodeAt(j) !== 0x5d || !hasNonSpace || j - labelStart > 999) return 0
    const rawLabel = text.slice(labelStart, j)
    if (j + 1 >= len || text.charCodeAt(j + 1) !== 0x3a) return 0

    // Parse optional spaces/single newline after ':'
    let k = j + 2
    let newlines = 0
    while (k < len) {
      const c = text.charCodeAt(k)
      if (c === 0x20 || c === 0x09) k++
      else if (c === 0x0a && newlines === 0) {
        newlines++
        k++
      } else break
    }
    if (k >= len) return 0

    // Parse destination
    const destParsed = parseLinkDestination(text, k, len)
    if (!destParsed) return 0
    k = destParsed.nextPos
    const dest = destParsed.dest

    // Check optional title or end of line
    const afterDest = k
    let spAfterDest = 0
    let nlAfterDest = 0
    while (k < len) {
      const c = text.charCodeAt(k)
      if (c === 0x20 || c === 0x09) {
        spAfterDest++
        k++
      } else if (c === 0x0a && nlAfterDest === 0) {
        nlAfterDest++
        k++
      } else break
    }

    let title = ''
    let matchedTitle = false
    if (spAfterDest > 0 || nlAfterDest > 0) {
      const titleParsed = parseLinkTitle(text, k, len)
      if (titleParsed) {
        let tEnd = titleParsed.nextPos
        while (tEnd < len && (text.charCodeAt(tEnd) === 0x20 || text.charCodeAt(tEnd) === 0x09)) tEnd++
        if (tEnd >= len || text.charCodeAt(tEnd) === 0x0a) {
          title = titleParsed.title
          k = tEnd < len ? tEnd + 1 : len
          matchedTitle = true
        }
      }
    }

    if (!matchedTitle) {
      // Must be followed by optional spaces and newline/EOF
      let e = afterDest
      while (e < len && (text.charCodeAt(e) === 0x20 || text.charCodeAt(e) === 0x09)) e++
      if (e < len && text.charCodeAt(e) !== 0x0a) return 0
      k = e < len ? e + 1 : len
    }

    this.linkRefs.define({
      label: rawLabel,
      url: dest,
      title,
      byteStart: start,
      byteEnd: k
    })
    return k - start
  }

  private finalize(block: BlockNode): void {
    const parent = block.parent
    block.open = false

    if (block.type === 'paragraph') {
      const consumed = this.parseLinkReferenceDefinitions(block.stringContent)
      if (consumed > 0) {
        block.stringContent = block.stringContent.slice(consumed)
      }
      if (block.stringContent.trim().length === 0) {
        removeNode(block)
      }
    } else if (block.type === 'code_block') {
      if (block.isFenced) {
        const nl = block.stringContent.indexOf('\n')
        const firstLine = nl === -1 ? block.stringContent : block.stringContent.slice(0, nl)
        block.info = unescapeString(firstLine.trim())
        block.stringContent = nl === -1 ? '' : block.stringContent.slice(nl + 1)
      } else {
        // Strip trailing blank lines from indented code block
        let end = block.stringContent.length
        while (end > 0) {
          const prevNl = block.stringContent.lastIndexOf('\n', end - 2)
          const lineStart = prevNl === -1 ? 0 : prevNl + 1
          const line = block.stringContent.slice(lineStart, end)
          if (line.trim().length === 0) {
            end = lineStart
          } else {
            break
          }
        }
        block.stringContent = block.stringContent.slice(0, end)
      }
    } else if (block.type === 'html_block') {
      if (block.stringContent.endsWith('\n')) {
        block.stringContent = block.stringContent.slice(0, -1)
      }
    } else if (block.type === 'list') {
      // Determine tight vs loose
      block.listTight = true
      for (let i = 0; i < block.children.length; i++) {
        const item = block.children[i]
        if (i < block.children.length - 1 && endsWithBlankLine(item)) {
          block.listTight = false
          break
        }
        for (let j = 0; j < item.children.length - 1; j++) {
          if (endsWithBlankLine(item.children[j])) {
            block.listTight = false
            break
          }
        }
        if (!block.listTight) break
      }
    }

    if (parent) this.tip = parent
  }

  private parseListMarker(container: BlockNode): {
    type: 'bullet' | 'ordered'
    bulletChar: string
    delimiter: string
    start: number
    markerOffset: number
    padding: number
  } | null {
    if (this.indent >= 4) return null
    const line = this.currentLine
    const ln = this.nextNonspace
    if (ln >= line.length) return null
    const ch = line.charCodeAt(ln)
    const inParagraph = container.type === 'paragraph'

    let type: 'bullet' | 'ordered'
    let bulletChar = ''
    let delimiter = ''
    let start = 1
    let markerLength: number

    if (ch === 0x2a || ch === 0x2b || ch === 0x2d) {
      type = 'bullet'
      bulletChar = line[ln]
      markerLength = 1
    } else if (ASCII_DIGIT(ch)) {
      let j = ln
      while (j < line.length && ASCII_DIGIT(line.charCodeAt(j)) && j - ln < 9) j++
      if (j >= line.length) return null
      const delim = line.charCodeAt(j)
      if (delim !== 0x2e && delim !== 0x29) return null
      const num = parseInt(line.slice(ln, j), 10)
      if (inParagraph && num !== 1) return null
      type = 'ordered'
      delimiter = line[j]
      start = num
      markerLength = j - ln + 1
    } else {
      return null
    }

    const afterMarker = ln + markerLength
    if (afterMarker < line.length && line.charCodeAt(afterMarker) !== 0x20 && line.charCodeAt(afterMarker) !== 0x09) {
      return null
    }

    // Cannot interrupt paragraph with an empty list item
    if (inParagraph) {
      let rest = afterMarker
      while (rest < line.length && (line.charCodeAt(rest) === 0x20 || line.charCodeAt(rest) === 0x09)) rest++
      if (rest >= line.length) return null
    }

    const markerOffset = this.indent
    this.advanceNextNonspace()
    this.advanceOffset(markerLength, false)

    const spacesStartCol = this.column
    const spacesStartOff = this.lineOffset
    let spaces = 0
    while (this.lineOffset < line.length && spaces < 5) {
      const c = line.charCodeAt(this.lineOffset)
      if (c === 0x20) {
        this.advanceOffset(1, true)
        spaces++
      } else if (c === 0x09) {
        const toTab = 4 - (this.column % 4)
        this.advanceOffset(Math.min(toTab, 5 - spaces), true)
        spaces += toTab
      } else {
        break
      }
    }

    const blankItem = this.lineOffset >= line.length
    let padding: number
    if (blankItem || spaces >= 5 || spaces < 1) {
      padding = markerLength + 1
      this.column = spacesStartCol
      this.lineOffset = spacesStartOff
      this.partiallyConsumedTab = false
      if (this.lineOffset < line.length && (line.charCodeAt(this.lineOffset) === 0x20 || line.charCodeAt(this.lineOffset) === 0x09)) {
        this.advanceOffset(1, true)
      }
    } else {
      padding = markerLength + spaces
    }

    return { type, bulletChar, delimiter, start, markerOffset, padding }
  }

  private detectHtmlBlockStart(line: string, pos: number, containerType: BlockNode['type']): number {
    if (pos + 1 >= line.length || line.charCodeAt(pos) !== 0x3c) return 0
    const next = line.charCodeAt(pos + 1)
    if (next === 0x21 && pos + 3 < line.length && line.charCodeAt(pos + 2) === 0x2d && line.charCodeAt(pos + 3) === 0x2d) {
      return 2
    }
    if (next === 0x3f) return 3
    if (next === 0x21 && pos + 2 < line.length && ASCII_ALPHA(line.charCodeAt(pos + 2))) return 4
    if (next === 0x21 && line.startsWith('<![CDATA[', pos)) return 5

    const isClose = next === 0x2f
    const tagStart = isClose ? pos + 2 : pos + 1
    if (tagStart >= line.length || !ASCII_ALPHA(line.charCodeAt(tagStart))) return 0
    let j = tagStart + 1
    while (j < line.length && (ASCII_ALNUM(line.charCodeAt(j)) || line.charCodeAt(j) === 0x2d)) j++
    const tag = line.slice(tagStart, j).toLowerCase()
    const boundary =
      j >= line.length ||
      line.charCodeAt(j) === 0x20 ||
      line.charCodeAt(j) === 0x09 ||
      line.charCodeAt(j) === 0x3e ||
      (line.charCodeAt(j) === 0x2f && j + 1 < line.length && line.charCodeAt(j + 1) === 0x3e)

    if (!isClose && HTML_BLOCK_TYPE1_TAGS.has(tag) && boundary) return 1
    if (HTML_BLOCK_TYPE6_TAGS.has(tag) && boundary) return 6

    // Type 7 cannot interrupt a paragraph
    if (containerType !== 'paragraph') {
      const rest = line.slice(pos)
      if (isCompleteSingleHtmlTagLine(rest)) return 7
    }
    return 0
  }

  private htmlBlockEndsOnLine(type: number, line: string, pos: number): boolean {
    const rest = line.slice(pos)
    if (type === 1) {
      const lower = rest.toLowerCase()
      return lower.includes('</pre>') || lower.includes('</script>') || lower.includes('</style>') || lower.includes('</textarea>')
    }
    if (type === 2) return rest.includes('-->')
    if (type === 3) return rest.includes('?>')
    if (type === 4) return rest.includes('>')
    if (type === 5) return rest.includes(']]>')
    return false
  }

  private checkThematicBreak(line: string, pos: number): boolean {
    const ch = line.charCodeAt(pos)
    if (ch !== 0x2d && ch !== 0x2a && ch !== 0x5f) return false
    let count = 0
    for (let i = pos; i < line.length; i++) {
      const c = line.charCodeAt(i)
      if (c === ch) count++
      else if (c !== 0x20 && c !== 0x09) return false
    }
    return count >= 3
  }

  private checkAtxHeading(line: string, pos: number): { level: number; content: string } | null {
    if (line.charCodeAt(pos) !== 0x23) return null
    let run = 0
    while (pos + run < line.length && run <= 6 && line.charCodeAt(pos + run) === 0x23) run++
    if (run < 1 || run > 6) return null
    const after = pos + run
    if (after < line.length && line.charCodeAt(after) !== 0x20 && line.charCodeAt(after) !== 0x09) {
      return null
    }
    let content = line.slice(after).trim()
    // Strip optional closing sequence of '#' preceded by space/tab (or whole line is '#')
    let end = content.length
    while (end > 0 && content.charCodeAt(end - 1) === 0x23) end--
    if (end === 0) {
      content = ''
    } else if (content.charCodeAt(end - 1) === 0x20 || content.charCodeAt(end - 1) === 0x09) {
      content = content.slice(0, end).trimEnd()
    }
    return { level: run, content }
  }

  private checkSetextUnderline(line: string, pos: number): number {
    const ch = line.charCodeAt(pos)
    if (ch !== 0x3d && ch !== 0x2d) return 0
    let i = pos
    while (i < line.length && line.charCodeAt(i) === ch) i++
    while (i < line.length && (line.charCodeAt(i) === 0x20 || line.charCodeAt(i) === 0x09)) i++
    return i === line.length ? (ch === 0x3d ? 1 : 2) : 0
  }

  private checkFencedCodeOpen(line: string, pos: number): { char: number; len: number } | null {
    const ch = line.charCodeAt(pos)
    if (ch !== 0x60 && ch !== 0x7e) return null
    let run = 0
    while (pos + run < line.length && line.charCodeAt(pos + run) === ch) run++
    if (run < 3) return null
    // Backtick fences cannot contain backticks in info string
    if (ch === 0x60) {
      for (let i = pos + run; i < line.length; i++) {
        if (line.charCodeAt(i) === 0x60) return null
      }
    }
    return { char: ch, len: run }
  }

  private checkFencedCodeClose(container: BlockNode, line: string, pos: number): boolean {
    if (this.indent >= 4) return false
    if (line.charCodeAt(pos) !== container.fenceChar) return false
    let run = 0
    while (pos + run < line.length && line.charCodeAt(pos + run) === container.fenceChar) run++
    if (run < container.fenceLength) return false
    for (let i = pos + run; i < line.length; i++) {
      const c = line.charCodeAt(i)
      if (c !== 0x20 && c !== 0x09) return false
    }
    return true
  }

  incorporateLine(ln: string): void {
    let allMatched = true
    let container = this.doc
    this.oldTip = this.tip
    this.lineOffset = 0
    this.column = 0
    this.partiallyConsumedTab = false
    this.blank = false
    this.currentLine = ln

    // 1. Check open containers
    while (container.children.length > 0 && container.children[container.children.length - 1].open) {
      container = container.children[container.children.length - 1]
      this.findNextNonspace()

      if (container.type === 'block_quote') {
        if (!this.blank && this.indent <= 3 && this.currentLine.charCodeAt(this.nextNonspace) === 0x3e) {
          this.advanceNextNonspace()
          this.advanceOffset(1, false)
          if (
            this.lineOffset < this.currentLine.length &&
            (this.currentLine.charCodeAt(this.lineOffset) === 0x20 ||
              this.currentLine.charCodeAt(this.lineOffset) === 0x09)
          ) {
            this.advanceOffset(1, true)
          }
        } else {
          allMatched = false
          container = container.parent!
          break
        }
      } else if (container.type === 'item') {
        if (this.blank) {
          if (container.children.length === 0) {
            allMatched = false
            container = container.parent!
            break
          }
          this.advanceNextNonspace()
        } else if (this.indent >= container.listMarkerOffset + container.listPadding) {
          this.advanceOffset(container.listMarkerOffset + container.listPadding, true)
        } else {
          allMatched = false
          container = container.parent!
          break
        }
      } else if (container.type === 'code_block') {
        if (!container.isFenced) {
          if (this.indent >= 4) {
            this.advanceOffset(4, true)
          } else if (this.blank) {
            this.advanceNextNonspace()
          } else {
            allMatched = false
            container = container.parent!
            break
          }
        } else {
          if (this.checkFencedCodeClose(container, this.currentLine, this.nextNonspace)) {
            this.lastMatchedContainer = container
            this.finalize(container)
            return
          }
          let i = container.fenceOffset
          while (i > 0 && this.lineOffset < this.currentLine.length) {
            const c = this.currentLine.charCodeAt(this.lineOffset)
            if (c === 0x20) {
              this.advanceOffset(1, true)
              i--
            } else if (c === 0x09) {
              const toTab = 4 - (this.column % 4)
              const take = Math.min(i, toTab)
              this.advanceOffset(take, true)
              i -= take
            } else {
              break
            }
          }
        }
      } else if (container.type === 'html_block') {
        if (this.blank && (container.htmlBlockType === 6 || container.htmlBlockType === 7)) {
          allMatched = false
          container = container.parent!
          break
        }
      } else if (container.type === 'paragraph') {
        if (this.blank) {
          allMatched = false
          container = container.parent!
          break
        }
      }
    }

    this.allClosed = container === this.oldTip
    this.lastMatchedContainer = container

    // 2. Check for new block starts
    const maybeLazy = this.tip.type === 'paragraph'
    while (container.type !== 'code_block' && container.type !== 'html_block') {
      this.findNextNonspace()
      if (this.blank) break

      if (this.indent >= 4) {
        if (this.tip.type !== 'paragraph' && !this.blank) {
          this.advanceOffset(4, true)
          this.closeUnmatchedBlocks()
          container = this.addChild('code_block', BlockKind.Code, this.lineOffset)
          container.flags = BlockFlag.IndentedCode
          break
        }
        break
      }

      const lnChar = this.currentLine.charCodeAt(this.nextNonspace)

      if (lnChar === 0x3e) {
        // Block quote
        this.advanceNextNonspace()
        this.advanceOffset(1, false)
        if (
          this.lineOffset < this.currentLine.length &&
          (this.currentLine.charCodeAt(this.lineOffset) === 0x20 ||
            this.currentLine.charCodeAt(this.lineOffset) === 0x09)
        ) {
          this.advanceOffset(1, true)
        }
        this.closeUnmatchedBlocks()
        container = this.addChild('block_quote', BlockKind.BlockQuote, this.nextNonspace)
        continue
      }

      const atx = lnChar === 0x23 ? this.checkAtxHeading(this.currentLine, this.nextNonspace) : null
      if (atx) {
        this.advanceNextNonspace()
        this.closeUnmatchedBlocks()
        container = this.addChild('heading', BlockKind.Heading, this.nextNonspace)
        container.level = atx.level
        container.stringContent = atx.content
        this.finalize(container)
        return
      }

      const fence = lnChar === 0x60 || lnChar === 0x7e ? this.checkFencedCodeOpen(this.currentLine, this.nextNonspace) : null
      if (fence) {
        const fenceOffset = this.indent
        this.closeUnmatchedBlocks()
        container = this.addChild('code_block', BlockKind.Code, this.nextNonspace)
        container.isFenced = true
        container.fenceChar = fence.char
        container.fenceLength = fence.len
        container.fenceOffset = fenceOffset
        this.advanceNextNonspace()
        this.advanceOffset(fence.len, false)
        break
      }

      const htmlType = lnChar === 0x3c ? this.detectHtmlBlockStart(this.currentLine, this.nextNonspace, container.type) : 0
      if (htmlType > 0) {
        this.closeUnmatchedBlocks()
        container = this.addChild('html_block', BlockKind.HtmlBlock, this.lineOffset)
        container.htmlBlockType = htmlType
        break
      }

      if (container.type === 'paragraph' && (lnChar === 0x3d || lnChar === 0x2d)) {
        const setextLevel = this.checkSetextUnderline(this.currentLine, this.nextNonspace)
        if (setextLevel > 0) {
          // Consume link ref defs before promoting to heading
          const consumed = this.parseLinkReferenceDefinitions(container.stringContent)
          if (consumed > 0) {
            container.stringContent = container.stringContent.slice(consumed)
          }
          if (container.stringContent.length > 0) {
            container.type = 'heading'
            container.kind = BlockKind.Heading
            container.flags = BlockFlag.SetextHeading
            container.level = setextLevel
            container.stringContent = container.stringContent.trimEnd()
            this.finalize(container)
            return
          }
        }
      }

      if (this.checkThematicBreak(this.currentLine, this.nextNonspace)) {
        this.closeUnmatchedBlocks()
        container = this.addChild('thematic_break', BlockKind.ThematicBreak, this.nextNonspace)
        this.finalize(container)
        return
      }

      const listData = this.parseListMarker(container)
      if (listData) {
        this.closeUnmatchedBlocks()
        if (
          this.tip.type !== 'list' ||
          this.tip.listType !== listData.type ||
          (listData.type === 'bullet' && this.tip.listBulletChar !== listData.bulletChar) ||
          (listData.type === 'ordered' && this.tip.listDelimiter !== listData.delimiter)
        ) {
          container = this.addChild('list', BlockKind.ListItem, this.nextNonspace)
          container.listType = listData.type
          container.listStart = listData.start
          container.listBulletChar = listData.bulletChar
          container.listDelimiter = listData.delimiter
        }
        container = this.addChild('item', BlockKind.ListItem, this.nextNonspace)
        container.listMarkerOffset = listData.markerOffset
        container.listPadding = listData.padding
        container.listType = listData.type
        container.listBulletChar = listData.bulletChar
        container.listDelimiter = listData.delimiter
        if (listData.type === 'ordered') container.flags |= BlockFlag.OrderedList
        continue
      }

      break
    }

    // 3. Add remaining line content
    if (!this.allClosed && !this.blank && this.tip.type === 'paragraph') {
      // Lazy paragraph continuation
      this.addLine()
    } else {
      this.closeUnmatchedBlocks()
      if (this.blank && container.children.length > 0) {
        container.children[container.children.length - 1].lastLineBlank = true
      }

      const lastLineBlank =
        this.blank &&
        !(
          container.type === 'block_quote' ||
          (container.type === 'code_block' && container.isFenced) ||
          (container.type === 'item' && container.children.length === 0)
        )

      let cur: BlockNode | null = container
      while (cur) {
        cur.lastLineBlank = lastLineBlank
        cur = cur.parent
      }

      if (acceptsLines(container.type)) {
        this.addLine()
        if (
          container.type === 'html_block' &&
          container.htmlBlockType >= 1 &&
          container.htmlBlockType <= 5 &&
          this.htmlBlockEndsOnLine(container.htmlBlockType, this.currentLine, this.lineOffset)
        ) {
          this.finalize(container)
        }
      } else if (this.lineOffset < this.currentLine.length && !this.blank) {
        this.addChild('paragraph', BlockKind.Paragraph, this.lineOffset)
        this.advanceNextNonspace()
        this.addLine()
      }
    }
    void maybeLazy
    void allMatched
  }

  finish(): BlockNode {
    while (this.tip !== this.doc) {
      this.finalize(this.tip)
    }
    this.finalize(this.doc)
    if (this.gfm) {
      transformGfmBlocks(this.doc)
    }
    return this.doc
  }
}

function isCompleteSingleHtmlTagLine(rest: string): boolean {
  const trimmed = rest.trimEnd()
  if (!trimmed.startsWith('<') || !trimmed.endsWith('>')) return false
  if (trimmed.indexOf('<', 1) !== -1) return false
  const inner = trimmed.slice(1, -1)
  if (!inner) return false
  const isClose = inner.startsWith('/')
  if (isClose) {
    const name = inner.slice(1).trimEnd()
    if (!name || !ASCII_ALPHA(name.charCodeAt(0))) return false
    for (let i = 1; i < name.length; i++) {
      if (!ASCII_ALNUM(name.charCodeAt(i)) && name.charCodeAt(i) !== 0x2d) return false
    }
    return true
  }
  let i = 0
  if (!ASCII_ALPHA(inner.charCodeAt(i))) return false
  while (i < inner.length && (ASCII_ALNUM(inner.charCodeAt(i)) || inner.charCodeAt(i) === 0x2d)) i++
  const tagName = inner.slice(0, i).toLowerCase()
  if (HTML_BLOCK_TYPE1_TAGS.has(tagName) || HTML_BLOCK_TYPE6_TAGS.has(tagName)) return false
  if (i < inner.length && inner.charCodeAt(i) !== 0x20 && inner.charCodeAt(i) !== 0x09 && inner.charCodeAt(i) !== 0x2f) {
    return false
  }
  const tail = inner.slice(i).trim()
  if (!tail || tail === '/') return true
  if (tail.includes('>') || tail.includes('<')) return false
  return true
}

function splitGfmTableCells(line: string): string[] {
  return splitTableRowCells(line)
}

function parseTableDelimiterRow(line: string): Array<'left' | 'center' | 'right' | null> | null {
  // Indented 4+ spaces cannot be a table delimiter row
  let leadingSpaces = 0
  while (leadingSpaces < line.length && line.charCodeAt(leadingSpaces) === 0x20) leadingSpaces++
  if (leadingSpaces >= 4) return null
  if (!line.includes('-') || (!line.includes('|') && !line.trim().startsWith('-') && !line.trim().startsWith(':'))) {
    return null
  }
  const cells = splitGfmTableCells(line)
  if (cells.length === 0) return null
  const alignments: Array<'left' | 'center' | 'right' | null> = []
  for (const c of cells) {
    if (!c) return null
    const left = c.startsWith(':')
    const right = c.endsWith(':')
    const inner = c.slice(left ? 1 : 0, right ? c.length - 1 : c.length)
    if (!inner) return null
    for (let i = 0; i < inner.length; i++) {
      if (inner.charCodeAt(i) !== 0x2d) return null
    }
    if (left && right) alignments.push('center')
    else if (left) alignments.push('left')
    else if (right) alignments.push('right')
    else alignments.push(null)
  }
  return alignments
}

function transformGfmBlocks(node: BlockNode): void {
  // Task list items
  if (node.type === 'item' && node.children.length > 0 && node.children[0].type === 'paragraph') {
    const p = node.children[0]
    const sc = p.stringContent
    if (
      sc.length >= 4 &&
      sc[0] === '[' &&
      (sc[1] === ' ' || sc[1] === 'x' || sc[1] === 'X') &&
      sc[2] === ']' &&
      (sc[3] === ' ' || sc[3] === '\t' || sc[3] === '\n')
    ) {
      node.isTask = true
      node.taskChecked = sc[1] === 'x' || sc[1] === 'X'
      node.flags |= BlockFlag.TaskList
      if (node.taskChecked) node.flags |= BlockFlag.TaskChecked
      p.stringContent = sc.slice(4)
    }
  }

  // Transform paragraphs containing GFM pipe tables
  const nextChildren: BlockNode[] = []
  for (const child of node.children) {
    if (child.type === 'paragraph' && child.stringContent.includes('\n')) {
      const rawLines = child.stringContent.replace(/\n$/, '').split('\n')
      let i = 0
      while (i < rawLines.length) {
        if (i + 1 < rawLines.length) {
          const aligns = parseTableDelimiterRow(rawLines[i + 1])
          if (aligns) {
            const headerCells = splitGfmTableCells(rawLines[i])
            if (headerCells.length === aligns.length && (rawLines[i].includes('|') || aligns.length === 1)) {
              const table = createNode('table', BlockKind.Table)
              table.tableAlignments = aligns
              table.parent = node
              const hRow = createNode('table_row', BlockKind.Table)
              hRow.isHeader = true
              appendChild(table, hRow)
              for (let c = 0; c < aligns.length; c++) {
                const cell = createNode('table_cell', BlockKind.Table)
                cell.isHeader = true
                cell.stringContent = headerCells[c] ?? ''
                appendChild(hRow, cell)
              }
              let r = i + 2
              while (r < rawLines.length && rawLines[r].trim().length > 0 && rawLines[r].includes('|')) {
                const bodyCells = splitGfmTableCells(rawLines[r])
                const bRow = createNode('table_row', BlockKind.Table)
                appendChild(table, bRow)
                for (let c = 0; c < aligns.length; c++) {
                  const cell = createNode('table_cell', BlockKind.Table)
                  cell.stringContent = bodyCells[c] ?? ''
                  appendChild(bRow, cell)
                }
                r++
              }
              nextChildren.push(table)
              i = r
              continue
            }
          }
        }
        // Regular paragraph chunk until next table start
        const paraStart = i
        i++
        while (i < rawLines.length) {
          if (i + 1 < rawLines.length && parseTableDelimiterRow(rawLines[i + 1])) {
            const hdr = splitGfmTableCells(rawLines[i])
            const al = parseTableDelimiterRow(rawLines[i + 1])!
            if (hdr.length === al.length && rawLines[i].includes('|')) break
          }
          i++
        }
        if (paraStart === 0 && i === rawLines.length) {
          nextChildren.push(child)
        } else {
          const p = createNode('paragraph', BlockKind.Paragraph)
          p.parent = node
          p.stringContent = rawLines.slice(paraStart, i).join('\n') + '\n'
          nextChildren.push(p)
        }
      }
    } else {
      transformGfmBlocks(child)
      nextChildren.push(child)
    }
  }
  node.children = nextChildren
}

// =========================================================================
// Shared Link Destination & Title Parsers (CommonMark 0.31 §6.3)
// =========================================================================

function parseLinkDestination(text: string, start: number, end: number): { dest: string; nextPos: number } | null {
  if (start >= end) return null
  if (text.charCodeAt(start) === 0x3c) {
    let i = start + 1
    let out = ''
    while (i < end) {
      const c = text.charCodeAt(i)
      if (c === 0x0a || c === 0x3c) return null
      if (c === 0x3e) return { dest: unescapeString(out), nextPos: i + 1 }
      if (c === 0x5c && i + 1 < end && ASCII_PUNCT(text.charCodeAt(i + 1))) {
        out += text.slice(i, i + 2)
        i += 2
        continue
      }
      out += text[i]
      i++
    }
    return null
  }
  let i = start
  let depth = 0
  while (i < end) {
    const c = text.charCodeAt(i)
    if (c === 0x5c && i + 1 < end && ASCII_PUNCT(text.charCodeAt(i + 1))) {
      i += 2
      continue
    }
    if (c === 0x28) {
      depth++
      if (depth > 32) return null
      i++
      continue
    }
    if (c === 0x29) {
      if (depth === 0) break
      depth--
      i++
      continue
    }
    if (c <= 0x20 || c === 0x7f) break
    i++
  }
  if (depth !== 0) return null
  return { dest: unescapeString(text.slice(start, i)), nextPos: i }
}

function parseLinkTitle(text: string, start: number, end: number): { title: string; nextPos: number } | null {
  if (start >= end) return null
  const open = text.charCodeAt(start)
  if (open !== 0x22 && open !== 0x27 && open !== 0x28) return null
  const close = open === 0x28 ? 0x29 : open
  let i = start + 1
  while (i < end) {
    const c = text.charCodeAt(i)
    if (c === 0x5c && i + 1 < end && ASCII_PUNCT(text.charCodeAt(i + 1))) {
      i += 2
      continue
    }
    if (c === close) {
      return { title: unescapeString(text.slice(start + 1, i)), nextPos: i + 1 }
    }
    if (open === 0x28 && c === 0x28) return null
    i++
  }
  return null
}

// =========================================================================
// Phase 2: Inline Structure Parser (CommonMark 0.31 + GFM 0.29)
// =========================================================================

interface InlineNode {
  type: 'text' | 'softbreak' | 'linebreak' | 'code' | 'html_inline' | 'emph' | 'strong' | 'del' | 'link' | 'image'
  literal?: string
  url?: string
  title?: string
  children?: InlineNode[]
}

interface InlineListNode {
  node: InlineNode
  prev: InlineListNode | null
  next: InlineListNode | null
}

interface InlineList {
  head: InlineListNode | null
  tail: InlineListNode | null
}

interface DelimEntry {
  ch: number
  numdelims: number
  origdelims: number
  seq: number
  listNode: InlineListNode
  canOpen: boolean
  canClose: boolean
  active: boolean
  prev: DelimEntry | null
  next: DelimEntry | null
}

interface BracketEntry {
  listNode: InlineListNode
  prev: BracketEntry | null
  prevDelim: DelimEntry | null
  pos: number
  image: boolean
  active: boolean
  bracketAfter: boolean
}

class InlineParser {
  private readonly linkRefs: LinkRefRegistry
  private readonly gfm: boolean
  private readonly strictDoubleTilde: boolean
  private text = ''
  private pos = 0
  private delimHead: DelimEntry | null = null
  private delimTail: DelimEntry | null = null
  private nextDelimSeq = 0
  private bracket: BracketEntry | null = null

  constructor(linkRefs: LinkRefRegistry, gfm: boolean, strictDoubleTilde = false) {
    this.linkRefs = linkRefs
    this.gfm = gfm
    this.strictDoubleTilde = strictDoubleTilde
  }

  private pushNode(list: InlineList, node: InlineNode): InlineListNode {
    const entry: InlineListNode = { node, prev: list.tail, next: null }
    if (list.tail) list.tail.next = entry
    else list.head = entry
    list.tail = entry
    return entry
  }

  private unlinkListNode(list: InlineList, entry: InlineListNode): void {
    const p = entry.prev
    const n = entry.next
    if (p) p.next = n
    else list.head = n
    if (n) n.prev = p
    else list.tail = p
    entry.prev = null
    entry.next = null
  }

  private pushDelim(
    ch: number,
    numdelims: number,
    listNode: InlineListNode,
    canOpen: boolean,
    canClose: boolean
  ): void {
    const entry: DelimEntry = {
      ch,
      numdelims,
      origdelims: numdelims,
      seq: this.nextDelimSeq++,
      listNode,
      canOpen,
      canClose,
      active: true,
      prev: this.delimTail,
      next: null
    }
    if (this.delimTail) this.delimTail.next = entry
    else this.delimHead = entry
    this.delimTail = entry
  }

  private unlinkDelim(entry: DelimEntry): void {
    const p = entry.prev
    const n = entry.next
    if (p) p.next = n
    else this.delimHead = n
    if (n) n.prev = p
    else this.delimTail = p
    entry.prev = null
    entry.next = null
  }

  private truncateDelimsAfter(bottom: DelimEntry | null): void {
    if (bottom) {
      bottom.next = null
      this.delimTail = bottom
    } else {
      this.delimHead = null
      this.delimTail = null
    }
  }

  private flattenList(list: InlineList): InlineNode[] {
    const out: InlineNode[] = []
    let cur = list.head
    while (cur) {
      out.push(cur.node)
      cur = cur.next
    }
    return out
  }

  parse(input: string): InlineNode[] {
    this.text = input.trim()
    // Preserve trailing spaces? CommonMark strips leading/trailing spaces of paragraph lines
    const s = input
    // Trim leading spaces/tabs of paragraph
    let start = 0
    while (start < s.length && (s.charCodeAt(start) === 0x20 || s.charCodeAt(start) === 0x09)) start++
    let end = s.length
    while (end > start && (s.charCodeAt(end - 1) === 0x20 || s.charCodeAt(end - 1) === 0x09 || s.charCodeAt(end - 1) === 0x0a)) {
      end--
    }
    this.text = s.slice(start, end)
    this.pos = 0
    this.delimHead = null
    this.delimTail = null
    this.nextDelimSeq = 0
    this.bracket = null

    const list: InlineList = { head: null, tail: null }
    while (this.pos < this.text.length) {
      this.parseNext(list)
    }
    this.processEmphasis(null, list)
    const out = this.flattenList(list)
    if (this.gfm) {
      this.applyGfmAutolinks(out)
    }
    return out
  }

  private parseNext(out: InlineList): void {
    const t = this.text
    const p = this.pos
    const c = t.charCodeAt(p)

    if (c === 0x0a) {
      this.pos++
      // Remove trailing spaces before newline
      let hard = false
      const last = out.tail ? out.tail.node : null
      if (last && last.type === 'text' && last.literal) {
        let end = last.literal.length
        while (end > 0 && last.literal.charCodeAt(end - 1) === 0x20) end--
        if (last.literal.length - end >= 2) hard = true
        last.literal = last.literal.slice(0, end)
      }
      this.pushNode(out, { type: hard ? 'linebreak' : 'softbreak' })
      // Skip leading spaces/tabs on next line
      while (this.pos < t.length && (t.charCodeAt(this.pos) === 0x20 || t.charCodeAt(this.pos) === 0x09)) {
        this.pos++
      }
      return
    }

    if (c === 0x5c) {
      if (p + 1 < t.length) {
        const next = t.charCodeAt(p + 1)
        if (next === 0x0a) {
          this.pos += 2
          this.pushNode(out, { type: 'linebreak' })
          while (this.pos < t.length && (t.charCodeAt(this.pos) === 0x20 || t.charCodeAt(this.pos) === 0x09)) {
            this.pos++
          }
          return
        }
        if (ASCII_PUNCT(next)) {
          this.pos += 2
          this.appendText(out, t[p + 1])
          return
        }
      }
      this.pos++
      this.appendText(out, '\\')
      return
    }

    if (c === 0x60) {
      let ticks = 0
      while (p + ticks < t.length && t.charCodeAt(p + ticks) === 0x60) ticks++
      let q = p + ticks
      while (q < t.length) {
        if (t.charCodeAt(q) === 0x60) {
          let closeTicks = 0
          while (q + closeTicks < t.length && t.charCodeAt(q + closeTicks) === 0x60) closeTicks++
          if (closeTicks === ticks) {
            let content = t.slice(p + ticks, q).replaceAll('\n', ' ')
            if (
              content.length >= 2 &&
              content.charCodeAt(0) === 0x20 &&
              content.charCodeAt(content.length - 1) === 0x20 &&
              /[^ ]/.test(content)
            ) {
              content = content.slice(1, -1)
            }
            this.pushNode(out, { type: 'code', literal: content })
            this.pos = q + closeTicks
            return
          }
          q += closeTicks
          continue
        }
        q++
      }
      this.pos = p + ticks
      this.appendText(out, t.slice(p, p + ticks))
      return
    }

    if (c === 0x2a || c === 0x5f || (this.gfm && c === 0x7e)) {
      let run = 0
      while (p + run < t.length && t.charCodeAt(p + run) === c) run++
      if (c === 0x7e && this.strictDoubleTilde && run !== 2) {
        this.appendText(out, t.slice(p, p + run))
        this.pos = p + run
        return
      }
      const flags = this.computeFlankingFlags(p, run, c)
      const lit = t.slice(p, p + run)
      const node: InlineNode = { type: 'text', literal: lit }
      const listNode = this.pushNode(out, node)
      this.pushDelim(
        c,
        run,
        listNode,
        (flags & DELIM_CAN_OPEN) !== 0,
        (flags & DELIM_CAN_CLOSE) !== 0
      )
      this.pos = p + run
      return
    }

    if (c === 0x5b || (c === 0x21 && p + 1 < t.length && t.charCodeAt(p + 1) === 0x5b)) {
      const isImage = c === 0x21
      const lit = isImage ? '![' : '['
      const node: InlineNode = { type: 'text', literal: lit }
      const listNode = this.pushNode(out, node)
      this.bracket = {
        listNode,
        prev: this.bracket,
        prevDelim: this.delimTail,
        pos: p,
        image: isImage,
        active: true,
        bracketAfter: false
      }
      this.pos += lit.length
      return
    }

    if (c === 0x5d) {
      this.pos++
      this.handleCloseBracket(out)
      return
    }

    if (c === 0x26) {
      const ent = decodeEntityAt(t, p)
      if (ent) {
        this.pos = ent.nextPos
        this.appendText(out, ent.value)
        return
      }
      this.pos++
      this.appendText(out, '&')
      return
    }

    if (c === 0x3c) {
      const auto = this.tryParseAutolink(p)
      if (auto) {
        this.pushNode(out, auto.node)
        this.pos = auto.nextPos
        return
      }
      const rawHtml = this.tryParseRawHtmlInline(p)
      if (rawHtml) {
        this.pushNode(out, { type: 'html_inline', literal: rawHtml.raw })
        this.pos = rawHtml.nextPos
        return
      }
      this.pos++
      this.appendText(out, '<')
      return
    }

    // Consume plain text chunk up to next special char
    let q = p + 1
    while (q < t.length) {
      const ch = t.charCodeAt(q)
      if (
        ch === 0x0a ||
        ch === 0x5c ||
        ch === 0x60 ||
        ch === 0x2a ||
        ch === 0x5f ||
        ch === 0x5b ||
        ch === 0x5d ||
        ch === 0x21 ||
        ch === 0x26 ||
        ch === 0x3c ||
        (this.gfm && ch === 0x7e)
      ) {
        break
      }
      q++
    }
    this.appendText(out, t.slice(p, q))
    this.pos = q
  }

  private appendText(out: InlineList, s: string): void {
    const lastEntry = out.tail
    const last = lastEntry ? lastEntry.node : null
    if (
      last &&
      last.type === 'text' &&
      this.delimTail?.listNode !== lastEntry &&
      this.bracket?.listNode !== lastEntry
    ) {
      last.literal = (last.literal ?? '') + s
    } else {
      this.pushNode(out, { type: 'text', literal: s })
    }
  }

  private computeFlankingFlags(start: number, runLen: number, ch: number): number {
    const t = this.text
    const beforeWs = isUnicodeWs(t, start - 1)
    const afterWs = isUnicodeWs(t, start + runLen)
    const beforePunct = isUnicodePunct(t, start - 1)
    const afterPunct = isUnicodePunct(t, start + runLen)

    const leftFlanking = !afterWs && (!afterPunct || beforeWs || beforePunct)
    const rightFlanking = !beforeWs && (!beforePunct || afterWs || afterPunct)

    let canOpen: boolean
    let canClose: boolean
    if (ch === 0x5f) {
      canOpen = leftFlanking && (!rightFlanking || beforePunct)
      canClose = rightFlanking && (!leftFlanking || afterPunct)
    } else {
      canOpen = leftFlanking
      canClose = rightFlanking
    }
    return (canOpen ? DELIM_CAN_OPEN : 0) | (canClose ? DELIM_CAN_CLOSE : 0)
  }

  private handleCloseBracket(out: InlineList): void {
    const opener = this.bracket
    if (!opener) {
      this.appendText(out, ']')
      return
    }
    if (!opener.active) {
      this.bracket = opener.prev
      this.appendText(out, ']')
      return
    }

    const t = this.text
    let matched = false
    let dest = ''
    let title = ''
    let endPos = this.pos

    // 1. Inline link/image: `[label](dest "title")`
    if (this.pos < t.length && t.charCodeAt(this.pos) === 0x28) {
      let k = this.pos + 1
      while (k < t.length && ASCII_WHITESPACE(t.charCodeAt(k))) k++
      const destRes =
        k < t.length && t.charCodeAt(k) !== 0x29
          ? parseLinkDestination(t, k, t.length)
          : { dest: '', nextPos: k }
      if (destRes) {
        dest = destRes.dest
        k = destRes.nextPos
        let sp = 0
        while (k < t.length && ASCII_WHITESPACE(t.charCodeAt(k))) {
          sp++
          k++
        }
        if (sp > 0 && k < t.length) {
          const titleRes = parseLinkTitle(t, k, t.length)
          if (titleRes) {
            title = titleRes.title
            k = titleRes.nextPos
            while (k < t.length && ASCII_WHITESPACE(t.charCodeAt(k))) k++
          }
        }
        if (k < t.length && t.charCodeAt(k) === 0x29) {
          matched = true
          endPos = k + 1
        }
      }
    }

    // 2. Reference link/image: `[label][ref]`, `[label][]`, `[label]`
    if (!matched) {
      const labelStart = opener.pos + (opener.image ? 2 : 1)
      const labelEnd = this.pos - 1
      let refLabel = t.slice(labelStart, labelEnd)
      let afterRef = this.pos

      if (this.pos < t.length && t.charCodeAt(this.pos) === 0x5b) {
        let k = this.pos + 1
        while (k < t.length) {
          const c = t.charCodeAt(k)
          if (c === 0x5c && k + 1 < t.length) {
            k += 2
            continue
          }
          if (c === 0x5d) break
          if (c === 0x5b) {
            k = -1
            break
          }
          k++
        }
        if (k > this.pos && k < t.length && t.charCodeAt(k) === 0x5d) {
          if (k > this.pos + 1) {
            refLabel = t.slice(this.pos + 1, k)
            afterRef = k + 1
          } else {
            afterRef = k + 1
          }
        }
      } else if (opener.bracketAfter) {
        refLabel = ''
      }

      if (refLabel) {
        const ref = this.linkRefs.get(normalizeLinkLabel(refLabel))
        if (ref) {
          dest = ref.url
          title = ref.title
          matched = true
          endPos = afterRef
        }
      }
    }

    if (!matched) {
      this.bracket = opener.prev
      this.appendText(out, ']')
      return
    }

    const openerNode = opener.listNode
    const innerHead = openerNode.next
    openerNode.next = null
    const innerList: InlineList = { head: innerHead, tail: innerHead ? out.tail : null }
    if (innerHead) innerHead.prev = null
    out.tail = openerNode

    this.processEmphasis(opener.prevDelim, innerList)
    const inner = this.flattenList(innerList)

    const linkNode: InlineNode = {
      type: opener.image ? 'image' : 'link',
      url: dest,
      title,
      children: inner
    }
    openerNode.node = linkNode
    this.pos = endPos

    // CommonMark: links cannot contain links
    if (!opener.image) {
      let b = opener.prev
      while (b) {
        if (!b.image) b.active = false
        b = b.prev
      }
    }
    this.bracket = opener.prev
  }

  private processEmphasis(stackBottom: DelimEntry | null, list: InlineList): void {
    const openersBottom = new Map<string, number>()
    const stackBottomSeq = stackBottom ? stackBottom.seq : -1
    let closer: DelimEntry | null = stackBottom ? stackBottom.next : this.delimHead

    while (closer) {
      if (!closer.canClose || closer.numdelims === 0) {
        closer = closer.next
        continue
      }
      if (
        this.gfm &&
        closer.ch === 0x7e &&
        (closer.origdelims > 2 || (this.strictDoubleTilde && closer.origdelims !== 2))
      ) {
        closer = closer.next
        continue
      }

      const key = `${closer.ch}:${closer.origdelims % 3}:${closer.canOpen ? 1 : 0}`
      const bottomSeq = openersBottom.get(key) ?? stackBottomSeq

      let opener: DelimEntry | null = closer.prev
      let found = false
      while (opener && opener !== stackBottom && opener.seq > bottomSeq) {
        if (opener.ch === closer.ch && opener.canOpen && opener.numdelims > 0) {
          if (closer.ch === 0x7e) {
            const validTildeCount = this.strictDoubleTilde
              ? opener.origdelims === 2
              : opener.origdelims <= 2
            if (opener.origdelims === closer.origdelims && validTildeCount) {
              found = true
              break
            }
          } else {
            const oddMatch =
              (opener.canClose || closer.canOpen) &&
              (opener.origdelims + closer.origdelims) % 3 === 0 &&
              (opener.origdelims % 3 !== 0 || closer.origdelims % 3 !== 0)
            if (!oddMatch) {
              found = true
              break
            }
          }
        }
        opener = opener.prev
      }

      if (!found || !opener) {
        openersBottom.set(key, closer.prev ? closer.prev.seq : stackBottomSeq)
        if (!closer.canOpen) closer.active = false
        closer = closer.next
        continue
      }

      const oList = opener.listNode
      const cList = closer.listNode

      let useDelims: number
      let nodeType: 'emph' | 'strong' | 'del'
      if (closer.ch === 0x7e) {
        useDelims = closer.numdelims
        nodeType = 'del'
      } else {
        const isStrong = opener.numdelims >= 2 && closer.numdelims >= 2
        useDelims = isStrong ? 2 : 1
        nodeType = isStrong ? 'strong' : 'emph'
      }

      opener.numdelims -= useDelims
      closer.numdelims -= useDelims
      oList.node.literal = (oList.node.literal ?? '').slice(0, opener.numdelims)
      cList.node.literal = (cList.node.literal ?? '').slice(useDelims)

      const wrappedChildren: InlineNode[] = []
      let cur = oList.next
      while (cur && cur !== cList) {
        wrappedChildren.push(cur.node)
        cur = cur.next
      }
      const wrapperNode: InlineNode = { type: nodeType, children: wrappedChildren }
      const wrapperEntry: InlineListNode = { node: wrapperNode, prev: oList, next: cList }
      oList.next = wrapperEntry
      cList.prev = wrapperEntry

      // Remove intermediate delimiters strictly between opener and closer
      opener.next = closer
      closer.prev = opener

      const nextCloserAfterRemoval = closer.next

      if (opener.numdelims === 0) {
        this.unlinkListNode(list, oList)
        this.unlinkDelim(opener)
      }
      if (closer.numdelims === 0) {
        this.unlinkListNode(list, cList)
        this.unlinkDelim(closer)
        closer = nextCloserAfterRemoval
      }
    }

    this.truncateDelimsAfter(stackBottom)
  }

  private tryParseAutolink(pos: number): { node: InlineNode; nextPos: number } | null {
    const t = this.text
    const close = t.indexOf('>', pos + 1)
    if (close === -1 || close === pos + 1) return null
    const inner = t.slice(pos + 1, close)
    if (inner.includes('<') || inner.includes(' ') || inner.includes('\n') || inner.includes('\t')) {
      return null
    }
    // URI autolink
    const colon = inner.indexOf(':')
    if (colon >= 2 && colon <= 32 && ASCII_ALPHA(inner.charCodeAt(0))) {
      let ok = true
      for (let i = 1; i < colon; i++) {
        const c = inner.charCodeAt(i)
        if (!ASCII_ALNUM(c) && c !== 0x2b && c !== 0x2e && c !== 0x2d) {
          ok = false
          break
        }
      }
      if (ok) {
        return {
          node: { type: 'link', url: inner, title: '', children: [{ type: 'text', literal: inner }] },
          nextPos: close + 1
        }
      }
    }
    // Email autolink (linear scan, no regex backtracking)
    const at = inner.indexOf('@')
    if (at > 0 && at < inner.length - 1 && inner.indexOf('@', at + 1) === -1) {
      const local = inner.slice(0, at)
      const domain = inner.slice(at + 1)
      let localOk = true
      for (let i = 0; i < local.length; i++) {
        const c = local.charCodeAt(i)
        if (!ASCII_ALNUM(c) && !".!#$%&'*+/=?^_`{|}~-".includes(local[i])) {
          localOk = false
          break
        }
      }
      const labels = domain.split('.')
      let domainOk = labels.length >= 1
      for (const lbl of labels) {
        if (!lbl || lbl.length > 63 || lbl.startsWith('-') || lbl.endsWith('-')) {
          domainOk = false
          break
        }
        for (let i = 0; i < lbl.length; i++) {
          const c = lbl.charCodeAt(i)
          if (!ASCII_ALNUM(c) && c !== 0x2d) {
            domainOk = false
            break
          }
        }
        if (!domainOk) break
      }
      if (localOk && domainOk) {
        return {
          node: { type: 'link', url: 'mailto:' + inner, title: '', children: [{ type: 'text', literal: inner }] },
          nextPos: close + 1
        }
      }
    }
    return null
  }

  private tryParseRawHtmlInline(pos: number): { raw: string; nextPos: number } | null {
    const t = this.text
    if (pos + 1 >= t.length) return null
    const next = t.charCodeAt(pos + 1)
    // Comment
    if (t.startsWith('<!--', pos)) {
      if (t.startsWith('<!-->', pos)) return { raw: '<!-->', nextPos: pos + 5 }
      if (t.startsWith('<!--->', pos)) return { raw: '<!--->', nextPos: pos + 6 }
      const end = t.indexOf('-->', pos + 4)
      if (end !== -1) return { raw: t.slice(pos, end + 3), nextPos: end + 3 }
      return null
    }
    // Processing instruction
    if (next === 0x3f) {
      const end = t.indexOf('?>', pos + 2)
      if (end !== -1) return { raw: t.slice(pos, end + 2), nextPos: end + 2 }
      return null
    }
    // CDATA
    if (t.startsWith('<![CDATA[', pos)) {
      const end = t.indexOf(']]>', pos + 9)
      if (end !== -1) return { raw: t.slice(pos, end + 3), nextPos: end + 3 }
      return null
    }
    // Declaration
    if (next === 0x21 && pos + 2 < t.length && ASCII_ALPHA(t.charCodeAt(pos + 2))) {
      const end = t.indexOf('>', pos + 2)
      if (end !== -1) return { raw: t.slice(pos, end + 1), nextPos: end + 1 }
      return null
    }
    // Closing tag
    if (next === 0x2f && pos + 2 < t.length && ASCII_ALPHA(t.charCodeAt(pos + 2))) {
      let j = pos + 3
      while (j < t.length && (ASCII_ALNUM(t.charCodeAt(j)) || t.charCodeAt(j) === 0x2d)) j++
      while (j < t.length && ASCII_WHITESPACE(t.charCodeAt(j))) j++
      if (j < t.length && t.charCodeAt(j) === 0x3e) {
        return { raw: t.slice(pos, j + 1), nextPos: j + 1 }
      }
      return null
    }
    // Open tag (linear scanner)
    if (ASCII_ALPHA(next)) {
      let j = pos + 2
      while (j < t.length && (ASCII_ALNUM(t.charCodeAt(j)) || t.charCodeAt(j) === 0x2d)) j++
      while (j < t.length) {
        const wsStart = j
        while (j < t.length && ASCII_WHITESPACE(t.charCodeAt(j))) j++
        if (j >= t.length) return null
        if (t.charCodeAt(j) === 0x3e) {
          return { raw: t.slice(pos, j + 1), nextPos: j + 1 }
        }
        if (t.charCodeAt(j) === 0x2f && j + 1 < t.length && t.charCodeAt(j + 1) === 0x3e) {
          return { raw: t.slice(pos, j + 2), nextPos: j + 2 }
        }
        if (j === wsStart) return null
        // Attribute name
        const attrStart = j
        const ac = t.charCodeAt(j)
        if (!ASCII_ALPHA(ac) && ac !== 0x5f && ac !== 0x3a) return null
        j++
        while (j < t.length) {
          const c = t.charCodeAt(j)
          if (!ASCII_ALNUM(c) && c !== 0x5f && c !== 0x2e && c !== 0x3a && c !== 0x2d) break
          j++
        }
        if (j === attrStart) return null
        const afterName = j
        while (j < t.length && ASCII_WHITESPACE(t.charCodeAt(j))) j++
        if (j < t.length && t.charCodeAt(j) === 0x3d) {
          j++
          while (j < t.length && ASCII_WHITESPACE(t.charCodeAt(j))) j++
          if (j >= t.length) return null
          const vq = t.charCodeAt(j)
          if (vq === 0x22 || vq === 0x27) {
            const closeQ = t.indexOf(t[j], j + 1)
            if (closeQ === -1) return null
            j = closeQ + 1
          } else {
            const vs = j
            while (j < t.length) {
              const c = t.charCodeAt(j)
              if (ASCII_WHITESPACE(c) || c === 0x22 || c === 0x27 || c === 0x3d || c === 0x3c || c === 0x3e || c === 0x60) {
                break
              }
              j++
            }
            if (j === vs) return null
          }
        } else {
          j = afterName
        }
      }
    }
    return null
  }

  private applyGfmAutolinks(nodes: InlineNode[]): void {
    const out: InlineNode[] = []
    for (const n of nodes) {
      if (n.type === 'link') {
        out.push(n)
        continue
      }
      if (n.children) {
        this.applyGfmAutolinks(n.children)
        out.push(n)
        continue
      }
      if (n.type !== 'text' || !n.literal) {
        out.push(n)
        continue
      }
      const expanded = expandGfmExtendedAutolinks(n.literal)
      for (const e of expanded) out.push(e)
    }
    nodes.length = 0
    for (const e of out) nodes.push(e)
  }
}

function expandGfmExtendedAutolinks(text: string): InlineNode[] {
  if (!text.includes('www.') && !text.includes('://') && !text.includes('@')) {
    return [{ type: 'text', literal: text }]
  }
  const result: InlineNode[] = []
  let cursor = 0
  const n = text.length

  while (cursor < n) {
    // Check URL or www.
    let bestStart = -1
    let bestEnd = -1
    let bestHref = ''

    const iHttp = text.indexOf('http://', cursor)
    const iHttps = text.indexOf('https://', cursor)
    const iFtp = text.indexOf('ftp://', cursor)
    const iWww = text.indexOf('www.', cursor)
    const candidates = [iHttp, iHttps, iFtp, iWww].filter((x) => x !== -1).sort((a, b) => a - b)

    if (candidates.length > 0) {
      const start = candidates[0]
      const prev = start > 0 ? text[start - 1] : ''
      const boundaryOk = start === 0 || ' \t\n(*_~'.includes(prev)
      if (boundaryOk) {
        let end = start
        while (end < n && !ASCII_WHITESPACE(text.charCodeAt(end)) && text.charCodeAt(end) !== 0x3c) {
          end++
        }
        // Strip trailing punctuation
        while (end > start && '?!.,:*_~'.includes(text[end - 1])) {
          end--
        }
        // Balance trailing ')'
        while (end > start && text[end - 1] === ')') {
          let opens = 0
          let closes = 0
          for (let k = start; k < end; k++) {
            if (text[k] === '(') opens++
            else if (text[k] === ')') closes++
          }
          if (closes > opens) end--
          else break
        }
        // Strip trailing entity like &amp;
        const semi = text.lastIndexOf(';', end - 1)
        if (semi === end - 1) {
          const amp = text.lastIndexOf('&', semi)
          if (amp >= start && amp < semi) end = amp
        }
        const raw = text.slice(start, end)
        const isWww = raw.startsWith('www.')
        const href = isWww ? 'http://' + raw : raw
        if (raw.length > (isWww ? 4 : 8) && raw.includes('.')) {
          bestStart = start
          bestEnd = end
          bestHref = href
        }
      }
    }

    if (bestStart !== -1) {
      if (bestStart > cursor) {
        result.push({ type: 'text', literal: text.slice(cursor, bestStart) })
      }
      result.push({
        type: 'link',
        url: bestHref,
        title: '',
        children: [{ type: 'text', literal: text.slice(bestStart, bestEnd) }]
      })
      cursor = bestEnd
      continue
    }

    result.push({ type: 'text', literal: text.slice(cursor) })
    break
  }

  return result
}

// =========================================================================
// HTML Renderer (for spec verification & headless export reuse)
// =========================================================================

function renderInlines(nodes: readonly InlineNode[], gfm: boolean, plainOnly = false): string {
  let out = ''
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        out += plainOnly ? (n.literal ?? '') : escapeHtml(n.literal ?? '')
        break
      case 'softbreak':
        out += '\n'
        break
      case 'linebreak':
        out += plainOnly ? '\n' : '<br />\n'
        break
      case 'code':
        out += plainOnly ? (n.literal ?? '') : `<code>${escapeHtml(n.literal ?? '')}</code>`
        break
      case 'html_inline':
        if (plainOnly) break
        out += gfm && isGfmDisallowedTag(n.literal ?? '') ? escapeHtml(n.literal ?? '') : (n.literal ?? '')
        break
      case 'emph':
        out += plainOnly
          ? renderInlines(n.children ?? [], gfm, true)
          : `<em>${renderInlines(n.children ?? [], gfm)}</em>`
        break
      case 'strong':
        out += plainOnly
          ? renderInlines(n.children ?? [], gfm, true)
          : `<strong>${renderInlines(n.children ?? [], gfm)}</strong>`
        break
      case 'del':
        out += plainOnly
          ? renderInlines(n.children ?? [], gfm, true)
          : `<del>${renderInlines(n.children ?? [], gfm)}</del>`
        break
      case 'link': {
        if (plainOnly) {
          out += renderInlines(n.children ?? [], gfm, true)
          break
        }
        const href = percentEncodeUrl(n.url ?? '')
        const titleAttr = n.title ? ` title="${escapeHtml(n.title)}"` : ''
        out += `<a href="${href}"${titleAttr}>${renderInlines(n.children ?? [], gfm)}</a>`
        break
      }
      case 'image': {
        if (plainOnly) {
          out += renderInlines(n.children ?? [], gfm, true)
          break
        }
        const src = percentEncodeUrl(n.url ?? '')
        const alt = escapeHtml(renderInlines(n.children ?? [], gfm, true))
        const titleAttr = n.title ? ` title="${escapeHtml(n.title)}"` : ''
        out += `<img src="${src}" alt="${alt}"${titleAttr} />`
        break
      }
    }
  }
  return out
}

function renderBlock(node: BlockNode, inlineParser: InlineParser, gfm: boolean, tightItem = false): string {
  switch (node.type) {
    case 'document':
      return node.children.map((c) => renderBlock(c, inlineParser, gfm)).join('')
    case 'block_quote': {
      const inner = node.children.map((c) => renderBlock(c, inlineParser, gfm)).join('')
      return `<blockquote>\n${inner}</blockquote>\n`
    }
    case 'list': {
      const tag = node.listType === 'ordered' ? 'ol' : 'ul'
      const startAttr = node.listType === 'ordered' && node.listStart !== 1 ? ` start="${node.listStart}"` : ''
      const inner = node.children.map((c) => renderBlock(c, inlineParser, gfm, node.listTight)).join('')
      return `<${tag}${startAttr}>\n${inner}</${tag}>\n`
    }
    case 'item': {
      let inner = ''
      const checkbox = node.isTask
        ? `<input ${node.taskChecked ? 'checked="" ' : ''}disabled="" type="checkbox"> `
        : ''
      if (node.children.length === 0) {
        return `<li>${checkbox}</li>\n`
      }
      for (let i = 0; i < node.children.length; i++) {
        const ch = node.children[i]
        if (tightItem && ch.type === 'paragraph') {
          const prefix = i === 0 ? checkbox : ''
          const content = renderInlines(inlineParser.parse(ch.stringContent), gfm)
          inner += `${prefix}${content}`
          if (i + 1 < node.children.length) inner += '\n'
        } else {
          if (i === 0 && ch.type === 'paragraph' && checkbox) {
            inner += `<p>${checkbox}${renderInlines(inlineParser.parse(ch.stringContent), gfm)}</p>\n`
          } else {
            if (i === 0 && checkbox) inner += checkbox
            inner += renderBlock(ch, inlineParser, gfm, false)
          }
        }
      }
      if (inner.length > 0 && inner.startsWith('<') && !inner.startsWith('<a ') && !inner.startsWith('<em') && !inner.startsWith('<strong') && !inner.startsWith('<code') && !inner.startsWith('<img') && !inner.startsWith('<del') && !inner.startsWith('<input')) {
        return `<li>\n${inner}</li>\n`
      }
      if (!tightItem && inner.length > 0 && !inner.startsWith('\n')) {
        return `<li>\n${inner}</li>\n`
      }
      return `<li>${inner}</li>\n`
    }
    case 'heading': {
      const content = renderInlines(inlineParser.parse(node.stringContent), gfm)
      return `<h${node.level}>${content}</h${node.level}>\n`
    }
    case 'paragraph': {
      const content = renderInlines(inlineParser.parse(node.stringContent), gfm)
      return `<p>${content}</p>\n`
    }
    case 'code_block': {
      const lang = node.isFenced && node.info ? node.info.split(/\s+/)[0] : ''
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ''
      return `<pre><code${cls}>${escapeHtml(node.stringContent)}</code></pre>\n`
    }
    case 'html_block': {
      const content = gfm ? sanitizeGfmRawHtml(node.stringContent) : node.stringContent
      return `${content}\n`
    }
    case 'thematic_break':
      return '<hr />\n'
    case 'table': {
      const aligns = node.tableAlignments
      const head = node.children[0]
      let out = '<table>\n<thead>\n<tr>\n'
      if (head) {
        for (let c = 0; c < head.children.length; c++) {
          const al = aligns[c]
          const attr = al ? ` align="${al}"` : ''
          out += `<th${attr}>${renderInlines(inlineParser.parse(head.children[c].stringContent), gfm)}</th>\n`
        }
      }
      out += '</tr>\n</thead>\n'
      if (node.children.length > 1) {
        out += '<tbody>\n'
        for (let r = 1; r < node.children.length; r++) {
          out += '<tr>\n'
          const row = node.children[r]
          for (let c = 0; c < row.children.length; c++) {
            const al = aligns[c]
            const attr = al ? ` align="${al}"` : ''
            out += `<td${attr}>${renderInlines(inlineParser.parse(row.children[c].stringContent), gfm)}</td>\n`
          }
          out += '</tr>\n'
        }
        out += '</tbody>\n'
      }
      out += '</table>\n'
      return out
    }
    default:
      return ''
  }
}

/**
 * Pure zero-dependency CommonMark 0.31 / GFM 0.29 parser and canonical HTML renderer.
 */
export function renderCommonMarkToHtml(markdown: string, options?: ParseOptions): string {
  const gfm = options?.gfm ?? true
  const strictDoubleTilde = options?.strictDoubleTildeStrikethrough ?? false
  const parser = new BlockParser(gfm)
  const normalized = markdown.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  if (normalized.length > 0) {
    const lines = normalized.split('\n')
    // CommonMark ignores a single trailing empty element after final newline
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    for (let i = 0; i < lines.length; i++) {
      parser.incorporateLine(lines[i])
    }
  }
  const doc = parser.finish()
  const inlineParser = new InlineParser(parser.linkRefs, gfm, strictDoubleTilde)
  return renderBlock(doc, inlineParser, gfm)
}
