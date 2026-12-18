import type { DiffHunk, DiffInlinePart } from '@shared/diff/lineDiffEngine'
import type { ReviewAnchorState, ReviewAnnotation } from './reviewAnnotation'

export const INLINE_REVIEW_CHANNELS = {
  loadState: 'mt::inline-review::load-state',
  saveState: 'mt::inline-review::save-state',
  clearState: 'mt::inline-review::clear-state'
} as const

export type InlineReviewBaselineSource =
  | 'git-head'
  | 'pre-ai'
  | 'history-snapshot'
  | 'external-file'

export type ReviewStorageMode = 'sidecar' | 'critic-markup'

export interface DocumentMutationGuard {
  isEncrypted?: boolean
  isLockedEncrypted?: boolean
  isReadOnly?: boolean
}

export type CriticMarkupKind = 'addition' | 'deletion' | 'substitution' | 'highlight' | 'comment'

export interface CriticMarkupSpan {
  id: string
  kind: CriticMarkupKind
  startOffset: number
  endOffset: number
  startLine: number
  endLine: number
  originalText: string
  replacementText: string
  comment?: string
  raw: string
}

export type InlineReviewHunkKind = 'insert' | 'delete' | 'replace'
export type InlineReviewHunkStatus = 'pending' | 'accepted' | 'rejected'

export interface InlineReviewHunk {
  id: string
  baselineSource: InlineReviewBaselineSource
  kind: InlineReviewHunkKind
  baseStartLine: number
  baseEndLine: number
  currentStartLine: number
  currentEndLine: number
  removedText: string
  addedText: string
  inlineParts?: {
    oldParts: DiffInlinePart[]
    newParts: DiffInlinePart[]
  }[]
  status: InlineReviewHunkStatus
}

export interface HunkDecisionResult {
  ok: boolean
  code?: 'HUNK_NOT_FOUND' | 'ALREADY_SETTLED' | 'ENCRYPTED_GUARD' | 'READONLY_GUARD'
  error?: string
  nextMarkdown: string
  hunk?: InlineReviewHunk
  undoable: boolean
}

export type ThreeWayConflictChoice = 'keep-mine' | 'accept-theirs' | 'keep-both'

export type ThreeWayBlockKind =
  | 'clean-base'
  | 'clean-mine'
  | 'clean-theirs'
  | 'both-same'
  | 'conflict'

export interface ThreeWayBlock {
  id: string
  kind: ThreeWayBlockKind
  baseStartLine: number
  baseEndLine: number
  baseText: string
  mineText: string
  theirsText: string
  resolvedText: string
  choice?: ThreeWayConflictChoice
  resolved: boolean
  startLineAfterMerge: number
}

export interface ThreeWayMergeResult {
  hasConflicts: boolean
  conflictCount: number
  unresolvedBlockIds: string[]
  blocks: ThreeWayBlock[]
  mergedMarkdown: string
  undoable: true
}

export interface FollowEditTarget {
  changed: boolean
  firstChangedLine: number
  nearestHeadingText: string | null
  nearestHeadingLine: number | null
  headingOffsetLines: number
}

export interface LockedRegion {
  id: string
  label?: string
  openMarkerLine: number
  closeMarkerLine: number
  contentStartLine: number
  contentEndLine: number
  openMarker: string
  closeMarker: string
  content: string
  digest: string
}

export interface LockedRegionViolation {
  regionId: string
  label?: string
  kind: 'modified' | 'deleted'
  expectedContent: string
  observedContent: string
  startLine: number
  endLine: number
  restorePatchText: string
}

export interface TouchedHeadingSummary {
  line: number
  level: number
  title: string
}

export interface LocalChangeSummary {
  addedLines: number
  removedLines: number
  netLines: number
  hunkCount: number
  touchedHeadings: TouchedHeadingSummary[]
  taskItemsAdded: number
  taskItemsRemoved: number
  lockedViolationCount: number
  offlineZeroNetwork: true
}

export type ReviewVerificationState = 'resolved-candidate' | 'unresolved' | 'orphaned'

export interface AnnotatedVerificationItem {
  annotationId: string
  status: ReviewVerificationState
  previousQuote: string
  currentQuote: string
  reanchoredStartLine: number
  reanchoredEndLine: number
  anchorState: ReviewAnchorState
}

export interface AnnotationVerificationReport {
  items: AnnotatedVerificationItem[]
  resolvedCandidateIds: string[]
  unresolvedIds: string[]
  orphanedIds: string[]
}

export interface BatchResolveAnnotationsResult {
  nextAnnotations: ReviewAnnotation[]
  resolvedCount: number
  skippedCount: number
}

