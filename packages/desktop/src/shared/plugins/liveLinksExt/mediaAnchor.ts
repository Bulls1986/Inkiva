import type { MediaAnchorParseResult, MediaResourceType } from '@shared/types/liveLinksExt'

const EXT_TO_RESOURCE_TYPE: Record<string, MediaResourceType> = {
  '.pdf': 'pdf',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.m4a': 'audio',
  '.ogg': 'audio',
  '.flac': 'audio',
  '.aac': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.mkv': 'video',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.svg': 'image'
}

const normalizeRelativePosixPath = (rawPath: string): { ok: true; value: string } | { ok: false; code: 'INVALID_PATH' | 'PATH_ESCAPED' } => {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    return { ok: false, code: 'INVALID_PATH' }
  }

  const slashNormalized = decoded.replace(/\\/g, '/').trim()
  if (!slashNormalized || slashNormalized.includes('\0')) {
    return { ok: false, code: 'INVALID_PATH' }
  }
  if (slashNormalized.startsWith('/') || /^[a-zA-Z]:/.test(slashNormalized)) {
    return { ok: false, code: 'PATH_ESCAPED' }
  }

  const resolvedSegments: string[] = []
  for (const seg of slashNormalized.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (resolvedSegments.length === 0) {
        return { ok: false, code: 'PATH_ESCAPED' }
      }
      resolvedSegments.pop()
      continue
    }
    resolvedSegments.push(seg)
  }

  if (resolvedSegments.length === 0) {
    return { ok: false, code: 'INVALID_PATH' }
  }
  return { ok: true, value: resolvedSegments.join('/') }
}

const parseMediaTimeAnchor = (rawFragment: string): number | null => {
  const match = rawFragment.match(/^t=([^&\s]+)$/i)
  if (!match?.[1]) return null
  const val = match[1].trim()

  if (/^\d+(?:\.\d+)?s?$/i.test(val)) {
    const secs = Number.parseFloat(val.replace(/s$/i, ''))
    return Number.isFinite(secs) && secs >= 0 ? secs : null
  }

  const parts = val.split(':')
  if (parts.length < 2 || parts.length > 3) return null
  let total = 0
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!
    if (!/^\d+(?:\.\d+)?$/.test(p)) return null
    const num = Number.parseFloat(p)
    if (!Number.isFinite(num) || num < 0) return null
    if (i > 0 && num >= 60) return null
    total = total * 60 + num
  }
  return total
}

/**
 * BL-086: Parses standard Markdown relative PDF / audio / video / image anchor links
 * (e.g. `./doc.assets/file.pdf#page=12`, `./doc.assets/audio.mp3#t=01:20`) cleanly with zero heavy dependencies.
 */
export function parseMediaAnchorHref(rawHref: string, label = ''): MediaAnchorParseResult {
  const trimmed = (rawHref ?? '').trim()
  if (!trimmed || trimmed.includes('\0')) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_PATH',
      reason: 'Media link href is empty or malformed.',
      rawHref
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//')) {
    return {
      ok: false,
      degraded: true,
      code: 'EXTERNAL_URL',
      reason: 'External protocol links are excluded from local .assets media resolution.',
      rawHref
    }
  }

  const hashIndex = trimmed.indexOf('#')
  const rawPath = hashIndex === -1 ? trimmed : trimmed.slice(0, hashIndex)
  const rawFragment = hashIndex === -1 ? '' : trimmed.slice(hashIndex + 1).trim()

  const normalized = normalizeRelativePosixPath(rawPath)
  if (!normalized.ok) {
    return {
      ok: false,
      degraded: true,
      code: normalized.code,
      reason:
        normalized.code === 'PATH_ESCAPED'
          ? 'Media path escapes workspace boundaries.'
          : 'Invalid relative media path.',
      rawHref
    }
  }

  const dotIdx = normalized.value.lastIndexOf('.')
  const ext = dotIdx === -1 ? '' : normalized.value.slice(dotIdx).toLowerCase()
  const resourceType = EXT_TO_RESOURCE_TYPE[ext]
  if (!resourceType) {
    return {
      ok: false,
      degraded: true,
      code: 'UNSUPPORTED_MEDIA',
      reason: `Unsupported media extension "${ext || 'none'}".`,
      rawHref
    }
  }

  let pageNumber: number | null = null
  let startSeconds: number | null = null

  if (rawFragment.length > 0) {
    if (resourceType === 'pdf') {
      const pageMatch = rawFragment.match(/^page=(\d+)(?:&.*)?$/i)
      if (!pageMatch?.[1]) {
        return {
          ok: false,
          degraded: true,
          code: 'INVALID_ANCHOR',
          reason: `Invalid PDF page anchor "#${rawFragment}".`,
          rawHref
        }
      }
      const parsedPage = Number.parseInt(pageMatch[1], 10)
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        return {
          ok: false,
          degraded: true,
          code: 'INVALID_ANCHOR',
          reason: 'PDF #page=N anchor must be >= 1.',
          rawHref
        }
      }
      pageNumber = parsedPage
    } else if (resourceType === 'audio' || resourceType === 'video') {
      const seconds = parseMediaTimeAnchor(rawFragment)
      if (seconds === null) {
        return {
          ok: false,
          degraded: true,
          code: 'INVALID_ANCHOR',
          reason: `Invalid media timestamp anchor "#${rawFragment}".`,
          rawHref
        }
      }
      startSeconds = seconds
    }
  }

  return {
    ok: true,
    degraded: false,
    label,
    relativePath: rawPath,
    normalizedPath: normalized.value,
    resourceType,
    pageNumber,
    startSeconds,
    rawHref
  }
}

/**
 * Extracts all standard Markdown media/PDF links outside fenced code blocks and `![[...]]`.
 */
export function extractMarkdownMediaAnchors(markdown: string): MediaAnchorParseResult[] {
  if (!markdown) return []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const results: MediaAnchorParseResult[] = []
  let activeFence: { char: '`' | '~'; len: number } | null = null
  const linkRe = /!?\[([^\]]*)\]\(([^()\s]+)\)/g

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!activeFence) {
      const m = trimmed.match(/^\s*(`{3,}|~{3,})/)
      if (m?.[1]) {
        activeFence = { char: m[1][0] as '`' | '~', len: m[1].length }
        continue
      }
    } else {
      const closeRe = activeFence.char === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/
      const closeMatch = trimmed.match(closeRe)
      if (closeMatch?.[1] && closeMatch[1].length >= activeFence.len) {
        activeFence = null
      }
      continue
    }

    const sanitized = line.replace(/!\[\[[^\]]*\]\]/g, '')
    linkRe.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = linkRe.exec(sanitized)) !== null) {
      const label = match[1]?.trim() ?? ''
      const href = match[2]?.trim() ?? ''
      const parsed = parseMediaAnchorHref(href, label)
      if (parsed.ok) {
        results.push(parsed)
      }
    }
  }

  return results
}
