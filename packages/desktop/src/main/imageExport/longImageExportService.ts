import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { writeSelfContainedHtmlFile } from '../htmlExport/selfContainedHtml'
import {
  MAX_SAFE_CAPTURE_HEIGHT_PX,
  WARN_TALL_DOCUMENT_HEIGHT_PX,
  type ImageExportEstimate,
  type ImageExportOptions,
  type ImageExportResult
} from '@shared/types/imageExport'

export interface LongImageThemePalette {
  background: string
  color: string
  codeBackground: string
  borderColor: string
}

export const IMAGE_EXPORT_THEME_PALETTES: Record<ImageExportOptions['themeMode'], LongImageThemePalette> = {
  light: {
    background: '#ffffff',
    color: '#1f2328',
    codeBackground: '#f6f8fa',
    borderColor: '#d0d7de'
  },
  dark: {
    background: '#181a1f',
    color: '#e8ebf0',
    codeBackground: '#22262e',
    borderColor: '#30363d'
  },
  paper: {
    background: '#f7f3e8',
    color: '#2c2924',
    codeBackground: '#efe9d8',
    borderColor: '#d9d0bc'
  }
}

const clampFinite = (value: unknown, min: number, max: number, fallback: number): number => {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, Math.round(numeric)))
}

export const sanitizeImageExportOptions = (options: ImageExportOptions): ImageExportOptions => ({
  ...options,
  widthPreset: clampFinite(options.widthPreset, 320, 4096, 800) as ImageExportOptions['widthPreset'],
  paddingPx: clampFinite(options.paddingPx, 0, 256, 32) as ImageExportOptions['paddingPx'],
  dpr: clampFinite(options.dpr ?? 2, 1, 4, 2)
})

export const buildImageExportStyleTag = (options: ImageExportOptions): string => {
  const safe = sanitizeImageExportOptions(options)
  const palette = IMAGE_EXPORT_THEME_PALETTES[safe.themeMode] ?? IMAGE_EXPORT_THEME_PALETTES.light
  return `<style id="inkiva-long-image-style">
html, body {
  margin: 0 !important;
  padding: 0 !important;
  width: ${safe.widthPreset}px !important;
  min-width: ${safe.widthPreset}px !important;
  max-width: ${safe.widthPreset}px !important;
  background: ${palette.background} !important;
  color: ${palette.color} !important;
  box-sizing: border-box !important;
  overflow-x: hidden !important;
}
body {
  padding: ${safe.paddingPx}px !important;
}
body > .export-container,
body > .markdown-body,
body > article,
body > main {
  width: 100% !important;
  max-width: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
  box-sizing: border-box !important;
  background: transparent !important;
  color: inherit !important;
}
img, svg, pre, table {
  max-width: 100% !important;
}
pre, code {
  background: ${palette.codeBackground};
}
table, th, td, blockquote {
  border-color: ${palette.borderColor};
}
</style>`
}

export const buildImageExportHtml = (html: string, options: ImageExportOptions): string => {
  const styleTag = buildImageExportStyleTag(options)
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${styleTag}\n</head>`)
  }
  if (/<body\b/i.test(html)) {
    return html.replace(/<body\b/i, `<head>${styleTag}</head>\n<body`)
  }
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
${styleTag}
</head>
<body>
${html}
</body>
</html>`
}

export const computeImageExportMetrics = (
  contentHeightPx: number,
  options: ImageExportOptions
): ImageExportEstimate => {
  const safe = sanitizeImageExportOptions(options)
  const widthPx = safe.widthPreset
  const heightPx = Math.max(1, Math.ceil(contentHeightPx))
  const dpr = safe.dpr ?? 2
  const physicalWidthPx = Math.round(widthPx * dpr)
  const physicalHeightPx = Math.round(heightPx * dpr)
  return {
    widthPx,
    heightPx,
    physicalWidthPx,
    physicalHeightPx,
    exceedsWarnThreshold: heightPx > WARN_TALL_DOCUMENT_HEIGHT_PX,
    exceedsMaxTextureLimit: physicalHeightPx > MAX_SAFE_CAPTURE_HEIGHT_PX
  }
}

