import os from 'node:os'
import path from 'node:path'
import type {
  WebClipperErrorCode,
  WebClipperRequest,
  WebClipperResult
} from '@shared/types/webClipper'
import { localizeRemoteImage } from '../ipc/imageLocalize'
import {
  safeFetchWithSsrfGuard,
  SsrfGuardError,
  type SafeFetchOptions,
  type SafeFetchResponse
} from '../net/ssrfGuard'

export const WEB_CLIPPER_TIMEOUT_MS = 15_000
export const WEB_CLIPPER_MAX_HTML_BYTES = 10 * 1024 * 1024
const WEB_CLIPPER_MAX_IMAGES = 30

export interface WebClipperContext {
  getBlockRemoteImages: () => boolean
  getFallbackAssetsDir: () => string
}

let webClipperContext: WebClipperContext = {
  getBlockRemoteImages: () => false,
  getFallbackAssetsDir: () => path.join(os.tmpdir(), 'inkiva-clipped-assets')
}

export const setWebClipperContext = (ctx: WebClipperContext): void => {
  webClipperContext = ctx
}

export interface WebClipperDeps {
  getBlockRemoteImages?: () => boolean
  getFallbackAssetsDir?: () => string
  fetchUrl?: (url: string) => Promise<SafeFetchResponse>
  ssrfOptions?: SafeFetchOptions
  now?: () => Date
}

export interface ExtractedArticleResult {
  title: string
  markdown: string
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™'
}

const isValidUnicodeScalar = (code: number): boolean =>
  Number.isFinite(code) &&
  code > 0 &&
  code <= 0x10ffff &&
  (code < 0xd800 || code > 0xdfff)

export const decodeHtmlEntities = (raw: string): string =>
  raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return isValidUnicodeScalar(code) ? String.fromCodePoint(code) : full
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return isValidUnicodeScalar(code) ? String.fromCodePoint(code) : full
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? full
  })

const stripTags = (html: string): string =>
  decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

const extractHtmlTitle = (html: string): string => {
  const ogTitle =
    /<meta\b[^>]*property\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']*)["'][^>]*>/i.exec(html) ??
    /<meta\b[^>]*content\s*=\s*["']([^"']*)["'][^>]*property\s*=\s*["']og:title["'][^>]*>/i.exec(html)
  if (ogTitle?.[1]) {
    return decodeHtmlEntities(ogTitle[1]).replace(/\s+/g, ' ').trim()
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (titleTag?.[1]) {
    return decodeHtmlEntities(titleTag[1]).replace(/\s+/g, ' ').trim()
  }
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  if (h1?.[1]) {
    return stripTags(h1[1])
  }
  return ''
}

const stripBoilerplateHtml = (html: string): string => {
  let out = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|iframe|object|embed|svg|canvas|nav|footer|aside|form|dialog|header)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:button|input|select|textarea)\b[^>]*>[\s\S]*?<\/(?:button|input|select|textarea)\s*>/gi, '')
    .replace(/<(?:input|meta|link|base)\b[^>]*>/gi, '')

  // Remove blocks explicitly hidden from assistive tech or marked as chrome/ads
  out = out.replace(
    /<([a-z0-9]+)\b[^>]*(?:aria-hidden\s*=\s*["']true["']|hidden\b|class\s*=\s*["'][^"']*\b(?:cookie-banner|advertisement|ad-slot|sidebar|site-nav|navbar)\b[^"']*["'])[^>]*>[\s\S]*?<\/\1\s*>/gi,
    ''
  )
  return out
}

const pickPrimaryArticleFragment = (cleanedHtml: string): string => {
  const articles = Array.from(cleanedHtml.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi))
  if (articles.length > 0) {
    let best = articles[0][1]
    for (const match of articles) {
      if (stripTags(match[1]).length > stripTags(best).length) {
        best = match[1]
      }
    }
    if (stripTags(best).length >= 20) {
      return best
    }
  }
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(cleanedHtml)
  if (mainMatch?.[1] && stripTags(mainMatch[1]).length >= 20) {
    return mainMatch[1]
  }
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleanedHtml)
  return bodyMatch ? bodyMatch[1] : cleanedHtml
}

