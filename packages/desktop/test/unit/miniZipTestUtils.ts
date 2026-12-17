import { inflateRawSync } from 'node:zlib'

/**
 * Minimal read-only PKZIP parser used by BL-014 unit tests to verify that the
 * zero-dependency writer emits structurally valid ZIP archives.
 */

export interface ParsedZipEntry {
  name: string
  method: number
  flags: number
  crc32: number
  compressedBytes: number
  uncompressedBytes: number
  dosTime: number
  dosDate: number
  localOffset: number
  data: Buffer
}

export interface ParsedZip {
  entries: ParsedZipEntry[]
  eocdOffset: number
  entryCount: number
  commentLength: number
}

const SIG_EOCD = 0x06054b50
const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50

export const parseZipBuffer = (buf: Buffer): ParsedZip => {
  let eocd = -1
  const searchStart = Math.max(0, buf.length - 22 - 65536)
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) {
    throw new Error('EOCD signature not found')
  }
  const entryCount = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  const commentLength = buf.readUInt16LE(eocd + 20)
  if (entryCount > 0 && buf.readUInt32LE(cdOffset) !== SIG_CENTRAL) {
    throw new Error('central directory signature mismatch')
  }

  const entries: ParsedZipEntry[] = []
  let cursor = cdOffset
  for (let i = 0; i < entryCount; i += 1) {
    if (buf.readUInt32LE(cursor) !== SIG_CENTRAL) {
      throw new Error(`bad central directory header at ${cursor}`)
    }
    const flags = buf.readUInt16LE(cursor + 8)
    const method = buf.readUInt16LE(cursor + 10)
    const crc = buf.readUInt32LE(cursor + 16)
    const compressedBytes = buf.readUInt32LE(cursor + 20)
    const uncompressedBytes = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const dosTime = buf.readUInt16LE(cursor + 12)
    const dosDate = buf.readUInt16LE(cursor + 14)
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')

    if (buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new Error(`bad local header at ${localOffset}`)
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const raw = buf.subarray(dataStart, dataStart + compressedBytes)
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw)
    entries.push({
      name,
      method,
      flags,
      crc32: crc,
      compressedBytes,
      uncompressedBytes,
      dosTime,
      dosDate,
      localOffset,
      data
    })
    cursor += 46 + nameLen + extraLen + commentLen
  }
  if (cursor !== cdOffset + cdSize) {
    throw new Error('central directory size mismatch')
  }
  return { entries, eocdOffset: eocd, entryCount, commentLength }
}

export const decodeDosDateTime = (time: number, date: number): {
  year: number
  month: number
  day: number
  hours: number
  minutes: number
  seconds: number
} => ({
  year: ((date >> 9) & 0x7f) + 1980,
  month: ((date >> 5) & 0x0f) || 1,
  day: (date & 0x1f) || 1,
  hours: (time >> 11) & 0x1f,
  minutes: (time >> 5) & 0x3f,
  seconds: (time & 0x1f) * 2
})
