import { BlockKind } from '../index/blockTree'
import { escapeTableCellPipes } from '../parser/tableCellSyntax'

export interface PasteInput {
  readonly plainText: string
  readonly html?: string
  readonly lineEnding: '\n' | '\r\n'
  readonly targetBlockKind: BlockKind
}

export interface PasteResult {
  readonly markdown: string
  readonly sourceKind: 'plain' | 'html-converted' | 'code-verbatim'
  readonly strippedUnsafeNodes: number
}

export interface PastePreprocessor {
  process(input: PasteInput): PasteResult
}

const UNSAFE_CONTAINER_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'template',
  'applet',
  'meta',
  'link'
])

function normalizeLineEndings(text: string, lineEnding: '\n' | '\r\n'): string {
  const lf = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  return lineEnding === '\r\n' ? lf.replaceAll('\n', '\r\n') : lf
}

function formatMarkdownDestination(raw: string): string {
  const safe = raw.trim()
  if (!safe) return ''
  if (safe.startsWith('<') && safe.endsWith('>') && !/(?<!\\)[<>]/.test(safe.slice(1, -1))) {
    return safe
  }
  if (/[\s()<>]/.test(safe)) {
    return `<${safe.replace(/(?<!\\)[<>]/g, '\\$&')}>`
  }
  return safe
}

function sanitizeTableCellValue(text: string, collapseBlankLines = false): string {
  const lf = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  const flattened = collapseBlankLines ? lf.replace(/\n+/g, '<br>') : lf.replaceAll('\n', '<br>')
  return escapeTableCellPipes(flattened)
}

function decodeBasicEntities(s: string): string {
  let out = ''
  let i = 0
  const n = s.length
  while (i < n) {
    if (s.charCodeAt(i) === 0x26) {
      const semi = s.indexOf(';', i + 1)
      if (semi > i + 1 && semi - i <= 10) {
        const ent = s.slice(i + 1, semi)
        if (ent === 'amp') {
          out += '&'
          i = semi + 1
          continue
        }
        if (ent === 'lt') {
          out += '<'
          i = semi + 1
          continue
        }
        if (ent === 'gt') {
          out += '>'
          i = semi + 1
          continue
        }
        if (ent === 'quot') {
          out += '"'
          i = semi + 1
          continue
        }
        if (ent === 'apos' || ent === '#39') {
          out += "'"
          i = semi + 1
          continue
        }
        if (ent === 'nbsp') {
          out += ' '
          i = semi + 1
          continue
        }
        if (ent.startsWith('#x') || ent.startsWith('#X')) {
          const cp = parseInt(ent.slice(2), 16)
          if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
            out += String.fromCodePoint(cp)
            i = semi + 1
            continue
          }
        } else if (ent.startsWith('#')) {
          const cp = parseInt(ent.slice(1), 10)
          if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
            out += String.fromCodePoint(cp)
            i = semi + 1
            continue
          }
        }
      }
    }
    out += s[i]
    i++
  }
  return out
}

function isSafeUrl(rawUrl: string): boolean {
  const decoded = decodeBasicEntities(rawUrl)
  let normalized = ''
  for (let i = 0; i < decoded.length; i++) {
    const c = decoded.charCodeAt(i)
    if (c <= 0x20 || c === 0x7f) continue
    normalized += decoded[i]
  }
  if (!normalized) return false
  const lower = normalized.toLowerCase()
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/html')
  ) {
    return false
  }
  return true
}