const ALLOWED_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])
const ALLOWED_IMAGE_PROTOCOLS = new Set(['http:', 'https:'])

const resolveUrlAgainst = (
  rawHref: string,
  baseUrl: string,
  mode: 'link' | 'image' = 'link'
): string => {
  const trimmed = decodeHtmlEntities(rawHref).trim()
  if (!trimmed) return ''
  if (mode === 'link' && trimmed.startsWith('#')) return trimmed
  try {
    const parsed = new URL(trimmed, baseUrl)
    const allowed = mode === 'image' ? ALLOWED_IMAGE_PROTOCOLS : ALLOWED_LINK_PROTOCOLS
    if (!allowed.has(parsed.protocol.toLowerCase())) {
      return ''
    }
    return parsed.toString()
  } catch {
    return ''
  }
}

const replaceMarkdownImageTargets = (
  markdown: string,
  targetUrl: string,
  replacementSrc: string
): string => {
  const lines = markdown.split('\n')
  let activeFence: string | null = null
  return lines
    .map((line) => {
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
      if (fenceMatch) {
        const marker = fenceMatch[1]
        if (!activeFence) {
          activeFence = marker
        } else if (marker[0] === activeFence[0] && marker.length >= activeFence.length) {
          activeFence = null
        }
        return line
      }
      if (activeFence) return line
      return line.replace(
        /(`+[^`]*`+)|(!\[[^\]]*\]\()([^)\s]+)(\))/g,
        (
          full,
          codeSpan: string | undefined,
          prefix: string | undefined,
          url: string | undefined,
          suffix: string | undefined
        ) => {
          if (codeSpan !== undefined) return full
          return url === targetUrl ? `${prefix}${replacementSrc}${suffix}` : full
        }
      )
    })
    .join('\n')
}

const readAttr = (tag: string, attrName: string): string => {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = re.exec(tag)
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim()
}

const convertInlineFragment = (fragment: string, baseUrl: string): string => {
  let out = fragment

  // Preserve inline code first using private-use placeholders so nested formatting stays untouched
  const codeSlots: string[] = []
  out = out.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
    const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
    const token = `\uE000CODE${codeSlots.length}\uE000`
    codeSlots.push(clean ? `\`${clean.replace(/`/g, '\\`')}\`` : '')
    return token
  })

  // Images inside inline fragments
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const rawSrc = readAttr(tag, 'src') || readAttr(tag, 'data-src') || readAttr(tag, 'data-original')
    const absUrl = resolveUrlAgainst(rawSrc, baseUrl, 'image')
    if (!absUrl) {
      return ''
    }
    const alt = decodeHtmlEntities(readAttr(tag, 'alt')).replace(/[[\]\r\n]/g, ' ').trim()
    return `![${alt}](${absUrl})`
  })

  // Links
  out = out.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrs: string, inner: string) => {
    const href = resolveUrlAgainst(readAttr(`<a ${attrs}>`, 'href'), baseUrl, 'link')
    const label = convertInlineFragment(inner, baseUrl).replace(/\s+/g, ' ').trim()
    if (!href) return label
    if (!label) return href
    return `[${label}](${href})`
  })

  // Line breaks & emphasis
  out = out
    .replace(/<br\s*\/?>/gi, '  \n')
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner: string) => {
      const text = convertInlineFragment(inner, baseUrl).trim()
      return text ? `**${text}**` : ''
    })
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_m, inner: string) => {
      const text = convertInlineFragment(inner, baseUrl).trim()
      return text ? `*${text}*` : ''
    })
    .replace(/<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>/gi, (_m, inner: string) => {
      const text = convertInlineFragment(inner, baseUrl).trim()
      return text ? `~~${text}~~` : ''
    })

  // Strip remaining inline markup
  out = decodeHtmlEntities(out.replace(/<[^>]+>/g, ''))
  out = out.replace(/\uE000CODE(\d+)\uE000/g, (_m, idx: string) => codeSlots[Number(idx)] ?? '')
  return out.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ')
}

