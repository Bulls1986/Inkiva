export interface PdfHeaderFooterPartLike {
  type?: number
  left?: string
  center?: string
  right?: string
}

export interface PdfHeaderFooterContext {
  title: string
  filename: string
  date: string
}

const FRONTMATTER_OPEN_RE = /^(?:---|\+\+\+)\s*$/
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const ATX_H1_RE = /^ {0,3}#(?:\s+(.*))?$/
const SETEXT_H1_UNDERLINE_RE = /^ {0,3}=+\s*$/

/** Extract a basename safely across POSIX (`/`), Windows (`\`), and sandboxed renderers. */
const extractBasename = (rawPath: string): string => {
  const cleaned = rawPath.replace(/\\/g, '/')
  const idx = cleaned.lastIndexOf('/')
  return idx === -1 ? cleaned : cleaned.slice(idx + 1)
}

const stripFileExtension = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/** Format local calendar date as YYYY-MM-DD using local clock fields. */
export const formatLocalDateYYYYMMDD = (now: Date = new Date()): string => {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * Find the document's first top-level H1 heading outside YAML/TOML frontmatter
 * and fenced code blocks.
 */
export const extractDocumentFirstH1 = (markdown: string): string => {
  if (!markdown) return ''
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/)
  let start = 0
  const first = lines[0]?.trim() ?? ''
  if (FRONTMATTER_OPEN_RE.test(first)) {
    const opener = first
    for (let i = 1; i < lines.length; i += 1) {
      const trimmed = lines[i].trim()
      if (opener === '---' ? (trimmed === '---' || trimmed === '...') : trimmed === '+++') {
        start = i + 1
        break
      }
    }
  }

  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let inHtmlComment = false

  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i]
    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false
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
      if (!trimmed.includes('-->')) inHtmlComment = true
      continue
    }

    const atx = ATX_H1_RE.exec(line)
    if (atx) {
      const rawHeading = (atx[1] ?? '').replace(/\s+#+\s*$/, '').trim()
      if (rawHeading) return rawHeading
    }

    if (
      i + 1 < lines.length &&
      trimmed &&
      !trimmed.startsWith('#') &&
      SETEXT_H1_UNDERLINE_RE.test(lines[i + 1])
    ) {
      return trimmed
    }
  }

  return ''
}

export const resolvePdfHeaderFooterContext = (input: {
  markdown: string
  pathname?: string | null
  filename?: string | null
  untitledLabel?: string
  now?: Date
}): PdfHeaderFooterContext => {
  const untitled = (input.untitledLabel || 'Untitled').trim() || 'Untitled'
  const rawPath = (input.pathname ?? '').trim()
  const baseFromPath = rawPath ? extractBasename(rawPath) : ''
  const filename = baseFromPath || untitled
  const titleFallback = baseFromPath ? stripFileExtension(baseFromPath) : untitled
  const h1 = extractDocumentFirstH1(input.markdown)

  return {
    title: h1 || titleFallback,
    filename,
    date: formatLocalDateYYYYMMDD(input.now)
  }
}

const STATIC_VAR_RE = /\{\{(title|filename|date)\}\}/g

export const expandHeaderFooterVariables = (
  raw: string,
  context?: Partial<PdfHeaderFooterContext>
): string => {
  if (!raw || !context) return raw
  return raw.replace(STATIC_VAR_RE, (token, name: 'title' | 'filename' | 'date') => {
    const val = context[name]
    return typeof val === 'string' ? val : token
  })
}

export const resolveHeaderFooterPart = <T extends PdfHeaderFooterPartLike>(
  part: T | null | undefined,
  context?: Partial<PdfHeaderFooterContext>
): T | null => {
  if (!part) return null
  if (!context) return part
  return {
    ...part,
    ...(typeof part.left === 'string'
      ? { left: expandHeaderFooterVariables(part.left, context) }
      : {}),
    ...(typeof part.center === 'string'
      ? { center: expandHeaderFooterVariables(part.center, context) }
      : {}),
    ...(typeof part.right === 'string'
      ? { right: expandHeaderFooterVariables(part.right, context) }
      : {})
  }
}
