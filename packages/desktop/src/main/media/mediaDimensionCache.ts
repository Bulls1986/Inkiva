import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import { app } from 'electron'
import writeFileAtomic from 'write-file-atomic'
import type { MediaDimension } from '@shared/types/mediaDimension'
import {
  createPinnedLookup,
  validatePublicHttpUrl,
  type SafeFetchOptions
} from '../net/ssrfGuard'
import type { RemoteImageGuard } from '../remoteImageGuard'

const LOCAL_HEADER_READ_BYTES = 64 * 1024
const REMOTE_RANGE_END_BYTE = 4095
const REMOTE_STREAM_ABORT_BYTES = 32 * 1024
const REMOTE_TIMEOUT_MS = 1500
const REMOTE_MAX_CONCURRENCY = 4
const MAX_URL_LRU_ENTRIES = 2000
const MAX_URL_STORE_BYTES = 512 * 1024
const DEFAULT_DEBOUNCE_MS = 600
const MAX_REASONABLE_DIMENSION = 65536
const STORE_VERSION = 1

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

interface LocalCacheEntry {
  readonly mtimeMs: number
  readonly size: number
  readonly dimension: MediaDimension | null
}

interface StoredUrlFile {
  version: number
  entries: Array<[string, MediaDimension]>
}

export interface ProbeRemoteOptions {
  readonly webContentsId?: number
  readonly timeoutMs?: number
}

export interface MediaDimensionCacheOptions {
  readonly storePath: string
  readonly remoteImageGuard?: Pick<RemoteImageGuard, 'shouldCancelRequest'> | null
  readonly maxEntries?: number
  readonly maxStoreBytes?: number
  readonly debounceMs?: number
  readonly maxConcurrency?: number
  readonly writeFileAtomicFn?: (filePath: string, data: string) => Promise<void>
  readonly ssrfOptions?: Pick<SafeFetchOptions, 'lookup' | 'connectAddressOverride'>
}

const isValidDim = (w: number, h: number): boolean =>
  Number.isFinite(w) &&
  Number.isFinite(h) &&
  w > 0 &&
  h > 0 &&
  w <= MAX_REASONABLE_DIMENSION &&
  h <= MAX_REASONABLE_DIMENSION

const readUInt24LE = (buf: Uint8Array, offset: number): number =>
  buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16)

const readUInt16BE = (buf: Uint8Array, offset: number): number =>
  (buf[offset] << 8) | buf[offset + 1]

const readUInt16LE = (buf: Uint8Array, offset: number): number =>
  buf[offset] | (buf[offset + 1] << 8)

const readUInt32BE = (buf: Uint8Array, offset: number): number =>
  ((buf[offset] << 24) |
    (buf[offset + 1] << 16) |
    (buf[offset + 2] << 8) |
    buf[offset + 3]) >>>
  0

const matchAscii = (buf: Uint8Array, offset: number, text: string): boolean => {
  if (offset + text.length > buf.length) return false
  for (let i = 0; i < text.length; i++) {
    if (buf[offset + i] !== text.charCodeAt(i)) return false
  }
  return true
}

const parsePngHeader = (buf: Uint8Array): MediaDimension | null => {
  if (buf.length < 24) return null
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (buf[i] !== PNG_SIG[i]) return null
  }
  if (!matchAscii(buf, 12, 'IHDR')) return null
  const width = readUInt32BE(buf, 16)
  const height = readUInt32BE(buf, 20)
  return isValidDim(width, height) ? { width, height } : null
}

const parseGifHeader = (buf: Uint8Array): MediaDimension | null => {
  if (buf.length < 10) return null
  if (!matchAscii(buf, 0, 'GIF87a') && !matchAscii(buf, 0, 'GIF89a')) return null
  const width = readUInt16LE(buf, 6)
  const height = readUInt16LE(buf, 8)
  return isValidDim(width, height) ? { width, height } : null
}

const parseJpegHeader = (buf: Uint8Array): MediaDimension | null => {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let offset = 2
  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1
      continue
    }
    // Skip repeated 0xFF fill bytes
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1
    }
    if (offset >= buf.length) return null
    const marker = buf[offset]
    offset += 1
    // Standalone markers without length field
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9 || marker === 0xda) return null
      continue
    }
    if (marker === 0xda) return null // Start of Scan: no SOF found
    if (offset + 2 > buf.length) return null
    const segLen = readUInt16BE(buf, offset)
    if (segLen < 2 || offset + segLen > buf.length) return null

    // SOF0 (baseline) and SOF2 (progressive) carry height/width right after precision byte
    if (marker === 0xc0 || marker === 0xc2) {
      if (offset + 7 > buf.length) return null
      const height = readUInt16BE(buf, offset + 3)
      const width = readUInt16BE(buf, offset + 5)
      return isValidDim(width, height) ? { width, height } : null
    }
    offset += segLen
  }
  return null
}

