import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'fs-extra'
import { ipcMain } from 'electron'
import {
  BASE64_BLOAT_THRESHOLD_BYTES,
  IMAGE_LOCALIZE_CHANNELS,
  type ExtractBase64ImageRequest,
  type ExtractBase64ImageResult,
  type LocalizeRemoteImageErrorCode,
  type LocalizeRemoteImageRequest,
  type LocalizeRemoteImageResult,
  type ReadLocalImageForBase64Request,
  type ReadLocalImageForBase64Result
} from '@shared/types/imageLocalize'
import { sanitizeImageBaseName, sanitizeImageExtension } from '../../shared/imageNaming'
import { safeFetchWithSsrfGuard, SsrfGuardError, type SafeFetchResponse } from '../net/ssrfGuard'
import { saveImageUniqueToDir } from './imageFileOperations'

const REMOTE_IMAGE_TIMEOUT_MS = 15_000
const REMOTE_IMAGE_MAX_BYTES = 15 * 1024 * 1024
const LOCAL_BASE64_HARD_CAP_BYTES = 25 * 1024 * 1024

export interface DetectedImageFormat {
  ext: string
  mimeType: string
}

export interface ImageLocalizeContext {
  getBlockRemoteImages: () => boolean
  getFallbackImageFolder: () => string
}

export interface LocalizeRemoteDeps {
  getBlockRemoteImages?: () => boolean
  getFallbackImageFolder?: () => string
  fetchUrl?: (url: string) => Promise<SafeFetchResponse>
}

export interface ExtractBase64Deps {
  getFallbackImageFolder?: () => string
}

let imageLocalizeContext: ImageLocalizeContext = {
  getBlockRemoteImages: () => false,
  getFallbackImageFolder: () => ''
}

export const setImageLocalizeContext = (ctx: ImageLocalizeContext): void => {
  imageLocalizeContext = ctx
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'image/avif': '.avif',
  'image/svg+xml': '.svg'
}

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml'
}

/**
 * Inspects leading binary magic bytes (or SVG root markup) to verify the payload
 * is genuinely an image before saving to disk.
 */
export const detectImageFormatFromBuffer = (buffer: Buffer): DetectedImageFormat | null => {
  if (!Buffer.isBuffer(buffer) || buffer.byteLength < 4) {
    return null
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.byteLength >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: '.png', mimeType: 'image/png' }
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mimeType: 'image/jpeg' }
  }

  // GIF87a / GIF89a
  if (buffer.byteLength >= 6) {
    const header6 = buffer.subarray(0, 6).toString('ascii')
    if (header6 === 'GIF87a' || header6 === 'GIF89a') {
      return { ext: '.gif', mimeType: 'image/gif' }
    }
  }

  // WebP: RIFF....WEBP
  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mimeType: 'image/webp' }
  }

  // BMP: BM
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { ext: '.bmp', mimeType: 'image/bmp' }
  }

  // ICO: 00 00 01 00
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return { ext: '.ico', mimeType: 'image/x-icon' }
  }

  // AVIF: ....ftypavif / ....ftypavis
  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(4, 8).toString('ascii') === 'ftyp' &&
    (buffer.subarray(8, 12).toString('ascii') === 'avif' ||
      buffer.subarray(8, 12).toString('ascii') === 'avis')
  ) {
    return { ext: '.avif', mimeType: 'image/avif' }
  }

  // SVG: XML/SVG markup in leading bytes
  const headText = buffer
    .subarray(0, Math.min(buffer.byteLength, 512))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
  if (/^(?:<\?xml[\s\S]*?)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(headText)) {
    return { ext: '.svg', mimeType: 'image/svg+xml' }
  }

  return null
}

