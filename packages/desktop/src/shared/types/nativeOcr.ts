export const NATIVE_OCR_CHANNELS = {
  recognizeImage: 'mt::native-ocr::recognize-image',
  checkCapability: 'mt::native-ocr::check-capability'
} as const

export const NATIVE_OCR_DEFAULT_TIMEOUT_MS = 15_000
export const NATIVE_OCR_MAX_STDOUT_BYTES = 1024 * 1024

export const SUPPORTED_OCR_BITMAP_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.tiff'
] as const

export const SKIPPED_OCR_EXTENSIONS = ['.gif', '.svg'] as const

export type NativeOcrEngine = 'macos-vision' | 'windows-ocr' | 'none'

export type NativeOcrStatus =
  | 'ok'
  | 'unsupported-platform'
  | 'unsupported-format'
  | 'encrypted-blocked'
  | 'path-escape'
  | 'file-not-found'
  | 'cli-missing'
  | 'timeout'
  | 'output-limit'
  | 'failed'

export interface NativeOcrRecognizeRequest {
  tabId?: string
  documentPath?: string | null
  workspaceRoot?: string | null
  imagePath: string
  languages?: string[]
  isEncryptedDocument?: boolean
  timeoutMs?: number
}

export interface NativeOcrRecognizeResult {
  ok: boolean
  status: NativeOcrStatus
  engine: NativeOcrEngine
  text: string
  lines: string[]
  confidence: number | null
  languageUsed: string | null
  targetPath: string | null
  durationMs: number
  cached?: boolean
  message?: string
}

export interface NativeOcrCapabilityResult {
  available: boolean
  platform: string
  engine: NativeOcrEngine
  executablePath: string | null
  status: 'ready' | 'unsupported-platform' | 'cli-missing'
}

export interface NativeOcrAPI {
  recognizeImage(request: NativeOcrRecognizeRequest): Promise<NativeOcrRecognizeResult>
  checkCapability(): Promise<NativeOcrCapabilityResult>
}

export function extractLowerExtension(filePath: string): string {
  const normalized = (filePath ?? '').trim().split('?')[0]?.split('#')[0] ?? ''
  const slashIdx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  const base = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized
  const dotIdx = base.lastIndexOf('.')
  if (dotIdx <= 0) return ''
  return base.slice(dotIdx).toLowerCase()
}

export function isSupportedOcrBitmapExtension(ext: string): boolean {
  return (SUPPORTED_OCR_BITMAP_EXTENSIONS as readonly string[]).includes(ext.toLowerCase())
}

export function isSkippedOcrExtension(ext: string): boolean {
  return (SKIPPED_OCR_EXTENSIONS as readonly string[]).includes(ext.toLowerCase())
}

export function toPlainNativeOcrRecognizeRequest(
  request: NativeOcrRecognizeRequest
): NativeOcrRecognizeRequest {
  const plain: NativeOcrRecognizeRequest = {
    imagePath: String(request?.imagePath ?? '')
  }
  if (typeof request?.tabId === 'string' && request.tabId.trim()) {
    plain.tabId = request.tabId
  }
  if (typeof request?.documentPath === 'string' && request.documentPath.trim()) {
    plain.documentPath = request.documentPath
  } else if (request?.documentPath === null) {
    plain.documentPath = null
  }
  if (typeof request?.workspaceRoot === 'string' && request.workspaceRoot.trim()) {
    plain.workspaceRoot = request.workspaceRoot
  } else if (request?.workspaceRoot === null) {
    plain.workspaceRoot = null
  }
  if (Array.isArray(request?.languages)) {
    plain.languages = request.languages
      .filter((lang): lang is string => typeof lang === 'string')
      .map((lang) => lang.trim())
      .filter((lang) => lang.length > 0)
  }
  if (typeof request?.isEncryptedDocument === 'boolean') {
    plain.isEncryptedDocument = request.isEncryptedDocument
  }
  if (typeof request?.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)) {
    plain.timeoutMs = Math.trunc(request.timeoutMs)
  }
  return plain
}
