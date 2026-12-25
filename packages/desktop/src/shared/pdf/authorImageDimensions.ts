import { fromLocalMediaUrl } from '../media/localMediaUrl'
import type {
  PdfDimensionRecordReference,
  PdfResolvedImageDimension
} from '@shared/types/pdfPreview'

export interface ExtractedAuthorImageRef extends PdfDimensionRecordReference {
  index: number
  alt: string
}

const canonicalizeFileUrl = (normalized: string): string => {
  if (/^file:\/\/localhost\//i.test(normalized)) {
    normalized = `file:///${normalized.slice('file://localhost/'.length)}`
  }
  const winMatch = /^file:\/\/\/?([a-zA-Z]:\/.*)$/i.exec(normalized)
  if (winMatch) {
    return `file://${winMatch[1][0].toLowerCase()}${winMatch[1].slice(1)}`
  }
  // Normalize UNC forms (`file:////Server/Share/a.png` or `file://Server/Share/a.png`)
  // while leaving POSIX 3-slash local paths (`file:///Users/a.png`) intact.
  const uncFourSlashMatch = /^file:\/\/\/{2,}([^/]+)(\/.*)?$/i.exec(normalized)
  if (uncFourSlashMatch) {
    return `file://${uncFourSlashMatch[1].toLowerCase()}${uncFourSlashMatch[2] ?? ''}`
  }
  const uncTwoSlashMatch = /^file:\/\/([^/]+)(\/.*)?$/i.exec(normalized)
  if (uncTwoSlashMatch && uncTwoSlashMatch[1].toLowerCase() !== 'localhost') {
    return `file://${uncTwoSlashMatch[1].toLowerCase()}${uncTwoSlashMatch[2] ?? ''}`
  }
  return normalized
}

/**
 * Canonicalize `file://` and `inkiva-media://local?path=...` URLs across
 * Inkivaya/Muya, Chromium percent-encoding, UNC shares (`file:////Server/Share`),
 * and Node/Desktop (`file://E:\dir\img.png` or `file:///E:/dir/img.png`) so
 * HMAC-SHA256 `sourceIdentity` digests always match across editor and PDF stages.
 */
export const normalizeSourceIdentityUrl = (url: string): string => {
  const trimmed = url.trim()
  if (!trimmed) return trimmed
  if (/^inkiva-media:\/\//i.test(trimmed)) {
    const localPath = fromLocalMediaUrl(trimmed)
    if (!localPath) return trimmed
    // fromLocalMediaUrl already strips ?mucache/#fragment and decodes `path` strictly once,
    // so skip query/fragment splitting and decodeURIComponent to preserve literal `#`, `?`, `%`.
    return canonicalizeFileUrl(`file://${localPath.replace(/\\/g, '/')}`)
  }
  if (!/^file:/i.test(trimmed)) return trimmed
  let normalized = trimmed.replace(/\\/g, '/').split('#')[0].split('?')[0]
  try {
    normalized = decodeURIComponent(normalized)
  } catch {
    // Keep undecoded percent sequences on malformed input.
  }
  return canonicalizeFileUrl(normalized.replace(/\\/g, '/'))
}

export interface DecodedImageEvidenceLike {
  rawSrc: string
  sourceUrl: string
  alt?: string
  width?: string
  height?: string
}

const normOptStr = (value: string | number | null | undefined): string =>
  value === undefined || value === null ? '' : String(value).trim()

/**
 * Match a single editor `onImageDecoded` event to extracted Markdown image
 * references ONLY when it identifies a unique occurrence cleanly (no ambiguity).
 * When both sides carry non-empty `sourceIdentity`, they must match directly
 * (never fall back to `rawSrc` across different directories or tabs).
 */
export const matchDecodedEvidenceToRef = (
  evidence: DecodedImageEvidenceLike,
  refs: ExtractedAuthorImageRef[]
): ExtractedAuthorImageRef | null => {
  const normUrl = normalizeSourceIdentityUrl(evidence.sourceUrl)
  const rawSrc = evidence.rawSrc.trim()
  const srcCandidates = refs.filter((ref) => {
    const refUrl = normalizeSourceIdentityUrl(ref.sourceIdentity)
    if (normUrl && refUrl) {
      return refUrl === normUrl
    }
    return ref.rawSrc.trim() === rawSrc
  })
  if (srcCandidates.length === 1) return srcCandidates[0]
  if (srcCandidates.length === 0) return null

  const evAlt = normOptStr(evidence.alt)
  const evW = normOptStr(evidence.width)
  const evH = normOptStr(evidence.height)
  const narrow = srcCandidates.filter(
    (ref) =>
      ref.alt.trim() === evAlt &&
      normOptStr(ref.declaredWidth) === evW &&
      normOptStr(ref.declaredHeight) === evH
  )
  return narrow.length === 1 ? narrow[0] : null
}