const resolveTargetDir = (
  requestedOutputDir: string | null,
  documentPath: string | null,
  getFallbackImageFolder: () => string
): string => {
  if (requestedOutputDir && requestedOutputDir.trim()) {
    return requestedOutputDir
  }
  if (documentPath && documentPath.trim()) {
    return path.join(path.dirname(documentPath), 'assets')
  }
  const fallback = getFallbackImageFolder()
  if (fallback && fallback.trim()) {
    return fallback
  }
  throw new Error('No output directory available for saving image')
}

const formatMarkdownSrc = async(
  savedFilePath: string,
  documentPath: string | null,
  preferRelative: boolean
): Promise<string> => {
  if (preferRelative && documentPath && documentPath.trim()) {
    const docDir = path.dirname(documentPath)
    let resolvedDocDir = docDir
    try {
      resolvedDocDir = await fs.realpath(docDir)
    } catch {
      // Keep original directory when document directory does not exist yet
    }
    return path.relative(resolvedDocDir, savedFilePath).split(path.sep).join('/')
  }
  return savedFilePath
}

const deriveBaseNameFromUrl = (rawUrl: string, hint?: string): string => {
  if (hint && hint.trim()) {
    return sanitizeImageBaseName(hint.replace(/\.[^/.]+$/, ''), 'image')
  }
  try {
    const parsed = new URL(rawUrl)
    const base = path.posix.basename(parsed.pathname || '')
    const stem = base.replace(/\.[^/.]+$/, '')
    return sanitizeImageBaseName(decodeURIComponent(stem), 'image')
  } catch {
    return 'image'
  }
}

const mapSsrfErrorCode = (code: SsrfGuardError['code']): LocalizeRemoteImageErrorCode => {
  switch (code) {
    case 'INVALID_URL':
    case 'PROTOCOL_BLOCKED':
      return 'INVALID_URL'
    case 'SSRF_BLOCKED':
    case 'DNS_FAILED':
    case 'REDIRECT_LIMIT':
      return 'SSRF_BLOCKED'
    case 'TIMEOUT':
      return 'TIMEOUT'
    case 'SIZE_EXCEEDED':
      return 'SIZE_EXCEEDED'
    case 'NETWORK_ERROR':
      return 'HTTP_ERROR'
  }
}

export const localizeRemoteImage = async(
  request: LocalizeRemoteImageRequest,
  deps: LocalizeRemoteDeps = {}
): Promise<LocalizeRemoteImageResult> => {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(request.url)
  } catch {
    return { ok: false, code: 'INVALID_URL', message: 'Invalid image URL' }
  }

  const host = parsedUrl.hostname || request.url
  const blockRemoteImages = (deps.getBlockRemoteImages ?? imageLocalizeContext.getBlockRemoteImages)()
  if (blockRemoteImages && request.userConfirmedOfflineBypass !== true) {
    return {
      ok: false,
      code: 'OFFLINE_GUARD_REQUIRED',
      message: `Offline privacy mode (BL-057) requires confirmation before fetching ${host}`,
      host
    }
  }

  const fetchFn =
    deps.fetchUrl ??
    ((targetUrl: string) =>
      safeFetchWithSsrfGuard(targetUrl, {
        timeoutMs: REMOTE_IMAGE_TIMEOUT_MS,
        maxBytes: REMOTE_IMAGE_MAX_BYTES
      }))

  let response: SafeFetchResponse
  try {
    response = await fetchFn(request.url)
  } catch (err) {
    if (err instanceof SsrfGuardError) {
      return {
        ok: false,
        code: mapSsrfErrorCode(err.code),
        message: err.message,
        host
      }
    }
    return {
      ok: false,
      code: 'HTTP_ERROR',
      message: err instanceof Error ? err.message : String(err),
      host
    }
  }

  if (response.status < 200 || response.status >= 300) {
    return {
      ok: false,
      code: 'HTTP_ERROR',
      message: `Remote server returned HTTP ${response.status}`,
      host
    }
  }

  const detected = detectImageFormatFromBuffer(response.buffer)
  if (!detected) {
    return {
      ok: false,
      code: 'INVALID_IMAGE',
      message: 'Downloaded payload is not a supported image format',
      host
    }
  }

  try {
    const outputDir = resolveTargetDir(
      request.outputDir,
      request.documentPath,
      deps.getFallbackImageFolder ?? imageLocalizeContext.getFallbackImageFolder
    )
    const baseName = deriveBaseNameFromUrl(response.finalUrl || request.url, request.baseNameHint)
    const saved = await saveImageUniqueToDir({
      outputDir,
      baseName,
      ext: sanitizeImageExtension(detected.ext, '.png'),
      data: response.buffer
    })
    const markdownSrc = await formatMarkdownSrc(
      saved.filePath,
      request.documentPath,
      request.preferRelative
    )
    return {
      ok: true,
      savedPath: saved.filePath,
      markdownSrc,
      fileName: saved.fileName,
      byteLength: response.buffer.byteLength,
      mimeType: detected.mimeType
    }
  } catch (err) {
    return {
      ok: false,
      code: 'IO_ERROR',
      message: err instanceof Error ? err.message : String(err),
      host
    }
  }
}

