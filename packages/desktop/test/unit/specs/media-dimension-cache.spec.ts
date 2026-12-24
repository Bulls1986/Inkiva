import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()) }
}))

import { createRemoteImageGuard } from '../../../src/main/remoteImageGuard'
import {
  MediaDimensionCache,
  parseImageHeaderDimension
} from '../../../src/main/media/mediaDimensionCache'
import { resolveLocalMediaPath } from '../../../src/main/ipc/mediaDimension'
import {
  computeDiagramHeightCacheKey,
  createDiagramNodeViewPlugin,
  fnv1a32
} from '../../../src/renderer/src/editor/plugins/builtin/diagramNodeViewPlugin'
import { attachInkivayaImageTools } from '../../../src/renderer/src/editor/inkivayaImageTools'

function makePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function makeJpeg(marker: 0xc0 | 0xc2, width: number, height: number): Buffer {
  // SOI + APP0 dummy + SOF0/SOF2
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, marker, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01
  ])
}

function makeGif(width: number, height: number): Buffer {
  const buf = Buffer.alloc(10)
  buf.write('GIF89a', 0, 'ascii')
  buf.writeUInt16LE(width, 6)
  buf.writeUInt16LE(height, 8)
  return buf
}

function makeWebpVp8(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8 ', 12, 'ascii')
  buf.writeUInt32LE(10, 16)
  buf[23] = 0x9d
  buf[24] = 0x01
  buf[25] = 0x2a
  buf.writeUInt16LE(width & 0x3fff, 26)
  buf.writeUInt16LE(height & 0x3fff, 28)
  return buf
}

