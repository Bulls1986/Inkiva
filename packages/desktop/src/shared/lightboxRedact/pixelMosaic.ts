import {
  LIGHTBOX_REDACT_DEFAULT_ARROW_HEAD_LENGTH,
  LIGHTBOX_REDACT_DEFAULT_COLOR,
  LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH,
  LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE,
  type ArrowCommand,
  type LightboxRedactCommand,
  type MosaicCommand,
  type RectCommand,
  type SupportedBitmapMimeType
} from '@shared/types/lightboxRedact'

export interface ImageDataLike {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

export interface Canvas2DLike {
  strokeStyle: string
  fillStyle: string
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  save(): void
  restore(): void
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  closePath(): void
  stroke(): void
  fill(): void
  strokeRect(x: number, y: number, w: number, h: number): void
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageDataLike
  putImageData(imageData: ImageDataLike, dx: number, dy: number): void
}

export interface MosaicRegionOptions {
  x: number
  y: number
  width: number
  height: number
  blockSize?: number
}

const BITMAP_EXT_TO_MIME: Record<string, SupportedBitmapMimeType> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
}

const ANIMATED_OR_VECTOR_EXTS = new Set(['.gif', '.svg'])

export function extractLowerExtension(filePath: string): string {
  const normalized = (filePath ?? '').trim()
  if (!normalized) return ''
  const slashIdx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  const baseName = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized
  const dotIdx = baseName.lastIndexOf('.')
  if (dotIdx <= 0) return ''
  return baseName.slice(dotIdx).toLowerCase()
}

export function resolveBitmapFormatFromPath(filePath: string): SupportedBitmapMimeType | null {
  const ext = extractLowerExtension(filePath)
  return BITMAP_EXT_TO_MIME[ext] ?? null
}

export function isAnimatedOrVectorImagePath(filePath: string): boolean {
  const ext = extractLowerExtension(filePath)
  return ANIMATED_OR_VECTOR_EXTS.has(ext)
}

/**
 * Deterministically pixelates a clipped rectangle in an RGBA pixel buffer by
 * averaging each square `blockSize × blockSize` tile across all 4 channels.
 */
export function pixelizeRgbaRegion(
  data: Uint8ClampedArray,
  bufferWidth: number,
  bufferHeight: number,
  region: MosaicRegionOptions
): void {
  if (bufferWidth <= 0 || bufferHeight <= 0) return
  const startX = Math.max(0, Math.floor(region.x))
  const startY = Math.max(0, Math.floor(region.y))
  const endX = Math.min(bufferWidth, Math.ceil(region.x + region.width))
  const endY = Math.min(bufferHeight, Math.ceil(region.y + region.height))
  if (endX <= startX || endY <= startY) return

  const rawBlock = region.blockSize ?? LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE
  const blockSize = Number.isFinite(rawBlock)
    ? Math.min(64, Math.max(4, Math.round(rawBlock)))
    : LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE

  for (let tileY = startY; tileY < endY; tileY += blockSize) {
    const tileBottom = Math.min(endY, tileY + blockSize)
    for (let tileX = startX; tileX < endX; tileX += blockSize) {
      const tileRight = Math.min(endX, tileX + blockSize)
      let sumR = 0
      let sumG = 0
      let sumB = 0
      let sumA = 0
      let count = 0

      for (let py = tileY; py < tileBottom; py += 1) {
        const rowOffset = py * bufferWidth * 4
        for (let px = tileX; px < tileRight; px += 1) {
          const idx = rowOffset + px * 4
          sumR += data[idx]
          sumG += data[idx + 1]
          sumB += data[idx + 2]
          sumA += data[idx + 3]
          count += 1
        }
      }

      if (count === 0) continue
      const avgR = Math.round(sumR / count)
      const avgG = Math.round(sumG / count)
      const avgB = Math.round(sumB / count)
      const avgA = Math.round(sumA / count)

      for (let py = tileY; py < tileBottom; py += 1) {
        const rowOffset = py * bufferWidth * 4
        for (let px = tileX; px < tileRight; px += 1) {
          const idx = rowOffset + px * 4
          data[idx] = avgR
          data[idx + 1] = avgG
          data[idx + 2] = avgB
          data[idx + 3] = avgA
        }
      }
    }
  }
}

