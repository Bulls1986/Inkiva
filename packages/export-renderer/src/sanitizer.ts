const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n'
}

export function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch)
}

export function escapeAttr(raw: string): string {
  return escapeHtml(raw)
}

export function decodeHtmlEntitiesForCheck(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&#([0-9]+);?/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g // eslint-disable-line no-control-regex
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,[a-z0-9+/=_\s-]+$/i
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i

export type SanitizedUrlKind = 'link' | 'image'

/**
 * Validate and normalize URLs for exported `<a href>` / `<img src>` attributes.
 * Rejects control-char obfuscation, entity-encoded schemes, `javascript:`,
 * `vbscript:`, `data:text/html`, and `data:image/svg+xml`.
 */
export function sanitizeUrl(rawUrl: string, kind: SanitizedUrlKind = 'link'): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''

  const normalized = decodeHtmlEntitiesForCheck(trimmed)
    .replace(CONTROL_CHARS_RE, '')
    .trim()

  if (!normalized) return ''
  if (normalized.startsWith('//') || normalized.startsWith('\\\\')) {
    return ''
  }
  if (normalized.startsWith('#') || normalized.startsWith('/')) {
    return trimmed
  }

  const schemeMatch = SCHEME_RE.exec(normalized)
  if (!schemeMatch) {
    // Relative path (e.g. `./img.png`, `assets/a.png`, `doc.md`)
    return trimmed
  }

  const scheme = schemeMatch[1].toLowerCase()
  if (kind === 'image') {
    if (scheme === 'http' || scheme === 'https' || scheme === 'file') {
      return trimmed
    }
    if (scheme === 'data' && SAFE_DATA_IMAGE_RE.test(normalized)) {
      return trimmed
    }
    return ''
  }

  if (
    scheme === 'http' ||
    scheme === 'https' ||
    scheme === 'mailto' ||
    scheme === 'tel' ||
    scheme === 'file'
  ) {
    return trimmed
  }
  return ''
}

/**
 * Neutralize `</style` sequences inside user-supplied CSS so extra stylesheets
 * cannot break out of `<style>...</style>` in standalone HTML exports.
 */
export function sanitizeCssForStyleTag(rawCss: string): string {
  return rawCss
    .replaceAll('\u0000', '')
    .replace(/<\s*\/\s*style/gi, '\\3c /style')
    .replace(/<\s*style/gi, '\\3c style')
}

export function normalizeTextDirection(dir?: string): 'rtl' | 'auto' | undefined {
  if (!dir) return undefined
  const lower = dir.trim().toLowerCase()
  if (lower === 'rtl' || lower === 'auto') return lower
  return undefined
}