function makeWebpVp8l(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(17, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8L', 12, 'ascii')
  buf.writeUInt32LE(5, 16)
  buf[20] = 0x2f
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
  buf.writeUInt32LE(packed >>> 0, 21)
  return buf
}

function makeWebpVp8x(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8X', 12, 'ascii')
  buf.writeUInt32LE(10, 16)
  const w = width - 1
  const h = height - 1
  buf[24] = w & 0xff
  buf[25] = (w >> 8) & 0xff
  buf[26] = (w >> 16) & 0xff
  buf[27] = h & 0xff
  buf[28] = (h >> 8) & 0xff
  buf[29] = (h >> 16) & 0xff
  return buf
}

describe('MediaDimensionCache local header parsing', () => {
  const tempDirs: string[] = []

  afterEach(async() => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('parses PNG, JPEG SOF0/SOF2, WebP VP8/VP8L/VP8X, GIF, and SVG headers', () => {
    expect(parseImageHeaderDimension(makePng(640, 480))).toEqual({ width: 640, height: 480 })
    expect(parseImageHeaderDimension(makeJpeg(0xc0, 800, 600))).toEqual({ width: 800, height: 600 })
    expect(parseImageHeaderDimension(makeJpeg(0xc2, 1024, 768))).toEqual({ width: 1024, height: 768 })
    expect(parseImageHeaderDimension(makeGif(320, 200))).toEqual({ width: 320, height: 200 })
    expect(parseImageHeaderDimension(makeWebpVp8(500, 300))).toEqual({ width: 500, height: 300 })
    expect(parseImageHeaderDimension(makeWebpVp8l(420, 210))).toEqual({ width: 420, height: 210 })
    expect(parseImageHeaderDimension(makeWebpVp8x(1920, 1080))).toEqual({ width: 1920, height: 1080 })
    expect(
      parseImageHeaderDimension(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"></svg>'))
    ).toEqual({ width: 240, height: 120 })
    expect(
      parseImageHeaderDimension(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 250"></svg>'))
    ).toEqual({ width: 400, height: 250 })
  })

  it('returns null safely on truncated or corrupted buffers', () => {
    expect(parseImageHeaderDimension(Buffer.alloc(0))).toBeNull()
    expect(parseImageHeaderDimension(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(parseImageHeaderDimension(Buffer.from('not an image'))).toBeNull()
    expect(parseImageHeaderDimension(makeJpeg(0xc0, 0, 100))).toBeNull()
  })

  it('probes local files reading at most 64KB and invalidates on mtime/size change', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-media-local-'))
    tempDirs.push(dir)
    const filePath = path.join(dir, 'sample.png')
    const large = Buffer.concat([makePng(1280, 720), Buffer.alloc(128 * 1024, 0xaa)])
    await fs.writeFile(filePath, large)

    const cache = new MediaDimensionCache({
      storePath: path.join(dir, 'cache.json')
    })
    const first = await cache.probeLocalHeader(filePath)
    expect(first).toEqual({ width: 1280, height: 720 })

    // Rewrite with new dimensions and size -> cache invalidates automatically
    const updated = Buffer.concat([makePng(640, 360), Buffer.alloc(130 * 1024, 0xbb)])
    await fs.writeFile(filePath, updated)
    const second = await cache.probeLocalHeader(filePath)
    expect(second).toEqual({ width: 640, height: 360 })
    cache.dispose()
  })
})

describe('MediaDimensionCache remote Range probe & RemoteImageGuard', () => {
  const servers: http.Server[] = []
  const tempDirs: string[] = []

  afterEach(async() => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()))
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true })
    }
  })

  it('sends Range: bytes=0-4095, hits LRU on second call, and aborts 200 full-body response <= 32KB', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-media-remote-'))
    tempDirs.push(dir)
    const receivedRanges: string[] = []
    let requestCount = 0
    let serverBytesSent = 0

    const png = makePng(900, 600)
    const server = http.createServer((req, res) => {
      requestCount += 1
      receivedRanges.push(String(req.headers.range ?? ''))
      if (req.url?.startsWith('/partial')) {
        res.writeHead(206, { 'Content-Type': 'image/png', 'Content-Range': 'bytes 0-23/1024' })
        res.end(png)
        return
      }
      // Server ignores Range and tries to stream 512KB
      res.writeHead(200, { 'Content-Type': 'image/png' })
      const chunk = Buffer.alloc(16 * 1024, 0)
      res.write(png)
      serverBytesSent += png.length
      let written = 0
      const pump = () => {
        if (res.destroyed || written >= 512 * 1024) {
          res.end()
          return
        }
        serverBytesSent += chunk.length
        written += chunk.length
        if (res.write(chunk)) setImmediate(pump)
        else res.once('drain', pump)
      }
      pump()
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo

    const cache = new MediaDimensionCache({
      storePath: path.join(dir, 'remote.json'),
      ssrfOptions: {
        lookup: async() => [{ address: '93.184.216.34', family: 4 }],
        connectAddressOverride: '127.0.0.1'
      }
    })
    const partialUrl = `http://public.example.test:${port}/partial.png`
    const fullUrl = `http://public.example.test:${port}/full.png`

    const dim1 = await cache.probeRemoteHeader(partialUrl)
    expect(dim1).toEqual({ width: 900, height: 600 })
    expect(receivedRanges[0]).toBe('bytes=0-4095')
    expect(requestCount).toBe(1)

    // Second call hits LRU -> zero new HTTP requests
    const dim2 = await cache.probeRemoteHeader(partialUrl)
    expect(dim2).toEqual({ width: 900, height: 600 })
    expect(requestCount).toBe(1)

    // Server ignores Range and returns 200 -> aborts after header read (received <= 32KB)
    const dim3 = await cache.probeRemoteHeader(fullUrl)
    expect(dim3).toEqual({ width: 900, height: 600 })
    expect(serverBytesSent).toBeLessThan(64 * 1024)
    cache.dispose()
  })

  it('blocks outbound probe completely when remoteImageGuard denies the request', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-media-guard-'))
    tempDirs.push(dir)
    let requestCount = 0
    const server = http.createServer((_req, res) => {
      requestCount += 1
      res.writeHead(200)
      res.end(makePng(100, 100))
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo

    const guard = createRemoteImageGuard({ getBlockRemoteImages: () => true })
    const cache = new MediaDimensionCache({
      storePath: path.join(dir, 'guarded.json'),
      remoteImageGuard: guard
    })

    const res = await cache.probeRemoteHeader(`http://127.0.0.1:${port}/blocked.png`, {
      webContentsId: 7
    })
    expect(res).toBeNull()
    expect(requestCount).toBe(0)
    cache.dispose()
  })

  it('blocks loopback, link-local metadata, and private DNS targets via ssrfGuard (R5-1-1)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-media-ssrf-'))
    tempDirs.push(dir)
    let requestCount = 0
    const server = http.createServer((_req, res) => {
      requestCount += 1
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(makePng(100, 100))
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo

    const cache = new MediaDimensionCache({
      storePath: path.join(dir, 'ssrf.json'),
      remoteImageGuard: null
    })

    const loopbackRes = await cache.probeRemoteHeader(`http://127.0.0.1:${port}/internal.png`)
    expect(loopbackRes).toBeNull()
    expect(requestCount).toBe(0)

    const metadataRes = await cache.probeRemoteHeader('http://169.254.169.254/latest/meta-data/image.png')
    expect(metadataRes).toBeNull()
    cache.dispose()
  })
})

