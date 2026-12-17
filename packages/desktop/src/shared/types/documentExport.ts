export type DocumentExportFormat = 'docx' | 'odt' | 'portableZip' | 'textbundle' | 'textpack'

export type DocumentExportErrorCode =
  | 'pandoc-missing'
  | 'timeout'
  | 'nonzero-exit'
  | 'permission'
  | 'busy'
  | 'limit-exceeded'
  | 'io-error'
  | 'unknown'

export interface DocumentExportRequest {
  tabId: string
  format: DocumentExportFormat
  markdown: string
  pathname?: string | null
  title?: string | null
  reuseLastPath?: boolean
  bibliographyPath?: string | null
  cslPath?: string | null
}

export interface DocumentExportProgress {
  tabId: string
  format: DocumentExportFormat
  filePath: string
}

export interface DocumentExportResponse {
  ok: boolean
  canceled?: boolean
  format: DocumentExportFormat
  filePath?: string
  errorCode?: DocumentExportErrorCode
  message?: string
  stderr?: string
  stderrTruncated?: boolean
  exitCode?: number | null
  sizeBytes?: number
  imageCount?: number
  skippedRemote?: string[]
  missingImages?: string[]
}

export interface PandocStatusResult {
  available: boolean
  version?: string | null
}

export const DOCUMENT_EXPORT_CHANNELS = {
  checkPandoc: 'mt::document-export::check-pandoc',
  run: 'mt::document-export::run',
  progress: 'mt::document-export::progress'
} as const
