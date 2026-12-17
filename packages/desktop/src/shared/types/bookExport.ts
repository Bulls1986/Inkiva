export type BookExportFormat = 'pdf' | 'epub'

export type BookEpubEngine = 'auto' | 'builtin' | 'pandoc'

export interface BookExportFileEntry {
  path: string
  filename: string
  sizeBytes: number
  wordCount: number
  mtimeMs: number
}

export interface BookExportScanRequest {
  dirPath: string
}

export interface BookExportScanResult {
  dirPath: string
  files: BookExportFileEntry[]
}

export interface BookExportChapterMeta {
  index: number
  sourcePath: string
  filename: string
  title: string
  wordCount: number
  headings: Array<{
    level: number
    text: string
    id: string
  }>
}

export interface BookExportPageOptions {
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

export interface BookExportStartRequest {
  jobId?: string
  chapters: string[]
  baseDir?: string | null
  targetPath: string
  format: BookExportFormat
  title: string
  author?: string
  language?: string
  includeCover: boolean
  includeToc: boolean
  pageBreakBetweenChapters: boolean
  blockRemoteImages: boolean
  epubEngine?: BookEpubEngine
  pageOptions?: BookExportPageOptions
}

export interface BookExportProgress {
  jobId: string
  stage: 'preparing' | 'rendering' | 'packaging' | 'done' | 'cancelled'
  completed: number
  total: number
  currentChapter?: string | null
}

export interface BookExportResult {
  ok: boolean
  jobId: string
  format: BookExportFormat
  filePath?: string
  sizeBytes?: number
  chapterCount: number
  totalWords: number
  epubEngineUsed?: 'builtin' | 'pandoc'
  imageCount?: number
  skippedRemote?: string[]
  missingImages?: string[]
  escapedImages?: string[]
  cancelled?: boolean
  errorCode?: string
  message?: string
  stderr?: string
  stderrTruncated?: boolean
  exitCode?: number | null
}

export interface BookExportRenderRequest {
  requestId: string
  markdown: string
  title: string
  tocHtml: string
  baseDir?: string | null
}

export interface BookExportRenderResponse {
  requestId: string
  html?: string
  error?: string
}

export interface BookExportPickSaveRequest {
  defaultPath?: string
  format: BookExportFormat
}

export const BOOK_EXPORT_CHANNELS = {
  scan: 'mt::book-export::scan',
  pickFolder: 'mt::book-export::pick-folder',
  pickFiles: 'mt::book-export::pick-files',
  pickSaveTarget: 'mt::book-export::pick-save-target',
  start: 'mt::book-export::start',
  cancel: 'mt::book-export::cancel',
  showItemInFolder: 'mt::book-export::show-item-in-folder',
  progress: 'mt::book-export::progress',
  renderRequest: 'mt::book-export::render-request',
  renderResponse: 'mt::book-export::render-response'
} as const
