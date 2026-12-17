import path from 'node:path'
import type { ExifSkipReason, ExifStripResult } from '../types/preflightExt'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG_STRIPPED_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'])

// JPEG APP1..APP15 (0xE1..0xEF) + COM (0xFE) carry EXIF/GPS/XMP/IPTC/camera comments.
// Preserve APP0 (0xE0 JFIF), DQT (0xDB), DHT (0xC4), SOF* (0xC0..0xCF), DRI (0xDD), SOS (0xDA) + scan stream.
const isStrippableJpegMarker = (marker: number): boolean =>
  (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe

export function isExifStrippableExtension(pathOrMime: string): {
  strippable: boolean
  format: 'jpeg' | 'png' | 'none'
  skipReason?: ExifSkipReason
} {
  const normalized = (pathOrMime || '').trim().toLowerCase()
  const isMime = normalized.startsWith('image/')
  const ext = isMime
    ? ''
    : normalized.startsWith('.') && !normalized.slice(1).includes('.')
      ? normalized
      : path.extname(normalized)

  if (normalized === 'image/gif' || ext === '.gif' || normalized === 'image/svg+xml' || ext === '.svg') {
    return { strippable: false, format: 'none', skipReason: 'animated-or-vector' }
  }
  if (normalized === 'image/jpeg' || normalized === 'image/jpg' || ext === '.jpg' || ext === '.jpeg') {
    return { strippable: true, format: 'jpeg' }
  }
  if (normalized === 'image/png' || ext === '.png') {
    return { strippable: true, format: 'png' }
  }
  return { strippable: false, format: 'none', skipReason: 'unsupported-format' }
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export function stripJpegExifSegments(bytes: Uint8Array): ExifStripResult {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return {
      ok: false,
      skipped: true,
      skipReason: 'invalid-signature',
      bytes: new Uint8Array(bytes),
      removedCount: 0,
      originalBytes: bytes.length,
      strippedBytes: bytes.length,
      message: 'Invalid JPEG SOI header'
    }
  }

  const kept: Uint8Array[] = [bytes.subarray(0, 2)]
  let offset = 2
  let removedCount = 0

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      kept.push(bytes.subarray(offset))
      break
    }

    // Skip fill 0xFF padding bytes
    while (offset + 1 < bytes.length && bytes[offset + 1] === 0xff) {
      offset += 1
    }
    if (offset + 1 >= bytes.length) {
      kept.push(bytes.subarray(offset))
      break
    }

    const marker = bytes[offset + 1]
    // EOI (0xD9) or SOS (0xDA): keep SOS header + entire scan stream up to EOI intact
    if (marker === 0xd9 || marker === 0xda) {
      kept.push(bytes.subarray(offset))
      break
    }

    // Standalone markers without length (RST0..RST7 0xD0..0xD7, TEM 0x01, 0x00)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0x00) {
      kept.push(bytes.subarray(offset, offset + 2))
      offset += 2
      continue
    }

    if (offset + 4 > bytes.length) {
      kept.push(bytes.subarray(offset))
      break
    }

    const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3]
    const nextOffset = offset + 2 + segLen
    if (segLen < 2 || nextOffset > bytes.length) {
      kept.push(bytes.subarray(offset))
      break
    }

    if (isStrippableJpegMarker(marker)) {
      removedCount += 1
    } else {
      kept.push(bytes.subarray(offset, nextOffset))
    }
    offset = nextOffset
  }

  const output = concatUint8Arrays(kept)
  return {
    ok: true,
    skipped: false,
    bytes: output,
    removedCount,
    originalBytes: bytes.length,
    strippedBytes: output.length
  }
}

