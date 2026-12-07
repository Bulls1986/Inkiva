export type ImageNamingPreset = 'timestamp' | 'filename-timestamp' | 'prompt'

export const IMAGE_NAMING_TOKENS = {
  filename: '$' + '{filename}',
  date: '$' + '{date}',
  timestamp: '$' + '{timestamp}',
  hash8: '$' + '{hash8}'
} as const

export const DEFAULT_IMAGE_NAMING_TEMPLATE = `image-${IMAGE_NAMING_TOKENS.timestamp}`
export const FILENAME_IMAGE_NAMING_TEMPLATE = `${IMAGE_NAMING_TOKENS.filename}-${IMAGE_NAMING_TOKENS.timestamp}`

const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i
const ALLOWED_IMAGE_EXT_RE = /^\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i

const stripControlChars = (input: string): string => {
  let out = ''
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    if (code > 0x1f && code !== 0x7f) {
      out += input[i]
    }
  }
  return out
}

/**
 * Sanitize an image filename stem so user-supplied templates, document names,
 * or prompt inputs can never escape target directories or hit OS reserved names.
 */
export const sanitizeImageBaseName = (raw: string, fallback = 'image'): string => {
  const safeFallback = WINDOWS_RESERVED_NAME_RE.test(fallback) || !fallback ? 'image' : fallback
  let cleaned = stripControlChars(typeof raw === 'string' ? raw : '')
  cleaned = cleaned
    .replace(/\.{2,}/g, '-')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.\s]+|[-.\s]+$/g, '')

  if (cleaned.length > 120) {
    cleaned = cleaned.slice(0, 120).replace(/[-.\s]+$/g, '')
  }

  if (!cleaned) {
    return safeFallback
  }

  const stemBeforeDot = cleaned.split('.')[0] ?? cleaned
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned) || WINDOWS_RESERVED_NAME_RE.test(stemBeforeDot)) {
    return `img-${cleaned}`.slice(0, 120)
  }

  return cleaned
}

export const sanitizeImageExtension = (ext?: string, fallback = '.png'): string => {
  if (typeof ext !== 'string') return fallback
  const trimmed = stripControlChars(ext).trim()
  const withDot = trimmed.startsWith('.') ? trimmed : trimmed ? `.${trimmed}` : ''
  if (ALLOWED_IMAGE_EXT_RE.test(withDot)) {
    return withDot.toLowerCase()
  }
  const alnum = withDot.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
  if (alnum && ALLOWED_IMAGE_EXT_RE.test(`.${alnum}`)) {
    return `.${alnum}`
  }
  return fallback
}

const twoDigits = (value: number): string => String(value).padStart(2, '0')

export const formatDateStamp = (date = new Date()): string =>
  `${date.getFullYear()}${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}`

export const formatTimestampStamp = (date = new Date()): string =>
  `${formatDateStamp(date)}-${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}${twoDigits(date.getSeconds())}`

export const stripExtension = (filename: string): string => {
  const base = filename.split(/[\\/]/).pop() ?? filename
  return base.replace(/\.[^/.]+$/, '')
}

export interface BuildImageFilenameInput {
  template?: string
  docFilename?: string
  date?: Date
  hash8?: string
  ext?: string
  customName?: string
}

export interface BuiltImageFilename {
  fileName: string
  sanitizedBase: string
  sanitizedExt: string
}

export const buildFormattedImageFilename = (
  input: BuildImageFilenameInput
): BuiltImageFilename => {
  const sanitizedExt = sanitizeImageExtension(input.ext, '.png')

  if (typeof input.customName === 'string' && input.customName.trim().length > 0) {
    const customWithoutKnownExt = input.customName.trim().replace(
      /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i,
      ''
    )
    const sanitizedBase = sanitizeImageBaseName(customWithoutKnownExt, 'image')
    return {
      fileName: `${sanitizedBase}${sanitizedExt}`,
      sanitizedBase,
      sanitizedExt
    }
  }

  const tpl =
    typeof input.template === 'string' && input.template.trim().length > 0
      ? input.template.trim()
      : DEFAULT_IMAGE_NAMING_TEMPLATE
  const docStem = input.docFilename ? stripExtension(input.docFilename) : ''
  const safeDocStem = sanitizeImageBaseName(docStem, 'image')
  const now = input.date ?? new Date()
  const safeDate = formatDateStamp(now)
  const safeTs = formatTimestampStamp(now)
  const safeHash =
    typeof input.hash8 === 'string' && /^[0-9a-f]{4,64}$/i.test(input.hash8.trim())
      ? input.hash8.trim().slice(0, 8).toLowerCase()
      : '00000000'

  const expanded = tpl
    .replaceAll(IMAGE_NAMING_TOKENS.filename, safeDocStem)
    .replaceAll(IMAGE_NAMING_TOKENS.date, safeDate)
    .replaceAll(IMAGE_NAMING_TOKENS.timestamp, safeTs)
    .replaceAll(IMAGE_NAMING_TOKENS.hash8, safeHash)

  const sanitizedBase = sanitizeImageBaseName(expanded, 'image')
  return {
    fileName: `${sanitizedBase}${sanitizedExt}`,
    sanitizedBase,
    sanitizedExt
  }
}
