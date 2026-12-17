export type SemanticDiffEntryKind =
  | 'moved-section'
  | 'renamed-heading'
  | 'modified-section'
  | 'added-section'
  | 'removed-section'

export interface TableCellDiff {
  tableIndex: number
  rowIndex: number
  colIndex: number
  header: string
  changeType: 'added' | 'removed' | 'modified'
  oldValue: string
  newValue: string
}

export interface SemanticSectionDiffEntry {
  kind: SemanticDiffEntryKind
  headingTitle: string
  previousHeadingTitle?: string
  level: number
  oldStartLine: number | null
  oldEndLine: number | null
  newStartLine: number | null
  newEndLine: number | null
  similarity: number
  tableCellDiffs: TableCellDiff[]
}

export interface SemanticDiffResult {
  entries: SemanticSectionDiffEntry[]
  tableCellDiffs: TableCellDiff[]
  movedCount: number
  renamedHeadingCount: number
  tableCellDiffCount: number
  suppressedMoveNoiseLines: number
}

export type ReviewColorSemantic =
  | 'edit-amber'
  | 'delete-rose'
  | 'question-indigo'
  | 'approved-emerald'

export interface ReviewBundleItem {
  id: string
  author: string
  colorSemantic: ReviewColorSemantic
  lineStart: number
  lineEnd: number
  quote: string
  comment: string
  suggestionText?: string
  status: 'open' | 'resolved'
  createdAt: number
}

export interface InkivaReviewBundleV1 {
  schemaVersion: 1
  documentPath: string
  baselineSha256: string
  exportedAt: number
  authors: string[]
  items: ReviewBundleItem[]
}

export type ReviewBundleResult<T> =
  | { ok: true; value: T; baselineMatched?: boolean }
  | {
    ok: false
    code:
      | 'ENCRYPTED_BLOCKED'
      | 'BUNDLE_TOO_LARGE'
      | 'INVALID_JSON'
      | 'PROTOTYPE_POLLUTION_BLOCKED'
      | 'SCHEMA_INVALID'
    error: string
  }

export type AiRuleToolKind = 'agents' | 'claude' | 'cursor' | 'copilot'

export interface AiRuleFileInput {
  path: string
  content: string
}

export interface AiRuleFileDriftEntry {
  path: string
  kind: AiRuleToolKind | 'unknown'
  sha256: string
  ruleCount: number
  matchesCanonical: boolean
  missingDirectives: string[]
  extraDirectives: string[]
}

export interface AiRulesDriftReport {
  canonicalPath: string | null
  hasDrift: boolean
  driftedFiles: string[]
  entries: AiRuleFileDriftEntry[]
  readOnlyVerified: true
}

export type ReviewSignoffStatus = 'signed-valid' | 'drifted' | 'unsigned'

export interface ReviewSignoffSeal {
  schemaVersion: 1
  sealId: string
  reviewer: string
  note?: string
  signedAt: number
  contentSha256: string
  byteLength: number
  lineCount: number
}

export type ReviewSignoffCreateResult =
  | { ok: true; seal: ReviewSignoffSeal }
  | { ok: false; code: 'ENCRYPTED_BLOCKED' | 'INVALID_INPUT'; error: string }

export type ReviewSignoffVerifyResult =
  | {
    ok: true
    status: ReviewSignoffStatus
    currentSha256: string
    expectedSha256: string | null
  }
  | { ok: false; code: 'ENCRYPTED_BLOCKED'; error: string }