const parseWebpHeader = (buf: Uint8Array): MediaDimension | null => {
  if (buf.length < 21) return null
  if (!matchAscii(buf, 0, 'RIFF') || !matchAscii(buf, 8, 'WEBP')) return null

  if (matchAscii(buf, 12, 'VP8 ')) {
    if (buf.length < 30) return null
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null
    const width = readUInt16LE(buf, 26) & 0x3fff
    const height = readUInt16LE(buf, 28) & 0x3fff
    return isValidDim(width, height) ? { width, height } : null
  }

  if (matchAscii(buf, 12, 'VP8L')) {
    if (buf.length < 25 || buf[20] !== 0x2f) return null
    const bits =
      (buf[21] | (buf[22] << 8) | (buf[23] << 16) | (buf[24] << 24)) >>> 0
    const width = (bits & 0x3fff) + 1
    const height = ((bits >>> 14) & 0x3fff) + 1
    return isValidDim(width, height) ? { width, height } : null
  }

  if (matchAscii(buf, 12, 'VP8X')) {
    if (buf.length < 30) return null
    const width = readUInt24LE(buf, 24) + 1
    const height = readUInt24LE(buf, 27) + 1
    return isValidDim(width, height) ? { width, height } : null
  }

  return null
}

const parseSvgLength = (raw: string | undefined): number | null => {
  if (!raw) return null
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw)
  if (!match) return null
  const value = Number.parseFloat(match[1])
  return Number.isFinite(value) && value > 0 ? value : null
}

const parseSvgHeader = (buf: Uint8Array): MediaDimension | null => {
  if (buf.length < 16) return null
  const sampleLen = Math.min(buf.length, 4096)
  const text = Buffer.from(buf.buffer, buf.byteOffset, sampleLen).toString('utf8')
  const svgStart = text.indexOf('<svg')
  if (svgStart === -1) return null
  const svgEnd = text.indexOf('>', svgStart)
  if (svgEnd === -1) return null
  const tag = text.slice(svgStart, svgEnd + 1)

  const wMatch = /\bwidth\s*=\s*["']([^"']+)["']/i.exec(tag)
  const hMatch = /\bheight\s*=\s*["']([^"']+)["']/i.exec(tag)
  const w = parseSvgLength(wMatch?.[1])
  const h = parseSvgLength(hMatch?.[1])
  if (w !== null && h !== null && isValidDim(w, h)) {
    return { width: Math.round(w), height: Math.round(h) }
  }

  const vbMatch = /\bviewBox\s*=\s*["']\s*[+-]?\d*\.?\d+[\s,]+[+-]?\d*\.?\d+[\s,]+(\d*\.?\d+)[\s,]+(\d*\.?\d+)\s*["']/i.exec(tag)
  if (vbMatch) {
    const vbW = Number.parseFloat(vbMatch[1])
    const vbH = Number.parseFloat(vbMatch[2])
    if (isValidDim(vbW, vbH)) {
      return { width: Math.round(vbW), height: Math.round(vbH) }
    }
  }
  return null
}

/**
 * Pure binary/SVG header dimension parser. Reads no filesystem or network I/O
 * and returns `null` safely on truncated, malformed, or unsupported payloads.
 */
export function parseImageHeaderDimension(buf: Uint8Array): MediaDimension | null {
  if (buf.length === 0) return null
  return (
    parsePngHeader(buf) ??
    parseJpegHeader(buf) ??
    parseGifHeader(buf) ??
    parseWebpHeader(buf) ??
    parseSvgHeader(buf)
  )
}

export function normalizeMediaUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  const protocol = parsed.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') {
    return null
  }
  parsed.hash = ''
  return parsed.toString()
}