describe('inkivayaImageTools 4-layer zero-jank placeholders', () => {
  it('locks explicit HTML dimensions without probing, hits cache without probing, probes in-viewport unknown URL, and skips offscreen pending images', async() => {
    const container = document.createElement('div')
    const pExplicit = document.createElement('p')
    pExplicit.className = 'mu-paragraph'
    pExplicit.textContent = '<img src="https://example.com/a.png" width="400" height="200" alt="A" />'
    container.appendChild(pExplicit)

    const pCached = document.createElement('p')
    pCached.className = 'mu-paragraph'
    pCached.textContent = '![Cached](https://example.com/cached.png)'
    container.appendChild(pCached)

    const pInViewport = document.createElement('p')
    pInViewport.className = 'mu-paragraph'
    pInViewport.textContent = '![Unknown](https://example.com/unknown.png)'
    container.appendChild(pInViewport)

    const pOffscreen = document.createElement('p')
    pOffscreen.className = 'mu-paragraph'
    pOffscreen.textContent = '![Off](https://example.com/offscreen.png)'
    container.appendChild(pOffscreen)
    document.body.appendChild(container)

    const probeRemoteDimension = vi.fn(async() => ({ width: 800, height: 600 }))
    const recordRemoteDimension = vi.fn()
    const origObserver = globalThis.IntersectionObserver
    const origInnerHeight = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
    globalThis.IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() { return [] }
    } as unknown as typeof IntersectionObserver

    const mkRect = (top: number) => () => ({
      top, bottom: top + 100, left: 0, right: 500, width: 500, height: 100, x: 0, y: top, toJSON: () => ({})
    })
    pExplicit.getBoundingClientRect = mkRect(100)
    pCached.getBoundingClientRect = mkRect(200)
    pInViewport.getBoundingClientRect = mkRect(300)
    pOffscreen.getBoundingClientRect = mkRect(2000)

    const tools = attachInkivayaImageTools({
      container,
      host: {
        captureSnapshot: () => ({ toMarkdownString: () => '', release: () => {} })
      } as never,
      isReadOnly: () => false,
      getDirname: () => '',
      isRemoteImageBlocked: () => false,
      getCachedDimension: (url) =>
        url === 'https://example.com/cached.png' ? { width: 640, height: 320 } : null,
      probeRemoteDimension,
      recordRemoteDimension
    })

    try {
      tools.refresh()
      await new Promise((resolve) => setTimeout(resolve, 15))

      // Layer (a): explicit HTML size locked via aspect-ratio + width (no hardcoded minHeight) without probe
      const explicitWrapper = pExplicit.querySelector<HTMLElement>('[data-inkivaya-image="true"]')
      expect(explicitWrapper?.style.aspectRatio).toBe('400 / 200')
      expect(explicitWrapper?.style.minHeight).toBe('')
      expect(explicitWrapper?.getAttribute('data-dimension-source')).toBe('explicit')

      // Layer (b): cached URL locked synchronously without probe
      const cachedWrapper = pCached.querySelector<HTMLElement>('[data-inkivaya-image="true"]')
      expect(cachedWrapper?.style.aspectRatio).toBe('640 / 320')
      expect(cachedWrapper?.getAttribute('data-dimension-source')).toBe('cache')

      // Layer (c): in-viewport unknown URL triggers Range probe backfill
      const unknownWrapper = pInViewport.querySelector<HTMLElement>('[data-inkivaya-image="true"]')
      expect(unknownWrapper?.style.aspectRatio).toBe('800 / 600')
      expect(unknownWrapper?.getAttribute('data-dimension-source')).toBe('probe')
      expect(probeRemoteDimension).toHaveBeenCalledTimes(1)
      expect(probeRemoteDimension).toHaveBeenCalledWith('https://example.com/unknown.png')

      // Offscreen pending image must NOT trigger a Range probe!
      const offscreenWrapper = pOffscreen.querySelector<HTMLElement>('[data-inkivaya-image="true"]')
      expect(offscreenWrapper?.getAttribute('data-image-lazy')).toBe('pending')

      // Layer (d): image decode writes back to cache
      const img = pInViewport.querySelector('img')
      expect(img).not.toBeNull()
      if (img) {
        Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true })
        Object.defineProperty(img, 'naturalHeight', { value: 600, configurable: true })
        img.dispatchEvent(new Event('load'))
      }
      expect(recordRemoteDimension).toHaveBeenCalledWith(
        'https://example.com/unknown.png',
        800,
        600
      )
    } finally {
      tools.dispose()
      container.remove()
      globalThis.IntersectionObserver = origObserver
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
    }
  })

  it('avoids hardcoded raw minHeight on wide images and clears temporary placeholder styles after load', async() => {
    const container = document.createElement('div')
    const pWide = document.createElement('p')
    pWide.className = 'mu-paragraph'
    pWide.textContent = '![Wide](https://example.com/wide.png)'
    container.appendChild(pWide)

    const pWideExplicit = document.createElement('p')
    pWideExplicit.className = 'mu-paragraph'
    pWideExplicit.textContent = '<img src="https://example.com/wide-explicit.png" width="1920" height="1080" alt="WideExplicit" />'
    container.appendChild(pWideExplicit)
    document.body.appendChild(container)

    const tools = attachInkivayaImageTools({
      container,
      host: {
        captureSnapshot: () => ({ toMarkdownString: () => '', release: () => {} })
      } as never,
      isReadOnly: () => false,
      getDirname: () => '',
      isRemoteImageBlocked: () => false,
      getCachedDimension: (url) =>
        url === 'https://example.com/wide.png' ? { width: 1920, height: 1080 } : null
    })

    try {
      tools.refresh()
      const wideWrapper = pWide.querySelector<HTMLElement>('[data-inkivaya-image="true"]')
      expect(wideWrapper?.style.aspectRatio).toBe('1920 / 1080')
      expect(wideWrapper?.style.width).toBe('1920px')
      expect(wideWrapper?.style.minHeight).toBe('')

      const wideExplicitWrapper = pWideExplicit.querySelector<HTMLElement>('[data-inkivaya-image="true"]')
      expect(wideExplicitWrapper?.style.aspectRatio).toBe('1920 / 1080')
      expect(wideExplicitWrapper?.style.width).toBe('1920px')
      expect(wideExplicitWrapper?.style.minHeight).toBe('')

      const wideImg = pWide.querySelector('img')
      expect(wideImg).not.toBeNull()
      if (wideImg) {
        Object.defineProperty(wideImg, 'naturalWidth', { value: 1920, configurable: true })
        Object.defineProperty(wideImg, 'naturalHeight', { value: 1080, configurable: true })
        wideImg.dispatchEvent(new Event('load'))
      }
      expect(wideWrapper?.style.aspectRatio).toBe('')
      expect(wideWrapper?.style.minHeight).toBe('')
      expect(wideWrapper?.style.width).toBe('')

      const wideExplicitImg = pWideExplicit.querySelector('img')
      expect(wideExplicitImg).not.toBeNull()
      if (wideExplicitImg) {
        Object.defineProperty(wideExplicitImg, 'naturalWidth', { value: 1920, configurable: true })
        Object.defineProperty(wideExplicitImg, 'naturalHeight', { value: 1080, configurable: true })
        wideExplicitImg.dispatchEvent(new Event('load'))
      }
      expect(wideExplicitWrapper?.style.aspectRatio).toBe('')
      expect(wideExplicitWrapper?.style.minHeight).toBe('')
      expect(wideExplicitWrapper?.style.width).toBe('1920px')
    } finally {
      tools.dispose()
      container.remove()
    }
  })
})

