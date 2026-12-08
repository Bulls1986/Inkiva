export const HTML_EXPORT_CHANNELS = {
  inspect: 'mt::html-export::inspect'
} as const

export const HTML_EXPORT_SINGLE_IMAGE_WARN_BYTES = 10 * 1024 * 1024
export const HTML_EXPORT_TOTAL_OUTPUT_WARN_BYTES = 25 * 1024 * 1024

export type HtmlExportAssetAnomalyKind = 'missing' | 'remote' | 'plantuml'

export type HtmlExportAssetAnomalyReason =
  | 'missing-local'
  | 'remote-image'
  | 'plantuml-remote'

export interface HtmlExportAssetAnomaly {
  kind: HtmlExportAssetAnomalyKind
  rawSrc: string
  displayPath: string
  reason: HtmlExportAssetAnomalyReason
}

export interface HtmlExportInspectRequest {
  baseDir?: string | null
  imageSources: string[]
  mermaidCount: number
  plantumlCount: number
  hasMath: boolean
  baseHtmlBytes: number
}

export interface HtmlExportInspectResult {
  localImageCount: number
  mermaidCount: number
  plantumlCount: number
  hasMath: boolean
  estimatedTotalBytes: number
  maxSingleImageBytes: number
  maxSingleImageName: string | null
  totalEmbeddedImageBytes: number
  singleImageOver10Mb: boolean
  totalOver25Mb: boolean
  anomalies: HtmlExportAssetAnomaly[]
}
