export interface SrcsetCandidate {
  url: string
  descriptor: string
}

const DIAGRAM_CLASS_REG = /\b(?:mermaid|vega-lite|plantuml|flowchart|sequence)\b/i
const DIV_TAG_RE = /<\/?div\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi
const IMG_SOURCE_TOKEN_RE = /(?:<\/?div|<img|<source)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi
const IMG_OR_SOURCE_TAG_RE = /<(?:img|source)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi

/**
 * Strip rendered diagram subtrees (`.mermaid`, `.vega-lite`, `.plantuml`,
 * `.flowchart`, `.sequence`) before scanning for author image references so
 * diagram internals are never mistaken for author images (S-01).
 */
export const stripDiagramSubtrees = (html: string): string => {
  if (!html) return html
  DIV_TAG_RE.lastIndex = 0
  let out = ''
  let cursor = 0
  let skipDepth = 0
  let match: RegExpExecArray | null

  while ((match = DIV_TAG_RE.exec(html)) !== null) {
    const tag = match[0]
    const isClose = tag.startsWith('</')
    if (skipDepth > 0) {
      if (isClose) {
        skipDepth -= 1
        if (skipDepth === 0) {
          cursor = DIV_TAG_RE.lastIndex
        }
      } else {
        skipDepth += 1
      }
      continue
    }
    if (!isClose) {
      const classMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
      const classes = classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : ''
      if (DIAGRAM_CLASS_REG.test(classes)) {
        out += html.slice(cursor, match.index)
        skipDepth = 1
        cursor = DIV_TAG_RE.lastIndex
      }
    }
  }
  if (skipDepth === 0) {
    out += html.slice(cursor)
  }
  return out
}

/**
 * HTML-spec-compliant `srcset` parser that preserves internal commas inside
 * `data:` URIs (for example `data:image/png;base64,AAA,BBB 1x, ./hi.png 2x`).
 */
export const parseSrcsetCandidates = (srcset: string): SrcsetCandidate[] => {
  const candidates: SrcsetCandidate[] = []
  const len = srcset.length
  let i = 0

  const isWs = (ch: string): boolean =>
    ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'

  while (i < len) {
    while (i < len && (isWs(srcset[i]) || srcset[i] === ',')) i += 1
    if (i >= len) break

    const urlStart = i
    while (i < len && !isWs(srcset[i])) i += 1
    let url = srcset.slice(urlStart, i)

    if (url.endsWith(',')) {
      while (url.endsWith(',')) url = url.slice(0, -1)
      if (url) candidates.push({ url, descriptor: '' })
      continue
    }

    while (i < len && isWs(srcset[i])) i += 1

    const descStart = i
    let inParens = 0
    while (i < len) {
      const ch = srcset[i]
      if (ch === '(') {
        inParens += 1
      } else if (ch === ')' && inParens > 0) {
        inParens -= 1
      } else if (ch === ',' && inParens === 0) {
        break
      }
      i += 1
    }
    const descriptor = srcset.slice(descStart, i).trim()
    if (i < len && srcset[i] === ',') i += 1
    if (url) candidates.push({ url, descriptor })
  }

  return candidates
}

export const formatSrcsetCandidates = (candidates: SrcsetCandidate[]): string =>
  candidates
    .map((c) => (c.descriptor ? `${c.url} ${c.descriptor}` : c.url))
    .join(', ')

/**
 * Percent-encode each path segment for a `file://` URL while preserving `/` and
 * `\` separators and Windows drive prefixes (e.g. `C:`), avoiding double-encoding.
 */
export const encodeFilePathSegments = (filePath: string): string =>
  filePath
    .split(/([\\/])/)
    .map((part, idx) => {
      if (!part || part === '/' || part === '\\') return part
      if (idx <= 2 && /^[a-zA-Z]:$/.test(part)) return part
      try {
        return encodeURIComponent(decodeURIComponent(part))
      } catch {
        return encodeURIComponent(part)
      }
    })
    .join('')

