export type ExportCenterFormatId =
  | 'pdf'
  | 'html'
  | 'png'
  | 'batch'
  | 'book'
  | 'pandoc'
  | 'typst'
  | 'archive'
  | 'print'

export type ExportCenterGroupId = 'single' | 'batchBook' | 'proArchive'

export interface ExportCenterOpenPayload {
  format?: ExportCenterFormatId
  subFormat?: string
  reuseLastPath?: boolean
  pageNumbers?: boolean
  dirPath?: string
}

export interface ExportFormatAdapter {
  id: ExportCenterFormatId
  group: ExportCenterGroupId
  nameKey: string
  descKey: string
  primaryActionKey: string
}

export interface ExportFormatGroup {
  id: ExportCenterGroupId
  labelKey: string
  items: readonly ExportFormatAdapter[]
}

export interface ExportCenterFooterContext {
  statusText: string
  isWarning?: boolean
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