const hashString = (value: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16)
}

export const computeSnapshotHash = (markdown: string): string => hashString(markdown)

export const computePdfLayoutSignature = (options: Record<string, unknown>): string => {
  const layoutFields = {
    pageSize: options.pageSize ?? 'A4',
    pageSizeWidth: options.pageSizeWidth ?? null,
    pageSizeHeight: options.pageSizeHeight ?? null,
    isLandscape: Boolean(options.isLandscape),
    pageMarginTop: options.pageMarginTop ?? null,
    pageMarginRight: options.pageMarginRight ?? null,
    pageMarginBottom: options.pageMarginBottom ?? null,
    pageMarginLeft: options.pageMarginLeft ?? null,
    fontSettingsOverwrite: Boolean(options.fontSettingsOverwrite),
    fontFamily: options.fontFamily ?? null,
    fontSize: options.fontSize ?? null,
    lineHeight: options.lineHeight ?? null,
    theme: options.theme ?? null,
    header: options.header ?? null,
    footer: options.footer ?? null,
    headerFooterFontSize: options.headerFooterFontSize ?? null,
    pageNumbers: Boolean(options.pageNumbers),
    pageNumberPattern: options.pageNumberPattern ?? null
  }
  return hashString(JSON.stringify(layoutFields))
}

export const extractFirstSrcsetUrl = (srcset: string | null | undefined): string => {
  const trimmed = (srcset ?? '').trim()
  if (!trimmed) return ''
  if (/^data:/i.test(trimmed)) return trimmed.split(/\s+/)[0] || ''
  const firstCandidate = trimmed.split(',')[0].trim()
  return firstCandidate.split(/\s+/)[0] || ''
}

export const isResolvedDimensionCompatible = (
  ref: Pick<ExtractedAuthorImageRef, 'rawSrc' | 'sourceIdentity'>,
  candidateSourceUrl?: string | null,
  candidateRawSrc?: string | null
): boolean => {
  const candUrl = normalizeSourceIdentityUrl(candidateSourceUrl ?? '')
  const refUrl = normalizeSourceIdentityUrl(ref.sourceIdentity)
  if (candUrl && refUrl) {
    return candUrl === refUrl
  }
  const candRaw = (candidateRawSrc ?? '').trim()
  if (candRaw) {
    return candRaw === ref.rawSrc.trim()
  }
  return true
}