export interface CaptureTileSlice {
  y: number
  height: number
}

export const computeCaptureTileSlices = (
  totalHeightPx: number,
  maxSliceHeightPx: number = MAX_SAFE_CAPTURE_HEIGHT_PX
): CaptureTileSlice[] => {
  const safeTotal = Math.max(1, Math.ceil(totalHeightPx))
  const safeSlice = Math.max(1, Math.floor(maxSliceHeightPx))
  if (safeTotal <= safeSlice) {
    return [{ y: 0, height: safeTotal }]
  }
  const slices: CaptureTileSlice[] = []
  let y = 0
  while (y < safeTotal) {
    const height = Math.min(safeSlice, safeTotal - y)
    slices.push({ y, height })
    y += height
  }
  return slices
}

export const buildTileFilePath = (baseFilePath: string, index: number, total: number): string => {
  if (total <= 1 || index === 0) {
    return baseFilePath
  }
  const parsed = path.parse(baseFilePath)
  return path.join(parsed.dir, `${parsed.name}-part${index + 1}${parsed.ext || '.png'}`)
}

export interface IsolatedCaptureWindow {
  loadFile: (filePath: string) => Promise<void>
  executeJavaScript: <T = unknown>(code: string) => Promise<T>
  attachDebugger: () => void
  detachDebugger: () => void
  sendDebuggerCommand: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
  destroy: () => void
}

export interface LongImageExportDeps {
  createCaptureWindow: (width: number, height: number) => IsolatedCaptureWindow
  writeSelfContainedHtml?: typeof writeSelfContainedHtmlFile
  writeAtomicFile?: (filePath: string, data: Buffer) => Promise<void>
  removeFile?: (filePath: string) => Promise<void>
  tempDir?: string
  loadTimeoutMs?: number
  captureTimeoutMs?: number
}

const DEFAULT_VIEWPORT_HEIGHT = 900
const DEFAULT_FONTS_READY_TIMEOUT_MS = 5000
const DEFAULT_LOAD_TIMEOUT_MS = 30_000
const DEFAULT_CAPTURE_TIMEOUT_MS = 30_000