export function stripPngMetadataChunks(bytes: Uint8Array): ExifStripResult {
  if (bytes.length < PNG_SIGNATURE.length) {
    return {
      ok: false,
      skipped: true,
      skipReason: 'invalid-signature',
      bytes: new Uint8Array(bytes),
      removedCount: 0,
      originalBytes: bytes.length,
      strippedBytes: bytes.length,
      message: 'PNG header too short'
    }
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return {
        ok: false,
        skipped: true,
        skipReason: 'invalid-signature',
        bytes: new Uint8Array(bytes),
        removedCount: 0,
        originalBytes: bytes.length,
        strippedBytes: bytes.length,
        message: 'Invalid PNG signature'
      }
    }
  }

  const kept: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)]
  let offset = PNG_SIGNATURE.length
  let removedCount = 0

  while (offset + 12 <= bytes.length) {
    const dataLen =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0
    const chunkTotal = 12 + dataLen
    if (offset + chunkTotal > bytes.length) {
      return {
        ok: false,
        skipped: true,
        skipReason: 'invalid-signature',
        bytes: new Uint8Array(bytes),
        removedCount: 0,
        originalBytes: bytes.length,
        strippedBytes: bytes.length,
        message: 'Truncated PNG chunk'
      }
    }

    const chunkType = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    )

    if (PNG_STRIPPED_CHUNKS.has(chunkType)) {
      removedCount += 1
    } else {
      kept.push(bytes.subarray(offset, offset + chunkTotal))
    }

    offset += chunkTotal
    if (chunkType === 'IEND') {
      break
    }
  }

  const output = concatUint8Arrays(kept)
  return {
    ok: true,
    skipped: false,
    bytes: output,
    removedCount,
    originalBytes: bytes.length,
    strippedBytes: output.length
  }
}

export function stripImageMetadataBytes(bytes: Uint8Array, pathOrMime: string): ExifStripResult {
  const detection = isExifStrippableExtension(pathOrMime)
  if (!detection.strippable) {
    return {
      ok: true,
      skipped: true,
      skipReason: detection.skipReason ?? 'unsupported-format',
      bytes: new Uint8Array(bytes),
      removedCount: 0,
      originalBytes: bytes.length,
      strippedBytes: bytes.length
    }
  }
  return detection.format === 'jpeg' ? stripJpegExifSegments(bytes) : stripPngMetadataChunks(bytes)
}

const FILE_URI_RE = /file:\/\/\/[^\s)"'>]+/gi
const UNIX_HOME_PATH_RE = /(?:\/Users\/[^/\s)"'>]+|\/home\/[^/\s)"'>]+)(?:\/[^\s)"'>]+)*/g
const WIN_USER_PATH_RE = /[A-Za-z]:\\Users\\[^\\\s)"'>]+(?:\\[^\s)"'>]+)*/g

export function stripAbsolutePathsFromMarkdown(
  markdown: string,
  workspaceRoot?: string | null
): { markdown: string; redactedCount: number } {
  if (typeof markdown !== 'string' || !markdown) {
    return { markdown: '', redactedCount: 0 }
  }

  let redactedCount = 0
  let out = markdown

  if (workspaceRoot && workspaceRoot.trim()) {
    const normalizedRoot = path.resolve(workspaceRoot).replace(/\\/g, '/').replace(/\/+$/, '')
    const escapedRoot = normalizedRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const workspacePathRe = new RegExp(`${escapedRoot}/([^\\s)"'>]+)`, 'g')
    out = out.replace(workspacePathRe, (_m, rel) => {
      redactedCount += 1
      return `./${String(rel).replace(/^\/+/, '')}`
    })
  }

  out = out.replace(FILE_URI_RE, (rawUri) => {
    redactedCount += 1
    const base = path.posix.basename(rawUri)
    return base ? `<redacted-path>/${base}` : '<redacted-path>'
  })

  out = out.replace(UNIX_HOME_PATH_RE, (rawPath) => {
    redactedCount += 1
    const base = path.posix.basename(rawPath)
    return base ? `<redacted-path>/${base}` : '<redacted-path>'
  })

  out = out.replace(WIN_USER_PATH_RE, (rawPath) => {
    redactedCount += 1
    const parts = rawPath.split('\\').filter(Boolean)
    const base = parts[parts.length - 1] ?? ''
    return base ? `<redacted-path>/${base}` : '<redacted-path>'
  })

  return { markdown: out, redactedCount }
}