function parseAttributes(attrText: string): { attrs: Map<string, string>; stripped: number } {
  const attrs = new Map<string, string>()
  let stripped = 0
  let i = 0
  const n = attrText.length
  while (i < n) {
    while (i < n && attrText.charCodeAt(i) <= 0x20) i++
    if (i >= n) break
    const nameStart = i
    while (i < n) {
      const c = attrText.charCodeAt(i)
      if (c <= 0x20 || c === 0x3d || c === 0x2f) break
      i++
    }
    const name = attrText.slice(nameStart, i).toLowerCase()
    while (i < n && attrText.charCodeAt(i) <= 0x20) i++
    let value = ''
    if (i < n && attrText.charCodeAt(i) === 0x3d) {
      i++
      while (i < n && attrText.charCodeAt(i) <= 0x20) i++
      if (i < n && (attrText.charCodeAt(i) === 0x22 || attrText.charCodeAt(i) === 0x27)) {
        const q = attrText.charCodeAt(i++)
        const vStart = i
        while (i < n && attrText.charCodeAt(i) !== q) i++
        value = attrText.slice(vStart, i)
        if (i < n) i++
      } else {
        const vStart = i
        while (i < n && attrText.charCodeAt(i) > 0x20) i++
        value = attrText.slice(vStart, i)
      }
    }
    if (!name) continue
    if (name.startsWith('on')) {
      stripped++
      continue
    }
    if (name === 'style') {
      continue
    }
    if ((name === 'href' || name === 'src') && !isSafeUrl(value)) {
      stripped++
      continue
    }
    attrs.set(name, decodeBasicEntities(value))
  }
  return { attrs, stripped }
}

/**
 * Single-pass linear HTML tokenizer & safe Markdown converter (zero backtracking regexes, zero DOM).
 */
