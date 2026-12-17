import * as nodeZlib from 'node:zlib'
import { InvalidZipEntryNameError, crc32 } from './miniZipWriter'

const { inflateRawSync } = nodeZlib

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50

const FLAG_UTF8 = 0x0800
const FLAG_ENCRYPTED = 0x0001
const METHOD_STORE = 0
const METHOD_DEFLATE = 8

const EOCD_MIN_BYTES = 22
const MAX_ZIP_COMMENT_BYTES = 65535
const S_IFMT = 0o170000
const S_IFLNK = 0o120000

export const DEFAULT_MAX_ZIP_ENTRIES = 4096
export const DEFAULT_MAX_ZIP_ENTRY_BYTES = 50 * 1024 * 1024
export const DEFAULT_MAX_ZIP_TOTAL_BYTES = 200 * 1024 * 1024

export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipFormatError'
  }
}

export class UnsafeZipSymlinkError extends Error {
  constructor(name: string) {
    super(`ZIP archive contains a symbolic link entry: ${JSON.stringify(name)}`)
    this.name = 'UnsafeZipSymlinkError'
  }
}

export class ZipLimitExceededError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipLimitExceededError'
  }
}

export interface ParsedZipEntry {
  name: string
  data: Buffer
  isDirectory: boolean
}

export interface MiniZipReadOptions {
  maxEntries?: number
  maxEntryBytes?: number
  maxTotalBytes?: number
}

export const assertSafeArchiveRelativePath = (rawName: string): string => {
  if (
    typeof rawName !== 'string' ||
    rawName.length === 0 ||
    rawName.includes('\u0000') ||
    rawName.includes('\\') ||
    rawName.startsWith('/') ||
    /^[a-zA-Z]:/.test(rawName)
  ) {
    throw new InvalidZipEntryNameError(rawName)
  }

  const trimmed = rawName.endsWith('/') ? rawName.slice(0, -1) : rawName
  if (!trimmed) {
    throw new InvalidZipEntryNameError(rawName)
  }

  const segments = trimmed.split('/')
  if (segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..')) {
    throw new InvalidZipEntryNameError(rawName)
  }

  return trimmed
}

const findEocdOffset = (buffer: Buffer): number => {
  const minOffset = Math.max(0, buffer.length - EOCD_MIN_BYTES - MAX_ZIP_COMMENT_BYTES)
  for (let offset = buffer.length - EOCD_MIN_BYTES; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === SIG_EOCD) {
      const commentLen = buffer.readUInt16LE(offset + 20)
      if (offset + EOCD_MIN_BYTES + commentLen === buffer.length) {
        return offset
      }
    }
  }
  return -1
}

