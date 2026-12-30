import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { LOCAL_MEDIA_HOST, LOCAL_MEDIA_SCHEME } from '@shared/media/localMediaUrl'
import {
  canonicalizeForBoundary,
  ensureOpenedFileTracking,
  getAllAllowedBoundaryRoots,
  hasSensitiveSegment,
  isFilesystemRootPath,
  isUserSelectedMediaFile
} from '../security/localPathBoundary'

export const MAX_LOCAL_MEDIA_BYTES = 50 * 1024 * 1024

export const LOCAL_MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.pdf': 'application/pdf'
})

export interface LocalMediaProtocolOptions {
  getAllowedRoots?: () => string[]
  isAllowedMediaFile?: (canonicalPath: string) => boolean
  maxFileBytes?: number
}

const isWithinAllowedRoot = (rootCanonical: string, targetCanonical: string): boolean => {
  if (targetCanonical === rootCanonical) return false
  const rel = path.relative(rootCanonical, targetCanonical)
  return rel.length > 0 && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

const emptyErrorResponse = (status: number, message: string): Response =>
  new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    }
  })

let protocolRegistered = false

export function createLocalMediaProtocolHandler(
  options: LocalMediaProtocolOptions = {}
): (request: Request) => Promise<Response> {
  const getAllowedRoots = options.getAllowedRoots ?? getAllAllowedBoundaryRoots
  const isAllowedMediaFile = options.isAllowedMediaFile ?? isUserSelectedMediaFile
  const maxFileBytes = options.maxFileBytes ?? MAX_LOCAL_MEDIA_BYTES

  return async(request: Request): Promise<Response> => {
    const method = (request.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      return emptyErrorResponse(405, 'Method Not Allowed')
    }

    let parsed: URL
    try {
      parsed = new URL(request.url)
    } catch {
      return emptyErrorResponse(400, 'Invalid local media URL')
    }

    if (parsed.protocol !== `${LOCAL_MEDIA_SCHEME}:` || parsed.hostname !== LOCAL_MEDIA_HOST) {
      return emptyErrorResponse(403, 'Disallowed local media host')
    }

    // Decode strictly once via URLSearchParams to prevent %252e%252e double-decoding bypasses.
    const rawPath = parsed.searchParams.get('path')
    if (!rawPath || rawPath.trim().length === 0 || rawPath.includes('\0')) {
      return emptyErrorResponse(400, 'Invalid local media path')
    }
    if (!path.isAbsolute(rawPath)) {
      return emptyErrorResponse(403, 'Local media path must be absolute')
    }

    const resolvedPath = path.resolve(rawPath)
    if (isFilesystemRootPath(rawPath, resolvedPath)) {
      return emptyErrorResponse(403, 'Filesystem root is not allowed')
    }
    if (hasSensitiveSegment(resolvedPath)) {
      return emptyErrorResponse(403, 'Access to sensitive path is denied')
    }

    const rawExt = path.extname(resolvedPath).toLowerCase()
    if (!Object.prototype.hasOwnProperty.call(LOCAL_MEDIA_MIME_BY_EXT, rawExt)) {
      return emptyErrorResponse(403, 'Unsupported media file type')
    }

    const allowedRoots = getAllowedRoots()
      .filter((r) => typeof r === 'string' && r.length > 0)
      .map((r) => canonicalizeForBoundary(r))

    const isAllowedTarget = (canonicalPath: string): boolean =>
      allowedRoots.some((root) => isWithinAllowedRoot(root, canonicalPath)) ||
      isAllowedMediaFile(canonicalPath)

    const candidateCanonical = canonicalizeForBoundary(resolvedPath)
    if (!isAllowedTarget(candidateCanonical)) {
      return emptyErrorResponse(403, 'Path is outside allowed boundaries')
    }

    let realPath: string
    try {
      realPath = await fs.promises.realpath(resolvedPath)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return emptyErrorResponse(404, 'Media file not found')
      }
      return emptyErrorResponse(403, 'Unable to resolve media path')
    }

    const normalizedReal = process.platform === 'win32' ? realPath.toLowerCase() : realPath
    if (hasSensitiveSegment(realPath)) {
      return emptyErrorResponse(403, 'Symlink target is sensitive')
    }
    if (!isAllowedTarget(normalizedReal)) {
      return emptyErrorResponse(403, 'Symlink target is outside allowed boundaries')
    }

    const realExt = path.extname(realPath).toLowerCase()
    const mimeType = Object.prototype.hasOwnProperty.call(LOCAL_MEDIA_MIME_BY_EXT, realExt)
      ? LOCAL_MEDIA_MIME_BY_EXT[realExt]
      : undefined
    if (!mimeType) {
      return emptyErrorResponse(403, 'Unsupported media file type')
    }

    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(realPath)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return emptyErrorResponse(404, 'Media file not found')
      }
      return emptyErrorResponse(403, 'Unable to stat media file')
    }

    if (!stat.isFile()) {
      return emptyErrorResponse(403, 'Target is not a regular file')
    }
    if (stat.size > maxFileBytes) {
      return emptyErrorResponse(413, 'Media file exceeds size limit')
    }

    const headers: Record<string, string> = {
      'Content-Type': mimeType,
      'Content-Length': String(stat.size),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    }
    if (realExt === '.svg') {
      headers['Content-Security-Policy'] = 'sandbox'
    }

    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers })
    }

    const nodeStream = fs.createReadStream(realPath)
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>
    return new Response(webStream, { status: 200, headers })
  }
}

export function registerLocalMediaProtocol(): void {
  if (protocolRegistered) return
  protocolRegistered = true
  ensureOpenedFileTracking()
  protocol.handle(LOCAL_MEDIA_SCHEME, createLocalMediaProtocolHandler())
}
