export const BATCH_REPLACE_CHANNELS = {
  validatePattern: 'mt::batch-replace::validate-pattern',
  preview: 'mt::batch-replace::preview',
  apply: 'mt::batch-replace::apply',
  cancel: 'mt::batch-replace::cancel'
} as const

export interface BatchReplaceSearchOptions {
  query: string
  replacement: string
  isCaseSensitive?: boolean
  isWholeWord?: boolean
  isRegexp?: boolean
  includeHidden?: boolean
  exclusions?: string[]
}

export type BatchReplacePatternValidation =
  | { valid: true }
  | { valid: false; error: string }

export interface BatchReplaceOpenTabInput {
  tabId: string
  pathname: string
  markdown: string
  isSaved: boolean
  windowId?: number
  identityKey?: string | null
}

export interface BatchReplaceMatch {
  id: string
  startOffset: number
  endOffset: number
  line: number
  column: number
  lineText: string
  matchText: string
  replacementText: string
}

export type BatchReplaceFileTargetKind =
  | 'dirty-current-window'
  | 'clean-current-window'
  | 'dirty-other-window'
  | 'clean-other-window'
  | 'unopened'

export interface BatchReplaceFileSummary {
  filePath: string
  relativePath: string
  targetKind: BatchReplaceFileTargetKind
  tabId?: string
  ownerWindowId?: number
  matches: BatchReplaceMatch[]
}

export interface BatchReplacePreviewRequest {
  rootPath: string
  options: BatchReplaceSearchOptions
  openTabs?: BatchReplaceOpenTabInput[]
}

export interface BatchReplacePreviewResult {
  planId: string
  rootPath: string
  patternValid: boolean
  patternError?: string
  totalFilesScanned: number
  skippedScanFiles: number
  files: BatchReplaceFileSummary[]
  totalMatches: number
  warnings: string[]
}

export interface BatchReplaceFileSelection {
  filePath: string
  selectedMatchIds?: string[]
}

export interface BatchReplaceApplyRequest {
  planId: string
  selections?: BatchReplaceFileSelection[]
  createProtectionSnapshots?: boolean
  snapshotLabel?: string
  currentOpenTabs?: BatchReplaceOpenTabInput[]
}

export type BatchReplaceOpenTabUpdateMode = 'dirty-draft' | 'sync-saved'

export interface BatchReplaceOpenTabUpdate {
  tabId: string
  pathname: string
  mode: BatchReplaceOpenTabUpdateMode
  expectedMarkdown: string
  nextMarkdown: string
  appliedMatchCount: number
}

export type BatchReplaceFileOutcomeStatus =
  | 'updated-disk'
  | 'pending-tab-update'
  | 'skipped'
  | 'failed'
  | 'cancelled'

export interface BatchReplaceFileOutcome {
  filePath: string
  relativePath: string
  status: BatchReplaceFileOutcomeStatus
  appliedMatches: number
  reason?: string
  code?: string
  ownerWindowId?: number
  snapshotId?: string
}

export interface BatchReplaceApplyResult {
  planId: string
  cancelledByShutdown: boolean
  snapshotLabel?: string
  openTabUpdates: BatchReplaceOpenTabUpdate[]
  outcomes: BatchReplaceFileOutcome[]
  updatedDiskCount: number
  updatedTabCount: number
  skippedCount: number
  failedCount: number
  cancelledCount: number
  totalAppliedMatches: number
}