const resolveLocalImagePath = (rawSrc: string, documentPath: string | null): string | null => {
  const trimmed = (rawSrc || '').trim()
  if (!trimmed || /^https?:\/\//i.test(trimmed) || /^data:/i.test(trimmed)) {
    return null
  }

  let candidate = trimmed
  if (/^file:\/\//i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate)
    } catch {
      return null
    }
  }

  // Strip optional query/hash cache-busters
  const queryIdx = candidate.indexOf('?')
  if (queryIdx !== -1) {
    candidate = candidate.slice(0, queryIdx)
  }

  if (path.isAbsolute(candidate)) {
    return path.normalize(candidate)
  }
  if (documentPath && documentPath.trim()) {
    let decoded = candidate
    try {
      decoded = decodeURIComponent(candidate)
    } catch {
      // Keep original relative path if not percent-encoded
    }
    return path.resolve(path.dirname(documentPath), decoded)
  }
  return null
}

export const readLocalImageForBase64 = async(
  request: ReadLocalImageForBase64Request
): Promise<ReadLocalImageForBase64Result> => {
  const resolvedPath = resolveLocalImagePath(request.src, request.documentPath)
  if (!resolvedPath) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Local image path could not be resolved'
    }
  }

  try {
    const stat = await fs.stat(resolvedPath)
    if (!stat.isFile()) {
      return { ok: false, code: 'NOT_FOUND', message: 'Image path is not a file' }
    }
    const byteLength = stat.size
    const estimatedBase64Bytes = Math.ceil(byteLength / 3) * 4

    if (byteLength > LOCAL_BASE64_HARD_CAP_BYTES) {
      return {
        ok: false,
        code: 'TOO_LARGE',
        message: 'Image exceeds maximum 25 MB limit for inline Base64 conversion',
        byteLength,
        estimatedBase64Bytes
      }
    }

    if (byteLength > BASE64_BLOAT_THRESHOLD_BYTES && request.allowLarge !== true) {
      return {
        ok: false,
        code: 'NEEDS_CONFIRMATION',
        message: 'Image exceeds 512 KB and will significantly increase document size',
        byteLength,
        estimatedBase64Bytes
      }
    }

    const buffer = await fs.readFile(resolvedPath)
    const detected = detectImageFormatFromBuffer(buffer)
    const ext = path.extname(resolvedPath).toLowerCase()
    const mimeType = detected?.mimeType ?? EXT_TO_MIME[ext] ?? null
    if (!mimeType) {
      return {
        ok: false,
        code: 'UNSUPPORTED_FORMAT',
        message: 'Unsupported image format for Base64 conversion'
      }
    }

    return {
      ok: true,
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      byteLength: buffer.byteLength,
      estimatedBase64Bytes: Math.ceil(buffer.byteLength / 3) * 4,
      mimeType
    }
  } catch (err) {
    const code = (err as { code?: string } | null)?.code
    if (code === 'ENOENT') {
      return { ok: false, code: 'NOT_FOUND', message: 'Local image file not found' }
    }
    return {
      ok: false,
      code: 'IO_ERROR',
      message: err instanceof Error ? err.message : String(err)
    }
  }
}

