import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { buildMiniZip, type MiniZipEntry } from '../export/miniZipWriter'
import {
  escapeHtmlText,
  generateGithubSlug,
  type BookHeadingAnchor,
  type MergedBookResult
} from './bookMergeService'

export const EPUB_MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const EPUB_MAX_TOTAL_BYTES = 200 * 1024 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon'
}

const padChapterNumber = (index: number): string => String(index + 1).padStart(3, '0')

const sanitizeAssetName = (rawPath: string, hashHex: string, usedNames: Set<string>): string => {
  const ext = path.extname(rawPath).toLowerCase()
  const rawStem = path.basename(rawPath, ext)
  const cleanStem = rawStem.replace(/[^A-Za-z0-9._-]/g, '_') || 'image'
  let candidate = `${cleanStem}${ext}`
  if (usedNames.has(candidate)) {
    candidate = `${cleanStem}-${hashHex.slice(0, 8)}${ext}`
  }
  usedNames.add(candidate)
  return candidate
}

const formatInlineMarkdownToXhtml = (
  text: string,
  resolveImageHref: (rawTarget: string) => string | null
): string => {
  // Tokenize inline code spans first so special characters inside code stay verbatim
  const segments: string[] = []
  let idx = 0
  while (idx < text.length) {
    if (text[idx] === '`') {
      let tickLen = 1
      while (idx + tickLen < text.length && text[idx + tickLen] === '`') tickLen += 1
      const closer = '`'.repeat(tickLen)
      const closeIdx = text.indexOf(closer, idx + tickLen)
      if (closeIdx !== -1) {
        const codeContent = text.slice(idx + tickLen, closeIdx)
        segments.push(`<code>${escapeHtmlText(codeContent)}</code>`)
        idx = closeIdx + tickLen
        continue
      }
      segments.push(escapeHtmlText(closer))
      idx += tickLen
      continue
    }
    const nextTick = text.indexOf('`', idx)
    const slice = nextTick === -1 ? text.slice(idx) : text.slice(idx, nextTick)
    segments.push(renderPlainInlineSlice(slice, resolveImageHref))
    idx = nextTick === -1 ? text.length : nextTick
  }
  return segments.join('')
}

const EPUB_ALLOWED_LINK_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])
const EPUB_LINK_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n'
}

const decodeEntitiesForSchemeCheck = (raw: string): string =>
  raw
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => EPUB_LINK_ENTITY_MAP[name.toLowerCase()] ?? match)

const sanitizeEpubLinkHref = (rawHref: string): string => {
  const trimmed = rawHref.trim()
  if (!trimmed) return '#'
  const normalized = decodeEntitiesForSchemeCheck(trimmed)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim()
  if (!normalized) return '#'
  if (normalized.startsWith('#')) return trimmed
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(normalized)
  if (!schemeMatch) {
    return trimmed
  }
  return EPUB_ALLOWED_LINK_SCHEMES.has(schemeMatch[1].toLowerCase()) ? trimmed : '#'
}

