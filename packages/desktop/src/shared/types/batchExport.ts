export type BatchExportFormat = 'pdf' | 'styledHtml'

export interface BatchExportFileEntry {
  path: string
  filename: string
  sizeBytes: number
  mtimeMs: number
}

export interface BatchExportScanRequest {
  dirPath: string
}

export interface BatchExportScanResult {
  dirPath: string
  files: BatchExportFileEntry[]
}

export interface BatchExportPageOptions {
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
  pageMarginTop?: number
  pageMarginRight?: number
  pageMarginBottom?: number
  pageMarginLeft?: number
  pageNumbers?: boolean
  pageNumberPattern?: string
}

export interface BatchExportStartRequest {
  jobId?: string
  dirPath: string
  files: string[]
  outputDir: string
  format: BatchExportFormat
  blockRemoteImages: boolean
  pageOptions?: BatchExportPageOptions
}

export type BatchExportItemStatus = 'succeeded' | 'failed' | 'cancelled'

export interface BatchExportItemResult {
  sourcePath: string
  filename: string
  outputPath?: string
  status: BatchExportItemStatus
  error?: string
}

export interface BatchExportProgress {
  jobId: string
  completed: number
  total: number
  succeededCount: number
  failedCount: number
  currentFile: string | null
  cancelled: boolean
  done: boolean
}

export interface BatchExportResult {
  jobId: string
  outputDir: string
  format: BatchExportFormat
  total: number
  succeededCount: number
  failedCount: number
  cancelled: boolean
  items: BatchExportItemResult[]
}

export interface BatchExportRenderRequest {
  requestId: string
  sourcePath: string
  markdown: string
  dirPath: string
  format: BatchExportFormat
}

export interface BatchExportRenderResponse {
  requestId: string
  html?: string
  error?: string
}

/**
 * Decoupled orchestrator contract reserved for `@inkiva/kernel` plugin integration.
 */
export interface IBatchExportOrchestrator {
  scanDirectory(dirPath: string): Promise<BatchExportScanResult>
  start(
    request: BatchExportStartRequest,
    onProgress?: (progress: BatchExportProgress) => void
  ): Promise<BatchExportResult>
  cancel(jobId: string): boolean
}

export const BATCH_EXPORT_CHANNELS = {
  scan: 'mt::batch-export-scan',
  start: 'mt::batch-export-start',
  cancel: 'mt::batch-export-cancel',
  pickFolder: 'mt::batch-export-pick-folder',
  pickOutputDir: 'mt::batch-export-pick-output-dir',
  openOutputDir: 'mt::batch-export-open-output-dir',
  progress: 'mt::batch-export-progress',
  renderRequest: 'mt::batch-export-render-request',
  renderResponse: 'mt::batch-export-render-response'
} as const
