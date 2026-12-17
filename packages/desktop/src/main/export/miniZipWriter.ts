import * as nodeZlib from 'node:zlib'

const { deflateRawSync } = nodeZlib

/**
 * BL-014b: minimal, zero-dependency PKZIP writer built on Electron's built-in
 * `node:zlib` (DEFLATE + native CRC-32 where available). It intentionally
 * implements only what the portable archive export needs: STORE and DEFLATE
 * entries, UTF-8 file names (flag 0x0800) and zip-slip safe name validation.
 *
 * The output is a standards-compliant `.zip` readable by Windows Explorer,
 * macOS Archive Utility and Linux unzip/7-zip.
 */

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50

const FLAG_UTF8 = 0x0800
const METHOD_STORE = 0
const METHOD_DEFLATE = 8

const LOCAL_HEADER_BYTES = 30
const CENTRAL_HEADER_BYTES = 46
const EOCD_BYTES = 22

export type MiniZipCompressionMethod = 'store' | 'deflate'

export class InvalidZipEntryNameError extends Error {
  constructor(name: string) {
    super(`Invalid ZIP entry name: ${JSON.stringify(name)}`)
    this.name = 'InvalidZipEntryNameError'
  }
}

export class MiniZipOverflowError extends Error {
  constructor(limitBytes: number) {
    super(`ZIP output exceeds the ${limitBytes}-byte limit`)
    this.name = 'MiniZipOverflowError'
  }
}

// Node >= 22.2 exposes zlib.crc32 natively; keep a table fallback so the
// writer stays safe on any bundled runtime.
const nativeCrc32 =
  typeof (nodeZlib as unknown as { crc32?: (data: Buffer) => number }).crc32 === 'function'
    ? (nodeZlib as unknown as { crc32: (data: Buffer) => number }).crc32
    : null

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

const tableCrc32 = (data: Buffer): number => {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i += 1) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export const crc32 = (data: Buffer): number =>
  nativeCrc32 ? nativeCrc32(data) >>> 0 : tableCrc32(data)

export interface MiniZipEntry {
  /** Slash-separated entry path, e.g. `assets/photo.png`. Zip-slip unsafe names are rejected. */
  name: string
  data: Buffer
  /** Defaults to `deflate`. Use `store` for already-compressed payloads such as images. */
  method?: MiniZipCompressionMethod
  /** Defaults to now. DOS timestamps cannot represent years before 1980. */
  mtime?: Date
}

export interface MiniZipWriteOptions {
  /** Hard cap on the final archive size; throws MiniZipOverflowError when exceeded. */
  maxOutputBytes?: number
  /** Default timestamp for entries without an explicit `mtime`. */
  mtime?: Date
}

export interface MiniZipBuildResult {
  buffer: Buffer
  entryCount: number
  uncompressedBytes: number
  compressedBytes: number
}

const assertSafeEntryName = (name: string): void => {
  if (
    typeof name !== 'string' ||
    name.length === 0 ||
    name.includes('\u0000') ||
    name.includes('\\') ||
    name.startsWith('/') ||
    /^[a-zA-Z]:/.test(name) ||
    name.split('/').some((segment) => segment === '..')
  ) {
    throw new InvalidZipEntryNameError(name)
  }
}

const dosDateTime = (date: Date): { time: number; date: number } => {
  // The DOS date year field is 7 bits: clamp into the representable range so
  // out-of-range system clocks can never corrupt the timestamp bits.
  const year = Math.min(2107, Math.max(1980, date.getFullYear()))
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, date: dosDate }
}