const withCaptureTimeout = <T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> => {
  const effectiveMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_CAPTURE_TIMEOUT_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${effectiveMs} ms`))
    }, effectiveMs)
  })
  promise.catch(() => {})
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  })
}

const prepareTempHtml = async(
  deps: LongImageExportDeps,
  html: string,
  options: ImageExportOptions,
  baseDir?: string | null
): Promise<string> => {
  const tempRoot = deps.tempDir ?? os.tmpdir()
  const htmlPath = path.join(
    tempRoot,
    `inkiva-long-png-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.html`
  )
  const themedHtml = buildImageExportHtml(html, options)
  const writeHtml = deps.writeSelfContainedHtml ?? writeSelfContainedHtmlFile
  await writeHtml({
    filePath: htmlPath,
    html: themedHtml,
    selfContained: true,
    baseDir: baseDir ?? null
  })
  return htmlPath
}

const measureLoadedDocumentHeight = async(
  win: IsolatedCaptureWindow,
  options: ImageExportOptions
): Promise<number> => {
  const dpr = options.dpr ?? 2
  await win.sendDebuggerCommand('Emulation.setDeviceMetricsOverride', {
    width: options.widthPreset,
    height: DEFAULT_VIEWPORT_HEIGHT,
    deviceScaleFactor: dpr,
    mobile: false
  })
  await win.executeJavaScript(
    `document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), ${DEFAULT_FONTS_READY_TIMEOUT_MS}))]) : true`
  )
  const rawHeight = await win.executeJavaScript<number>(
    'Math.max(document.documentElement ? document.documentElement.scrollHeight : 0, document.body ? document.body.scrollHeight : 0)'
  )
  return Math.max(1, Math.ceil(Number(rawHeight) || 1))
}

export const estimateLongPngDimensions = async(
  deps: LongImageExportDeps,
  input: {
    html: string
    baseDir?: string | null
    options: ImageExportOptions
  }
): Promise<ImageExportEstimate> => {
  const safeOptions = sanitizeImageExportOptions(input.options)
  const htmlPath = await prepareTempHtml(deps, input.html, safeOptions, input.baseDir)
  let win: IsolatedCaptureWindow | null = null
  const rm = deps.removeFile ?? ((p: string) => fs.rm(p, { force: true }))
  try {
    win = deps.createCaptureWindow(safeOptions.widthPreset, DEFAULT_VIEWPORT_HEIGHT)
    await withCaptureTimeout(
      win.loadFile(htmlPath),
      deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS,
      'Long PNG loadFile'
    )
    win.attachDebugger()
    const heightPx = await withCaptureTimeout(
      measureLoadedDocumentHeight(win, safeOptions),
      deps.captureTimeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS,
      'Long PNG measureLoadedDocumentHeight'
    )
    return computeImageExportMetrics(heightPx, safeOptions)
  } finally {
    if (win) {
      try {
        win.detachDebugger()
      } catch {
        // Ignore cleanup errors
      }
      win.destroy()
    }
    await rm(htmlPath).catch(() => {})
  }
}

export const captureLongPng = async(
  deps: LongImageExportDeps,
  input: {
    html: string
    filePath: string
    baseDir?: string | null
    options: ImageExportOptions
  }
): Promise<ImageExportResult> => {
  const safeOptions = sanitizeImageExportOptions(input.options)
  const htmlPath = await prepareTempHtml(deps, input.html, safeOptions, input.baseDir)
  const writeBinary =
    deps.writeAtomicFile ?? ((targetPath: string, data: Buffer) => writeFileAtomic(targetPath, data))
  const rm = deps.removeFile ?? ((p: string) => fs.rm(p, { force: true }))
  let win: IsolatedCaptureWindow | null = null
  const tilePaths: string[] = []
  let succeeded = false

  try {
    win = deps.createCaptureWindow(safeOptions.widthPreset, DEFAULT_VIEWPORT_HEIGHT)
    await withCaptureTimeout(
      win.loadFile(htmlPath),
      deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS,
      'Long PNG loadFile'
    )
    win.attachDebugger()
    const heightPx = await withCaptureTimeout(
      measureLoadedDocumentHeight(win, safeOptions),
      deps.captureTimeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS,
      'Long PNG measureLoadedDocumentHeight'
    )
    const dpr = Math.max(1, safeOptions.dpr ?? 2)
    const maxCssSliceHeight = Math.max(1, Math.floor(MAX_SAFE_CAPTURE_HEIGHT_PX / dpr))
    const slices = computeCaptureTileSlices(heightPx, maxCssSliceHeight)

    for (let i = 0; i < slices.length; i++) {
      const slice = slices[i]
      const targetPath = buildTileFilePath(input.filePath, i, slices.length)
      const params: Record<string, unknown> = {
        format: 'png',
        captureBeyondViewport: true,
        fromSurface: true,
        clip: {
          x: 0,
          y: slice.y,
          width: safeOptions.widthPreset,
          height: slice.height,
          scale: 1
        }
      }
      const response = await withCaptureTimeout(
        win.sendDebuggerCommand<{ data: string }>('Page.captureScreenshot', params),
        deps.captureTimeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS,
        `Long PNG captureScreenshot (tile ${i + 1}/${slices.length})`
      )
      const pngBuffer = Buffer.from(response.data, 'base64')
      await writeBinary(targetPath, pngBuffer)
      tilePaths.push(targetPath)
    }

    succeeded = true
    return {
      filePath: tilePaths[0] ?? input.filePath,
      widthPx: safeOptions.widthPreset,
      heightPx,
      tiled: slices.length > 1,
      tileCount: slices.length,
      tilePaths
    }
  } finally {
    if (win) {
      try {
        win.detachDebugger()
      } catch {
        // Ignore cleanup errors
      }
      win.destroy()
    }
    if (!succeeded && tilePaths.length > 0) {
      await Promise.all(tilePaths.map((p) => rm(p).catch(() => {})))
    }
    await rm(htmlPath).catch(() => {})
  }
}
