export const LOCAL_MEDIA_SCHEME = 'inkiva-media'
export const LOCAL_MEDIA_HOST = 'local'
export const LOCAL_MEDIA_PREFIX = `${LOCAL_MEDIA_SCHEME}://${LOCAL_MEDIA_HOST}`

const INKIVA_MEDIA_RE = /^inkiva-media:\/\//i
const FILE_URL_RE = /^(?:file:\/\/)+/i
const NON_LOCAL_SCHEME_RE = /^(?:https?|data|blob):/i
const WINDOWS_DRIVE_PREFIX_RE = /^\/([a-zA-Z]:[\\/])/

function safeDecodeOnce(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Convert an absolute local filesystem path (POSIX or Windows) or legacy
 * `file://` URL into the canonical read-only local media protocol URL:
 * `inkiva-media://local?path=<encodeURIComponent(absPath)>[&mucache=<v>][#fragment]`.
 *
 * Already-converted `inkiva-media://`, `http(s)://`, `data:`, and `blob:` URLs
 * are returned unchanged so callers can invoke this idempotently.
 */
export function toLocalMediaUrl(absOrFileUrl: string): string {
  if (!absOrFileUrl) return absOrFileUrl
  const trimmed = absOrFileUrl.trim()
  if (!trimmed) return absOrFileUrl
  if (INKIVA_MEDIA_RE.test(trimmed)) return trimmed
  if (NON_LOCAL_SCHEME_RE.test(trimmed)) return trimmed

  let absPath = trimmed
  let mucache: string | null = null
  let hash = ''

  if (FILE_URL_RE.test(trimmed)) {
    let rest = trimmed.replace(FILE_URL_RE, '')
    const hashIdx = rest.indexOf('#')
    if (hashIdx !== -1) {
      hash = rest.slice(hashIdx)
      rest = rest.slice(0, hashIdx)
    }
    const qIdx = rest.indexOf('?')
    if (qIdx !== -1) {
      const query = rest.slice(qIdx + 1)
      rest = rest.slice(0, qIdx)
      const params = new URLSearchParams(query)
      const cacheVal = params.get('mucache')
      if (cacheVal !== null && cacheVal.length > 0) {
        mucache = cacheVal
      }
    }
    if (/^localhost(?::[0-9]+)?\//i.test(rest)) {
      rest = rest.slice(rest.indexOf('/'))
    }
    absPath = safeDecodeOnce(rest)
    if (WINDOWS_DRIVE_PREFIX_RE.test(absPath)) {
      absPath = absPath.slice(1)
    }
  }

  let out = `${LOCAL_MEDIA_PREFIX}?path=${encodeURIComponent(absPath)}`
  if (mucache !== null) {
    out += `&mucache=${encodeURIComponent(mucache)}`
  }
  if (hash) {
    out += hash
  }
  return out
}

/**
 * Decode an `inkiva-media://local?path=...` URL strictly once via
 * `URLSearchParams.get('path')` so double-encoded traversal sequences such as
 * `%252e%252e` are never collapsed into `..`.
 */
export function fromLocalMediaUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string' || !INKIVA_MEDIA_RE.test(rawUrl.trim())) {
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== `${LOCAL_MEDIA_SCHEME}:` || parsed.hostname !== LOCAL_MEDIA_HOST) {
    return null
  }
  const decodedPath = parsed.searchParams.get('path')
  if (!decodedPath || decodedPath.includes('\0')) {
    return null
  }
  return decodedPath
}
