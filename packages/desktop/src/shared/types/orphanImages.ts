export const ORPHAN_IMAGES_CHANNELS = {
  scan: 'mt::orphan-images::scan',
  trash: 'mt::orphan-images::trash'
} as const

export interface OrphanImageOpenTabInput {
  tabId: string
  pathname: string
  markdown: string
  isSaved: boolean
  windowId?: number
  identityKey?: string | null
}

export interface OrphanImageScanRequest {
  rootPath: string | null
  currentFilePath: string | null
  openTabs?: OrphanImageOpenTabInput[]
  imagePreferRelativeDirectory?: boolean
  imageRelativeDirectoryBase?: 'file' | 'folder'
  imageRelativeDirectoryName?: string
  explicitAssetDirectories?: string[]
}

export interface OrphanImageCandidate {
  filePath: string
  relativePath: string
  fileName: string
  ext: string
  sizeBytes: number
  previewUrl: string
}

export type OrphanImageSkipReason =
  | 'referenced'
  | 'dynamic-path-guard'
  | 'unreadable-document'

export interface OrphanImageSkippedReference {
  filePath: string
  relativePath: string
  fileName: string
  sizeBytes: number
  reason: OrphanImageSkipReason
  referencedBy: string[]
}

export type OrphanImageScanMode = 'folder' | 'single-file' | 'no-document'

export interface OrphanImageScanResult {
  scanId: string
  mode: OrphanImageScanMode
  rootPath: string | null
  documentPath: string | null
  scannedDirectories: string[]
  checkedDocumentCount: number
  dirtyBufferCount: number
  unreadableFiles: string[]
  orphans: OrphanImageCandidate[]
  skippedReferenced: OrphanImageSkippedReference[]
  warnings: string[]
}

export interface OrphanImageTrashRequest extends OrphanImageScanRequest {
  filePaths: string[]
}

export type OrphanImageTrashOutcomeStatus =
  | 'trashed'
  | 'skipped-newly-referenced'
  | 'skipped-blocked'
  | 'failed-skipped'

export interface OrphanImageTrashOutcome {
  filePath: string
  relativePath: string
  fileName: string
  status: OrphanImageTrashOutcomeStatus
  reason?: string
  referencedBy?: string[]
}

export interface OrphanImageTrashResult {
  trashedCount: number
  skippedCount: number
  failedCount: number
  outcomes: OrphanImageTrashOutcome[]
}
