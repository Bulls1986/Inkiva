export type ImageExportWidthPreset = 860 | 430
export type ImageExportPaddingPreset = 24 | 40
export type ImageExportThemeMode = 'light' | 'dark' | 'paper'

export const WARN_TALL_DOCUMENT_HEIGHT_PX = 12000
export const MAX_SAFE_CAPTURE_HEIGHT_PX = 16000

export interface ImageExportOptions {
  widthPreset: ImageExportWidthPreset
  paddingPx: ImageExportPaddingPreset
  themeMode: ImageExportThemeMode
  dpr?: number
}

export interface ImageExportEstimate {
  widthPx: number
  heightPx: number
  physicalWidthPx: number
  physicalHeightPx: number
  exceedsWarnThreshold: boolean
  exceedsMaxTextureLimit: boolean
}

export interface ImageExportRequest {
  html: string
  baseDir?: string | null
  title?: string
  pathname?: string
  options: ImageExportOptions
}

export interface ImageExportResult {
  canceled?: boolean
  filePath?: string
  widthPx: number
  heightPx: number
  tiled?: boolean
  tileCount?: number
  tilePaths?: string[]
}
