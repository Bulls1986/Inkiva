import {
  BlockKind,
  LazyBlockScanner,
  PieceBTree,
  TOKEN_STRIDE,
  TokenKind,
  createFlatTokenBuffer,
  scanInlineTokens
} from '@inkiva/inkivaya/headless'
import { escapeAttr, escapeHtml, sanitizeUrl } from './sanitizer'
import { SlugTracker, stripInlineMarkdown } from './tocBuilder'

export interface HtmlEmitOptions {
  readonly forceOpenCallouts?: boolean
  readonly fallbackImageCaptionToAlt?: boolean
  readonly strictDoubleTildeStrikethrough?: boolean
  readonly highlightCode?: (code: string, lang: string) => string
  readonly renderMath?: (tex: string, displayMode: boolean) => string
}

const DIAGRAM_LANGS = new Set([
  'mermaid',
  'plantuml',
  'flowchart',
  'sequence',
  'vega-lite',
  'graphviz',
  'dot'
])

const ALERT_LABELS: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution'
}

const PAGE_BREAK_RE = /^ {0,3}<!--\s*pagebreak\s*-->[ \t]*$/i
const ALERT_HEADER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/i
const DETAILS_OPEN_RE = /^ {0,3}<details(?:\s+open)?\s*>\s*(?:<summary>([\s\S]*?)<\/summary>)?[ \t]*$/i
const DETAILS_CLOSE_RE = /^ {0,3}<\/details>[ \t]*$/i
const RAW_DANGEROUS_BLOCK_OPEN_RE = /^ {0,3}<(script|style|iframe|object|embed)\b/i
const RAW_STANDALONE_IMG_RE = /^ {0,3}<img\b([^>]*?)\/?\s*>[ \t]*$/i
const HTML_ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const SAFE_IMG_DIM_RE = /^\d{1,5}(?:px|%)?$/i
const SAFE_IMG_LOADING_RE = /^(?:lazy|eager)$/i
const SAFE_IMG_DECODING_RE = /^(?:sync|async|auto)$/i

const ALLOWED_RAW_IMG_ATTRS = new Set([
  'src',
  'alt',
  'title',
  'width',
  'height',
  'loading',
  'decoding'
])

const renderSafeRawImgTag = (rawAttrText: string): string | null => {
  const attrs = new Map<string, string>()
  HTML_ATTR_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = HTML_ATTR_RE.exec(rawAttrText)) !== null) {
    const key = match[1].toLowerCase()
    if (!ALLOWED_RAW_IMG_ATTRS.has(key)) {
      return null
    }
    const val = match[2] ?? match[3] ?? match[4] ?? ''
    if (!attrs.has(key)) attrs.set(key, val)
  }
  const rawSrc = attrs.get('src') ?? ''
  const safeSrc = sanitizeUrl(rawSrc, 'image')
  if (!safeSrc) return null
  const parts = [`src="${escapeAttr(safeSrc)}"`]
  const alt = attrs.get('alt')
  if (alt !== undefined) parts.push(`alt="${escapeAttr(alt)}"`)
  const title = attrs.get('title')
  if (title !== undefined) parts.push(`title="${escapeAttr(title)}"`)
  const width = attrs.get('width')?.trim()
  if (width && SAFE_IMG_DIM_RE.test(width)) parts.push(`width="${escapeAttr(width)}"`)
  const height = attrs.get('height')?.trim()
  if (height && SAFE_IMG_DIM_RE.test(height)) parts.push(`height="${escapeAttr(height)}"`)
  const loading = attrs.get('loading')?.trim().toLowerCase()
  if (loading && SAFE_IMG_LOADING_RE.test(loading)) parts.push(`loading="${loading}"`)
  const decoding = attrs.get('decoding')?.trim().toLowerCase()
  if (decoding && SAFE_IMG_DECODING_RE.test(decoding)) parts.push(`decoding="${decoding}"`)
  return `<img ${parts.join(' ')} />`
}
const TABLE_DELIM_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/

const findClosedFrontmatterEnd = (lines: readonly string[]): number => {
  const first = lines[0]
  if (first !== '---' && first !== '+++') return 0
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === first) return i + 1
  }
  return 0
}