const renderPlainInlineSlice = (
  slice: string,
  resolveImageHref: (rawTarget: string) => string | null
): string => {
  // Preserve inline <img ... /> references rewritten for local files before escaping the remainder
  const placeholders: string[] = []
  const withPlaceholders = slice
    .replace(/!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\)|\s+(?!["']))+?)(?:\s+"([^"]*)")?\)/g, (_m, alt: string, rawSrc: string) => {
      const cleanedTarget = rawSrc.trim().replace(/^<|>$/g, '')
      const href = resolveImageHref(cleanedTarget)
      const token = `\uE000IMG${placeholders.length}\uE000`
      if (href) {
        placeholders.push(`<img src="${escapeHtmlText(href)}" alt="${escapeHtmlText(alt)}" />`)
      } else {
        placeholders.push(escapeHtmlText(alt ? `[${alt}]` : ''))
      }
      return token
    })
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const srcMatch = /\bsrc\s*=\s*(["'])([^"']+)\1/i.exec(tag)
      const altMatch = /\balt\s*=\s*(["'])([^"']*)\1/i.exec(tag)
      const token = `\uE000IMG${placeholders.length}\uE000`
      if (srcMatch) {
        const href = resolveImageHref(srcMatch[2])
        if (href) {
          placeholders.push(
            `<img src="${escapeHtmlText(href)}" alt="${escapeHtmlText(altMatch ? altMatch[2] : '')}" />`
          )
          return token
        }
      }
      placeholders.push('')
      return token
    })
    .replace(/\[([^\]]+)\]\(((?:[^()]|\([^()]*\))+)\)/g, (_m, label: string, href: string) => {
      const token = `\uE000IMG${placeholders.length}\uE000`
      const safeHref = sanitizeEpubLinkHref(href.trim())
      placeholders.push(`<a href="${escapeHtmlText(safeHref)}">${escapeHtmlText(label)}</a>`)
      return token
    })

  let escaped = escapeHtmlText(withPlaceholders)
  escaped = escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/_([^_]+)_/g, '<em>$1</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')

  return escaped.replace(/\uE000IMG(\d+)\uE000/g, (_m, i: string) => placeholders[Number(i)] ?? '')
}

/**
 * Lightweight zero-dependency Markdown -> valid XHTML5 converter for EPUB 3 chapters.
 * Ensures well-formed XML tags, escaped entities, deduplicated heading IDs, and
 * container-local image references.
 */
export const renderChapterMarkdownToXhtml = (
  markdown: string,
  headings: BookHeadingAnchor[],
  resolveImageHref: (rawTarget: string) => string | null
): string => {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: string[] = []
  let headingCursor = 0

  const nextHeadingId = (rawTitle: string): string => {
    if (headingCursor < headings.length) {
      const candidate = headings[headingCursor]
      headingCursor += 1
      return candidate.id
    }
    return generateGithubSlug(rawTitle) || 'heading'
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed || trimmed === '<!-- pagebreak -->') {
      i += 1
      continue
    }

    // Fenced code blocks
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      const minLen = fenceMatch[1].length
      const lang = fenceMatch[2].trim().replace(/[^A-Za-z0-9_-]/g, '')
      const codeLines: string[] = []
      i += 1
      while (i < lines.length) {
        const endFence = new RegExp(`^ {0,3}${marker}{${minLen},}\\s*$`).test(lines[i])
        if (endFence) {
          i += 1
          break
        }
        codeLines.push(lines[i])
        i += 1
      }
      const clsAttr = lang ? ` class="language-${lang}"` : ''
      blocks.push(`<pre><code${clsAttr}>${escapeHtmlText(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    // ATX headings
    const atxMatch = /^ {0,3}(#{1,6})\s+(.*)$/.exec(line)
    if (atxMatch) {
      const level = atxMatch[1].length
      const content = atxMatch[2].replace(/(?:^|\s+)#+\s*$/, '').trim()
      if (!content) {
        i += 1
        continue
      }
      const id = nextHeadingId(content)
      blocks.push(
        `<h${level} id="${escapeHtmlText(id)}">${formatInlineMarkdownToXhtml(content, resolveImageHref)}</h${level}>`
      )
      i += 1
      continue
    }

    // Setext headings
    if (i + 1 < lines.length && /^(?:=+|-{2,})\s*$/.test(lines[i + 1].trim())) {
      const level = lines[i + 1].trim().startsWith('=') ? 1 : 2
      const id = nextHeadingId(trimmed)
      blocks.push(
        `<h${level} id="${escapeHtmlText(id)}">${formatInlineMarkdownToXhtml(trimmed, resolveImageHref)}</h${level}>`
      )
      i += 2
      continue
    }

    // Horizontal rule
    if (/^ {0,3}(?:[-*_])(?:\s*[-*_]){2,}\s*$/.test(line)) {
      blocks.push('<hr />')
      i += 1
      continue
    }

    // Blockquote
    if (/^ {0,3}>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^ {0,3}>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^ {0,3}>\s?/, ''))
        i += 1
      }
      blocks.push(
        `<blockquote><p>${formatInlineMarkdownToXhtml(quoteLines.join(' '), resolveImageHref)}</p></blockquote>`
      )
      continue
    }

    // Unordered or ordered lists (including GFM task checkboxes)
    if (/^ {0,3}(?:[-*+]|\d+\.)\s+/.test(line)) {
      const isOrdered = /^ {0,3}\d+\.\s+/.test(line)
      const tag = isOrdered ? 'ol' : 'ul'
      const itemPattern = isOrdered ? /^ {0,3}\d+\.\s+(.*)$/ : /^ {0,3}[-*+]\s+(.*)$/
      const items: string[] = []
      while (i < lines.length) {
        const match = itemPattern.exec(lines[i])
        if (!match) break
        let bodyText = match[1]
        const task = /^\[([ xX])\]\s+(.*)$/.exec(bodyText)
        if (task) {
          const checked = task[1].toLowerCase() === 'x'
          bodyText = task[2]
          items.push(
            `<li class="task-item">${checked ? '&#9745;' : '&#9744;'} ${formatInlineMarkdownToXhtml(bodyText, resolveImageHref)}</li>`
          )
        } else {
          items.push(`<li>${formatInlineMarkdownToXhtml(bodyText, resolveImageHref)}</li>`)
        }
        i += 1
      }
      blocks.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }

    // GFM tables
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)*\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string): string[] =>
        row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
      const headerCells = parseCells(line)
      i += 2
      const bodyRows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        bodyRows.push(parseCells(lines[i]))
        i += 1
      }
      const thead = `<thead><tr>${headerCells.map((c) => `<th>${formatInlineMarkdownToXhtml(c, resolveImageHref)}</th>`).join('')}</tr></thead>`
      const tbody = bodyRows.length > 0
        ? `<tbody>${bodyRows.map((row) => `<tr>${row.map((c) => `<td>${formatInlineMarkdownToXhtml(c, resolveImageHref)}</td>`).join('')}</tr>`).join('')}</tbody>`
        : ''
      blocks.push(`<table>${thead}${tbody}</table>`)
      continue
    }

    // Default: paragraph until blank line or next block construct
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      lines[i].trim() !== '<!-- pagebreak -->' &&
      !/^ {0,3}(?:#{1,6}\s+|(?:`{3,}|~{3,})|>\s?|(?:[-*+]|\d+\.)\s+)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim())
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push(`<p>${formatInlineMarkdownToXhtml(paraLines.join(' '), resolveImageHref)}</p>`)
    }
  }

  return blocks.join('\n')
}

