import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  ipcHandle: new Map<string, (...args: unknown[]) => unknown>(),
  ipcOn: new Map<string, Array<(...args: unknown[]) => unknown>>(),
  protocolHandle: vi.fn(),
  protocolRegisterSchemes: vi.fn(),
  userDataPath: ''
}))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => {
      if (name === 'userData') return mocks.userDataPath || os.tmpdir()
      return os.tmpdir()
    }),
    on: vi.fn(),
    isReady: vi.fn(() => true)
  },
  BrowserWindow: {
    fromWebContents: vi.fn(() => ({ id: 1 })),
    getAllWindows: vi.fn(() => [])
  },
  dialog: {
    showSaveDialog: vi.fn(),
    showOpenDialog: vi.fn()
  },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => {
      mocks.ipcHandle.set(ch, fn)
    }),
    on: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => {
      const list = mocks.ipcOn.get(ch) ?? []
      list.push(fn)
      mocks.ipcOn.set(ch, list)
    }),
    emit: vi.fn()
  },
  protocol: {
    handle: mocks.protocolHandle,
    registerSchemesAsPrivileged: mocks.protocolRegisterSchemes
  },
  shell: {
    trashItem: vi.fn()
  }
}))

// Guard against Linux CI environments without native ced.node binding.
vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))

import { editorWinOptions, preferencesWinOptions } from 'main_renderer/config'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import {
  ENCRYPTION_CHANNELS,
  formatEncryptionErrorMessage,
  type EncryptionFailureReason
} from '@shared/types/encryption'
import { registerEncryptionHandlers } from 'main_renderer/ipc/encryption'
import { OrphanImageService } from 'main_renderer/orphanImages/orphanImageService'
import {
  appendLocalImageCacheBust,
  resolveInkivayaImageSrc
} from '@/editor/inkivayaImageTools'
import { resolveLocalImageSrc } from '@/util/resolveImageSrc'
import { EXPORT_DOMPURIFY_CONFIG, sanitize } from '@/util/dompurify'

const tmpDirs: string[] = []

const makeTmp = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