const convertListHtml = (listHtml: string, ordered: boolean, baseUrl: string, depth = 0): string => {
  const indent = '  '.repeat(depth)
  const items: string[] = []
  let index = 1
  const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
  let match: RegExpExecArray | null
  while ((match = liRe.exec(listHtml)) !== null) {
    let rawBody = match[1]
    const nestedBlocks: string[] = []
    rawBody = rawBody.replace(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, tag: string, inner: string) => {
      nestedBlocks.push(convertListHtml(inner, tag.toLowerCase() === 'ol', baseUrl, depth + 1))
      return ''
    })
    const text = convertInlineFragment(rawBody, baseUrl).replace(/\s+/g, ' ').trim()
    const prefix = ordered ? `${index}. ` : '- '
    index += 1
    if (text || nestedBlocks.length > 0) {
      items.push(`${indent}${prefix}${text}${nestedBlocks.length > 0 ? `\n${nestedBlocks.join('\n')}` : ''}`)
    }
  }
  return items.join('\n')
}

const convertTableHtml = (tableHtml: string, baseUrl: string): string => {
  const rows: string[][] = []
  const rowMatches = tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)
  for (const rowMatch of rowMatches) {
    const cells: string[] = []
    const cellMatches = rowMatch[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)
    for (const cellMatch of cellMatches) {
      const content = convertInlineFragment(cellMatch[1], baseUrl)
        .replace(/\|/g, '\\|')
        .replace(/\s+/g, ' ')
        .trim()
      cells.push(content)
    }
    if (cells.length > 0) rows.push(cells)
  }
  if (rows.length === 0) return ''
  const colCount = Math.max(...rows.map((r) => r.length))
  const padRow = (row: string[]): string =>
    `| ${Array.from({ length: colCount }, (_, i) => row[i] ?? '').join(' | ')} |`
  const header = padRow(rows[0])
  const divider = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`
  const body = rows.slice(1).map(padRow)
  return [header, divider, ...body].join('\n')
}

/**
 * Extracts main article HTML and converts headings, fenced code blocks,
 * GFM tables, lists, blockquotes, links, and images into clean Markdown.
 */
export const convertHtmlArticleToMarkdown = (
  rawHtml: string,
  baseUrl: string
): ExtractedArticleResult => {
  const title = extractHtmlTitle(rawHtml)
  const cleaned = stripBoilerplateHtml(rawHtml)
  let work = pickPrimaryArticleFragment(cleaned)

  const blockSlots: string[] = []
  const stashBlock = (md: string): string => {
    const token = `\n\n\uE001BLK${blockSlots.length}\uE001\n\n`
    blockSlots.push(md.trim())
    return token
  }

  // 1. Preformatted code blocks first (preserve literal whitespace/newlines)
  work = work.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (full, inner: string) => {
    const codeMatch = /<code\b([^>]*)>([\s\S]*?)<\/code>/i.exec(inner)
    const attrs = codeMatch ? codeMatch[1] : ''
    const rawCode = codeMatch ? codeMatch[2] : inner
    const langMatch = /(?:language-|lang-)([A-Za-z0-9_+-]+)/i.exec(attrs || full)
    const lang = langMatch ? langMatch[1].toLowerCase() : ''
    const decodedCode = decodeHtmlEntities(rawCode.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
      .replace(/\r\n?/g, '\n')
      .replace(/^\n+|\n+$/g, '')
    return stashBlock(`\`\`\`${lang}\n${decodedCode}\n\`\`\``)
  })

  // 2. Tables
  work = work.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_m, inner: string) => {
    const tableMd = convertTableHtml(inner, baseUrl)
    return tableMd ? stashBlock(tableMd) : ''
  })

  // 3. Blockquotes
  work = work.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
    const text = convertInlineFragment(inner.replace(/<\/?p\b[^>]*>/gi, '\n'), baseUrl)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `> ${line}`)
      .join('\n')
    return text ? stashBlock(text) : ''
  })

  // 4. Top-level lists (handling inner nesting via inner regex)
  work = work.replace(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, tag: string, inner: string) => {
    const md = convertListHtml(inner, tag.toLowerCase() === 'ol', baseUrl)
    return md ? stashBlock(md) : ''
  })

  // 5. Headings
  work = work.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, levelStr: string, inner: string) => {
    const level = Number.parseInt(levelStr, 10)
    const text = convertInlineFragment(inner, baseUrl).replace(/\s+/g, ' ').trim()
    return text ? stashBlock(`${'#'.repeat(level)} ${text}`) : ''
  })

  // 6. Horizontal rules
  work = work.replace(/<hr\b[^>]*\/?>/gi, () => stashBlock('---'))

  // 7. Paragraphs & figures
  work = work.replace(/<(?:p|figcaption)\b[^>]*>([\s\S]*?)<\/(?:p|figcaption)>/gi, (_m, inner: string) => {
    const text = convertInlineFragment(inner, baseUrl).trim()
    return text ? `\n\n${text}\n\n` : '\n\n'
  })

  // Remaining block boundaries -> newlines
  work = work.replace(/<\/?(?:div|section|article|main|figure|dl|dt|dd)\b[^>]*>/gi, '\n\n')

  let md = convertInlineFragment(work, baseUrl)
  md = md.replace(/\uE001BLK(\d+)\uE001/g, (_m, idx: string) => blockSlots[Number(idx)] ?? '')
  md = md
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return {
    title: title || 'Clipped Article',
    markdown: md
  }
}