const wrapXhtmlDocument = (title: string, language: string, bodyContent: string): string => [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE html>',
  `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeHtmlText(language)}" lang="${escapeHtmlText(language)}">`,
  '<head>',
  '  <meta charset="UTF-8" />',
  `  <title>${escapeHtmlText(title)}</title>`,
  '  <link rel="stylesheet" type="text/css" href="styles.css" />',
  '</head>',
  '<body>',
  bodyContent,
  '</body>',
  '</html>'
].join('\n')

const EPUB_STYLES_CSS = `
body { font-family: Georgia, "Noto Serif CJK SC", serif; line-height: 1.65; margin: 1.5em; color: #1f2329; }
h1, h2, h3, h4, h5, h6 { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.25; margin-top: 1.4em; margin-bottom: 0.6em; }
pre { background: #f7f8fa; padding: 0.8em 1em; border-radius: 6px; overflow-x: auto; font-size: 0.9em; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
blockquote { border-left: 3px solid #dadde3; margin: 1em 0; padding: 0.2em 1em; color: #59636e; }
table { border-collapse: collapse; width: 100%; margin: 1em 0; }
th, td { border: 1px solid #dadde3; padding: 0.45em 0.7em; text-align: left; }
img { max-width: 100%; height: auto; }
.book-cover { text-align: center; padding: 4em 1.5em; }
.book-cover-title { font-size: 2em; margin-bottom: 0.4em; }
.book-cover-author { font-size: 1.1em; color: #59636e; }
nav ol { list-style-type: none; padding-left: 1.2em; }
nav > ol { padding-left: 0; }
.chapter-break { page-break-before: always; break-before: page; }
`.trim()

/**
 * Build a standards-compliant, zero-dependency EPUB 3 `.epub` buffer:
 * - First entry `mimetype` stored uncompressed (`method: 'store'`)
 * - `META-INF/container.xml` pointing to `OEBPS/content.opf`
 * - `OEBPS/content.opf` (OPF 3.0 manifest + spine)
 * - `OEBPS/nav.xhtml` + `OEBPS/toc.ncx`
 * - Per-chapter XHTML5 + deduplicated local images in `OEBPS/images/*`
 */
