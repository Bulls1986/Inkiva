import { describe, expect, it, vi } from 'vitest'
import { compressImageToWebp } from '../../../src/renderer/src/util/imageWebpCompressor'

const makeTestFile = (bytes: Uint8Array, name: string, type: string): File => {
  const buf = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buf).set(bytes)
  return new File([buf], name, { type })
}

describe('BL-061 zero-dependency WebP paste compressor', () => {
  it('skips when disabled, GIF, SVG, or already-WebP within maxWidth', async() => {
    const createBitmap = vi.fn()
    const pngFile = makeTestFile(new Uint8Array(200), 'shot.png', 'image/png')

    const disabled = await compressImageToWebp(
      pngFile,
      { enabled: false, quality: 82, maxWidth: 1920 },
      { createImageBitmap: createBitmap }
    )
    expect(disabled.compressed).toBe(false)
    expect(disabled.skippedReason).toBe('disabled')
    expect(disabled.file).toBe(pngFile)
    expect(createBitmap).not.toHaveBeenCalled()

    const gifFile = makeTestFile(new Uint8Array(200), 'anim.gif', 'image/gif')
    const gifRes = await compressImageToWebp(
      gifFile,
      { enabled: true, quality: 82, maxWidth: 1920 },
      { createImageBitmap: createBitmap }
    )
    expect(gifRes.compressed).toBe(false)
    expect(gifRes.skippedReason).toBe('gif')
    expect(createBitmap).not.toHaveBeenCalled()

    const svgFile = makeTestFile(new Uint8Array(200), 'diagram.svg', 'image/svg+xml')
    const svgRes = await compressImageToWebp(
      svgFile,
      { enabled: true, quality: 82, maxWidth: 1920 },
      { createImageBitmap: createBitmap }
    )
    expect(svgRes.compressed).toBe(false)
    expect(svgRes.skippedReason).toBe('svg')
    expect(createBitmap).not.toHaveBeenCalled()

    const close = vi.fn()
    const webpFile = makeTestFile(new Uint8Array(200), 'already.webp', 'image/webp')
    const webpRes = await compressImageToWebp(
      webpFile,
      { enabled: true, quality: 82, maxWidth: 1920 },
      {
        createImageBitmap: vi.fn().mockResolvedValue({ width: 1200, height: 800, close })
      }
    )
    expect(webpRes.compressed).toBe(false)
    expect(webpRes.skippedReason).toBe('already-webp-within-max-width')
    expect(close).toHaveBeenCalled()
  })

  it('compresses via OffscreenCanvas, downscales beyond maxWidth, and preserves alpha', async() => {
    const clearRect = vi.fn()
    const drawImage = vi.fn()
    const close = vi.fn()
    let capturedWidth = 0
    let capturedHeight = 0
    let capturedQuality: number | undefined

    class FakeOffscreenCanvas {
      constructor(public width: number, public height: number) {
        capturedWidth = width
        capturedHeight = height
      }

      getContext() {
        return { clearRect, drawImage }
      }

      async convertToBlob(opts: { type: string; quality: number }) {
        capturedQuality = opts.quality
        expect(opts.type).toBe('image/webp')
        return new Blob([new Uint8Array(40)], { type: 'image/webp' })
      }
    }

    const largePng = makeTestFile(new Uint8Array(500), 'hidpi.png', 'image/png')
    const result = await compressImageToWebp(
      largePng,
      { enabled: true, quality: 82, maxWidth: 1920 },
      {
        createImageBitmap: vi.fn().mockResolvedValue({ width: 3840, height: 2160, close }),
        createOffscreenCanvas: (w, h) => new FakeOffscreenCanvas(w, h)
      }
    )

    expect(result.compressed).toBe(true)
    expect(capturedWidth).toBe(1920)
    expect(capturedHeight).toBe(1080)
    expect(capturedQuality).toBeCloseTo(0.82, 2)
    expect(clearRect).toHaveBeenCalledWith(0, 0, 1920, 1080)
    expect(drawImage).toHaveBeenCalled()
    expect(close).toHaveBeenCalled()
    expect(result.file.name).toBe('hidpi.webp')
    expect(result.file.type).toBe('image/webp')
    expect(result.outputSize).toBe(40)
  })

  it('falls back to HTMLCanvasElement.toBlob and skips if compressed size increases or decoding fails', async() => {
    const clearRect = vi.fn()
    const drawImage = vi.fn()
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ clearRect, drawImage }),
      toBlob: (cb: (b: Blob | null) => void, type: string, quality: number) => {
        expect(type).toBe('image/webp')
        expect(quality).toBeCloseTo(0.8, 2)
        cb(new Blob([new Uint8Array(30)], { type: 'image/webp' }))
      }
    } as unknown as HTMLCanvasElement

    const png = makeTestFile(new Uint8Array(300), 'alpha.png', 'image/png')
    const fallbackRes = await compressImageToWebp(
      png,
      { enabled: true, quality: 80, maxWidth: 0 },
      {
        createImageBitmap: vi.fn().mockResolvedValue({ width: 400, height: 300, close: vi.fn() }),
        createOffscreenCanvas: undefined,
        createHtmlCanvas: () => fakeCanvas
      }
    )
    expect(fallbackRes.compressed).toBe(true)
    expect(fallbackRes.file.name).toBe('alpha.webp')

    // Size-increased skip
    const bloatedCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ clearRect: vi.fn(), drawImage: vi.fn() }),
      toBlob: (cb: (b: Blob | null) => void) => {
        cb(new Blob([new Uint8Array(600)], { type: 'image/webp' }))
      }
    } as unknown as HTMLCanvasElement

    const sizeIncreased = await compressImageToWebp(
      png,
      { enabled: true, quality: 95, maxWidth: 0 },
      {
        createImageBitmap: vi.fn().mockResolvedValue({ width: 400, height: 300, close: vi.fn() }),
        createOffscreenCanvas: undefined,
        createHtmlCanvas: () => bloatedCanvas
      }
    )
    expect(sizeIncreased.compressed).toBe(false)
    expect(sizeIncreased.skippedReason).toBe('size-increased')
    expect(sizeIncreased.file).toBe(png)

    // Decode failure gracefully returns original
    const decodeErr = await compressImageToWebp(
      png,
      { enabled: true, quality: 82, maxWidth: 1920 },
      {
        createImageBitmap: vi.fn().mockRejectedValue(new Error('corrupt image'))
      }
    )
    expect(decodeErr.compressed).toBe(false)
    expect(decodeErr.skippedReason).toBe('decode-error')
    expect(decodeErr.file).toBe(png)
  })
})