const parsePosDim = (val: string | number | null | undefined): number => {
  if (val === undefined || val === null) return 0
  const n = Number.parseFloat(String(val))
  return Number.isFinite(n) && n > 0 ? n : 0
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const REF_DEF_RE = /^ {0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?(?:\s+["'(].*["')])?\s*$/

interface BlockSlice {
  kind: string
  text: string
}

const classifyBlock = (rawLine: string): string => {
  const trimmed = rawLine.trimStart()
  if (/^#{1,6}\s/.test(trimmed)) return 'heading'
  if (trimmed.startsWith('>')) return 'blockquote'
  if (trimmed.startsWith('|')) return 'table'
  if (/^(?:[-*+]|\d+[.)])\s/.test(trimmed)) return 'list-item'
  return 'paragraph'
}

const extractBlockSlices = (markdown: string): BlockSlice[] => {
  const lines = markdown.split(/\r?\n/)
  const blocks: BlockSlice[] = []
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let inComment = false
  let currentLines: string[] = []

  const flush = () => {
    if (currentLines.length === 0) return
    const joined = currentLines.join('\n').trim()
    currentLines = []
    if (!joined) return
    if (REF_DEF_RE.test(joined)) return
    blocks.push({ kind: classifyBlock(joined), text: joined })
  }

  for (const line of lines) {
    if (inComment) {
      if (line.includes('-->')) inComment = false
      continue
    }
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        flush()
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
        continue
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false
        continue
      }
    }
    if (inFence) continue

    const trimmed = line.trim()
    if (trimmed.startsWith('<!--') && !trimmed.includes('-->')) {
      flush()
      inComment = true
      continue
    }
    if (!trimmed) {
      flush()
      continue
    }
    if (REF_DEF_RE.test(line)) {
      flush()
      continue
    }
    currentLines.push(line)
  }
  flush()
  return blocks
}

const stripInlineCode = (text: string): string =>
  text.replace(/`+[^`]*`+/g, (m) => ' '.repeat(m.length))

const cleanContextText = (raw: string): string =>
  raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 128)

const parseHtmlAttr = (tag: string, attr: string): string | undefined => {
  const re = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const m = re.exec(tag)
  if (!m) return undefined
  return (m[1] ?? m[2] ?? m[3] ?? '').trim()
}

const stripLeadingFrontMatter = (markdown: string): string => {
  const cleaned = markdown.replace(/^\uFEFF/, '')
  const lines = cleaned.split(/\r?\n/)
  const first = lines[0]?.trim()
  if (first !== '---' && first !== '+++') return cleaned
  const isCloser = (line: string) => {
    const t = line.trim()
    return first === '---' ? (t === '---' || t === '...') : t === '+++'
  }
  for (let i = 1; i < lines.length; i += 1) {
    if (isCloser(lines[i])) {
      return lines.slice(i + 1).join('\n')
    }
  }
  return cleaned
}

const stripFencesAndComments = (markdown: string): string => {
  const withoutFm = stripLeadingFrontMatter(markdown)
  const lines = withoutFm.split(/\r?\n/)
  const unfencedLines: string[] = []
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0

  for (const line of lines) {
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
        unfencedLines.push('')
        continue
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false
        unfencedLines.push('')
        continue
      }
    }
    unfencedLines.push(inFence ? '' : line)
  }

  return unfencedLines
    .join('\n')
    .replace(/(`+[^`]*`+)|<!--[\s\S]*?-->/g, (match, code: string | undefined) =>
      code ? match : (match.includes('\n') ? '\n' : ' ')
    )
}

/**
 * Extract author image references from Markdown in exact document render order
 * with syntax kind, reference definitions, declarations, block container kind,
 * and neighbor context for P6/P7 matching (C-03, M01).
 */
export const extractAuthorImageReferencesFromMarkdown = (
  markdown: string,
  resolveSrc: (raw: string) => string = (raw) => raw
): ExtractedAuthorImageRef[] => {
  const sanitizedMarkdown = stripFencesAndComments(markdown)
  const refDefs = new Map<string, string>()
  for (const line of sanitizedMarkdown.split(/\r?\n/)) {
    const m = REF_DEF_RE.exec(line)
    if (m) {
      refDefs.set(m[1].trim().toLowerCase(), m[2].trim())
    }
  }

  const blocks = extractBlockSlices(sanitizedMarkdown)
  const out: ExtractedAuthorImageRef[] = []

  const tokenRe =
    /!\[([^\]]*)\]\(\s*(?:<([^<>\r\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|!\[([^\]]*)\]\[([^\]]*)\]|<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi

  for (let bIdx = 0; bIdx < blocks.length; bIdx += 1) {
    const block = blocks[bIdx]
    const prevBlockText = bIdx > 0 ? cleanContextText(blocks[bIdx - 1].text) : ''
    const nextBlockText = bIdx + 1 < blocks.length ? cleanContextText(blocks[bIdx + 1].text) : ''
    const cleanedLine = stripInlineCode(block.text)
    tokenRe.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = tokenRe.exec(cleanedLine)) !== null) {
      const idx = out.length
      const occurrenceKey = `occ-${idx}`
      const rawBefore = cleanContextText(cleanedLine.slice(0, match.index))
      const rawAfter = cleanContextText(cleanedLine.slice(tokenRe.lastIndex))
      const prevContext = [prevBlockText, rawBefore].filter(Boolean).join(' ').slice(0, 128)
      const nextContext = [rawAfter, nextBlockText].filter(Boolean).join(' ').slice(0, 128)

      if (match[2] !== undefined || match[3] !== undefined) {
        const alt = (match[1] ?? '').trim()
        const rawSrc = (match[2] ?? match[3] ?? '').trim()
        out.push({
          index: idx,
          occurrenceKey,
          syntaxKind: 'markdown',
          rawSrc,
          sourceIdentity: resolveSrc(rawSrc),
          blockContainerKind: block.kind,
          prevContext,
          nextContext,
          alt
        })
      } else if (match[4] !== undefined) {
        const alt = match[4].trim()
        const refLabel = (match[5] || alt).trim()
        const defUrl = refDefs.get(refLabel.toLowerCase()) ?? ''
        // Undefined reference images render as plain literal text, not <img>.
        if (!defUrl) continue
        out.push({
          index: idx,
          occurrenceKey,
          syntaxKind: 'reference',
          rawSrc: defUrl,
          sourceIdentity: resolveSrc(defUrl),
          refLabel,
          blockContainerKind: block.kind,
          prevContext,
          nextContext,
          alt
        })
      } else {
        const tag = match[0]
        const rawSrcAttr = parseHtmlAttr(tag, 'src') ?? ''
        const rawSrcsetAttr = parseHtmlAttr(tag, 'srcset') ?? ''
        const rawSrc = rawSrcAttr || extractFirstSrcsetUrl(rawSrcsetAttr)
        if (!rawSrc) continue
        const alt = parseHtmlAttr(tag, 'alt') ?? ''
        const declaredWidth = parseHtmlAttr(tag, 'width') ?? null
        const declaredHeight = parseHtmlAttr(tag, 'height') ?? null
        out.push({
          index: idx,
          occurrenceKey,
          syntaxKind: 'html',
          rawSrc,
          sourceIdentity: resolveSrc(rawSrc),
          declaredWidth,
          declaredHeight,
          blockContainerKind: block.kind,
          prevContext,
          nextContext,
          alt
        })
      }
    }
  }

  return out
}

