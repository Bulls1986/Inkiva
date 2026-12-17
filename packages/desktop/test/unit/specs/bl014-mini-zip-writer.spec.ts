import { describe, expect, it } from 'vitest'
import {
  buildMiniZip,
  crc32,
  InvalidZipEntryNameError,
  MiniZipOverflowError
} from '../../../src/main/export/miniZipWriter'
import { decodeDosDateTime, parseZipBuffer } from '../miniZipTestUtils'

describe('BL-014b: miniZipWriter (zero-dependency PKZIP writer)', () => {
  it('computes standard CRC-32 checksums (known vectors)', () => {
    expect(crc32(Buffer.from(''))).toBe(0)
    expect(crc32(Buffer.from('abc'))).toBe(0x352441c2)
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    // Deterministic and unsigned
    const data = Buffer.from('Inkiva 便携导出 🎉')
    expect(crc32(data)).toBe(crc32(data))
    expect(crc32(data)).toBeGreaterThanOrEqual(0)
  })

  it('emits a structurally valid ZIP with STORE and DEFLATE entries', () => {
    const markdown = Buffer.from('# Title\n\nHello **Inkiva**\n', 'utf8')
    const repetitive = Buffer.from('compress me '.repeat(500), 'utf8')
    const result = buildMiniZip([
      { name: 'doc.md', data: markdown, method: 'store' },
      { name: 'assets/a.txt', data: repetitive }
    ])

    expect(result.entryCount).toBe(2)
    const parsed = parseZipBuffer(result.buffer)
    expect(parsed.entryCount).toBe(2)
    expect(parsed.entries).toHaveLength(2)

    const [md, asset] = parsed.entries
    expect(md.name).toBe('doc.md')
    expect(md.method).toBe(0) // STORE
    expect(md.data.equals(markdown)).toBe(true)
    expect(md.crc32).toBe(crc32(markdown))
    expect(md.compressedBytes).toBe(markdown.length)
    expect(md.uncompressedBytes).toBe(markdown.length)
    expect(md.flags & 0x0800).toBeTruthy() // UTF-8 flag

    expect(asset.name).toBe('assets/a.txt')
    expect(asset.method).toBe(8) // DEFLATE (default)
    expect(asset.data.equals(repetitive)).toBe(true)
    expect(asset.crc32).toBe(crc32(repetitive))
    expect(asset.compressedBytes).toBeLessThan(repetitive.length)

    expect(result.uncompressedBytes).toBe(markdown.length + repetitive.length)
    expect(result.compressedBytes).toBeLessThan(markdown.length + repetitive.length)
  })

  it('defaults to DEFLATE when method is omitted', () => {
    const result = buildMiniZip([
      { name: 'x.txt', data: Buffer.from('aaaabbbbcccc'.repeat(100)) }
    ])
    const parsed = parseZipBuffer(result.buffer)
    expect(parsed.entries[0]?.method).toBe(8)
  })

  it('round-trips UTF-8 Chinese file names with the UTF-8 flag set', () => {
    const data = Buffer.from('png-bytes')
    const result = buildMiniZip([
      { name: '图片/中文图片.png', data, method: 'store' },
      { name: 'emoji-🎉.txt', data }
    ])
    const parsed = parseZipBuffer(result.buffer)
    expect(parsed.entries[0]?.name).toBe('图片/中文图片.png')
    expect(parsed.entries[1]?.name).toBe('emoji-🎉.txt')
    for (const entry of parsed.entries) {
      expect(entry.flags & 0x0800).toBeTruthy()
    }
    // The raw buffer must contain the UTF-8 bytes, not mojibake
    const utf8Name = Buffer.from('中文图片', 'utf8')
    expect(result.buffer.includes(utf8Name)).toBe(true)
  })

  it('writes DOS timestamps derived from the mtime option', () => {
    const mtime = new Date(2026, 0, 2, 3, 4, 6)
    const result = buildMiniZip([{ name: 'a.txt', data: Buffer.from('x'), mtime }])
    const parsed = parseZipBuffer(result.buffer)
    const decoded = decodeDosDateTime(parsed.entries[0]!.dosTime, parsed.entries[0]!.dosDate)
    expect(decoded.year).toBe(2026)
    expect(decoded.month).toBe(1)
    expect(decoded.day).toBe(2)
    expect(decoded.hours).toBe(3)
    expect(decoded.minutes).toBe(4)
  })

  it('clamps DOS timestamp years into the representable [1980, 2107] range', () => {
    const tooOld = buildMiniZip([{ name: 'a.txt', data: Buffer.from('x'), mtime: new Date(1970, 0, 1) }])
    const tooOldDecoded = decodeDosDateTime(
      parseZipBuffer(tooOld.buffer).entries[0]!.dosTime,
      parseZipBuffer(tooOld.buffer).entries[0]!.dosDate
    )
    expect(tooOldDecoded.year).toBe(1980)

    const tooNew = buildMiniZip([{ name: 'b.txt', data: Buffer.from('x'), mtime: new Date(2200, 5, 6) }])
    const tooNewDecoded = decodeDosDateTime(
      parseZipBuffer(tooNew.buffer).entries[0]!.dosTime,
      parseZipBuffer(tooNew.buffer).entries[0]!.dosDate
    )
    expect(tooNewDecoded.year).toBe(2107)
  })

  it('counts the end-of-central-directory record against maxOutputBytes', () => {
    const entries = [{ name: 'a.txt', data: Buffer.from('x'.repeat(100)) }]
    const full = buildMiniZip(entries)
    // The archive is exactly N bytes; a limit of N-1 must reject it because the
    // EOCD push is capped too (previously only entry/central pushes were capped).
    expect(full.buffer.length).toBeGreaterThan(0)
    expect(() => buildMiniZip(entries, { maxOutputBytes: full.buffer.length - 1 })).toThrow(
      MiniZipOverflowError
    )
    // Exactly N bytes still fits
    expect(buildMiniZip(entries, { maxOutputBytes: full.buffer.length }).buffer.length).toBe(
      full.buffer.length
    )
  })

  it('rejects empty archives as a valid ZIP with zero entries', () => {
    const result = buildMiniZip([])
    expect(result.entryCount).toBe(0)
    const parsed = parseZipBuffer(result.buffer)
    expect(parsed.entryCount).toBe(0)
    expect(parsed.entries).toHaveLength(0)
  })

  it.each([
    ['empty name', ''],
    ['absolute POSIX path', '/etc/passwd'],
    ['UNC path', '//host/share/x.png'],
    ['drive letter', 'C:\\Users\\x.png'],
    ['drive letter posix-style', 'C:/Users/x.png'],
    ['backslash separator', 'assets\\a.png'],
    ['parent traversal', '../evil.png'],
    ['nested parent traversal', 'assets/../../evil.png'],
    ['NUL byte', 'a\u0000b.png']
  ])('rejects zip-slip unsafe entry name: %s', (_label, name) => {
    expect(() => buildMiniZip([{ name, data: Buffer.from('x') }])).toThrow(
      InvalidZipEntryNameError
    )
  })

  it('enforces maxOutputBytes to prevent OOM on oversized payloads', () => {
    expect(() =>
      buildMiniZip([{ name: 'big.bin', data: Buffer.alloc(5000, 1) }], {
        maxOutputBytes: 100
      })
    ).toThrow(MiniZipOverflowError)
  })

  it('reports accurate byte accounting for mixed compression', () => {
    const a = Buffer.from('a'.repeat(1000))
    const b = Buffer.from('random-ish but compressible '.repeat(10))
    const result = buildMiniZip([
      { name: 'a.bin', data: a, method: 'store' },
      { name: 'b.bin', data: b, method: 'deflate' }
    ])
    expect(result.uncompressedBytes).toBe(a.length + b.length)
    expect(result.compressedBytes).toBeLessThan(a.length + b.length)
    expect(result.entryCount).toBe(2)
  })
})