export const buildEpub3Archive = async(merged: MergedBookResult): Promise<Buffer> => {
  const entries: MiniZipEntry[] = [
    {
      name: 'mimetype',
      data: Buffer.from('application/epub+zip', 'utf8'),
      method: 'store'
    },
    {
      name: 'META-INF/container.xml',
      data: Buffer.from(
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
          '  <rootfiles>',
          '    <rootfile full-path="OEBPS/content.opf" media-type="application/oeb+xml" />',
          '  </rootfiles>',
          '</container>'
        ].join('\n'),
        'utf8'
      ),
      method: 'deflate'
    },
    {
      name: 'OEBPS/styles.css',
      data: Buffer.from(EPUB_STYLES_CSS, 'utf8'),
      method: 'deflate'
    }
  ]

  // Bundle all deduplicated local images cleanly inside OEBPS/images/
  const imageHrefByAbsPath = new Map<string, string>()
  const usedImageNames = new Set<string>()
  const manifestItems: Array<{ id: string; href: string; mediaType: string; properties?: string }> = [
    { id: 'css', href: 'styles.css', mediaType: 'text/css' },
    { id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', properties: 'nav' },
    { id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' }
  ]
  const spineItemRefs: string[] = []

  let totalImageBytes = 0
  let imageSeq = 0

  for (const ch of merged.chapters) {
    for (const img of ch.localImages) {
      if (imageHrefByAbsPath.has(img.absPath)) continue
      const data = await fs.readFile(img.absPath)
      if (data.length > EPUB_MAX_IMAGE_BYTES) {
        throw new Error(`Image exceeds EPUB single-asset limit (50 MB): ${path.basename(img.absPath)}`)
      }
      totalImageBytes += data.length
      if (totalImageBytes > EPUB_MAX_TOTAL_BYTES) {
        throw new Error('Book assets exceed EPUB 200 MB limit')
      }
      const hashHex = createHash('sha256').update(data).digest('hex')
      const entryFileName = sanitizeAssetName(img.absPath, hashHex, usedImageNames)
      const oebpsHref = `images/${entryFileName}`
      const ext = path.extname(img.absPath).toLowerCase()
      const mediaType = MIME_BY_EXT[ext] ?? 'application/octet-stream'

      entries.push({
        name: `OEBPS/${oebpsHref}`,
        data,
        method: ext === '.svg' ? 'deflate' : 'store'
      })
      imageSeq += 1
      manifestItems.push({
        id: `img-${imageSeq}`,
        href: oebpsHref,
        mediaType
      })
      imageHrefByAbsPath.set(img.absPath, oebpsHref)
    }
  }

  if (merged.includeCover) {
    const coverHtml = [
      '<section class="book-cover">',
      `  <h1 class="book-cover-title">${escapeHtmlText(merged.title)}</h1>`,
      merged.author ? `  <p class="book-cover-author">${escapeHtmlText(merged.author)}</p>` : '',
      '</section>'
    ].filter(Boolean).join('\n')
    entries.push({
      name: 'OEBPS/cover.xhtml',
      data: Buffer.from(wrapXhtmlDocument(merged.title, merged.language, coverHtml), 'utf8'),
      method: 'deflate'
    })
    manifestItems.push({
      id: 'cover-page',
      href: 'cover.xhtml',
      mediaType: 'application/xhtml+xml'
    })
    spineItemRefs.push('cover-page')
  }

  if (merged.includeToc) {
    spineItemRefs.push('nav')
  }

  const navChapterItems: string[] = []
  const ncxNavPoints: string[] = []
  let playOrder = 1

  for (const ch of merged.chapters) {
    const chFile = `chapter-${padChapterNumber(ch.index)}.xhtml`
    const chId = `chapter-${padChapterNumber(ch.index)}`

    const resolveHref = (rawTarget: string): string | null => {
      const matchByRaw = ch.localImages.find((img) => img.rawSrc === rawTarget || img.fileUrl === rawTarget)
      if (matchByRaw) {
        return imageHrefByAbsPath.get(matchByRaw.absPath) ?? null
      }
      if (/^file:\/\//i.test(rawTarget)) {
        const matchByUrl = ch.localImages.find((img) => img.fileUrl === rawTarget)
        if (matchByUrl) return imageHrefByAbsPath.get(matchByUrl.absPath) ?? null
      }
      return null
    }

    const bodyInner = renderChapterMarkdownToXhtml(ch.normalizedMarkdown, ch.headings, resolveHref)
    const sectionClass = ch.index > 0 && merged.pageBreakBetweenChapters ? 'chapter chapter-break' : 'chapter'
    const xhtml = wrapXhtmlDocument(
      ch.title,
      merged.language,
      `<section class="${sectionClass}">\n${bodyInner}\n</section>`
    )

    entries.push({
      name: `OEBPS/${chFile}`,
      data: Buffer.from(xhtml, 'utf8'),
      method: 'deflate'
    })
    manifestItems.push({
      id: chId,
      href: chFile,
      mediaType: 'application/xhtml+xml'
    })
    spineItemRefs.push(chId)

    const primaryHref = ch.headings[0] ? `${chFile}#${escapeHtmlText(ch.headings[0].id)}` : chFile
    const subHeadings = ch.headings.slice(1)
    const subList = subHeadings.length > 0
      ? `\n        <ol>\n${subHeadings
        .map((h) => `          <li><a href="${chFile}#${escapeHtmlText(h.id)}">${escapeHtmlText(h.text)}</a></li>`)
        .join('\n')}\n        </ol>`
      : ''
    navChapterItems.push(
      `      <li><a href="${primaryHref}">${escapeHtmlText(ch.title)}</a>${subList}</li>`
    )
    ncxNavPoints.push(
      [
        `    <navPoint id="navPoint-${playOrder}" playOrder="${playOrder}">`,
        `      <navLabel><text>${escapeHtmlText(ch.title)}</text></navLabel>`,
        `      <content src="${primaryHref}" />`,
        '    </navPoint>'
      ].join('\n')
    )
    playOrder += 1
  }

  const navBody = [
    '<nav epub:type="toc" id="toc">',
    `  <h1>${escapeHtmlText(merged.title)}</h1>`,
    '  <ol>',
    ...navChapterItems,
    '  </ol>',
    '</nav>'
  ].join('\n')
  entries.push({
    name: 'OEBPS/nav.xhtml',
    data: Buffer.from(wrapXhtmlDocument(merged.title, merged.language, navBody), 'utf8'),
    method: 'deflate'
  })

  const bookUuid = `urn:uuid:${randomUUID()}`
  const ncxXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">',
    '  <head>',
    `    <meta name="dtb:uid" content="${bookUuid}" />`,
    '  </head>',
    `  <docTitle><text>${escapeHtmlText(merged.title)}</text></docTitle>`,
    '  <navMap>',
    ...ncxNavPoints,
    '  </navMap>',
    '</ncx>'
  ].join('\n')
  entries.push({
    name: 'OEBPS/toc.ncx',
    data: Buffer.from(ncxXml, 'utf8'),
    method: 'deflate'
  })

  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const opfXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">',
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `    <dc:identifier id="BookId">${bookUuid}</dc:identifier>`,
    `    <dc:title>${escapeHtmlText(merged.title)}</dc:title>`,
    merged.author ? `    <dc:creator>${escapeHtmlText(merged.author)}</dc:creator>` : '',
    `    <dc:language>${escapeHtmlText(merged.language)}</dc:language>`,
    `    <meta property="dcterms:modified">${modifiedIso}</meta>`,
    '  </metadata>',
    '  <manifest>',
    ...manifestItems.map((item) => {
      const propAttr = item.properties ? ` properties="${item.properties}"` : ''
      return `    <item id="${escapeHtmlText(item.id)}" href="${escapeHtmlText(item.href)}" media-type="${escapeHtmlText(item.mediaType)}"${propAttr} />`
    }),
    '  </manifest>',
    '  <spine toc="ncx">',
    ...spineItemRefs.map((idRef) => `    <itemref idref="${escapeHtmlText(idRef)}" />`),
    '  </spine>',
    '</package>'
  ].filter(Boolean).join('\n')
  entries.push({
    name: 'OEBPS/content.opf',
    data: Buffer.from(opfXml, 'utf8'),
    method: 'deflate'
  })

  const zipResult = buildMiniZip(entries, {
    maxOutputBytes: EPUB_MAX_TOTAL_BYTES
  })
  return zipResult.buffer
}
