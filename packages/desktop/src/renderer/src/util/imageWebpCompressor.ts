export interface WebpCompressionOptions {
  enabled: boolean
  /** Percentage in [60, 95] (or fraction in (0, 1]). */
  quality: number
  /** Maximum pixel width; 0 disables downscaling. */
  maxWidth: number
}

export type WebpSkipReason =
  | 'disabled'
  | 'unsupported-env'
  | 'gif'
  | 'svg'
  | 'non-image'
  | 'already-webp-within-max-width'
  | 'decode-error'
  | 'encode-failed'
  | 'size-increased'

export interface WebpCompressionResult {
  file: File
  compressed: boolean
  skippedReason?: WebpSkipReason
  originalSize: number
  outputSize: number
  width?: number
  height?: number
}

interface BitmapLike {
  width: number
  height: number
  close?: () => void
}

interface Canvas2dContextLike {
  clearRect: (x: number, y: number, w: number, h: number) => void
  drawImage: (image: BitmapLike, dx: number, dy: number, dw: number, dh: number) => void
}

interface OffscreenCanvasLike {
  width: number
  height: number
  getContext: (type: '2d') => Canvas2dContextLike | null
  convertToBlob: (options: { type: string; quality: number }) => Promise<Blob>
}

export interface WebpCompressorDeps {
  createImageBitmap?: (source: Blob) => Promise<BitmapLike>
  createOffscreenCanvas?: (width: number, height: number) => OffscreenCanvasLike
  createHtmlCanvas?: () => HTMLCanvasElement
}

const getExtensionLower = (filename: string): string => {
  const idx = filename.lastIndexOf('.')
  return idx >= 0 ? filename.slice(idx).toLowerCase() : ''
}

const replaceExtensionWithWebp = (filename: string): string => {
  const base = (filename || 'image').trim() || 'image'
  const idx = base.lastIndexOf('.')
  const stem = idx > 0 ? base.slice(0, idx) : base
  return `${stem}.webp`
}

const normalizeQualityFraction = (raw: number): number => {
  if (!Number.isFinite(raw)) return 0.82
  if (raw > 0 && raw <= 1) {
    return Math.min(0.95, Math.max(0.6, raw))
  }
  const pct = Math.min(95, Math.max(60, raw))
  return pct / 100
}

const normalizeMaxWidth = (raw: number): number => {
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return Math.round(raw)
}

const hasGifMagicHeader = async(file: File): Promise<boolean> => {
  try {
    if (typeof file.slice !== 'function') return false
    const buf = await file.slice(0, 6).arrayBuffer()
    const bytes = new Uint8Array(buf)
    if (bytes.length < 6) return false
    const sig = String.fromCharCode(...bytes)
    return sig === 'GIF87a' || sig === 'GIF89a'
  } catch {
    return false
  }
}

const encodeCanvasToWebpBlob = async(
  bitmap: BitmapLike,
  targetWidth: number,
  targetHeight: number,
  qualityFraction: number,
  deps: WebpCompressorDeps
): Promise<Blob | null> => {
  const offscreenFactory =
    deps.createOffscreenCanvas ??
    (typeof OffscreenCanvas !== 'undefined'
      ? (w: number, h: number) => new OffscreenCanvas(w, h) as unknown as OffscreenCanvasLike
      : undefined)

  if (offscreenFactory) {
    try {
      const canvas = offscreenFactory(targetWidth, targetHeight)
      const ctx = canvas.getContext('2d')
      if (ctx && typeof canvas.convertToBlob === 'function') {
        ctx.clearRect(0, 0, targetWidth, targetHeight)
        ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight)
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality: qualityFraction })
        if (blob && (!blob.type || blob.type === 'image/webp')) {
          return blob
        }
      }
    } catch {
      // Fall through to HTMLCanvasElement fallback
    }
  }

  const htmlCanvasFactory =
    deps.createHtmlCanvas ??
    (typeof document !== 'undefined' ? () => document.createElement('canvas') : undefined)

  if (!htmlCanvasFactory) {
    return null
  }

  try {
    const canvas = htmlCanvasFactory()
    canvas.width = targetWidth
    canvas.height = targetHeight
    const ctx = canvas.getContext('2d')
    if (!ctx || typeof canvas.toBlob !== 'function') {
      return null
    }
    ctx.clearRect(0, 0, targetWidth, targetHeight)
    ctx.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, targetWidth, targetHeight)
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((out) => resolve(out), 'image/webp', qualityFraction)
    })
    if (blob && (!blob.type || blob.type === 'image/webp')) {
      return blob
    }
    return null
  } catch {
    return null
  }
}

