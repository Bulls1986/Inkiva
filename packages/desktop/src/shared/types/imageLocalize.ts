export const IMAGE_LOCALIZE_CHANNELS = {
  localizeRemote: 'mt::image::localize-remote',
  readLocalForBase64: 'mt::image::read-local-for-base64',
  extractBase64: 'mt::image::extract-base64'
} as const

export const BASE64_BLOAT_THRESHOLD_BYTES = 512 * 1024

export interface LocalizeRemoteImageRequest {
  url: string
  documentPath: string | null
  outputDir: string | null
  preferRelative: boolean
  baseNameHint?: string
  /** Must be explicitly true when BL-057 blockRemoteImages is enabled. */
  userConfirmedOfflineBypass?: boolean
}

export type LocalizeRemoteImageErrorCode =
  | 'OFFLINE_GUARD_REQUIRED'
  | 'INVALID_URL'
  | 'SSRF_BLOCKED'
  | 'TIMEOUT'
  | 'SIZE_EXCEEDED'
  | 'INVALID_IMAGE'
  | 'HTTP_ERROR'
  | 'IO_ERROR'

export type LocalizeRemoteImageResult =
  | {
    ok: true
    savedPath: string
    markdownSrc: string
    fileName: string
    byteLength: number
    mimeType: string
  }
  | {
    ok: false
    code: LocalizeRemoteImageErrorCode
    message: string
    host?: string
  }

export interface ReadLocalImageForBase64Request {
  src: string
  documentPath: string | null
  allowLarge?: boolean
}

export type ReadLocalImageForBase64Result =
  | {
    ok: true
    dataUrl: string
    byteLength: number
    estimatedBase64Bytes: number
    mimeType: string
  }
  | {
    ok: false
    code: 'NEEDS_CONFIRMATION' | 'NOT_FOUND' | 'UNSUPPORTED_FORMAT' | 'TOO_LARGE' | 'IO_ERROR'
    message: string
    byteLength?: number
    estimatedBase64Bytes?: number
  }

export interface ExtractBase64ImageRequest {
  dataUrl: string
  documentPath: string | null
  outputDir: string | null
  preferRelative: boolean
  baseNameHint?: string
}

export type ExtractBase64ImageResult =
  | {
    ok: true
    savedPath: string
    markdownSrc: string
    fileName: string
    byteLength: number
    mimeType: string
  }
  | {
    ok: false
    code: 'INVALID_DATA_URL' | 'INVALID_IMAGE' | 'IO_ERROR'
    message: string
  }