/**
 * Resolve known dimension hints keyed by image index (`"0"`, `"1"`, ...) for
 * missing-image placeholder framing according to P6/P7 priority:
 * 1. Explicit bilateral declaration stays handled directly by print shell;
 * 2. Matching same-layout PDF box record reuses `lastBoxWidth`/`lastBoxHeight`;
 * 3. Reliable editor evidence or layout-changed PDF record passes `naturalWidth`/`naturalHeight`
 *    for recalculation against single-side declaration or current page bounds.
 */
export const buildKnownDimensionsMap = (
  refs: ExtractedAuthorImageRef[],
  resolved: Array<PdfResolvedImageDimension | null | undefined>,
  currentLayoutSignature: string
): Record<string, { width: number, height: number }> => {
  const out: Record<string, { width: number, height: number }> = {}
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i]
    const declW = parsePosDim(ref.declaredWidth)
    const declH = parsePosDim(ref.declaredHeight)
    if (declW > 0 && declH > 0) continue

    const rec = resolved[i]
    if (!rec || !(rec.naturalWidth > 0 && rec.naturalHeight > 0)) continue
    if (!isResolvedDimensionCompatible(ref, rec.sourceIdentity, rec.rawSrc)) continue

    const hasSingleDecl = declW > 0 || declH > 0
    if (
      !hasSingleDecl &&
      rec.origin === 'pdf' &&
      rec.layoutSignature === currentLayoutSignature &&
      rec.lastBoxWidth &&
      rec.lastBoxWidth > 0 &&
      rec.lastBoxHeight &&
      rec.lastBoxHeight > 0
    ) {
      out[String(ref.index)] = { width: rec.lastBoxWidth, height: rec.lastBoxHeight }
    } else {
      out[String(ref.index)] = { width: rec.naturalWidth, height: rec.naturalHeight }
    }
  }
  return out
}

export interface AuthorImageLocation {
  index: number
  line: number
  ch: number
  length: number
  rawSrc: string
  alt: string
}

/**
 * Locate every author image reference in original 0-based `{ line, ch }` markdown
 * coordinates (same inclusion/order semantics as `extractAuthorImageReferencesFromMarkdown`),
 * skipping frontmatter, fenced code blocks, HTML comments, and inline code spans.
 */