export interface ArrowHeadGeometry {
  shaftEndX: number
  shaftEndY: number
  tipX: number
  tipY: number
  leftX: number
  leftY: number
  rightX: number
  rightY: number
}

export function computeArrowGeometry(cmd: ArrowCommand): ArrowHeadGeometry {
  const angle = Math.atan2(cmd.y2 - cmd.y1, cmd.x2 - cmd.x1)
  const totalLen = Math.hypot(cmd.x2 - cmd.x1, cmd.y2 - cmd.y1)
  const rawHead = cmd.headLength ?? LIGHTBOX_REDACT_DEFAULT_ARROW_HEAD_LENGTH
  const headLength = Math.min(rawHead, totalLen * 0.65)
  const spreadRad = Math.PI / 6
  const shaftEndX = cmd.x2 - Math.cos(angle) * headLength * 0.72
  const shaftEndY = cmd.y2 - Math.sin(angle) * headLength * 0.72

  return {
    shaftEndX,
    shaftEndY,
    tipX: cmd.x2,
    tipY: cmd.y2,
    leftX: cmd.x2 - headLength * Math.cos(angle - spreadRad),
    leftY: cmd.y2 - headLength * Math.sin(angle - spreadRad),
    rightX: cmd.x2 - headLength * Math.cos(angle + spreadRad),
    rightY: cmd.y2 - headLength * Math.sin(angle + spreadRad)
  }
}

function drawMosaicCommand(
  ctx: Canvas2DLike,
  canvasWidth: number,
  canvasHeight: number,
  cmd: MosaicCommand
): void {
  const sx = Math.max(0, Math.floor(cmd.x))
  const sy = Math.max(0, Math.floor(cmd.y))
  const ex = Math.min(canvasWidth, Math.ceil(cmd.x + cmd.width))
  const ey = Math.min(canvasHeight, Math.ceil(cmd.y + cmd.height))
  const sw = ex - sx
  const sh = ey - sy
  if (sw <= 0 || sh <= 0) return

  const imgData = ctx.getImageData(sx, sy, sw, sh)
  pixelizeRgbaRegion(imgData.data, imgData.width, imgData.height, {
    x: 0,
    y: 0,
    width: imgData.width,
    height: imgData.height,
    blockSize: cmd.blockSize
  })
  ctx.putImageData(imgData, sx, sy)
}

function drawRectCommand(ctx: Canvas2DLike, cmd: RectCommand): void {
  ctx.save()
  ctx.strokeStyle = cmd.color ?? LIGHTBOX_REDACT_DEFAULT_COLOR
  ctx.lineWidth = cmd.lineWidth ?? LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH
  ctx.lineJoin = 'round'
  ctx.strokeRect(cmd.x, cmd.y, cmd.width, cmd.height)
  ctx.restore()
}

function drawArrowCommand(ctx: Canvas2DLike, cmd: ArrowCommand): void {
  const color = cmd.color ?? LIGHTBOX_REDACT_DEFAULT_COLOR
  const lineWidth = cmd.lineWidth ?? LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH
  const geom = computeArrowGeometry(cmd)

  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.beginPath()
  ctx.moveTo(cmd.x1, cmd.y1)
  ctx.lineTo(geom.shaftEndX, geom.shaftEndY)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(geom.tipX, geom.tipY)
  ctx.lineTo(geom.leftX, geom.leftY)
  ctx.lineTo(geom.rightX, geom.rightY)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

export function renderRedactCommandsToCanvas(
  ctx: Canvas2DLike,
  canvasWidth: number,
  canvasHeight: number,
  commands: readonly LightboxRedactCommand[]
): void {
  for (const cmd of commands) {
    if (cmd.tool === 'mosaic') {
      drawMosaicCommand(ctx, canvasWidth, canvasHeight, cmd)
    } else if (cmd.tool === 'rect') {
      drawRectCommand(ctx, cmd)
    } else {
      drawArrowCommand(ctx, cmd)
    }
  }
}
