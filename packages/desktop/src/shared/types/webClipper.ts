export type WebClipperErrorCode =
  | 'INVALID_URL'
  | 'PROTOCOL_BLOCKED'
  | 'SSRF_BLOCKED'
  | 'OFFLINE_GUARD_REQUIRED'
  | 'TIMEOUT'
  | 'SIZE_EXCEEDED'
  | 'HTTP_ERROR'
  | 'UNSUPPORTED_CONTENT'
  | 'UNKNOWN'

export interface WebClipperRequest {
  url: string
  localizeImages: boolean
  includeFrontmatter: boolean
  userConfirmedOfflineBypass?: boolean
  documentPath?: string | null
  outputDir?: string | null
}

export interface WebClipperResult {
  ok: boolean
  url: string
  finalUrl?: string
  host?: string
  title?: string
  markdown?: string
  localizedImageCount?: number
  failedImages?: string[]
  code?: WebClipperErrorCode
  statusCode?: number
  message?: string
}

export const WEB_CLIPPER_CHANNELS = {
  clip: 'mt::web-clipper::clip'
} as const