const splitTableCells = (row: string): string[] => {
  let trimmed = row.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1)
  }
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|'
      i++
      continue
    }
    if (ch === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

const parseAlignments = (delimRow: string): Array<'left' | 'center' | 'right' | ''> =>
  splitTableCells(delimRow).map((cell) => {
    const starts = cell.startsWith(':')
    const ends = cell.endsWith(':')
    if (starts && ends) return 'center'
    if (starts) return 'left'
    if (ends) return 'right'
    return ''
  })

const parseLinkOrImageTarget = (
  rawTail: string
): { url: string; title: string } => {
  // rawTail is like `](url "title")` or `](url)`
  const openParen = rawTail.indexOf('(')
  const closeParen = rawTail.lastIndexOf(')')
  if (openParen < 0 || closeParen <= openParen) {
    return { url: '', title: '' }
  }
  const inner = rawTail.slice(openParen + 1, closeParen).trim()
  const angleMatch = /^<((?:\\.|[^<>])*)>(?:\s+(?:"([^"]*)"|'([^']*)'))?$/.exec(inner)
  if (angleMatch) {
    return {
      url: angleMatch[1].replace(/\\([<>\\])/g, '$1'),
      title: angleMatch[2] ?? angleMatch[3] ?? ''
    }
  }
  const titledMatch = /^(\S+)\s+(?:"([^"]*)"|'([^']*)')$/.exec(inner)
  if (titledMatch) {
    return { url: titledMatch[1], title: titledMatch[2] ?? titledMatch[3] ?? '' }
  }
  return { url: inner, title: '' }
}

const matchFenceOpen = (trimmedLine: string): RegExpExecArray | null => {
  const match = /^(`{3,}|~{3,})(.*)$/.exec(trimmedLine)
  if (!match) return null
  if (match[1][0] === '`' && match[2].includes('`')) return null
  return match
}

const SAFE_INLINE_TAG_RE = /^<\/?(?:br|kbd|mark|sub|sup|code|strong|em|del)\s*\/?>$/i
const AUTOLINK_URL_RE = /^<((?:https?|mailto):[^<>\s]+)>$/i

const renderSafeTextWithAutolinks = (raw: string): string => {
  let out = ''
  let cursor = 0
  let i = 0
  while (i < raw.length) {
    if (raw.charCodeAt(i) === 0x5c && i + 1 < raw.length) {
      const next = raw[i + 1]
      if ('\\`*_{}[]()#+-.!~|<>'.includes(next)) {
        out += escapeHtml(raw.slice(cursor, i)) + escapeHtml(next)
        i += 2
        cursor = i
        continue
      }
    }
    if (raw[i] === '<') {
      const close = raw.indexOf('>', i + 1)
      if (close > i) {
        const candidate = raw.slice(i, close + 1)
        const autoMatch = AUTOLINK_URL_RE.exec(candidate)
        if (autoMatch) {
          const safeHref = sanitizeUrl(autoMatch[1], 'link')
          out += escapeHtml(raw.slice(cursor, i))
          if (safeHref) {
            out += `<a href="${escapeAttr(safeHref)}">${escapeHtml(autoMatch[1])}</a>`
          } else {
            out += escapeHtml(candidate)
          }
          i = close + 1
          cursor = i
          continue
        }
        if (SAFE_INLINE_TAG_RE.test(candidate)) {
          out += escapeHtml(raw.slice(cursor, i)) + candidate.toLowerCase()
          i = close + 1
          cursor = i
          continue
        }
      }
    }
    i++
  }
  out += escapeHtml(raw.slice(cursor))
  return out
}

const renderMathValue = (
  tex: string,
  displayMode: boolean,
  options: HtmlEmitOptions
): string => {
  if (options.renderMath) {
    try {
      return options.renderMath(tex, displayMode)
    } catch {
      // Safe fallback to escaped TeX source when hook throws.
    }
  }
  const tag = displayMode ? 'div' : 'span'
  const cls = displayMode ? 'mu-math-block' : 'mu-math-inline'
  return `<${tag} class="${cls}" data-math-display="${displayMode ? 'true' : 'false'}"><code>${escapeHtml(tex)}</code></${tag}>`
}

const isAsciiAlnum = (code: number): boolean =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a)