const escapeYamlQuoted = (value: string): string =>
  value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()

export const formatClippedFrontmatter = (input: {
  title: string
  sourceUrl: string
  clippedAt: string
}): string => [
  '---',
  `title: "${escapeYamlQuoted(input.title)}"`,
  `source_url: "${escapeYamlQuoted(input.sourceUrl)}"`,
  `clipped_at: "${escapeYamlQuoted(input.clippedAt)}"`,
  '---'
].join('\n')

const mapSsrfError = (err: SsrfGuardError): WebClipperErrorCode => {
  switch (err.code) {
    case 'INVALID_URL':
      return 'INVALID_URL'
    case 'PROTOCOL_BLOCKED':
      return 'PROTOCOL_BLOCKED'
    case 'SSRF_BLOCKED':
    case 'DNS_FAILED':
    case 'REDIRECT_LIMIT':
      return 'SSRF_BLOCKED'
    case 'TIMEOUT':
      return 'TIMEOUT'
    case 'SIZE_EXCEEDED':
      return 'SIZE_EXCEEDED'
    case 'NETWORK_ERROR':
      return 'HTTP_ERROR'
  }
}

const isSupportedContentType = (contentType: string): 'html' | 'plain' | 'unsupported' => {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!mime || mime === 'text/html' || mime === 'application/xhtml+xml') return 'html'
  if (mime === 'text/plain' || mime === 'text/markdown') return 'plain'
  return 'unsupported'
}

/**
 * Fetches a public web page safely using shared SSRF guard, respects BL-057 offline
 * privacy mode unless explicitly confirmed for this clip, converts HTML to clean
 * Markdown, and optionally downloads inline images with graceful fallback.
 */