function convertHtmlToMarkdown(html: string): { markdown: string; strippedUnsafeNodes: number } {
  let out = ''
  let strippedUnsafeNodes = 0
  let i = 0
  const n = html.length

  let skipTag: string | null = null
  let inPre = false
  let inCode = false
  const linkHrefStack: Array<string | null> = []
  let listDepth = 0
  const orderedStack: boolean[] = []
  const orderedCountStack: number[] = []
  let blockquoteDepth = 0
  let inTableRow = false
  let tableHeaderRow = false
  let pendingCellBreak = false
  let tableCells: string[] = []
  let tableRows: string[][] = []

  const ensureNewline = (): void => {
    if (out.length > 0 && !out.endsWith('\n')) out += '\n'
  }

  const ensureBlankLine = (): void => {
    if (out.length === 0) return
    if (out.endsWith('\n\n')) return
    if (out.endsWith('\n')) out += '\n'
    else out += '\n\n'
  }

  const markCellBreak = (): void => {
    if (tableCells.length > 0 && tableCells[tableCells.length - 1].trim().length > 0) {
      pendingCellBreak = true
    }
  }

  const flushTable = (): void => {
    if (tableRows.length === 0) return
    const colCount = Math.max(1, ...tableRows.map((row) => row.length))
    const normalizeRow = (row: string[]): string[] => {
      const normalized = new Array<string>(colCount)
      for (let c = 0; c < colCount; c++) {
        normalized[c] = c < row.length ? sanitizeTableCellValue(row[c].trim()) : ''
      }
      return normalized
    }
    const header = normalizeRow(tableRows[0])
    ensureBlankLine()
    out += '| ' + header.join(' | ') + ' |\n'
    out += '| ' + header.map(() => '---').join(' | ') + ' |\n'
    for (let r = 1; r < tableRows.length; r++) {
      out += '| ' + normalizeRow(tableRows[r]).join(' | ') + ' |\n'
    }
    out += '\n'
    tableRows = []
    void tableHeaderRow
  }

  const appendText = (chunk: string): void => {
    if (!chunk) return
    if (inTableRow && tableCells.length > 0) {
      if (pendingCellBreak) {
        if (chunk.trim().length === 0) return
        const cur = tableCells[tableCells.length - 1]
        if (cur.trim().length > 0 && !cur.endsWith('<br>')) {
          tableCells[tableCells.length - 1] = cur + '<br>'
        }
        pendingCellBreak = false
      }
      tableCells[tableCells.length - 1] += chunk
      return
    }
    out += chunk
  }

  while (i < n) {
    if (html.charCodeAt(i) !== 0x3c) {
      const nextLt = html.indexOf('<', i)
      const end = nextLt === -1 ? n : nextLt
      if (!skipTag) {
        const raw = html.slice(i, end)
        const decoded = decodeBasicEntities(raw)
        appendText(inPre ? decoded : decoded.replaceAll('\r\n', ' ').replaceAll('\n', ' '))
      }
      i = end
      continue
    }

    // HTML comment <!-- ... -->
    if (html.startsWith('<!--', i)) {
      const endC = html.indexOf('-->', i + 4)
      i = endC === -1 ? n : endC + 3
      continue
    }

    const closeGt = html.indexOf('>', i + 1)
    if (closeGt === -1) {
      if (!skipTag) appendText(decodeBasicEntities(html.slice(i)))
      break
    }

    const inner = html.slice(i + 1, closeGt).trim()
    i = closeGt + 1
    if (!inner) continue

    const isClosing = inner.startsWith('/')
    const body = isClosing ? inner.slice(1).trim() : inner
    const selfClosing = body.endsWith('/')
    const cleanBody = selfClosing ? body.slice(0, -1).trim() : body

    let tagEnd = 0
    while (tagEnd < cleanBody.length && cleanBody.charCodeAt(tagEnd) > 0x20) tagEnd++
    const tag = cleanBody.slice(0, tagEnd).toLowerCase()
    const attrStr = cleanBody.slice(tagEnd)

    if (skipTag) {
      if (isClosing && tag === skipTag) {
        skipTag = null
      }
      continue
    }

    if (!isClosing && UNSAFE_CONTAINER_TAGS.has(tag)) {
      strippedUnsafeNodes++
      if (!selfClosing && tag !== 'meta' && tag !== 'link' && tag !== 'embed') {
        skipTag = tag
      }
      continue
    }

    const { attrs, stripped } = isClosing ? { attrs: new Map<string, string>(), stripped: 0 } : parseAttributes(attrStr)
    strippedUnsafeNodes += stripped

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
      if (inTableRow) {
        markCellBreak()
        continue
      }
      if (inPre) continue
      const level = parseInt(tag[1], 10)
      if (!isClosing) {
        ensureBlankLine()
        out += '#'.repeat(level) + ' '
      } else {
        ensureNewline()
        out += '\n'
      }
      continue
    }

    if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article') {
      if (inTableRow) {
        markCellBreak()
        continue
      }
      if (inPre) {
        if (isClosing) ensureNewline()
        continue
      }
      if (!isClosing) {
        if (listDepth === 0 && blockquoteDepth === 0 && out.length > 0) {
          ensureBlankLine()
        }
      } else {
        ensureNewline()
        if (listDepth === 0 && blockquoteDepth === 0) out += '\n'
      }
      continue
    }

    if (tag === 'br') {
      if (inTableRow && tableCells.length > 0) {
        pendingCellBreak = false
        tableCells[tableCells.length - 1] += '<br>'
      } else {
        appendText('\n')
      }
      continue
    }

    if (tag === 'hr') {
      if (inTableRow) {
        markCellBreak()
        continue
      }
      if (inPre) continue
      ensureBlankLine()
      out += '---\n\n'
      continue
    }

    if (tag === 'strong' || tag === 'b') {
      if (!inPre && !inCode) appendText('**')
      continue
    }

    if (tag === 'em' || tag === 'i') {
      if (!inPre && !inCode) appendText('*')
      continue
    }

    if (tag === 'del' || tag === 's' || tag === 'strike') {
      if (!inPre && !inCode) appendText('~~')
      continue
    }

    if (tag === 'pre') {
      if (inTableRow) {
        inPre = !isClosing
        markCellBreak()
        continue
      }
      if (!isClosing) {
        ensureBlankLine()
        out += '```\n'
        inPre = true
      } else {
        ensureNewline()
        out += '```\n\n'
        inPre = false
      }
      continue
    }

    if (tag === 'code') {
      if (inPre) continue
      if (!isClosing) {
        appendText('`')
        inCode = true
      } else {
        appendText('`')
        inCode = false
      }
      continue
    }

    if (tag === 'a') {
      if (!isClosing) {
        const href = inPre || inCode ? null : (attrs.get('href') ?? null)
        linkHrefStack.push(href)
        if (href) appendText('[')
      } else {
        const href = linkHrefStack.pop() ?? null
        if (href) appendText(`](${formatMarkdownDestination(href)})`)
      }
      continue
    }

    if (tag === 'img' && !isClosing) {
      if (inPre || inCode) continue
      const src = attrs.get('src')
      if (src) {
        const alt = attrs.get('alt') ?? ''
        appendText(`![${alt}](${formatMarkdownDestination(src)})`)
      }
      continue
    }

    if (tag === 'blockquote') {
      if (inTableRow) {
        markCellBreak()
        continue
      }
      if (inPre) continue
      if (!isClosing) {
        blockquoteDepth++
        ensureBlankLine()
        out += '> '.repeat(blockquoteDepth)
      } else {
        blockquoteDepth = Math.max(0, blockquoteDepth - 1)
        ensureNewline()
        if (blockquoteDepth === 0) out += '\n'
      }
      continue
    }

    if (tag === 'ul' || tag === 'ol') {
      if (inTableRow) {
        markCellBreak()
        continue
      }
      if (inPre) continue
      if (!isClosing) {
        if (listDepth === 0) ensureBlankLine()
        listDepth++
        orderedStack.push(tag === 'ol')
        orderedCountStack.push(1)
      } else {
        listDepth = Math.max(0, listDepth - 1)
        orderedStack.pop()
        orderedCountStack.pop()
        if (listDepth === 0) {
          ensureNewline()
          out += '\n'
        }
      }
      continue
    }

    if (tag === 'li') {
      if (inTableRow) {
        if (!isClosing) {
          markCellBreak()
          appendText('- ')
        } else {
          markCellBreak()
        }
        continue
      }
      if (inPre) continue
      if (!isClosing) {
        ensureNewline()
        const indent = '  '.repeat(Math.max(0, listDepth - 1))
        const isOrd = orderedStack[orderedStack.length - 1] ?? false
        if (isOrd) {
          const idx = orderedCountStack[orderedCountStack.length - 1] ?? 1
          orderedCountStack[orderedCountStack.length - 1] = idx + 1
          out += `${indent}${idx}. `
        } else {
          out += `${indent}- `
        }
      } else {
        ensureNewline()
      }
      continue
    }

    if (tag === 'table') {
      if (isClosing) {
        flushTable()
      }
      continue
    }

    if (tag === 'tr') {
      if (!isClosing) {
        inTableRow = true
        pendingCellBreak = false
        tableCells = []
      } else {
        if (tableCells.length > 0) {
          tableRows.push(tableCells.map((c) => c.trim()))
        }
        inTableRow = false
        tableHeaderRow = false
        pendingCellBreak = false
        inCode = false
        tableCells = []
      }
      continue
    }

    if (tag === 'th' || tag === 'td') {
      if (!isClosing) {
        if (tag === 'th') tableHeaderRow = true
        pendingCellBreak = false
        inCode = false
        tableCells.push('')
      } else {
        pendingCellBreak = false
        inCode = false
      }
      continue
    }
  }

  flushTable()
  const cleaned = out.replace(/\n{3,}/g, '\n\n').trim()
  return { markdown: cleaned, strippedUnsafeNodes }
}