const renderInline = (text: string, options: HtmlEmitOptions): string => {
  if (!text) return ''
  const buf = createFlatTokenBuffer(Math.max(32, Math.ceil(text.length / 4)))
  scanInlineTokens(
    text,
    buf,
    options.strictDoubleTildeStrikethrough ? { strictDoubleTildeStrikethrough: true } : undefined
  )

  const parts: string[] = []
  for (let t = 0; t < buf.count; t++) {
    const off = t * TOKEN_STRIDE
    const kind = (buf.data[off] & 0xff) as TokenKind
    const start = buf.data[off + 1]
    const end = buf.data[off + 2]
    const slice = text.slice(start, end)

    if (kind === TokenKind.SyntaxMark) {
      // `inlineScanner` omits TokenKind.Image when alt text is empty (`![](url)`),
      // leaving adjacent `![` and `](...)` SyntaxMark tokens.
      if (slice === '![' && t + 1 < buf.count) {
        const nextOff = (t + 1) * TOKEN_STRIDE
        const nextKind = (buf.data[nextOff] & 0xff) as TokenKind
        const tail = nextKind === TokenKind.SyntaxMark
          ? text.slice(buf.data[nextOff + 1], buf.data[nextOff + 2])
          : ''
        if (tail.startsWith('](')) {
          const { url, title } = parseLinkOrImageTarget(tail)
          const safeUrl = sanitizeUrl(url, 'image')
          const titleAttr = title ? ` title="${escapeAttr(title)}"` : ''
          if (safeUrl) {
            parts.push(`<img src="${escapeAttr(safeUrl)}" alt=""${titleAttr} />`)
          } else {
            parts.push('<span class="inkiva-blocked-image" data-blocked-alt=""></span>')
          }
          t++
        }
      }
      continue
    }
    if (kind === TokenKind.Text || kind === TokenKind.Autolink) {
      parts.push(renderSafeTextWithAutolinks(slice))
    } else if (kind === TokenKind.Code) {
      parts.push(`<code>${escapeHtml(slice)}</code>`)
    } else if (kind === TokenKind.Strong || kind === TokenKind.Em) {
      const openOff = t > 0 ? (t - 1) * TOKEN_STRIDE : -1
      const closeOff = t + 1 < buf.count ? (t + 1) * TOKEN_STRIDE : -1
      const openKind = openOff >= 0 ? ((buf.data[openOff] & 0xff) as TokenKind) : -1
      const closeKind = closeOff >= 0 ? ((buf.data[closeOff] & 0xff) as TokenKind) : -1
      if (openKind === TokenKind.SyntaxMark && closeKind === TokenKind.SyntaxMark) {
        const openStart = buf.data[openOff + 1]
        const openEnd = buf.data[openOff + 2]
        const closeStart = buf.data[closeOff + 1]
        const closeEnd = buf.data[closeOff + 2]
        const openMark = text.slice(openStart, openEnd)
        const closeMark = text.slice(closeStart, closeEnd)
        // Guard against intraword underscore emphasis (CommonMark §6.2) until
        // `@inkiva/inkivaya` inlineScanner enforces it directly.
        if (openMark.startsWith('_')) {
          const prevChar = openStart > 0 ? text.charCodeAt(openStart - 1) : 0
          const nextChar = closeEnd < text.length ? text.charCodeAt(closeEnd) : 0
          if (isAsciiAlnum(prevChar) || isAsciiAlnum(nextChar)) {
            parts.push(`${escapeHtml(openMark)}${renderInline(slice, options)}${escapeHtml(closeMark)}`)
            continue
          }
        }
      }
      const tag = kind === TokenKind.Strong ? 'strong' : 'em'
      parts.push(`<${tag}>${renderInline(slice, options)}</${tag}>`)
    } else if (kind === TokenKind.Strike) {
      parts.push(`<del>${renderInline(slice, options)}</del>`)
    } else if (kind === TokenKind.Math) {
      parts.push(renderMathValue(slice, false, options))
    } else if (kind === TokenKind.Link || kind === TokenKind.Image) {
      const nextOff = (t + 1) * TOKEN_STRIDE
      const tail = t + 1 < buf.count
        ? text.slice(buf.data[nextOff + 1], buf.data[nextOff + 2])
        : ''
      const { url, title } = parseLinkOrImageTarget(tail)
      const safeUrl = sanitizeUrl(url, kind === TokenKind.Image ? 'image' : 'link')
      const titleAttr = title ? ` title="${escapeAttr(title)}"` : ''

      if (kind === TokenKind.Image) {
        if (safeUrl) {
          parts.push(`<img src="${escapeAttr(safeUrl)}" alt="${escapeAttr(slice)}"${titleAttr} />`)
        } else {
          parts.push(`<span class="inkiva-blocked-image" data-blocked-alt="${escapeAttr(slice)}">${escapeHtml(slice)}</span>`)
        }
      } else {
        if (safeUrl) {
          parts.push(`<a href="${escapeAttr(safeUrl)}"${titleAttr}>${renderInline(slice, options)}</a>`)
        } else {
          parts.push(`<a>${renderInline(slice, options)}</a>`)
        }
      }
    } else if (kind === TokenKind.HardBreak) {
      parts.push('<br />')
    } else {
      parts.push(escapeHtml(slice))
    }
  }
  return parts.join('')
}