export const clipWebPageToMarkdown = async(
  request: WebClipperRequest,
  deps: WebClipperDeps = {}
): Promise<WebClipperResult> => {
  let parsedUrl: URL
  try {
    parsedUrl = new URL((request.url ?? '').trim())
  } catch {
    return {
      ok: false,
      url: request.url,
      code: 'INVALID_URL',
      message: 'Please enter a valid http:// or https:// URL.'
    }
  }

  const protocol = parsedUrl.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') {
    return {
      ok: false,
      url: request.url,
      code: 'PROTOCOL_BLOCKED',
      message: `Blocked unsafe protocol "${protocol}". Only public http:// and https:// URLs are allowed.`
    }
  }

  const host = parsedUrl.hostname || parsedUrl.host
  const blockRemote = (deps.getBlockRemoteImages ?? webClipperContext.getBlockRemoteImages)()
  if (blockRemote && request.userConfirmedOfflineBypass !== true) {
    return {
      ok: false,
      url: parsedUrl.toString(),
      host,
      code: 'OFFLINE_GUARD_REQUIRED',
      message: `Offline privacy mode (BL-057) is enabled. Confirm to clip ${host} once.`
    }
  }

  const fetchFn =
    deps.fetchUrl ??
    ((targetUrl: string) =>
      safeFetchWithSsrfGuard(targetUrl, {
        timeoutMs: WEB_CLIPPER_TIMEOUT_MS,
        maxBytes: WEB_CLIPPER_MAX_HTML_BYTES,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Inkiva-WebClipper/1.0)',
          Accept: 'text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8'
        },
        ...(deps.ssrfOptions ?? {})
      }))

  let response: SafeFetchResponse
  try {
    response = await fetchFn(parsedUrl.toString())
  } catch (err) {
    if (err instanceof SsrfGuardError) {
      return {
        ok: false,
        url: parsedUrl.toString(),
        host,
        code: mapSsrfError(err),
        message: err.message
      }
    }
    return {
      ok: false,
      url: parsedUrl.toString(),
      host,
      code: 'HTTP_ERROR',
      message: err instanceof Error ? err.message : String(err)
    }
  }

  if (response.status < 200 || response.status >= 300) {
    return {
      ok: false,
      url: parsedUrl.toString(),
      finalUrl: response.finalUrl,
      host,
      code: 'HTTP_ERROR',
      statusCode: response.status,
      message:
        response.status === 401 || response.status === 403 || response.status === 429
          ? `HTTP ${response.status}: site requires authentication or blocked automated requests. Copy and paste the article content directly.`
          : `Remote server returned HTTP ${response.status}.`
    }
  }

  const kind = isSupportedContentType(response.contentType)
  if (kind === 'unsupported') {
    return {
      ok: false,
      url: parsedUrl.toString(),
      finalUrl: response.finalUrl,
      host,
      code: 'UNSUPPORTED_CONTENT',
      message: `Unsupported content type: ${response.contentType || 'unknown'}`
    }
  }

  const rawText = response.buffer.toString('utf8')
  const finalUrl = response.finalUrl || parsedUrl.toString()
  let title = host
  let markdownBody: string

  if (kind === 'plain') {
    markdownBody = rawText.replace(/\r\n?/g, '\n').trim()
  } else {
    const extracted = convertHtmlArticleToMarkdown(rawText, finalUrl)
    title = extracted.title
    markdownBody = extracted.markdown
  }

  let localizedImageCount = 0
  const failedImages: string[] = []

  if (request.localizeImages && markdownBody) {
    const uniqueImageUrls = Array.from(
      new Set(
        Array.from(markdownBody.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi)).map((m) => m[1])
      )
    ).slice(0, WEB_CLIPPER_MAX_IMAGES)

    const resolvedOutputDir =
      request.outputDir ||
      (request.documentPath ? null : (deps.getFallbackAssetsDir ?? webClipperContext.getFallbackAssetsDir)())

    for (const imgUrl of uniqueImageUrls) {
      const localized = await localizeRemoteImage(
        {
          url: imgUrl,
          documentPath: request.documentPath ?? null,
          outputDir: resolvedOutputDir,
          preferRelative: Boolean(request.documentPath),
          userConfirmedOfflineBypass: true
        },
        {
          getBlockRemoteImages: () => false,
          getFallbackImageFolder: () => resolvedOutputDir ?? '',
          fetchUrl: deps.fetchUrl
            ? deps.fetchUrl
            : (targetUrl: string) => safeFetchWithSsrfGuard(targetUrl, deps.ssrfOptions ?? {})
        }
      )

      if (localized.ok && localized.markdownSrc) {
        localizedImageCount += 1
        markdownBody = replaceMarkdownImageTargets(markdownBody, imgUrl, localized.markdownSrc)
      } else {
        failedImages.push(imgUrl)
      }
    }
  }

  const parts: string[] = []
  if (request.includeFrontmatter) {
    parts.push(
      formatClippedFrontmatter({
        title,
        sourceUrl: finalUrl,
        clippedAt: (deps.now ? deps.now() : new Date()).toISOString()
      })
    )
  }
  if (markdownBody) {
    parts.push(markdownBody)
  }

  return {
    ok: true,
    url: parsedUrl.toString(),
    finalUrl,
    host,
    title,
    markdown: `${parts.join('\n\n')}\n`,
    localizedImageCount,
    failedImages
  }
}