export interface SectionAnchorSpec {
  headingText?: string
  headingLevel?: number
  occurrenceIndex?: number
  paragraphIndex?: number
}

export type SectionGuardFailureCode =
  | 'ENCRYPTED_GUARD'
  | 'READONLY_GUARD'
  | 'SECTION_NOT_FOUND'
  | 'STALE_DOCUMENT'

export type ParagraphSliceResult =
  | {
    ok: true
    anchor: SectionAnchorSpec
    sectionTitle: string | null
    startLine: number
    endLine: number
    text: string
    bodyOnly: string
  }
  | {
    ok: false
    code: SectionGuardFailureCode
    reason: string
  }

export interface SectionHistorySnapshotInput {
  id: string
  createdAt: number
  label?: string
  content: string
}

export interface SectionHistoryVersionDiff {
  snapshotId: string
  createdAt: number
  label?: string
  found: boolean
  sectionText: string
  addedLines: number
  removedLines: number
  hunks: DiffHunk[]
}

export type SectionRestoreTransactionResult =
  | {
    ok: true
    nextMarkdown: string
    replacedRange: { startLine: number; endLine: number }
    undoable: true
  }
  | {
    ok: false
    code: SectionGuardFailureCode
    reason: string
  }

export interface InlineReviewSidecarRecord {
  version: 1
  identity: string
  realpathHash: string
  storageMode: ReviewStorageMode
  baselineSource: InlineReviewBaselineSource
  baselineLabel: string
  baselineSha256: string
  baselineText: string
  hunks: InlineReviewHunk[]
  lockedRegions: LockedRegion[]
  updatedAt: number
}

export interface InlineReviewSidecarSaveInput {
  storageMode: ReviewStorageMode
  baselineSource: InlineReviewBaselineSource
  baselineLabel: string
  baselineText: string
  hunks: InlineReviewHunk[]
  lockedRegions: LockedRegion[]
  currentMarkdown?: string
}

export interface InlineReviewSidecarSaveResult {
  ok: boolean
  code?: 'ENCRYPTED_GUARD' | 'INVALID_PATH' | 'IO_ERROR'
  error?: string
  record?: InlineReviewSidecarRecord | null
}

export interface InlineReviewAPI {
  loadState: (pathname: string) => Promise<InlineReviewSidecarRecord | null>
  saveState: (
    pathname: string,
    input: InlineReviewSidecarSaveInput
  ) => Promise<InlineReviewSidecarSaveResult>
  clearState: (pathname: string) => Promise<boolean>
}

export const toPlainInlineReviewSidecarSaveInput = (
  input: InlineReviewSidecarSaveInput
): InlineReviewSidecarSaveInput => ({
  storageMode: input.storageMode,
  baselineSource: input.baselineSource,
  baselineLabel: String(input.baselineLabel ?? ''),
  baselineText: String(input.baselineText ?? ''),
  hunks: Array.isArray(input.hunks)
    ? input.hunks.map((h) => ({
      id: String(h.id),
      baselineSource: h.baselineSource,
      kind: h.kind,
      baseStartLine: Number(h.baseStartLine),
      baseEndLine: Number(h.baseEndLine),
      currentStartLine: Number(h.currentStartLine),
      currentEndLine: Number(h.currentEndLine),
      removedText: String(h.removedText ?? ''),
      addedText: String(h.addedText ?? ''),
      status: h.status,
      ...(Array.isArray(h.inlineParts)
        ? {
          inlineParts: h.inlineParts.map((pair) => ({
            oldParts: pair.oldParts.map((p) => ({
              text: String(p.text ?? ''),
              changed: Boolean(p.changed)
            })),
            newParts: pair.newParts.map((p) => ({
              text: String(p.text ?? ''),
              changed: Boolean(p.changed)
            }))
          }))
        }
        : {})
    }))
    : [],
  lockedRegions: Array.isArray(input.lockedRegions)
    ? input.lockedRegions.map((r) => ({
      id: String(r.id),
      ...(r.label !== undefined ? { label: String(r.label) } : {}),
      openMarkerLine: Number(r.openMarkerLine),
      closeMarkerLine: Number(r.closeMarkerLine),
      contentStartLine: Number(r.contentStartLine),
      contentEndLine: Number(r.contentEndLine),
      openMarker: String(r.openMarker ?? ''),
      closeMarker: String(r.closeMarker ?? ''),
      content: String(r.content ?? ''),
      digest: String(r.digest ?? '')
    }))
    : [],
  ...(input.currentMarkdown !== undefined
    ? { currentMarkdown: String(input.currentMarkdown) }
    : {})
})