export const buildMiniZip = (
  entries: MiniZipEntry[],
  options: MiniZipWriteOptions = {}
): MiniZipBuildResult => {
  const chunks: Buffer[] = []
  let offset = 0
  let uncompressedBytes = 0
  let compressedBytes = 0

  interface CentralRecord {
    nameBytes: Buffer
    method: number
    crc: number
    compressedSize: number
    uncompressedSize: number
    time: number
    date: number
    localOffset: number
  }
  const centralRecords: CentralRecord[] = []

  const defaultMtime = options.mtime ?? new Date()
  const capOutput = (): void => {
    if (options.maxOutputBytes !== undefined && offset > options.maxOutputBytes) {
      throw new MiniZipOverflowError(options.maxOutputBytes)
    }
  }

  const push = (buffer: Buffer): void => {
    chunks.push(buffer)
    offset += buffer.length
  }

  for (const entry of entries) {
    assertSafeEntryName(entry.name)
    const method = entry.method === 'store' ? METHOD_STORE : METHOD_DEFLATE
    const data = entry.data
    const compressed =
      method === METHOD_DEFLATE ? deflateRawSync(data, { level: 6 }) : data
    const crc = crc32(data)
    const nameBytes = Buffer.from(entry.name, 'utf8')
    const { time, date } = dosDateTime(entry.mtime ?? defaultMtime)
    const localOffset = offset

    const localHeader = Buffer.alloc(LOCAL_HEADER_BYTES)
    localHeader.writeUInt32LE(SIG_LOCAL, 0)
    localHeader.writeUInt16LE(20, 4) // version needed: 2.0
    localHeader.writeUInt16LE(FLAG_UTF8, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(time, 10)
    localHeader.writeUInt16LE(date, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBytes.length, 26)
    localHeader.writeUInt16LE(0, 28) // extra length
    push(localHeader)
    push(nameBytes)
    push(compressed)

    centralRecords.push({
      nameBytes,
      method,
      crc,
      compressedSize: compressed.length,
      uncompressedSize: data.length,
      time,
      date,
      localOffset
    })
    uncompressedBytes += data.length
    compressedBytes += compressed.length
    capOutput()
  }

  const centralOffset = offset
  for (const record of centralRecords) {
    const header = Buffer.alloc(CENTRAL_HEADER_BYTES)
    header.writeUInt32LE(SIG_CENTRAL, 0)
    header.writeUInt16LE(20, 4) // version made by: 2.0
    header.writeUInt16LE(20, 6) // version needed: 2.0
    header.writeUInt16LE(FLAG_UTF8, 8)
    header.writeUInt16LE(record.method, 10)
    header.writeUInt16LE(record.time, 12)
    header.writeUInt16LE(record.date, 14)
    header.writeUInt32LE(record.crc, 16)
    header.writeUInt32LE(record.compressedSize, 20)
    header.writeUInt32LE(record.uncompressedSize, 24)
    header.writeUInt16LE(record.nameBytes.length, 28)
    header.writeUInt16LE(0, 30) // extra length
    header.writeUInt16LE(0, 32) // comment length
    header.writeUInt16LE(0, 34) // disk number start
    header.writeUInt16LE(0, 36) // internal attributes
    header.writeUInt32LE(0, 38) // external attributes
    header.writeUInt32LE(record.localOffset, 42)
    push(header)
    push(record.nameBytes)
    capOutput()
  }

  const eocd = Buffer.alloc(EOCD_BYTES)
  eocd.writeUInt32LE(SIG_EOCD, 0)
  eocd.writeUInt16LE(0, 4) // disk number
  eocd.writeUInt16LE(0, 6) // disk with central directory
  eocd.writeUInt16LE(centralRecords.length, 8) // entries on this disk
  eocd.writeUInt16LE(centralRecords.length, 10) // total entries
  eocd.writeUInt32LE(offset - centralOffset, 12) // central directory size
  eocd.writeUInt32LE(centralOffset, 16) // central directory offset
  eocd.writeUInt16LE(0, 20) // comment length
  push(eocd)
  // Cap the final EOCD push too, so maxOutputBytes covers the whole archive.
  capOutput()

  return {
    buffer: Buffer.concat(chunks, offset),
    entryCount: centralRecords.length,
    uncompressedBytes,
    compressedBytes
  }
}