function hasMeaningfulHtmlMarkup(html: string): boolean {
  const trimmed = html.trim()
  if (!trimmed || !trimmed.includes('<')) return false
  return true
}

export function createPastePreprocessor(): PastePreprocessor {
  return {
    process(input: PasteInput): PasteResult {
      // Rule 1: verbatim plain text inside Code or MathBlock
      if (input.targetBlockKind === BlockKind.Code || input.targetBlockKind === BlockKind.MathBlock) {
        return {
          markdown: normalizeLineEndings(input.plainText, input.lineEnding),
          sourceKind: 'code-verbatim',
          strippedUnsafeNodes: 0
        }
      }

      // Rule 2: sanitize & convert HTML payload when present
      if (input.html && hasMeaningfulHtmlMarkup(input.html)) {
        const converted = convertHtmlToMarkdown(input.html)
        const text = converted.markdown || input.plainText
        const markdown =
          input.targetBlockKind === BlockKind.Table
            ? sanitizeTableCellValue(text, Boolean(converted.markdown))
            : normalizeLineEndings(text, input.lineEnding)
        return {
          markdown,
          sourceKind: 'html-converted',
          strippedUnsafeNodes: converted.strippedUnsafeNodes
        }
      }

      // Rule 3: normalized plain text (table cells flatten newlines to <br> and escape pipes)
      return {
        markdown:
          input.targetBlockKind === BlockKind.Table
            ? sanitizeTableCellValue(input.plainText)
            : normalizeLineEndings(input.plainText, input.lineEnding),
        sourceKind: 'plain',
        strippedUnsafeNodes: 0
      }
    }
  }
}