export class MediaDimensionCache {
  private readonly _storePath: string
  private readonly _maxEntries: number
  private readonly _maxStoreBytes: number
  private readonly _debounceMs: number
  private readonly _maxConcurrency: number
  private readonly _writeFileAtomic: (filePath: string, data: string) => Promise<void>
  private readonly _ssrfOptions?: Pick<SafeFetchOptions, 'lookup' | 'connectAddressOverride'>
  private _remoteImageGuard: Pick<RemoteImageGuard, 'shouldCancelRequest'> | null
  private readonly _localCache = new Map<string, LocalCacheEntry>()
  private readonly _urlLru = new Map<string, MediaDimension>()
  private readonly _urlEntryBytes = new Map<string, number>()
  private _urlTotalBytes = Buffer.byteLength('{"version":1,"entries":[]}', 'utf8')
  private readonly _inFlightRemote = new Map<string, Promise<MediaDimension | null>>()
  private _activeRemoteCount = 0
  private readonly _remoteWaitQueue: Array<() => void> = []
  private _persistTimer: ReturnType<typeof setTimeout> | null = null
  private _persistPromise: Promise<void> | null = null
  private _dirty = false
  private _disposed = false

  constructor(options: MediaDimensionCacheOptions) {
    this._storePath = options.storePath
    this._remoteImageGuard = options.remoteImageGuard ?? null
    this._maxEntries = options.maxEntries ?? MAX_URL_LRU_ENTRIES
    this._maxStoreBytes = options.maxStoreBytes ?? MAX_URL_STORE_BYTES
    this._debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this._maxConcurrency = Math.max(1, options.maxConcurrency ?? REMOTE_MAX_CONCURRENCY)
    this._writeFileAtomic =
      options.writeFileAtomicFn ?? ((filePath, data) => writeFileAtomic(filePath, data, 'utf8'))
    this._ssrfOptions = options.ssrfOptions
    this._loadFromDiskSync()
  }

  setRemoteImageGuard(guard: Pick<RemoteImageGuard, 'shouldCancelRequest'> | null): void {
    this._remoteImageGuard = guard
  }

  getCachedUrlDimension(rawUrl: string): MediaDimension | null {
    const key = normalizeMediaUrl(rawUrl)
    if (!key) return null
    const existing = this._urlLru.get(key)
    if (!existing) return null
    // Refresh LRU order
    this._urlLru.delete(key)
    this._urlLru.set(key, existing)
    return existing
  }

  recordUrlDimension(rawUrl: string, width: number, height: number): boolean {
    const key = normalizeMediaUrl(rawUrl)
    if (!key || !isValidDim(width, height)) return false
    const dim: MediaDimension = { width: Math.round(width), height: Math.round(height) }
    const prevBytes = this._urlEntryBytes.get(key)
    if (prevBytes !== undefined) {
      this._urlTotalBytes -= prevBytes
    }
    const nextBytes = Buffer.byteLength(JSON.stringify([key, dim]), 'utf8') + 1
    this._urlLru.delete(key)
    this._urlLru.set(key, dim)
    this._urlEntryBytes.set(key, nextBytes)
    this._urlTotalBytes += nextBytes
    this._evictOverflow()
    this._dirty = true
    this._schedulePersist()
    return true
  }

  async probeLocalHeader(filePath: string): Promise<MediaDimension | null> {
    if (!filePath || typeof filePath !== 'string') return null
    const resolved = path.resolve(filePath)
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(resolved)
    } catch {
      return null
    }
    if (!stat.isFile() || stat.size <= 0) return null

