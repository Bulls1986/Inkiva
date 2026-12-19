export type ExportTargetFormat =
  | 'pdf'
  | 'html'
  | 'png'
  | 'epub'
  | 'pandoc'
  | 'archive'

export type ExportScope = 'current' | 'batch' | 'book'

export type PdfEngine = 'standard' | 'typst'

export type ExportCenterFormatId = ExportTargetFormat

export interface ExportCenterOpenPayload {
  format?: ExportTargetFormat
  scope?: ExportScope
  pdfEngine?: PdfEngine
  subFormat?: string
  reuseLastPath?: boolean
  pageNumbers?: boolean
  dirPath?: string
}

export interface ExportFormatAdapter {
  id: ExportTargetFormat
  section: 'primary' | 'secondary'
  nameKey: string
  extLabel: string
  primaryActionKey: string
}

export interface ExportCenterFooterContext {
  statusText: string
  isWarning?: boolean
  isNotice?: boolean
  primaryLabel?: string
  primaryDisabled?: boolean
  primaryBusy?: boolean
}

export interface ExportBackgroundToastState {
  id: string
  kind: 'progress' | 'success' | 'error'
  formatLabel: string
  description: string
  filePath?: string
  progressPercent?: number
}
