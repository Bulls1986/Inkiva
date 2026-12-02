import type {
  PdfDimensionRecordReference,
  PdfResolvedImageDimension
} from '@shared/types/pdfPreview'

export interface ExtractedAuthorImageRef extends PdfDimensionRecordReference {
  index: number
  alt: string
}

/**
 * Canonicalize `file://` URLs across Muya (`file://E:/dir/img.png`) and
 * Node/Desktop (`file://E:\dir\img.png` or `file:///E:/dir/img.png`) so
 * HMAC-SHA256 `sourceIdentity` digests always match across editor and PDF stages.
 */
export const normalizeSourceIdentityUrl = (url: string): string => {
  const trimmed = url.trim()
  if (!trimmed || !/^file:/i.test(trimmed)) return trimmed
  let normalized = trimmed.replace(/\\/g, '/')
  if (/^file:\/\/localhost\//i.test(normalized)) {
    normalized = `file:///${normalized.slice('file://localhost/'.length)}`
  }
  const winMatch = /^file:\/\/\/?([a-zA-Z]:\/.*)$/i.exec(normalized)
  if (winMatch) {
    return `file://${winMatch[1][0].toLowerCase()}${winMatch[1].slice(1)}`
  }
  return normalized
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
 */
export const matchDecodedEvidenceToRef = (
  evidence: DecodedImageEvidenceLike,
  refs: ExtractedAuthorImageRef[]
): ExtractedAuthorImageRef | null => {
  const normUrl = normalizeSourceIdentityUrl(evidence.sourceUrl)
  const rawSrc = evidence.rawSrc.trim()
  const srcCandidates = refs.filter(
    (ref) =>
      (normUrl && normalizeSourceIdentityUrl(ref.sourceIdentity) === normUrl) ||
      ref.rawSrc.trim() === rawSrc
  )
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
    header: options.header ?? null,
    footer: options.footer ?? null,
    headerFooterFontSize: options.headerFooterFontSize ?? null
  }
  return hashString(JSON.stringify(layoutFields))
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

/**
 * Extract author image references from Markdown in exact document render order
 * with syntax kind, reference definitions, declarations, block container kind,
 * and neighbor context for P6/P7 matching (C-03, M01).
 */
export const extractAuthorImageReferencesFromMarkdown = (
  markdown: string,
  resolveSrc: (raw: string) => string = (raw) => raw
): ExtractedAuthorImageRef[] => {
  const refDefs = new Map<string, string>()
  for (const line of markdown.split(/\r?\n/)) {
    const m = REF_DEF_RE.exec(line)
    if (m) {
      refDefs.set(m[1].trim().toLowerCase(), m[2].trim())
    }
  }

  const blocks = extractBlockSlices(markdown)
  const out: ExtractedAuthorImageRef[] = []

  const tokenRe =
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)|!\[([^\]]*)\]\[([^\]]*)\]|<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi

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

      if (match[2] !== undefined) {
        const alt = (match[1] ?? '').trim()
        const rawSrc = match[2].replace(/^<|>$/g, '').trim()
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
      } else if (match[3] !== undefined) {
        const alt = match[3].trim()
        const refLabel = (match[4] || alt).trim()
        const defUrl = refDefs.get(refLabel.toLowerCase()) ?? ''
        out.push({
          index: idx,
          occurrenceKey,
          syntaxKind: 'reference',
          rawSrc: defUrl || refLabel,
          sourceIdentity: defUrl ? resolveSrc(defUrl) : '',
          refLabel,
          blockContainerKind: block.kind,
          prevContext,
          nextContext,
          alt
        })
      } else {
        const tag = match[0]
        const rawSrc = parseHtmlAttr(tag, 'src') ?? ''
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