/**
 * Compresses a pasted image File to WebP in the renderer using Chromium's built-in
 * libwebp encoder (`createImageBitmap` + `OffscreenCanvas` / `HTMLCanvasElement`),
 * preserving alpha transparency and falling back cleanly to the original File on
 * skip rules or errors.
 */
export const compressImageToWebp = async(
  file: File,
  options: WebpCompressionOptions,
  deps: WebpCompressorDeps = {}
): Promise<WebpCompressionResult> => {
  const originalSize = file.size
  if (!options.enabled) {
    return { file, compressed: false, skippedReason: 'disabled', originalSize, outputSize: originalSize }
  }

  const mime = (file.type || '').toLowerCase()
  const ext = getExtensionLower(file.name || '')

  if (mime === 'image/gif' || ext === '.gif' || (await hasGifMagicHeader(file))) {
    return { file, compressed: false, skippedReason: 'gif', originalSize, outputSize: originalSize }
  }

  if (mime === 'image/svg+xml' || ext === '.svg') {
    return { file, compressed: false, skippedReason: 'svg', originalSize, outputSize: originalSize }
  }

  if (mime && !mime.startsWith('image/')) {
    return { file, compressed: false, skippedReason: 'non-image', originalSize, outputSize: originalSize }
  }

  const createBitmapFn =
    deps.createImageBitmap ??
    (typeof createImageBitmap === 'function'
      ? (src: Blob) => createImageBitmap(src) as Promise<BitmapLike>
      : undefined)

  if (!createBitmapFn) {
    return {
      file,
      compressed: false,
      skippedReason: 'unsupported-env',
      originalSize,
      outputSize: originalSize
    }
  }

  let bitmap: BitmapLike | null = null
  try {
    try {
      bitmap = await createBitmapFn(file)
    } catch {
      return {
        file,
        compressed: false,
        skippedReason: 'decode-error',
        originalSize,
        outputSize: originalSize
      }
    }

    const origWidth = bitmap.width
    const origHeight = bitmap.height
    if (!Number.isFinite(origWidth) || !Number.isFinite(origHeight) || origWidth <= 0 || origHeight <= 0) {
      return {
        file,
        compressed: false,
        skippedReason: 'decode-error',
        originalSize,
        outputSize: originalSize
      }
    }

    const maxWidth = normalizeMaxWidth(options.maxWidth)
    const isAlreadyWebp = mime === 'image/webp' || ext === '.webp'
    if (isAlreadyWebp && (maxWidth === 0 || origWidth <= maxWidth)) {
      return {
        file,
        compressed: false,
        skippedReason: 'already-webp-within-max-width',
        originalSize,
        outputSize: originalSize,
        width: origWidth,
        height: origHeight
      }
    }

    const targetWidth = maxWidth > 0 && origWidth > maxWidth ? maxWidth : origWidth
    const targetHeight =
      targetWidth === origWidth
        ? origHeight
        : Math.max(1, Math.round((origHeight * targetWidth) / origWidth))
    const qualityFraction = normalizeQualityFraction(options.quality)

    const blob = await encodeCanvasToWebpBlob(
      bitmap,
      targetWidth,
      targetHeight,
      qualityFraction,
      deps
    )
    if (!blob || blob.size <= 0) {
      return {
        file,
        compressed: false,
        skippedReason: 'encode-failed',
        originalSize,
        outputSize: originalSize,
        width: origWidth,
        height: origHeight
      }
    }

    if (blob.size >= originalSize) {
      return {
        file,
        compressed: false,
        skippedReason: 'size-increased',
        originalSize,
        outputSize: originalSize,
        width: targetWidth,
        height: targetHeight
      }
    }

    const outFile = new File([blob], replaceExtensionWithWebp(file.name), {
      type: 'image/webp',
      lastModified: file.lastModified
    })
    return {
      file: outFile,
      compressed: true,
      originalSize,
      outputSize: outFile.size,
      width: targetWidth,
      height: targetHeight
    }
  } catch {
    return {
      file,
      compressed: false,
      skippedReason: 'decode-error',
      originalSize,
      outputSize: originalSize
    }
  } finally {
    try {
      bitmap?.close?.()
    } catch {
      // Ignore cleanup errors on mock bitmaps
    }
  }
}
