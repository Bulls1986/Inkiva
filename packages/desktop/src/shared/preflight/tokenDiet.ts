import { estimateTokensHeuristic } from '@inkiva/doc-core'
import type { TokenDietOptions, TokenDietResult } from '../types/preflight'
import {
  collectProtectedSpans,
  isOffsetProtected,
  type ProtectedSpan
} from './protectedMarkdownSpans'

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g
const MD_BASE64_IMAGE_RE = /!\[([^\]]*)\]\(\s*data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)\s*(?:\s+"[^"]*")?\)/gi
const HTML_BASE64_IMAGE_RE = /<img\b[^>]*\bsrc\s*=\s*(?:"\s*data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)\s*"|'\s*data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)\s*')[^>]*>/gi
const REDUNDANT_HTML_TAG_RE = /<\/?(?:span|div|font|p|section|article|header|footer|aside|details|summary|u|ins|sup|sub|small|center)\b[^>]*>|<(?:br|hr)\b[^>]*\/?>/gi
const IMG_ALT_ATTR_RE = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i

function estimateBase64Kb(base64Payload: string): number {
  const compact = base64Payload.replace(/\s+/g, '')
  const bytes = Math.max(0, Math.floor((compact.length * 3) / 4))
  return Math.max(1, Math.round(bytes / 1024))
}

function getCodeProtectedSpans(text: string): ProtectedSpan[] {
  return collectProtectedSpans(text, {
    includeFrontmatter: true,
    includeCodeFences: true,
    includeInlineCode: true,
    includeUrls: false
  })
}

function replaceOutsideCode(
  text: string,
  pattern: RegExp,
  replacer: (match: RegExpExecArray) => { text: string; counted: boolean }
): { output: string; count: number } {
  const protectedSpans = getCodeProtectedSpans(text)
  pattern.lastIndex = 0
  let out = ''
  let lastIndex = 0
  let count = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(text)) !== null) {
    const raw = match[0] ?? ''
    if (!raw) continue
    const from = match.index
    const to = from + raw.length
    if (isOffsetProtected(from, to, protectedSpans)) {
      continue
    }
    const replaced = replacer(match)
    out += text.slice(lastIndex, from) + replaced.text
    lastIndex = to
    if (replaced.counted) count += 1
  }

  out += text.slice(lastIndex)
  return { output: out, count }
}

/**
 * Deterministic Token-Diet cleaner (BL-111):
 * Strips HTML comments, redundant HTML wrapper/style tags, and inline Base64 image blobs
 * outside code blocks, while computing BL-037 token savings.
 */
export function optimizeMarkdownTokenDiet(
  markdown: string,
  options: TokenDietOptions = {}
): TokenDietResult {
  const {
    stripBase64Images = true,
    stripHtmlComments = true,
    stripRedundantHtml = true,
    collapseBlankLines = true
  } = options

  const original = markdown ?? ''
  let current = original
  let strippedCommentCount = 0
  let strippedBase64Count = 0
  let strippedHtmlTagCount = 0

  if (stripHtmlComments) {
    const commentPass = replaceOutsideCode(current, HTML_COMMENT_RE, () => ({
      text: '',
      counted: true
    }))
    current = commentPass.output
    strippedCommentCount = commentPass.count
  }

  if (stripBase64Images) {
    const mdImgPass = replaceOutsideCode(current, MD_BASE64_IMAGE_RE, (m) => {
      const alt = (m[1] ?? '').trim()
      const mime = (m[2] ?? 'image/png').toLowerCase()
      const kb = estimateBase64Kb(m[3] ?? '')
      const label = alt ? `${alt} (${mime}, ~${kb} KB)` : `${mime}, ~${kb} KB`
      return { text: `<!-- image omitted: ${label} -->`, counted: true }
    })
    current = mdImgPass.output
    strippedBase64Count += mdImgPass.count

    const htmlImgPass = replaceOutsideCode(current, HTML_BASE64_IMAGE_RE, (m) => {
      const rawTag = m[0] ?? ''
      const mime = (m[1] ?? 'image/png').toLowerCase()
      const b64 = m[2] ?? m[3] ?? ''
      const kb = estimateBase64Kb(b64)
      const altMatch = IMG_ALT_ATTR_RE.exec(rawTag)
      const alt = (altMatch?.[1] ?? altMatch?.[2] ?? '').trim()
      const label = alt ? `${alt} (${mime}, ~${kb} KB)` : `${mime}, ~${kb} KB`
      return { text: `<!-- image omitted: ${label} -->`, counted: true }
    })
    current = htmlImgPass.output
    strippedBase64Count += htmlImgPass.count
  }

  if (stripRedundantHtml) {
    const htmlPass = replaceOutsideCode(current, REDUNDANT_HTML_TAG_RE, (m) => {
      const tag = (m[0] ?? '').toLowerCase()
      const text = tag.startsWith('<br') ? '\n' : ''
      return { text, counted: true }
    })
    current = htmlPass.output
    strippedHtmlTagCount = htmlPass.count
  }

  if (collapseBlankLines) {
    const eol = original.includes('\r\n') ? '\r\n' : '\n'
    current = current
      .replace(/\r\n?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\n+$/, '\n')
    if (eol === '\r\n') {
      current = current.replace(/\n/g, '\r\n')
    }
  }

  const beforeTokens = estimateTokensHeuristic(original).tokens
  const afterTokens = estimateTokensHeuristic(current).tokens
  const savedTokens = Math.max(0, beforeTokens - afterTokens)
  const savedPercent =
    beforeTokens > 0 ? Math.min(100, Math.round((savedTokens / beforeTokens) * 1000) / 10) : 0

  return {
    originalMarkdown: original,
    optimizedMarkdown: current,
    beforeTokens,
    afterTokens,
    savedTokens,
    savedPercent,
    strippedBase64Count,
    strippedCommentCount,
    strippedHtmlTagCount
  }
}