const renderCodeBlock = (
  code: string,
  lang: string,
  options: HtmlEmitOptions
): string => {
  const normalizedLang = lang.trim().split(/\s+/)[0] ?? ''
  const lowerLang = normalizedLang.toLowerCase()

  if (DIAGRAM_LANGS.has(lowerLang)) {
    return `<figure class="mu-diagram-block" data-diagram-lang="${escapeAttr(lowerLang)}"><pre class="mu-diagram-source"><code class="language-${escapeAttr(lowerLang)}">${escapeHtml(code)}</code></pre></figure>`
  }

  let bodyHtml = escapeHtml(code)
  if (options.highlightCode && normalizedLang) {
    try {
      bodyHtml = options.highlightCode(code, normalizedLang)
    } catch {
      bodyHtml = escapeHtml(code)
    }
  }

  const classAttr = normalizedLang ? ` class="language-${escapeAttr(normalizedLang)}"` : ''
  return `<pre><code${classAttr}>${bodyHtml}</code></pre>`
}

interface ParsedListItem {
  readonly indent: number
  readonly ordered: boolean
  readonly isTask: boolean
  readonly checked: boolean
  readonly text: string
}

const parseListItemLine = (line: string): ParsedListItem | null => {
  const indentMatch = /^([ \t]*)/.exec(line)
  const indent = (indentMatch?.[1] ?? '').replace(/\t/g, '  ').length
  const rest = line.slice((indentMatch?.[1] ?? '').length)

  const unordered = /^[-*+][ \t]+(.*)$/.exec(rest)
  const ordered = !unordered ? /^\d+[.)][ \t]+(.*)$/.exec(rest) : null
  const match = unordered ?? ordered
  if (!match) return null

  const body = match[1]
  const taskMatch = /^\[([ xX])\][ \t]+(.*)$/.exec(body)
  if (taskMatch) {
    return {
      indent,
      ordered: Boolean(ordered),
      isTask: true,
      checked: taskMatch[1].toLowerCase() === 'x',
      text: taskMatch[2]
    }
  }
  return {
    indent,
    ordered: Boolean(ordered),
    isTask: false,
    checked: false,
    text: body
  }
}

const renderListGroup = (items: readonly ParsedListItem[], options: HtmlEmitOptions): string => {
  if (items.length === 0) return ''
  const rootOrdered = items[0].ordered
  const rootTag = rootOrdered ? 'ol' : 'ul'
  const out: string[] = [`<${rootTag}>`]
  const baseIndent = items[0].indent

  let i = 0
  while (i < items.length) {
    const item = items[i]
    const nested: ParsedListItem[] = []
    let j = i + 1
    while (j < items.length && items[j].indent > baseIndent) {
      nested.push(items[j])
      j++
    }
    const content = renderInline(item.text, options)
    const nestedHtml = nested.length > 0 ? renderListGroup(nested, options) : ''
    if (item.isTask) {
      const checkedAttr = item.checked ? ' checked="checked"' : ''
      out.push(
        `<li class="task-list-item"><input type="checkbox" disabled="disabled"${checkedAttr} />${content}${nestedHtml}</li>`
      )
    } else {
      out.push(`<li>${content}${nestedHtml}</li>`)
    }
    i = j
  }
  out.push(`</${rootTag}>`)
  return out.join('')
}

