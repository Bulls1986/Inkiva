export type RenameRepairDecision = 'update' | 'keep' | 'cancel'
export type RenameRepairPathKind = 'file' | 'directory'

export const DOCUMENT_INTELLIGENCE_CHANNELS = {
  indexWorkspace: 'mt::document-intelligence::index-workspace',
  refreshWorkspaceFile: 'mt::document-intelligence::refresh-workspace-file',
  indexDocument: 'mt::document-intelligence::index-document',
  removeDocument: 'mt::document-intelligence::remove-document',
  getBacklinks: 'mt::document-intelligence::backlinks',
  getLinkCandidates: 'mt::document-intelligence::link-candidates',
  searchWorkspaceLinkCandidates: 'mt::document-intelligence::workspace-link-candidates',
  getBrokenMarkdownLinks: 'mt::document-intelligence::broken-markdown-links',
  prepareRenameRepair: 'mt::document-intelligence::prepare-rename-repair',
  applyRenameRepair: 'mt::document-intelligence::apply-rename-repair',
  createSnapshot: 'mt::document-intelligence::history-create',
  listSnapshots: 'mt::document-intelligence::history-list',
  getSnapshot: 'mt::document-intelligence::history-get',
  deleteSnapshot: 'mt::document-intelligence::history-delete',
  renameSnapshot: 'mt::document-intelligence::history-rename',
  restoreSnapshot: 'mt::document-intelligence::history-restore',
  moveHistoryPath: 'mt::document-intelligence::history-move-path',
  pruneHistory: 'mt::document-intelligence::history-prune'
} as const

export interface WorkspaceLinkIndexResult {
  rootPath: string | null
  indexedFiles: number
  skippedFiles: number
  complete: boolean
}

export interface MarkdownLinkOccurrence {
  label: string
  destination: string
  path: string
  fragment: string
  start: number
  end: number
  destinationStart: number
  destinationEnd: number
  line: number
}

export interface MarkdownBacklink {
  sourcePath: string
  label: string
  destination: string
  fragment: string
  line: number
  /** UTF-16 Markdown source column of this occurrence; absent in older payloads. */
  column?: number
  start: number
  end: number
}

export interface BrokenMarkdownLinkFinding extends MarkdownBacklink {
  targetPath: string
  revision: number
  status: 'missing-file' | 'unverified'
  reason: string
}

export interface BrokenMarkdownLinksResult {
  rootPath: string | null
  findings: BrokenMarkdownLinkFinding[]
  checkedTargets: number
  /** False for incomplete workspace scans, bounded diagnostic scans and stale responses. */
  complete: boolean
  stale: boolean
}

export interface MarkdownLinkCandidate {
  pathname: string
  relativePath: string
}

export interface MarkdownDocumentInput {
  pathname: string
  markdown: string
}

export interface RenameRepairEdit {
  start: number
  end: number
  replacement: string
}

export interface RenameRepairFileChange {
  sourcePath: string
  sourcePathAfter: string
  before: string
  after: string
  edits: RenameRepairEdit[]
}

export interface RenameRepairPlan {
  fromPath: string
  toPath: string
  changes: RenameRepairFileChange[]
  affectedFiles: string[]
  linkCount: number
}

export interface PrepareRenameRepairRequest {
  fromPath: string
  toPath: string
  pathKind?: RenameRepairPathKind
  includeResources?: boolean
  documents: MarkdownDocumentInput[]
}

export interface ApplyRenameRepairRequest {
  plan: RenameRepairPlan
  decision: RenameRepairDecision
}

export interface ApplyRenameRepairResult {
  decision: RenameRepairDecision
  updatedPaths: string[]
  /** An absent outcome means that the entire requested action succeeded. */
  outcome?: 'rolled-back' | 'partial'
  failedPath?: string
  rolledBackPaths?: string[]
  rollbackFailedPaths?: string[]
  recoveryPoints?: { filePath: string; snapshotId: string }[]
  error?: string
}

export interface LocalHistoryRestoreRequest {
  filePath: string
  id: string
  expectedCurrentContent?: string
  expectedIsBom?: boolean
}

export interface MoveHistoryPathRequest {
  fromPath: string
  toPath: string
  pathKind?: RenameRepairPathKind
}

export interface LocalHistoryPruneResult {
  deleted: number
  reclaimedBytes: number
}

export type LocalHistoryReason =
  | 'manual'
  | 'before-save'
  | 'before-restore'
  | 'before-external-change'
  | 'external-sync'
  | 'before-batch-replace'
  | 'autosave'
  | 'close'
  | 'import'
  | 'unknown'

export interface LocalHistoryCreateRequest {
  filePath: string
  content: string
  createdAt?: number
  reason?: LocalHistoryReason
  label?: string
  encoding?: string
  isBom?: boolean
  lineEnding?: 'lf' | 'crlf'
  durableFsync?: boolean
  isEncrypted?: boolean
}

export interface LocalHistoryRenameRequest {
  filePath: string
  id: string
  label: string
}

export interface LocalHistoryEntry {
  id: string
  filePath: string
  createdAt: number
  reason: LocalHistoryReason
  label?: string
  size: number
  encoding?: string
  isBom?: boolean
  lineEnding?: 'lf' | 'crlf'
}

export interface LocalHistorySnapshot extends LocalHistoryEntry {
  content: string
}