describe('v0.17.0 R3 Batch 2 Stream E: webSecurity, inkiva-media://, and unsupported-params', () => {
  beforeEach(() => {
    mocks.ipcHandle.clear()
    mocks.ipcOn.clear()
    mocks.protocolHandle.mockClear()
    mocks.protocolRegisterSchemes.mockClear()
    mocks.userDataPath = makeTmp('inkiva-stream-e-userdata-')
  })

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
    vi.restoreAllMocks()
  })

  it('enables webSecurity on both editorWinOptions and preferencesWinOptions', () => {
    expect(editorWinOptions.webPreferences?.webSecurity).toBe(true)
    expect(preferencesWinOptions.webPreferences?.webSecurity).toBe(true)
  })

  it('encodes and decodes inkiva-media:// URLs losslessly including Windows paths, spaces, parens, CJK, # and ?', async() => {
    const { toLocalMediaUrl, fromLocalMediaUrl } = await import('@shared/media/localMediaUrl')

    const winPath = 'C:\\a (1)\\中文 #2?v=1.png'
    const winUrl = toLocalMediaUrl(winPath)
    expect(winUrl.startsWith('inkiva-media://local?path=')).toBe(true)
    expect(fromLocalMediaUrl(winUrl)).toBe(winPath)

    const posixPath = '/Users/demo/docs (1)/图 片 #2?v=1.png'
    const posixUrl = toLocalMediaUrl(posixPath)
    expect(fromLocalMediaUrl(posixUrl)).toBe(posixPath)

    // Historical file:// URL lossless conversion
    expect(fromLocalMediaUrl(toLocalMediaUrl('file:///tmp/docs/photo%20(1).png'))).toBe(
      '/tmp/docs/photo (1).png'
    )
    expect(fromLocalMediaUrl(toLocalMediaUrl('file:///tmp/docs/a%23b%3Fc.png'))).toBe(
      '/tmp/docs/a#b?c.png'
    )
    expect(fromLocalMediaUrl(toLocalMediaUrl('file://localhost/E:/docs/a%23b%3Fc.png'))).toBe(
      'E:/docs/a#b?c.png'
    )
    expect(fromLocalMediaUrl(toLocalMediaUrl('file://file:///tmp/dup.png'))).toBe('/tmp/dup.png')

    // Preserves mucache and #fragment from file:// URLs
    const busted = toLocalMediaUrl('file:///tmp/photo.png?mucache=5#page=2')
    expect(busted).toContain('mucache=5')
    expect(busted.endsWith('#page=2')).toBe(true)
    expect(fromLocalMediaUrl(busted)).toBe('/tmp/photo.png')

    // Idempotent for already-converted inkiva-media:// URLs and remote/data schemes
    expect(toLocalMediaUrl(posixUrl)).toBe(posixUrl)
    expect(toLocalMediaUrl('https://example.com/a.png')).toBe('https://example.com/a.png')
    expect(toLocalMediaUrl('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA')

    // Rejects invalid URLs
    expect(fromLocalMediaUrl('file:///tmp/a.png')).toBeNull()
    expect(fromLocalMediaUrl('inkiva-media://evil/local?path=%2Ftmp%2Fa.png')).toBeNull()
    expect(fromLocalMediaUrl('inkiva-media://local?path=')).toBeNull()
    expect(fromLocalMediaUrl('inkiva-media://local?path=%2Ftmp%2Fa%00b.png')).toBeNull()
  })

  it('serves allowed local media files with nosniff, no-store, MIME types, and SVG sandbox CSP', async() => {
    const { toLocalMediaUrl } = await import('@shared/media/localMediaUrl')
    const { createLocalMediaProtocolHandler } = await import('main_renderer/protocol/localMediaProtocol')

    const allowedRoot = makeTmp('inkiva-media-root-')
    const pngPath = path.join(allowedRoot, 'a (1) 中文 #2?v=1.png')
    const svgPath = path.join(allowedRoot, 'diagram.svg')
    const pdfPath = path.join(allowedRoot, 'spec.pdf')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')
    const pdfBytes = Buffer.from('%PDF-1.4\n', 'utf8')
    fs.writeFileSync(pngPath, pngBytes)
    fs.writeFileSync(svgPath, svgBytes)
    fs.writeFileSync(pdfPath, pdfBytes)

    const handler = createLocalMediaProtocolHandler({
      getAllowedRoots: () => [allowedRoot]
    })

    // PNG with special chars
    const pngRes = await handler(new Request(toLocalMediaUrl(pngPath), { method: 'GET' }))
    expect(pngRes.status).toBe(200)
    expect(pngRes.headers.get('content-type')).toBe('image/png')
    expect(pngRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(pngRes.headers.get('cache-control')).toBe('no-store')
    expect(pngRes.headers.get('access-control-allow-origin')).toBe('*')
    expect(pngRes.headers.get('content-security-policy')).toBeNull()
    expect(Buffer.from(await pngRes.arrayBuffer())).toEqual(pngBytes)

    // HEAD returns empty body with headers
    const headRes = await handler(new Request(toLocalMediaUrl(pngPath), { method: 'HEAD' }))
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('content-type')).toBe('image/png')
    expect(headRes.headers.get('content-length')).toBe(String(pngBytes.length))
    expect(headRes.headers.get('access-control-allow-origin')).toBe('*')
    expect((await headRes.arrayBuffer()).byteLength).toBe(0)

    // SVG includes CSP sandbox
    const svgRes = await handler(new Request(toLocalMediaUrl(svgPath), { method: 'GET' }))
    expect(svgRes.status).toBe(200)
    expect(svgRes.headers.get('content-type')).toBe('image/svg+xml')
    expect(svgRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(svgRes.headers.get('access-control-allow-origin')).toBe('*')
    expect(svgRes.headers.get('content-security-policy')).toBe('sandbox')

    // PDF allowed
    const pdfRes = await handler(new Request(toLocalMediaUrl(pdfPath), { method: 'GET' }))
    expect(pdfRes.status).toBe(200)
    expect(pdfRes.headers.get('content-type')).toBe('application/pdf')
    expect(pdfRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(pdfRes.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('blocks disallowed methods, hostnames, double encoding, traversal, symlink escape, sensitive segments, bad extensions, and >50MiB', async() => {
    const { toLocalMediaUrl } = await import('@shared/media/localMediaUrl')
    const {
      createLocalMediaProtocolHandler,
      MAX_LOCAL_MEDIA_BYTES
    } = await import('main_renderer/protocol/localMediaProtocol')

    const allowedRoot = makeTmp('inkiva-media-allow-')
    const outsideRoot = makeTmp('inkiva-media-outside-')
    const secretPng = path.join(outsideRoot, 'secret.png')
    fs.writeFileSync(secretPng, Buffer.from('outside'))

    const symlinkPath = path.join(allowedRoot, 'escape.png')
    fs.symlinkSync(secretPng, symlinkPath)

    const sshDir = path.join(allowedRoot, '.ssh')
    fs.mkdirSync(sshDir, { recursive: true })
    const sshPng = path.join(sshDir, 'id.png')
    fs.writeFileSync(sshPng, Buffer.from('ssh'))

    const envDir = path.join(allowedRoot, '.env.local')
    fs.mkdirSync(envDir, { recursive: true })
    const envPng = path.join(envDir, 'leak.png')
    fs.writeFileSync(envPng, Buffer.from('env'))

    const disallowedFiles = ['note.md', 'data.json', 'run.js', 'page.html'].map((name) => {
      const p = path.join(allowedRoot, name)
      fs.writeFileSync(p, Buffer.from('x'))
      return p
    })

    const hugePng = path.join(allowedRoot, 'huge.png')
    const fd = fs.openSync(hugePng, 'w')
    fs.ftruncateSync(fd, MAX_LOCAL_MEDIA_BYTES + 1)
    fs.closeSync(fd)

    const handler = createLocalMediaProtocolHandler({
      getAllowedRoots: () => [allowedRoot]
    })

    // Non-GET/HEAD -> 405
    const postRes = await handler(new Request(toLocalMediaUrl(path.join(allowedRoot, 'a.png')), { method: 'POST' }))
    expect(postRes.status).toBe(405)

    // Wrong host -> 403/400
    const badHostRes = await handler(new Request(`inkiva-media://other?path=${encodeURIComponent(path.join(allowedRoot, 'a.png'))}`))
    expect([400, 403]).toContain(badHostRes.status)

    // Double-encoded traversal (%252e%252e)
    const doubleEnc = `inkiva-media://local?path=${encodeURIComponent(allowedRoot)}%2F%252e%252e%2F${encodeURIComponent(path.basename(outsideRoot))}%2Fsecret.png`
    const doubleRes = await handler(new Request(doubleEnc))
    expect([400, 403, 404]).toContain(doubleRes.status)
    expect(doubleRes.status).not.toBe(200)

    // Raw outside root -> 403
    const outsideRes = await handler(new Request(toLocalMediaUrl(secretPng)))
    expect(outsideRes.status).toBe(403)

    // Relative path -> 400/403
    const relRes = await handler(new Request('inkiva-media://local?path=..%2Fsecret.png'))
    expect([400, 403]).toContain(relRes.status)

    // Symlink escape -> 403
    const symRes = await handler(new Request(toLocalMediaUrl(symlinkPath)))
    expect(symRes.status).toBe(403)

    // Sensitive segments (.ssh / .env.local) -> 403
    expect((await handler(new Request(toLocalMediaUrl(sshPng)))).status).toBe(403)
    expect((await handler(new Request(toLocalMediaUrl(envPng)))).status).toBe(403)

    // Non-whitelisted extensions -> 403
    for (const filePath of disallowedFiles) {
      const res = await handler(new Request(toLocalMediaUrl(filePath)))
      expect(res.status).toBe(403)
    }

    // > 50 MiB -> 413
    const hugeRes = await handler(new Request(toLocalMediaUrl(hugePng)))
    expect(hugeRes.status).toBe(413)
  })

  it('keeps live renderer on inkiva-media:// while export resolveLocalImageSrc stays on file://', async() => {
    const { fromLocalMediaUrl } = await import('@shared/media/localMediaUrl')

    // Live editor image URL resolution uses inkiva-media://
    const resolved = resolveInkivayaImageSrc('./子目录/图 片 #1.png', '/Users/demo/文档')
    expect(resolved?.startsWith('inkiva-media://local?path=')).toBe(true)
    expect(fromLocalMediaUrl(resolved!)).toBe('/Users/demo/文档/子目录/图 片 #1.png')
    expect(resolveInkivayaImageSrc('https://example.com/a.png', '/tmp/doc')).toBe('https://example.com/a.png')
    expect(resolveInkivayaImageSrc('data:image/png;base64,AAA', '/tmp/doc')).toBe('data:image/png;base64,AAA')
    expect(resolveInkivayaImageSrc('javascript:alert(1)', '/tmp/doc')).toBeNull()

    // P0-2 regression: Markdown percent-encoded spaces (%20) with CJK must not double-encode to %2520
    const cnDir = '/tmp/inkiva-e2e-图片虚拟化-HsFAMo'
    const encodedRel = resolveInkivayaImageSrc('./资源%20图片/架构图%2001.png', cnDir)
    expect(encodedRel).not.toContain('%2520')
    expect(fromLocalMediaUrl(encodedRel!)).toBe(`${cnDir}/资源 图片/架构图 01.png`)

    const encodedBareRel = resolveInkivayaImageSrc('资源%20图片/架构图%2001.png', cnDir)
    expect(encodedBareRel).not.toContain('%2520')
    expect(fromLocalMediaUrl(encodedBareRel!)).toBe(`${cnDir}/资源 图片/架构图 01.png`)

    const encodedAbs = resolveInkivayaImageSrc('/tmp/资源%20图片/架构图%2001.png', cnDir)
    expect(encodedAbs).not.toContain('%2520')
    expect(fromLocalMediaUrl(encodedAbs!)).toBe('/tmp/资源 图片/架构图 01.png')

    // Preserve literal % characters, encoded %25, literal %20 in dirname, and %252e%252e safety boundary
    expect(fromLocalMediaUrl(resolveInkivayaImageSrc('./100%.png', cnDir)!)).toBe(`${cnDir}/100%.png`)
    expect(fromLocalMediaUrl(resolveInkivayaImageSrc('./100%25.png', cnDir)!)).toBe(`${cnDir}/100%.png`)
    expect(fromLocalMediaUrl(resolveInkivayaImageSrc('./资源%20图片/100%.png', cnDir)!)).toBe(
      `${cnDir}/资源 图片/100%.png`
    )
    expect(fromLocalMediaUrl(resolveInkivayaImageSrc('./a%20b.png', '/tmp/dir%20literal')!)).toBe(
      '/tmp/dir%20literal/a b.png'
    )
    expect(fromLocalMediaUrl(resolveInkivayaImageSrc('./sub/%252e%252e/secret.png', cnDir)!)).toBe(
      `${cnDir}/sub/%2e%2e/secret.png`
    )

    // P2 regression: Windows absolute path with ?mucache= splits query outside path=
    const winMucache = resolveInkivayaImageSrc('C:\\a%20b\\图%201.png?mucache=3', cnDir)
    expect(winMucache).toBe(
      `inkiva-media://local?path=${encodeURIComponent('C:\\a b\\图 1.png')}&mucache=3`
    )
    expect(fromLocalMediaUrl(winMucache!)).toBe('C:\\a b\\图 1.png')

    // P0-1 regression: ImageLightbox binds crossorigin="anonymous" only for inkiva-media://
    const lightboxSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/components/lightbox/ImageLightbox.vue'),
      'utf8'
    )
    expect(lightboxSource).toContain(':crossorigin="isLocalMediaDisplaySrc ? \'anonymous\' : undefined"')
    expect(lightboxSource).toMatch(/isLocalMediaDisplaySrc[\s\S]*inkiva-media:/)

    // Cache bust works for both inkiva-media:// and file://
    const mediaBase = 'inkiva-media://local?path=%2Ftmp%2Fphoto.png'
    expect(appendLocalImageCacheBust(mediaBase, 0)).toBe(mediaBase)
    expect(appendLocalImageCacheBust(mediaBase, 2)).toBe(`${mediaBase}&mucache=2`)
    expect(appendLocalImageCacheBust(`${mediaBase}&mucache=1#top`, 3)).toBe(`${mediaBase}&mucache=3#top`)
    expect(appendLocalImageCacheBust('file:///tmp/photo.png', 1)).toBe('file:///tmp/photo.png?mucache=1')
    expect(appendLocalImageCacheBust('https://cdn.example.com/a.png', 2)).toBe('https://cdn.example.com/a.png')

    // Export / print resolver MUST stay on file://
    expect(resolveLocalImageSrc('/tmp/b.png')).toBe('file:///tmp/b.png')

    // DOMPurify EXPORT_DOMPURIFY_CONFIG preserves inkiva-media:// src attributes (used by SlideshowOverlay)
    const sanitized = sanitize(`<img src="${mediaBase}" alt="ok">`, EXPORT_DOMPURIFY_CONFIG)
    expect(sanitized).toContain('inkiva-media://local?path=%2Ftmp%2Fphoto.png')

    // Orphan image service previewUrl uses inkiva-media://
    const docRoot = makeTmp('inkiva-orphan-media-')
    const docPath = path.join(docRoot, 'doc.md')
    const assetsDir = path.join(docRoot, 'doc.assets')
    fs.mkdirSync(assetsDir, { recursive: true })
    const orphanFile = path.join(assetsDir, 'unused.png')
    fs.writeFileSync(docPath, '# Empty\n', 'utf8')
    fs.writeFileSync(orphanFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const service = new OrphanImageService()
    const scanResult = await service.scan({ currentFilePath: docPath, rootPath: docRoot })
    expect(scanResult.orphans).toHaveLength(1)
    expect(scanResult.orphans[0].previewUrl.startsWith('inkiva-media://local?path=')).toBe(true)
    expect(fromLocalMediaUrl(scanResult.orphans[0].previewUrl)).toBe(fs.realpathSync(orphanFile))

    // CSP in renderer/index.html permits inkiva-media: for img-src and object-src
    const indexHtml = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/index.html'),
      'utf8'
    )
    expect(indexHtml).toMatch(/img-src[^;]*inkiva-media:/)
    expect(indexHtml).toMatch(/object-src[^;]*inkiva-media:/)
  })

  it('returns unsupported-params from ENCRYPTION_CHANNELS.unlock and maps it cleanly via formatEncryptionErrorMessage', async() => {
    const dir = makeTmp('inkiva-enc-unsupported-')
    const file = path.join(dir, 'huge-kdf.md')
    const env = formatEncryptedEnvelope({
      salt: crypto.randomBytes(16),
      iv: crypto.randomBytes(12),
      tag: crypto.randomBytes(16),
      ciphertext: Buffer.from('abc'),
      scrypt: { N: 65536, r: 16, p: 1, dkLen: 32 } // 128 MiB > 64 MiB limit
    })
    fs.writeFileSync(file, env, 'utf8')

    registerEncryptionHandlers()
    const unlockHandler = mocks.ipcHandle.get(ENCRYPTION_CHANNELS.unlock)!
    const event = { sender: { id: 99, once: vi.fn() } }
    const res = (await unlockHandler(event, {
      tabId: 'tab-e',
      pathname: file,
      password: 'pw'
    })) as { ok: boolean; reason?: EncryptionFailureReason; message?: string }

    expect(res.ok).toBe(false)
    expect(res.reason).toBe('unsupported-params')
    expect(res.message).toMatch(/KDF|memory/i)

    const t = (key: string) => `T:${key}`
    expect(
      formatEncryptionErrorMessage({ reason: 'wrong-password' }, t, () => false)
    ).toBe('T:encryption.wrongPassword')
    expect(
      formatEncryptionErrorMessage(
        { reason: 'unsupported-params', message: 'Fallback KDF msg' },
        t,
        (key) => key === 'encryption.unsupportedParams'
      )
    ).toBe('T:encryption.unsupportedParams')
    expect(
      formatEncryptionErrorMessage(
        { reason: 'unsupported-params', message: 'Fallback KDF msg' },
        t,
        () => false
      )
    ).toBe('Fallback KDF msg')
    expect(
      formatEncryptionErrorMessage(
        { reason: 'unsupported-params' },
        t,
        () => false
      )
    ).toBe('T:encryption.operationFailed')
    expect(
      formatEncryptionErrorMessage(
        { reason: 'io-error', message: 'Disk full' },
        t,
        () => true
      )
    ).toBe('Disk full')
  })
})