const emitBlocks = (
  lines: readonly string[],
  startLine: number,
  options: HtmlEmitOptions,
  slugTracker: SlugTracker
): string => {
  const out: string[] = []
  let i = startLine

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.replace(/^ {0,3}/, '')

    if (trimmed.trim() === '') {
      i++
      continue
    }

    if (PAGE_BREAK_RE.test(line)) {
      out.push('<div class="mu-page-break" data-page-break="true" data-inkiva-page-break="true"></div>')
      i++
      continue
    }

    const detailsOpen = DETAILS_OPEN_RE.exec(line)
    if (detailsOpen) {
      const summary = detailsOpen[1] ? `<summary>${renderInline(detailsOpen[1], options)}</summary>` : ''
      const innerLines: string[] = []
      i++
      while (i < lines.length && !DETAILS_CLOSE_RE.test(lines[i])) {
        innerLines.push(lines[i])
        i++
      }
      if (i < lines.length && DETAILS_CLOSE_RE.test(lines[i])) i++
      const openAttr = options.forceOpenCallouts ? ' open' : ''
      const innerHtml = emitBlocks(innerLines, 0, options, slugTracker)
      out.push(`<details${openAttr}>${summary}${innerHtml}</details>`)
      continue
    }

    // Strip dangerous raw HTML blocks without emitting executable markup.
    const dangerousOpen = RAW_DANGEROUS_BLOCK_OPEN_RE.exec(line)
    if (dangerousOpen) {
      const tagName = dangerousOpen[1].toLowerCase()
      const closeRe = new RegExp(`</\\s*${tagName}\\s*>`, 'i')
      if (!closeRe.test(line)) {
        i++
        while (i < lines.length && !closeRe.test(lines[i])) i++
      }
      i++
      continue
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = matchFenceOpen(trimmed)
    if (fenceMatch) {
      const fence = fenceMatch[1]
      const fenceChar = fence[0]
      const fenceLen = fence.length
      const lang = fenceMatch[2]
      const codeLines: string[] = []
      const closeRe = new RegExp(`^ {0,3}\\${fenceChar}{${fenceLen},}[ \\t]*$`)
      i++
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length && closeRe.test(lines[i])) i++
      out.push(renderCodeBlock(codeLines.join('\n'), lang, options))
      continue
    }

    // Display math block ($$ ... $$)
    if (/^\$\$[ \t]*$/.test(trimmed)) {
      const mathLines: string[] = []
      i++
      while (i < lines.length && !/^ {0,3}\$\$[ \t]*$/.test(lines[i])) {
        mathLines.push(lines[i])
        i++
      }
      if (i < lines.length && /^ {0,3}\$\$[ \t]*$/.test(lines[i])) i++
      out.push(renderMathValue(mathLines.join('\n'), true, options))
      continue
    }

    // Indented code block (4 spaces or leading tab)
    if (/^(?: {4}|\t)/.test(line)) {
      const codeLines: string[] = []
      while (i < lines.length && (/^(?: {4}|\t)/.test(lines[i]) || lines[i].trim() === '')) {
        codeLines.push(lines[i].replace(/^(?: {4}|\t)/, ''))
        i++
      }
      while (codeLines.length > 0 && codeLines[codeLines.length - 1] === '') {
        codeLines.pop()
      }
      out.push(renderCodeBlock(codeLines.join('\n'), '', options))
      continue
    }

    // ATX heading
    const headingMatch = /^(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+[ \t]*)?$/.exec(trimmed)
    if (headingMatch) {
      const lvl = headingMatch[1].length
      const rawContent = headingMatch[2] ?? ''
      const slug = slugTracker.next(stripInlineMarkdown(rawContent))
      out.push(`<h${lvl} id="${escapeAttr(slug)}">${renderInline(rawContent, options)}</h${lvl}>`)
      i++
      continue
    }

    // Thematic break
    if (/^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(trimmed)) {
      out.push('<hr />')
      i++
      continue
    }

    // GFM table
    if (i + 1 < lines.length && line.includes('|') && TABLE_DELIM_RE.test(lines[i + 1].trim())) {
      const headers = splitTableCells(line)
      const aligns = parseAlignments(lines[i + 1].trim())
      const thHtml = headers
        .map((cell, idx) => {
          const align = aligns[idx]
          const styleAttr = align ? ` style="text-align:${align}"` : ''
          return `<th${styleAttr}>${renderInline(cell, options)}</th>`
        })
        .join('')
      i += 2
      const rowsHtml: string[] = []
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        const cells = splitTableCells(lines[i])
        const tds = headers
          .map((_, idx) => {
            const align = aligns[idx]
            const styleAttr = align ? ` style="text-align:${align}"` : ''
            return `<td${styleAttr}>${renderInline(cells[idx] ?? '', options)}</td>`
          })
          .join('')
        rowsHtml.push(`<tr>${tds}</tr>`)
        i++
      }
      out.push(`<table><thead><tr>${thHtml}</tr></thead><tbody>${rowsHtml.join('')}</tbody></table>`)
      continue
    }

    // Blockquote / GFM Alert (Callout)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^ {0,3}> ?/, ''))
        i++
      }
      const alertMatch = quoteLines.length > 0 ? ALERT_HEADER_RE.exec(quoteLines[0].trim()) : null
      if (alertMatch) {
        const alertType = alertMatch[1].toLowerCase()
        const alertLabel = ALERT_LABELS[alertType] ?? alertMatch[1]
        const innerHtml = emitBlocks(quoteLines.slice(1), 0, options, slugTracker)
        out.push(
          `<blockquote class="markdown-alert markdown-alert-${escapeAttr(alertType)}" data-callout="${escapeAttr(alertType)}"><p class="markdown-alert-title">${escapeHtml(alertLabel)}</p>${innerHtml}</blockquote>`
        )
      } else {
        const innerHtml = emitBlocks(quoteLines, 0, options, slugTracker)
        out.push(`<blockquote>${innerHtml}</blockquote>`)
      }
      continue
    }

    // List (unordered / ordered / task / nested)
    const firstListItem = parseListItemLine(line)
    if (firstListItem) {
      const listItems: ParsedListItem[] = [firstListItem]
      i++
      while (i < lines.length) {
        const nextItem = parseListItemLine(lines[i])
        if (!nextItem) break
        if (nextItem.indent === firstListItem.indent && nextItem.ordered !== firstListItem.ordered) {
          break
        }
        listItems.push(nextItem)
        i++
      }
      out.push(renderListGroup(listItems, options))
      continue
    }

    // Standalone raw HTML <img> tag (strict attribute allowlist; unsafe attrs stay escaped)
    const rawImgMatch = RAW_STANDALONE_IMG_RE.exec(line)
    if (rawImgMatch) {
      const safeImg = renderSafeRawImgTag(rawImgMatch[1])
      if (safeImg) {
        out.push(`<p>${safeImg}</p>`)
        i++
        continue
      }
    }

    // Paragraph (consume contiguous plain lines until blank or block boundary)
    const paraLines: string[] = [line]
    i++
    while (i < lines.length) {
      const next = lines[i]
      const nextTrimmed = next.replace(/^ {0,3}/, '')
      if (
        nextTrimmed.trim() === '' ||
        PAGE_BREAK_RE.test(next) ||
        DETAILS_OPEN_RE.test(next) ||
        RAW_DANGEROUS_BLOCK_OPEN_RE.test(next) ||
        matchFenceOpen(nextTrimmed) !== null ||
        /^\$\$[ \t]*$/.test(nextTrimmed) ||
        /^#{1,6}(?:[ \t]+|$)/.test(nextTrimmed) ||
        /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(nextTrimmed) ||
        (i + 1 < lines.length && next.includes('|') && TABLE_DELIM_RE.test(lines[i + 1].trim())) ||
        (() => {
          const m = RAW_STANDALONE_IMG_RE.exec(next)
          return Boolean(m && renderSafeRawImgTag(m[1]))
        })() ||
        nextTrimmed.startsWith('>') ||
        parseListItemLine(next) !== null
      ) {
        break
      }
      paraLines.push(next)
      i++
    }
    const paraHtml = paraLines.map((pl) => renderInline(pl, options)).join('\n')
    out.push(`<p>${paraHtml}</p>`)
  }

  return out.join('\n')
}