    const cached = this._localCache.get(resolved)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.dimension
    }

    const readLen = Math.min(stat.size, LOCAL_HEADER_READ_BYTES)
    const buffer = Buffer.allocUnsafe(readLen)
    let fh: Awaited<ReturnType<typeof fs.open>> | null = null
    let dimension: MediaDimension | null
    try {
      fh = await fs.open(resolved, 'r')
      const { bytesRead } = await fh.read(buffer, 0, readLen, 0)
      dimension = parseImageHeaderDimension(buffer.subarray(0, bytesRead))
    } catch {
      dimension = null
    } finally {
      await fh?.close().catch(() => {})
    }

    this._localCache.set(resolved, { mtimeMs: stat.mtimeMs, size: stat.size, dimension })
    if (this._localCache.size > this._maxEntries) {
      const oldestKey = this._localCache.keys().next().value
      if (oldestKey !== undefined) this._localCache.delete(oldestKey)
    }
    return dimension
  }

  async probeRemoteHeader(
    rawUrl: string,
    opts: ProbeRemoteOptions = {}
  ): Promise<MediaDimension | null> {
    const normalized = normalizeMediaUrl(rawUrl)
    if (!normalized) return null

    // Privacy & security redline: block BEFORE any network activity or cache probe leak.
    if (
      this._remoteImageGuard?.shouldCancelRequest({
        webContentsId: opts.webContentsId,
        url: normalized,
        resourceType: 'image'
      })
    ) {
      return null
    }

    const cached = this.getCachedUrlDimension(normalized)
    if (cached) return cached

    const inFlight = this._inFlightRemote.get(normalized)
    if (inFlight) return inFlight

    const task = this._runWithConcurrency(async() => {
      const timeoutMs =
        typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
          ? opts.timeoutMs
          : REMOTE_TIMEOUT_MS
      const dim = await this._fetchRemoteHeaderDimension(normalized, timeoutMs)
      if (dim) {
        this.recordUrlDimension(normalized, dim.width, dim.height)
      }
      return dim
    }).finally(() => {
      this._inFlightRemote.delete(normalized)
    })

    this._inFlightRemote.set(normalized, task)
    return task
  }

  async flush(budgetMs = 1500): Promise<boolean> {
    if (this._persistTimer !== null) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
    }
    if (!this._dirty && !this._persistPromise) return true
    const flushTask = this._persistNow()
    let timer: ReturnType<typeof setTimeout> | null = null
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(50, budgetMs))
    })
    try {
      const ok = await Promise.race([flushTask.then(() => true, () => false), timedOut])
      return ok
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  dispose(): void {
    this._disposed = true
    if (this._persistTimer !== null) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
    }
    this._remoteWaitQueue.length = 0
  }

  private async _runWithConcurrency<T>(fn: () => Promise<T>): Promise<T> {
    if (this._activeRemoteCount >= this._maxConcurrency) {
      await new Promise<void>((resolve) => {
        this._remoteWaitQueue.push(resolve)
      })
    }
    this._activeRemoteCount += 1
    try {
      return await fn()
    } finally {
      this._activeRemoteCount = Math.max(0, this._activeRemoteCount - 1)
      const next = this._remoteWaitQueue.shift()
      next?.()
    }
  }

  private async _fetchRemoteHeaderDimension(
    url: string,
    timeoutMs: number
  ): Promise<MediaDimension | null> {
    let validated: Awaited<ReturnType<typeof validatePublicHttpUrl>>
    try {
      validated = await validatePublicHttpUrl(url, { lookup: this._ssrfOptions?.lookup })
    } catch {
      return null
    }

    const connectIp = this._ssrfOptions?.connectAddressOverride ?? validated.resolvedAddress
    const connectFamily: 4 | 6 = net.isIPv6(connectIp)
      ? 6
      : net.isIPv4(connectIp)
        ? 4
        : validated.family
    const isHttps = validated.parsedUrl.protocol === 'https:'

    return new Promise((resolve) => {
      let settled = false
      const finish = (value: MediaDimension | null): void => {
        if (settled) return
        settled = true
        resolve(value)
      }

      const client = isHttps ? https : http
      const req = client.get(
        validated.parsedUrl,
        {
          lookup: createPinnedLookup(connectIp, connectFamily),
          ...(isHttps ? { servername: validated.parsedUrl.hostname } : {}),
          headers: {
            Range: `bytes=0-${REMOTE_RANGE_END_BYTE}`
          },
          timeout: timeoutMs
        },
        (res) => {
          const status = res.statusCode ?? 0
          if (status !== 200 && status !== 206) {
            res.resume()
            req.destroy()
            finish(null)
            return
          }

          const chunks: Buffer[] = []
          let totalBytes = 0

          const cleanup = (): void => {
            res.removeAllListeners('data')
            res.destroy()
            req.destroy()
          }

          res.on('data', (chunk: Buffer) => {
            if (settled) {
              cleanup()
              return
            }
            const remaining = REMOTE_STREAM_ABORT_BYTES - totalBytes
            if (remaining <= 0) {
              cleanup()
              finish(parseImageHeaderDimension(Buffer.concat(chunks, totalBytes)))
              return
            }
            const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
            chunks.push(slice)
            totalBytes += slice.length

            const parsed = parseImageHeaderDimension(Buffer.concat(chunks, totalBytes))
            if (parsed) {
              cleanup()
              finish(parsed)
              return
            }
            if (totalBytes >= REMOTE_STREAM_ABORT_BYTES) {
              cleanup()
              finish(null)
            }
          })

          res.on('end', () => {
            if (!settled) {
              finish(totalBytes > 0 ? parseImageHeaderDimension(Buffer.concat(chunks, totalBytes)) : null)
            }
          })

          res.on('error', () => {
            finish(null)
          })
        }
      )

      req.on('timeout', () => {
        req.destroy()
        finish(null)
      })
      req.on('error', () => {
        finish(null)
      })
    })
  }

  private _evictOverflow(): void {
    while (this._urlLru.size > this._maxEntries) {
      const oldest = this._urlLru.keys().next().value
      if (oldest === undefined) break
      this._urlLru.delete(oldest)
      const removedBytes = this._urlEntryBytes.get(oldest)
      if (removedBytes !== undefined) {
        this._urlTotalBytes -= removedBytes
        this._urlEntryBytes.delete(oldest)
      }
    }
    while (this._urlTotalBytes > this._maxStoreBytes && this._urlLru.size > 0) {
      const oldest = this._urlLru.keys().next().value
      if (oldest === undefined) break
      this._urlLru.delete(oldest)
      const removedBytes = this._urlEntryBytes.get(oldest)
      if (removedBytes !== undefined) {
        this._urlTotalBytes -= removedBytes
        this._urlEntryBytes.delete(oldest)
      }
    }
  }

  private _serialize(): string {
    const payload: StoredUrlFile = {
      version: STORE_VERSION,
      entries: [...this._urlLru.entries()]
    }
    return JSON.stringify(payload)
  }

  private _loadFromDiskSync(): void {
    try {
      if (!existsSync(this._storePath)) return
      const raw = readFileSync(this._storePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<StoredUrlFile>
      if (parsed.version !== STORE_VERSION || !Array.isArray(parsed.entries)) return
      for (const item of parsed.entries) {
        if (!Array.isArray(item) || item.length !== 2) continue
        const [rawUrl, dim] = item
        if (typeof rawUrl !== 'string' || !dim || typeof dim !== 'object') continue
        const key = normalizeMediaUrl(rawUrl)
        const w = (dim as MediaDimension).width
        const h = (dim as MediaDimension).height
        if (key && isValidDim(w, h)) {
          const dim = { width: Math.round(w), height: Math.round(h) }
          const prevBytes = this._urlEntryBytes.get(key)
          if (prevBytes !== undefined) this._urlTotalBytes -= prevBytes
          const entryBytes = Buffer.byteLength(JSON.stringify([key, dim]), 'utf8') + 1
          this._urlLru.set(key, dim)
          this._urlEntryBytes.set(key, entryBytes)
          this._urlTotalBytes += entryBytes
        }
      }
      this._evictOverflow()
    } catch {
      // Corrupt or unreadable cache starts empty cleanly.
    }
  }

  private _schedulePersist(): void {
    if (this._disposed || this._persistTimer !== null) return
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null
      void this._persistNow()
    }, this._debounceMs)
  }

  private _persistNow(): Promise<void> {
    if (!this._dirty) return this._persistPromise ?? Promise.resolve()
    this._dirty = false
    const serialized = this._serialize()
    const run = async(): Promise<void> => {
      await fs.mkdir(path.dirname(this._storePath), { recursive: true })
      await this._writeFileAtomic(this._storePath, serialized)
    }
    this._persistPromise = run()
      .catch(() => {
        this._dirty = true
      })
      .finally(() => {
        this._persistPromise = null
      })
    return this._persistPromise
  }
}

let singletonCache: MediaDimensionCache | null = null
let pendingGuard: Pick<RemoteImageGuard, 'shouldCancelRequest'> | null = null

export const setMediaDimensionRemoteImageGuard = (
  guard: Pick<RemoteImageGuard, 'shouldCancelRequest'> | null
): void => {
  pendingGuard = guard
  singletonCache?.setRemoteImageGuard(guard)
}

export const getMediaDimensionCache = (): MediaDimensionCache => {
  if (!singletonCache) {
    const userData = app.getPath('userData')
    singletonCache = new MediaDimensionCache({
      storePath: path.join(userData, 'media-dimensions-lru.json'),
      remoteImageGuard: pendingGuard
    })
  }
  return singletonCache
}

export const hasMediaDimensionCache = (): boolean => singletonCache !== null

export const flushMediaDimensionCacheOnQuit = async(budgetMs = 1500): Promise<boolean> => {
  if (!singletonCache) return true
  const ok = await singletonCache.flush(budgetMs)
  singletonCache.dispose()
  singletonCache = null
  return ok
}
