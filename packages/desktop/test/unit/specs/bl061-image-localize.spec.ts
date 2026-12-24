import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  detectImageFormatFromBuffer,
  extractBase64ImageToLocal,
  localizeRemoteImage,
  readLocalImageForBase64
} from '../../../src/main/ipc/imageLocalize'
import { BASE64_BLOAT_THRESHOLD_BYTES } from '../../../src/shared/types/imageLocalize'
import { SsrfGuardError } from '../../../src/main/net/ssrfGuard'

const PNG_HEADER_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
])
const WEBP_HEADER_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
])

describe('BL-061 imageLocalize & Base64 conversion', () => {
  const tempDirs: string[] = []

  const makeTempDir = async(): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl061-localize-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('validates image magic bytes and rejects HTML/non-image payloads', () => {
    expect(detectImageFormatFromBuffer(PNG_HEADER_BYTES)).toEqual({
      ext: '.png',
      mimeType: 'image/png'
    })
    expect(detectImageFormatFromBuffer(WEBP_HEADER_BYTES)).toEqual({
      ext: '.webp',
      mimeType: 'image/webp'
    })
    expect(detectImageFormatFromBuffer(Buffer.from('<!DOCTYPE html><html></html>'))).toBeNull()
  })

  it('respects BL-057 blockRemoteImages guard unless user explicitly confirms single-image bypass', async() => {
    const dir = await makeTempDir()
    const docPath = path.join(dir, 'note.md')
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      finalUrl: 'https://cdn.example.com/arch.png',
      contentType: 'image/png',
      buffer: PNG_HEADER_BYTES
    })

    const blocked = await localizeRemoteImage(
      {
        url: 'https://cdn.example.com/arch.png',
        documentPath: docPath,
        outputDir: path.join(dir, 'assets'),
        preferRelative: true
      },
      {
        getBlockRemoteImages: () => true,
        getFallbackImageFolder: () => dir,
        fetchUrl: fetchMock
      }
    )

    expect(blocked).toMatchObject({
      ok: false,
      code: 'OFFLINE_GUARD_REQUIRED',
      host: 'cdn.example.com'
    })
    expect(fetchMock).not.toHaveBeenCalled()

    const allowed = await localizeRemoteImage(
      {
        url: 'https://cdn.example.com/arch.png',
        documentPath: docPath,
        outputDir: path.join(dir, 'assets'),
        preferRelative: true,
        userConfirmedOfflineBypass: true
      },
      {
        getBlockRemoteImages: () => true,
        getFallbackImageFolder: () => dir,
        fetchUrl: fetchMock
      }
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(allowed.ok).toBe(true)
    if (allowed.ok) {
      expect(allowed.markdownSrc).toBe('assets/arch.png')
      const diskBytes = await fs.readFile(allowed.savedPath)
      expect(diskBytes.equals(PNG_HEADER_BYTES)).toBe(true)
    }
  })

  it('rejects non-image remote responses and propagates SSRF blocks cleanly', async() => {
    const dir = await makeTempDir()
    const docPath = path.join(dir, 'note.md')

    const htmlRes = await localizeRemoteImage(
      {
        url: 'https://cdn.example.com/not-img.png',
        documentPath: docPath,
        outputDir: path.join(dir, 'assets'),
        preferRelative: true
      },
      {
        getBlockRemoteImages: () => false,
        getFallbackImageFolder: () => dir,
        fetchUrl: async() => ({
          status: 200,
          finalUrl: 'https://cdn.example.com/not-img.png',
          contentType: 'text/html',
          buffer: Buffer.from('<html>404</html>')
        })
      }
    )
    expect(htmlRes).toMatchObject({ ok: false, code: 'INVALID_IMAGE' })

    const ssrfRes = await localizeRemoteImage(
      {
        url: 'http://127.0.0.1/secret.png',
        documentPath: docPath,
        outputDir: path.join(dir, 'assets'),
        preferRelative: true
      },
      {
        getBlockRemoteImages: () => false,
        getFallbackImageFolder: () => dir,
        fetchUrl: async() => {
          throw new SsrfGuardError('SSRF_BLOCKED', 'Blocked private IP')
        }
      }
    )
    expect(ssrfRes).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
  })

  it('warns on local images >512 KB before converting to Base64 and extracts Base64 back to local assets', async() => {
    const dir = await makeTempDir()
    const assetsDir = path.join(dir, 'assets')
    await fs.mkdir(assetsDir, { recursive: true })
    const docPath = path.join(dir, 'note.md')

    const smallPath = path.join(assetsDir, 'small.png')
    await fs.writeFile(smallPath, PNG_HEADER_BYTES)

    const smallRes = await readLocalImageForBase64({
      src: 'assets/small.png',
      documentPath: docPath
    })
    expect(smallRes.ok).toBe(true)
    if (smallRes.ok) {
      expect(smallRes.dataUrl).toBe(`data:image/png;base64,${PNG_HEADER_BYTES.toString('base64')}`)
    }

    const largePath = path.join(assetsDir, 'large.png')
    const largeBuffer = Buffer.concat([
      PNG_HEADER_BYTES,
      Buffer.alloc(BASE64_BLOAT_THRESHOLD_BYTES + 1024, 0x22)
    ])
    await fs.writeFile(largePath, largeBuffer)

    const blockedLarge = await readLocalImageForBase64({
      src: 'assets/large.png',
      documentPath: docPath,
      allowLarge: false
    })
    expect(blockedLarge).toMatchObject({
      ok: false,
      code: 'NEEDS_CONFIRMATION',
      byteLength: largeBuffer.byteLength
    })

    const confirmedLarge = await readLocalImageForBase64({
      src: 'assets/large.png',
      documentPath: docPath,
      allowLarge: true
    })
    expect(confirmedLarge.ok).toBe(true)

    const extracted = await extractBase64ImageToLocal(
      {
        dataUrl: `data:image/webp;base64,${WEBP_HEADER_BYTES.toString('base64')}`,
        documentPath: docPath,
        outputDir: assetsDir,
        preferRelative: true,
        baseNameHint: 'restored-img'
      },
      { getFallbackImageFolder: () => dir }
    )
    expect(extracted.ok).toBe(true)
    if (extracted.ok) {
      expect(extracted.markdownSrc).toBe('assets/restored-img.webp')
      const written = await fs.readFile(extracted.savedPath)
      expect(written.equals(WEBP_HEADER_BYTES)).toBe(true)
    }
  })

  it('rejects forged or corrupt Base64 payloads when magic bytes do not match a supported image format', async() => {
    const dir = await makeTempDir()
    const assetsDir = path.join(dir, 'assets')
    await fs.mkdir(assetsDir, { recursive: true })
    const docPath = path.join(dir, 'note.md')

    const forgedPng = await extractBase64ImageToLocal(
      {
        dataUrl: `data:image/png;base64,${Buffer.from('<html>not-an-image</html>').toString('base64')}`,
        documentPath: docPath,
        outputDir: assetsDir,
        preferRelative: true,
        baseNameHint: 'forged'
      },
      { getFallbackImageFolder: () => dir }
    )
    expect(forgedPng).toMatchObject({ ok: false, code: 'INVALID_IMAGE' })

    const forgedSvg = await extractBase64ImageToLocal(
      {
        dataUrl: `data:image/svg+xml;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`,
        documentPath: docPath,
        outputDir: assetsDir,
        preferRelative: true,
        baseNameHint: 'xss'
      },
      { getFallbackImageFolder: () => dir }
    )
    expect(forgedSvg).toMatchObject({ ok: false, code: 'INVALID_IMAGE' })

    expect(await fs.readdir(assetsDir)).toEqual([])
  })
})