const utf8Decoder = new TextDecoder('utf-8')

/**
 * Render Markdown into a semantic `<article class="markdown-body">...</article>`
 * fragment using `@inkiva/inkivaya/headless` for block indexing and inline token scanning.
 */
export function emitMarkdownArticleHtml(
  markdown: string,
  options: HtmlEmitOptions = {}
): string {
  const normalized = markdown.replace(/\r\n|\r/g, '\n')
  // Use @inkiva/inkivaya/headless PieceBTree + LazyBlockScanner to index the
  // document blocks cleanly without DOM dependencies.
  const tree = PieceBTree.fromText(normalized)
  const scanner = new LazyBlockScanner()
  scanner.scanInitialSync(tree, Math.max(1, tree.byteLength))

  const lines: string[] = []
  for (let idx = 0; idx < scanner.index.count; idx++) {
    const block = scanner.index.getBlock(idx)
    if (block.kind === BlockKind.Blank) {
      lines.push('')
      continue
    }
    const rawLine = utf8Decoder.decode(tree.readSlice(block.byteStart, block.byteEnd))
    lines.push(rawLine.endsWith('\n') ? rawLine.slice(0, -1) : rawLine)
  }

  const startLine = findClosedFrontmatterEnd(lines)
  const slugTracker = new SlugTracker()
  const bodyHtml = emitBlocks(lines, startLine, options, slugTracker)
  return `<article class="markdown-body">${bodyHtml}</article>`
}