export const extractBase64ImageToLocal = async(
  request: ExtractBase64ImageRequest,
  deps: ExtractBase64Deps = {}
): Promise<ExtractBase64ImageResult> => {
  const match = /^data:([^,]*),([\s\S]*)$/i.exec((request.dataUrl || '').trim())
  if (!match) {
    return { ok: false, code: 'INVALID_DATA_URL', message: 'Invalid data URL' }
  }

  const metadata = match[1].trim()
  const payload = match[2]
  const parts = metadata.split(';')
  const rawMime = (parts.shift()?.trim() || '').toLowerCase()
  if (!rawMime.startsWith('image/')) {
    return { ok: false, code: 'INVALID_DATA_URL', message: 'Data URL is not an image MIME type' }
  }

  const isBase64 = parts.some((p) => p.trim().toLowerCase() === 'base64')
  let buffer: Buffer
  try {
    if (isBase64) {
      const cleaned = payload.replace(/\s+/g, '')
      if (!cleaned) {
        return { ok: false, code: 'INVALID_DATA_URL', message: 'Empty Base64 payload' }
      }
      buffer = Buffer.from(cleaned, 'base64')
    } else {
      buffer = Buffer.from(decodeURIComponent(payload), 'utf8')
    }
  } catch {
    return { ok: false, code: 'INVALID_DATA_URL', message: 'Malformed Base64 image payload' }
  }

  const detected = detectImageFormatFromBuffer(buffer)
  const fallbackExt = MIME_TO_EXT[rawMime]
  if (!detected && !fallbackExt) {
    return {
      ok: false,
      code: 'INVALID_IMAGE',
      message: 'Decoded payload is not a supported image format'
    }
  }

  const ext = sanitizeImageExtension(detected?.ext ?? fallbackExt, '.png')
  const mimeType = detected?.mimeType ?? rawMime

  try {
    const outputDir = resolveTargetDir(
      request.outputDir,
      request.documentPath,
      deps.getFallbackImageFolder ?? imageLocalizeContext.getFallbackImageFolder
    )
    const baseName = sanitizeImageBaseName(
      request.baseNameHint?.replace(/\.[^/.]+$/, '') || 'image',
      'image'
    )
    const saved = await saveImageUniqueToDir({
      outputDir,
      baseName,
      ext,
      data: buffer
    })
    const markdownSrc = await formatMarkdownSrc(
      saved.filePath,
      request.documentPath,
      request.preferRelative
    )
    return {
      ok: true,
      savedPath: saved.filePath,
      markdownSrc,
      fileName: saved.fileName,
      byteLength: buffer.byteLength,
      mimeType
    }
  } catch (err) {
    return {
      ok: false,
      code: 'IO_ERROR',
      message: err instanceof Error ? err.message : String(err)
    }
  }
}

export const registerImageLocalizeHandlers = (): void => {
  ipcMain.handle(
    IMAGE_LOCALIZE_CHANNELS.localizeRemote,
    (_event, request: LocalizeRemoteImageRequest) => localizeRemoteImage(request)
  )
  ipcMain.handle(
    IMAGE_LOCALIZE_CHANNELS.readLocalForBase64,
    (_event, request: ReadLocalImageForBase64Request) => readLocalImageForBase64(request)
  )
  ipcMain.handle(
    IMAGE_LOCALIZE_CHANNELS.extractBase64,
    (_event, request: ExtractBase64ImageRequest) => extractBase64ImageToLocal(request)
  )
}