export const findAuthorImageLocationsInMarkdown = (markdown: string): AuthorImageLocation[] => {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/)
  let bodyStartLine = 0
  const firstLine = lines[0]?.trim()
  if (firstLine === '---' || firstLine === '+++') {
    for (let i = 1; i < lines.length; i += 1) {
      const trimmed = lines[i].trim()
      if (firstLine === '---' ? (trimmed === '---' || trimmed === '...') : trimmed === '+++') {
        bodyStartLine = i + 1
        break
      }
    }
  }

  // First collect reference-link definitions outside fences/comments so undefined ![alt][ref] stays excluded.
  const refDefs = new Map<string, string>()
  {
    let inFence = false
    let fenceChar = ''
    let fenceLen = 0
    let inComment = false
    for (let i = bodyStartLine; i < lines.length; i += 1) {
      const line = lines[i]
      if (inComment) {
        if (line.includes('-->')) inComment = false
        continue
      }
      const fm = FENCE_RE.exec(line)
      if (fm) {
        const marker = fm[1]
        if (!inFence) {
          inFence = true
          fenceChar = marker[0]
          fenceLen = marker.length
          continue
        } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
          inFence = false
          continue
        }
      }
      if (inFence) continue
      const trimmed = line.trim()
      if (trimmed.startsWith('<!--')) {
        if (!trimmed.includes('-->')) inComment = true
        continue
      }
      const refMatch = REF_DEF_RE.exec(line)
      if (refMatch) {
        refDefs.set(refMatch[1].trim().toLowerCase(), refMatch[2].trim())
      }
    }
  }

  const out: AuthorImageLocation[] = []
  const tokenRe =
    /!\[([^\]]*)\]\(\s*(?:<([^<>\r\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|!\[([^\]]*)\]\[([^\]]*)\]|<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi

  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let inComment = false

  for (let lineIdx = bodyStartLine; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx]
    if (inComment) {
      const closeAt = rawLine.indexOf('-->')
      if (closeAt === -1) continue
      inComment = false
      // Mask characters up through -->
      const masked = ' '.repeat(closeAt + 3) + rawLine.slice(closeAt + 3)
      lines[lineIdx] = masked
    }

    const line = lines[lineIdx]
    const fm = FENCE_RE.exec(line)
    if (fm) {
      const marker = fm[1]
      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
        continue
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false
        continue
      }
    }
    if (inFence || REF_DEF_RE.test(line)) continue

    // Mask inline code spans and same-line HTML comments preserving column offsets.
    let maskedLine = stripInlineCode(line).replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
    const openComment = maskedLine.indexOf('<!--')
    if (openComment !== -1) {
      maskedLine = maskedLine.slice(0, openComment)
      inComment = true
    }

    tokenRe.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = tokenRe.exec(maskedLine)) !== null) {
      if (match[2] !== undefined || match[3] !== undefined) {
        out.push({
          index: out.length,
          line: lineIdx,
          ch: match.index,
          length: match[0].length,
          rawSrc: (match[2] ?? match[3] ?? '').trim(),
          alt: (match[1] ?? '').trim()
        })
      } else if (match[4] !== undefined) {
        const alt = match[4].trim()
        const refLabel = (match[5] || alt).trim()
        const defUrl = refDefs.get(refLabel.toLowerCase()) ?? ''
        if (!defUrl) continue
        out.push({
          index: out.length,
          line: lineIdx,
          ch: match.index,
          length: match[0].length,
          rawSrc: defUrl,
          alt
        })
      } else {
        const tag = match[0]
        const rawSrcAttr = parseHtmlAttr(tag, 'src') ?? ''
        const rawSrcsetAttr = parseHtmlAttr(tag, 'srcset') ?? ''
        const rawSrc = rawSrcAttr || extractFirstSrcsetUrl(rawSrcsetAttr)
        if (!rawSrc) continue
        out.push({
          index: out.length,
          line: lineIdx,
          ch: match.index,
          length: tag.length,
          rawSrc,
          alt: parseHtmlAttr(tag, 'alt') ?? ''
        })
      }
    }
  }

  return out
}

export const pickAuthorImageLocation = (
  markdown: string,
  target: { index: number; alt?: string; displayName?: string }
): AuthorImageLocation | null => {
  const locations = findAuthorImageLocationsInMarkdown(markdown)
  if (locations.length === 0) return null
  const normalizedDisplay = (target.displayName ?? '').trim().toLowerCase()
  return (
    locations[target.index] ??
    locations.find(
      (loc) => normalizedDisplay && loc.rawSrc.toLowerCase().includes(normalizedDisplay)
    ) ??
    locations.find((loc) => target.alt && loc.alt === target.alt) ??
    locations[0] ??
    null
  )
}