export const fileUrlToLocalPath = (rawUrl: string): string | null => {
  if (!rawUrl || !rawUrl.toLowerCase().startsWith('file://')) return null
  let withoutQuery = rawUrl.split('#')[0] ?? rawUrl
  const qIdx = withoutQuery.indexOf('?')
  if (qIdx !== -1) withoutQuery = withoutQuery.slice(0, qIdx)
  let pathPart = withoutQuery.slice('file://'.length)
  if (/^localhost(?::[0-9]+)?\//i.test(pathPart)) {
    pathPart = pathPart.slice(pathPart.indexOf('/'))
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(pathPart)
  } catch {
    decoded = pathPart
  }
  if (/^\/[a-zA-Z]:[\\/]/.test(decoded)) decoded = decoded.slice(1)
  return decoded || null
}

const rewriteElementAttr = (
  tag: string,
  attrName: 'src' | 'srcset',
  transform: (value: string) => string
): string => {
  const attrRe = new RegExp(`(\\s${attrName}\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`, 'i')
  return tag.replace(attrRe, (full, prefix: string, dq?: string, sq?: string) => {
    const quote = dq !== undefined ? '"' : '\''
    const raw = dq ?? sq ?? ''
    const next = transform(raw)
    if (next === raw) return full
    return `${prefix}${quote}${next}${quote}`
  })
}

/**
 * Rewrite `<img src>`, `<img srcset>`, and `<source srcset>` relative/local
 * paths via `resolveSrc` while leaving diagram subtrees untouched (S-01).
 */
export const rewriteAuthorImageSources = (
  html: string,
  resolveSrc: (src: string) => string
): string => {
  if (!html) return html
  IMG_SOURCE_TOKEN_RE.lastIndex = 0
  let out = ''
  let cursor = 0
  let diagramDepth = 0
  let match: RegExpExecArray | null

  while ((match = IMG_SOURCE_TOKEN_RE.exec(html)) !== null) {
    const token = match[0]
    const lower = token.toLowerCase()

    if (lower.startsWith('</div')) {
      if (diagramDepth > 0) diagramDepth -= 1
      continue
    }
    if (lower.startsWith('<div')) {
      if (diagramDepth > 0) {
        diagramDepth += 1
      } else {
        const classMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(token)
        const classes = classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : ''
        if (DIAGRAM_CLASS_REG.test(classes)) diagramDepth = 1
      }
      continue
    }

    if (diagramDepth > 0) continue

    let updated = token
    if (lower.startsWith('<img')) {
      updated = rewriteElementAttr(updated, 'src', resolveSrc)
      updated = rewriteElementAttr(updated, 'srcset', (raw) =>
        formatSrcsetCandidates(
          parseSrcsetCandidates(raw).map((c) => ({ ...c, url: resolveSrc(c.url) }))
        )
      )
    } else if (lower.startsWith('<source')) {
      updated = rewriteElementAttr(updated, 'srcset', (raw) =>
        formatSrcsetCandidates(
          parseSrcsetCandidates(raw).map((c) => ({ ...c, url: resolveSrc(c.url) }))
        )
      )
    }

    if (updated !== token) {
      out += html.slice(cursor, match.index) + updated
      cursor = IMG_SOURCE_TOKEN_RE.lastIndex
    }
  }
  out += html.slice(cursor)
  return out
}

/**
 * Collect all author image URLs (`<img src>`, `<img srcset>`, `<source srcset>`)
 * outside rendered diagram subtrees.
 */
export const extractAuthorImageUrls = (html: string): string[] => {
  const clean = stripDiagramSubtrees(html)
  const urls: string[] = []
  IMG_OR_SOURCE_TAG_RE.lastIndex = 0
  let tagMatch: RegExpExecArray | null

  while ((tagMatch = IMG_OR_SOURCE_TAG_RE.exec(clean)) !== null) {
    const tag = tagMatch[0]
    const isImg = tag.toLowerCase().startsWith('<img')
    if (isImg) {
      const srcMatch = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
      if (srcMatch) {
        const src = srcMatch[1] ?? srcMatch[2] ?? ''
        if (src) urls.push(src)
      }
    }
    const srcsetMatch = /\ssrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    if (srcsetMatch) {
      const rawSet = srcsetMatch[1] ?? srcsetMatch[2] ?? ''
      for (const candidate of parseSrcsetCandidates(rawSet)) {
        if (candidate.url) urls.push(candidate.url)
      }
    }
  }
  return urls
}