export const parseMiniZip = (
  buffer: Buffer,
  options: MiniZipReadOptions = {}
): ParsedZipEntry[] => {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES

  if (!Buffer.isBuffer(buffer) || buffer.length < EOCD_MIN_BYTES) {
    throw new ZipFormatError('File is too small to be a valid ZIP archive.')
  }

  const eocdOffset = findEocdOffset(buffer)
  if (eocdOffset === -1) {
    throw new ZipFormatError('ZIP End of Central Directory signature not found.')
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const centralSize = buffer.readUInt32LE(eocdOffset + 12)
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16)

  if (
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new ZipFormatError('Unsupported ZIP64 archive.')
  }

  if (totalEntries > maxEntries) {
    throw new ZipLimitExceededError(`ZIP archive exceeds the ${maxEntries}-entry limit.`)
  }

  if (centralOffset + centralSize > eocdOffset) {
    throw new ZipFormatError('ZIP Central Directory bounds are invalid.')
  }

  const results: ParsedZipEntry[] = []
  let cursor = centralOffset
  let totalUncompressedBytes = 0

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new ZipFormatError('Truncated ZIP Central Directory entry.')
    }
    if (buffer.readUInt32LE(cursor) !== SIG_CENTRAL) {
      throw new ZipFormatError('Invalid ZIP Central Directory entry signature.')
    }

    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const expectedCrc = buffer.readUInt32LE(cursor + 16) >>> 0
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLen = buffer.readUInt16LE(cursor + 28)
    const extraLen = buffer.readUInt16LE(cursor + 30)
    const commentLen = buffer.readUInt16LE(cursor + 32)
    const externalAttrs = buffer.readUInt32LE(cursor + 38)
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42)

    const nameStart = cursor + 46
    const nextCursor = nameStart + nameLen + extraLen + commentLen
    if (nextCursor > centralOffset + centralSize) {
      throw new ZipFormatError('ZIP Central Directory metadata overflows bounds.')
    }

    const encoding = flags & FLAG_UTF8 ? 'utf8' : 'latin1'
    const rawName = buffer.subarray(nameStart, nameStart + nameLen).toString(encoding)
    cursor = nextCursor

    if (flags & FLAG_ENCRYPTED) {
      throw new ZipFormatError(`Encrypted ZIP entries are not supported: ${JSON.stringify(rawName)}`)
    }

    const unixMode = (externalAttrs >>> 16) & S_IFMT
    if (unixMode === S_IFLNK) {
      throw new UnsafeZipSymlinkError(rawName)
    }

    const isDirectory = rawName.endsWith('/')
    const cleanName = assertSafeArchiveRelativePath(rawName)

    if (isDirectory) {
      results.push({ name: cleanName, data: Buffer.alloc(0), isDirectory: true })
      continue
    }

    if (uncompressedSize > maxEntryBytes) {
      throw new ZipLimitExceededError(
        `ZIP entry "${cleanName}" exceeds the ${maxEntryBytes}-byte per-entry limit.`
      )
    }
    if (totalUncompressedBytes + uncompressedSize > maxTotalBytes) {
      throw new ZipLimitExceededError(
        `ZIP archive exceeds the ${maxTotalBytes}-byte uncompressed size limit.`
      )
    }

    if (localHeaderOffset + 30 > centralOffset) {
      throw new ZipFormatError(`Invalid ZIP local header offset for "${cleanName}".`)
    }
    if (buffer.readUInt32LE(localHeaderOffset) !== SIG_LOCAL) {
      throw new ZipFormatError(`Invalid ZIP local header signature for "${cleanName}".`)
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize

    if (dataEnd > centralOffset) {
      throw new ZipFormatError(`ZIP entry data exceeds bounds for "${cleanName}".`)
    }

    const payload = buffer.subarray(dataStart, dataEnd)
    let uncompressed: Buffer
    if (method === METHOD_STORE) {
      uncompressed = Buffer.from(payload)
    } else if (method === METHOD_DEFLATE) {
      try {
        uncompressed = inflateRawSync(payload, { maxOutputLength: maxEntryBytes })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (/maxOutputLength|Cannot create a Buffer|overflow/i.test(message)) {
          throw new ZipLimitExceededError(
            `ZIP entry "${cleanName}" exceeds the ${maxEntryBytes}-byte per-entry inflate limit.`
          )
        }
        throw new ZipFormatError(`Failed to inflate ZIP entry "${cleanName}": ${message}`)
      }
    } else {
      throw new ZipFormatError(`Unsupported ZIP compression method ${method} for "${cleanName}".`)
    }

    if (uncompressed.length !== uncompressedSize) {
      throw new ZipFormatError(`ZIP entry size mismatch for "${cleanName}".`)
    }
    if (totalUncompressedBytes + uncompressed.length > maxTotalBytes) {
      throw new ZipLimitExceededError(
        `ZIP archive exceeds the ${maxTotalBytes}-byte total uncompressed limit.`
      )
    }
    if (crc32(uncompressed) !== expectedCrc) {
      throw new ZipFormatError(`ZIP CRC-32 checksum mismatch for "${cleanName}".`)
    }

    totalUncompressedBytes += uncompressed.length
    results.push({ name: cleanName, data: uncompressed, isDirectory: false })
  }

  return results
}