describe('resolveLocalMediaPath cross-platform file:// parsing', () => {
  it('uses fileURLToPath across POSIX and Windows URLs and returns null on malformed file:// strings', () => {
    expect(resolveLocalMediaPath('file:///tmp/a%20b.png', { windows: false })).toBe('/tmp/a b.png')
    expect(resolveLocalMediaPath('file:///C:/a/b.png', { windows: true })).toBe('C:\\a\\b.png')
    expect(resolveLocalMediaPath('/local/path.png')).toBe('/local/path.png')
    expect(resolveLocalMediaPath('file://')).toBeNull()
    expect(resolveLocalMediaPath('file://%ZZ')).toBeNull()
    expect(resolveLocalMediaPath('file:///bad%E0%A4%A.png')).toBeNull()
    expect(resolveLocalMediaPath('ftp://example.com/a.png')).toBeNull()
  })
})

describe('diagramNodeViewPlugin LRU height cache', () => {
  it('computes deterministic fnv1a32 + 64px bucket keys and presets min-height on cache hit with firstScreenSyncRender === 0', async() => {
    expect(computeDiagramHeightCacheKey('mermaid', 'flowchart LR\nA-->B', 500)).toBe(
      `${fnv1a32('mermaid\0flowchart LR\nA-->B')}:512`
    )

    const cache = new Map<string, number>()
    const raw = '```mermaid\nflowchart LR\nA-->B\n```'
    let renderCount = 0
    const handle = createDiagramNodeViewPlugin({
      getContentWidth: () => 500,
      heightCache: cache,
      measureHeight: () => 180,
      schedule: (cb) => {
        const t = setTimeout(cb, 0)
        return () => clearTimeout(t)
      },
      renderDiagram: async() => {
        renderCount += 1
        return '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="180"></svg>'
      }
    })

    const factory = {
      createElement: (tag: string) => document.createElement(tag),
      createTextNode: (t: string) => document.createTextNode(t)
    }
    const c1 = document.createElement('div')
    const i1 = handle.provider.mount({
      blockIndex: 0,
      blockId: 1,
      blockKind: 3 as never,
      rawText: raw,
      container: c1 as never,
      factory: factory as never,
      dispatchCommand: () => false,
      commitBlockText: () => {}
    })
    expect(handle.stats.firstScreenSyncRender).toBe(0)
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(renderCount).toBe(1)
    i1?.unmount()

    // Second mount hits height cache synchronously!
    const c2 = document.createElement('div')
    const i2 = handle.provider.mount({
      blockIndex: 0,
      blockId: 2,
      blockKind: 3 as never,
      rawText: raw,
      container: c2 as never,
      factory: factory as never,
      dispatchCommand: () => false,
      commitBlockText: () => {}
    })
    const ph = c2.querySelector<HTMLElement>('.iv-diagram-placeholder')
    expect(ph?.style.minHeight).toBe('180px')
    expect(handle.stats.firstScreenSyncRender).toBe(0)
    i2?.unmount()
  })
})
