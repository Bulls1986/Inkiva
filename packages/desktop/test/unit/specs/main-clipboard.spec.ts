import { describe, expect, it, vi } from 'vitest'
import type { ClipboardItem } from 'electron'

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: vi.fn()
  }
}))

import {
  guessFilePathFromClipboard,
  readClipboardPngBuffer,
  type MainClipboardReader
} from '../../../src/main/utils/clipboard'

const makeClipboardItem = (entries: Record<string, string | Uint8Array | Buffer>): ClipboardItem => {
  const types = Object.keys(entries)
  return {
    types,
    getType: vi.fn(async(type: string) => {
      const value = entries[type]
      if (value === undefined) throw new Error(`Missing type ${type}`)
      if (typeof value === 'string') {
        return new Blob([value], { type })
      }
      return new Blob([Uint8Array.from(value)], { type })
    })
  } as unknown as ClipboardItem
}

const makeReader = (items: ClipboardItem[]): MainClipboardReader => ({
  read: vi.fn(async() => items)
})

describe('main clipboard helpers (Electron 45 W3C async API)', () => {
  it('extracts a file path from RFC 2483 text/uri-list while skipping comments', async() => {
    const reader = makeReader([
      makeClipboardItem({
        'text/uri-list': '# copied from Finder\r\n\r\nfile:///C:/Users/Alice/My%20Note.md\r\nfile:///C:/second.md\r\n'
      })
    ])

    const filePath = await guessFilePathFromClipboard(reader, 'win32')
    expect(filePath).toMatch(/Users[\\/]Alice[\\/]My Note\.md$/)
  })

  it('falls back to osclipboard NSFilenamesPboardType plist on macOS', async() => {
    const plistXml =
      '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><array><string>/Users/alice/doc.md</string></array></plist>'
    const reader = makeReader([
      makeClipboardItem({
        'electron application/osclipboard;format="NSFilenamesPboardType"': plistXml
      })
    ])

    await expect(guessFilePathFromClipboard(reader, 'darwin')).resolves.toBe('/Users/alice/doc.md')
  })

  it('falls back to osclipboard FileNameW UTF-16LE buffer on Windows', async() => {
    const rawUtf16 = Buffer.from('C:\\temp\\笔记.md\0\0', 'utf16le')
    const reader = makeReader([
      makeClipboardItem({
        'electron application/osclipboard;format="FileNameW"': rawUtf16
      })
    ])

    await expect(guessFilePathFromClipboard(reader, 'win32')).resolves.toBe('C:\\temp\\笔记.md')
  })

  it('returns empty string on Linux or when clipboard has no file entries', async() => {
    const reader = makeReader([
      makeClipboardItem({
        'text/uri-list': 'file:///tmp/test.md'
      })
    ])
    await expect(guessFilePathFromClipboard(reader, 'linux')).resolves.toBe('')
    await expect(guessFilePathFromClipboard(makeReader([]), 'darwin')).resolves.toBe('')
  })

  it('reads and converts non-empty clipboard images into a PNG buffer', async() => {
    const fakeRaw = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
    const expectedPng = Buffer.from('png-normalized')
    const reader = makeReader([
      makeClipboardItem({
        'image/png': fakeRaw
      })
    ])
    const fromBuffer = vi.fn(() => ({
      isEmpty: () => false,
      toPNG: () => expectedPng
    }))

    const result = await readClipboardPngBuffer(reader, fromBuffer)
    expect(fromBuffer).toHaveBeenCalledWith(fakeRaw)
    expect(result).toEqual(expectedPng)
  })

  it('returns null when clipboard has no image or decoded image is empty', async() => {
    await expect(readClipboardPngBuffer(makeReader([]), vi.fn())).resolves.toBeNull()

    const reader = makeReader([
      makeClipboardItem({
        'image/png': Buffer.from([1, 2, 3])
      })
    ])
    const fromBuffer = vi.fn(() => ({
      isEmpty: () => true,
      toPNG: () => Buffer.alloc(0)
    }))
    await expect(readClipboardPngBuffer(reader, fromBuffer)).resolves.toBeNull()
  })
})
