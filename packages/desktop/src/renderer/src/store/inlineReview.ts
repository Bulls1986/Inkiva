import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import bus from '@/bus'
import type {
  AnnotationVerificationReport,
  BatchResolveAnnotationsResult,
  DocumentMutationGuard,
  FollowEditTarget,
  HunkDecisionResult,
  InlineReviewBaselineSource,
  InlineReviewHunk,
  LocalChangeSummary,
  LockedRegion,
  LockedRegionViolation,
  ReviewStorageMode,
  SectionAnchorSpec,
  SectionHistorySnapshotInput,
  SectionHistoryVersionDiff,
  SectionRestoreTransactionResult,
  ThreeWayConflictChoice,
  ThreeWayMergeResult
} from '@shared/types/inlineReview'
import type {
  InkivaReviewBundleV1,
  ReviewBundleItem,
  ReviewBundleResult,
  ReviewSignoffCreateResult,
  ReviewSignoffSeal,
  ReviewSignoffVerifyResult,
  SemanticDiffResult
} from '@shared/types/inlineReviewExt'
import type { ReviewAnnotation } from '@shared/types/reviewAnnotation'
import {
  applyHunkDecision,
  buildInlineReviewHunks,
  serializeWithCriticMarkup
} from '@shared/inlineReview/criticMarkup'
import {
  computeFollowEditTarget,
  computeThreeWayMerge,
  resolveConflictBlock
} from '@shared/inlineReview/threeWayMerge'
import {
  computeLocalChangeSummary,
  detectLockedRegionViolations,
  parseLockedRegions,
  restoreLockedRegions
} from '@shared/inlineReview/lockedRegions'
import {
  batchResolveAnnotatedCandidates,
  verifyAnnotationsAfterExternalReload
} from '@shared/inlineReview/annotationVerification'
import {
  computeSectionHistoryTimeline,
  restoreSectionFromSnapshot
} from '@shared/inlineReview/sectionTimeTravel'
import { computeSemanticMarkdownDiff } from '@shared/inlineReviewExt/semanticDiff'
import {
  exportReviewBundle,
  importReviewBundle,
  serializeReviewBundle
} from '@shared/inlineReviewExt/reviewBundle'
import {
  createReviewSignoffSeal,
  formatSignoffAuditReceipt,
  verifyReviewSignoff
} from '@shared/inlineReviewExt/reviewSignoff'

export type InlineReviewSheetKind =
  | 'summary'
  | 'hunks'
  | 'merge'
  | 'locks'
  | 'time-travel'
  | 'signoff'

/**
 * Wave 8 Engine 1 (Inline Change Lens + Extended Review Seals) Pinia store.
 * Pure reactive orchestration with zero eager startup watchers or blocking imports.
 */
export const useInlineReviewStore = defineStore('inlineReview', () => {
  const reviewBarOpen = ref(false)
  const activeSheet = ref<InlineReviewSheetKind | null>(null)
  const semanticFilterEnabled = ref(true)
  const followEditEnabled = ref(true)

  const storageMode = ref<ReviewStorageMode>('sidecar')
  const baselineSource = ref<InlineReviewBaselineSource>('pre-ai')
  const baselineLabel = ref<string>('Before AI Rewrite')
  const baselineText = ref<string>('')
  const hunks = ref<InlineReviewHunk[]>([])
  const activeMerge = ref<ThreeWayMergeResult | null>(null)
  const lastFollowTarget = ref<FollowEditTarget | null>(null)
  const lastViolations = ref<LockedRegionViolation[]>([])
  const lastVerification = ref<AnnotationVerificationReport | null>(null)

  const signoffSeal = ref<ReviewSignoffSeal | null>(null)
  const lastAuditReceipt = ref<string>('')
  const lastBundleJson = ref<string>('')
  const sectionHistoryAnchor = ref<SectionAnchorSpec | null>(null)
  const sectionSnapshots = ref<SectionHistorySnapshotInput[]>([])

  const pendingHunkCount = computed(
    () => hunks.value.filter((h) => h.status === 'pending').length
  )
  const hasMergeConflicts = computed(() => Boolean(activeMerge.value?.hasConflicts))

  function openReviewBar(options?: {
    source?: InlineReviewBaselineSource
    baselineLabel?: string
    baselineText?: string
    currentMarkdown?: string
    sheet?: InlineReviewSheetKind | null
  }): void {
    reviewBarOpen.value = true
    if (options?.source) {
      baselineSource.value = options.source
    }
    if (options?.baselineLabel !== undefined) {
      baselineLabel.value = options.baselineLabel
    }
    if (options?.baselineText !== undefined) {
      baselineText.value = options.baselineText
    }
    if (typeof options?.currentMarkdown === 'string') {
      hunks.value = buildInlineReviewHunks(
        baselineText.value,
        options.currentMarkdown,
        baselineSource.value
      )
      lastViolations.value = detectLockedRegionViolations(
        baselineText.value,
        options.currentMarkdown
      )
    }
    if (options?.sheet !== undefined) {
      activeSheet.value = options.sheet
    }
  }

  function closeReviewBar(): void {
    reviewBarOpen.value = false
    activeSheet.value = null
  }

  function toggleSheet(sheet: InlineReviewSheetKind): void {
    activeSheet.value = activeSheet.value === sheet ? null : sheet
  }

  function setStorageMode(mode: ReviewStorageMode): void {
    storageMode.value = mode
  }

  function setBaseline(
    source: InlineReviewBaselineSource,
    label: string,
    text: string,
    currentMarkdown?: string
  ): void {
    baselineSource.value = source
    baselineLabel.value = label
    baselineText.value = text
    if (typeof currentMarkdown === 'string') {
      hunks.value = buildInlineReviewHunks(text, currentMarkdown, source)
      lastViolations.value = detectLockedRegionViolations(text, currentMarkdown)
    } else {
      hunks.value = []
      lastViolations.value = []
    }
  }

  function recomputeHunks(currentMarkdown: string): InlineReviewHunk[] {
    const next = buildInlineReviewHunks(
      baselineText.value,
      currentMarkdown,
      baselineSource.value
    )
    hunks.value = next
    lastViolations.value = detectLockedRegionViolations(
      baselineText.value,
      currentMarkdown
    )
    return next
  }

  function emitMarkdownWrite(documentId: string, nextMarkdown: string): void {
    if (!documentId) return
    bus.emit('preflight-apply-markdown', {
      documentId,
      markdown: nextMarkdown
    })
  }

  function decideHunk(
    currentMarkdown: string,
    hunkId: string,
    decision: 'accept' | 'reject',
    guard?: DocumentMutationGuard
  ): HunkDecisionResult {
    const res = applyHunkDecision(currentMarkdown, hunks.value, hunkId, decision, guard)
    if (res.ok && res.hunk) {
      const updated = res.hunk
      hunks.value = hunks.value.map((h) => (h.id === updated.id ? updated : h))
    }
    return res
  }

  function decideAndApplyHunk(
    documentId: string,
    currentMarkdown: string,
    hunkId: string,
    decision: 'accept' | 'reject',
    guard?: DocumentMutationGuard
  ): HunkDecisionResult {
    const res = decideHunk(currentMarkdown, hunkId, decision, guard)
    if (res.ok && res.nextMarkdown !== currentMarkdown) {
      emitMarkdownWrite(documentId, res.nextMarkdown)
    }
    return res
  }

  function exportCriticMarkupPreview(): string {
    return serializeWithCriticMarkup(baselineText.value, hunks.value)
  }

  function computeSemanticDiff(oldMarkdown: string, newMarkdown: string): SemanticDiffResult {
    return computeSemanticMarkdownDiff(oldMarkdown, newMarkdown)
  }

  function startThreeWayMerge(
    mineMarkdown: string,
    theirsMarkdown: string,
    baseMarkdown: string = baselineText.value
  ): ThreeWayMergeResult {
    const result = computeThreeWayMerge(baseMarkdown, mineMarkdown, theirsMarkdown)
    activeMerge.value = result
    return result
  }

  function resolveMergeConflict(
    blockId: string,
    choice: ThreeWayConflictChoice
  ): ThreeWayMergeResult | null {
    if (!activeMerge.value) return null
    const next = resolveConflictBlock(activeMerge.value.blocks, blockId, choice)
    activeMerge.value = next
    return next
  }

  function resolveMergeConflictAndApply(
    documentId: string,
    blockId: string,
    choice: ThreeWayConflictChoice,
    guard?: DocumentMutationGuard
  ): ThreeWayMergeResult | null {
    if (guard?.isReadOnly || guard?.isEncrypted || guard?.isLockedEncrypted) {
      return activeMerge.value
    }
    const next = resolveMergeConflict(blockId, choice)
    if (next && !next.hasConflicts) {
      emitMarkdownWrite(documentId, next.mergedMarkdown)
      recomputeHunks(next.mergedMarkdown)
    }
    return next
  }

  function trackFollowEdit(
    previousMarkdown: string,
    reloadedMarkdown: string
  ): FollowEditTarget {
    const target = computeFollowEditTarget(previousMarkdown, reloadedMarkdown)
    lastFollowTarget.value = target
    return target
  }

  function parseLocks(markdown: string): LockedRegion[] {
    return parseLockedRegions(markdown)
  }

  function checkLocks(expectedMarkdown: string, externalMarkdown: string): LockedRegionViolation[] {
    const violations = detectLockedRegionViolations(expectedMarkdown, externalMarkdown)
    lastViolations.value = violations
    return violations
  }

  function restoreLocks(
    externalMarkdown: string,
    violations: readonly LockedRegionViolation[] = lastViolations.value,
    guard?: DocumentMutationGuard
  ) {
    const res = restoreLockedRegions(externalMarkdown, violations, guard)
    if (res.ok) {
      lastViolations.value = []
    }
    return res
  }

  function restoreViolatedLocksAndApply(
    documentId: string,
    currentMarkdown: string,
    guard?: DocumentMutationGuard
  ) {
    const res = restoreLocks(currentMarkdown, lastViolations.value, guard)
    if (res.ok && res.nextMarkdown !== currentMarkdown) {
      emitMarkdownWrite(documentId, res.nextMarkdown)
      recomputeHunks(res.nextMarkdown)
    }
    return res
  }

  function localSummary(baseMarkdown: string, currentMarkdown: string): LocalChangeSummary {
    return computeLocalChangeSummary(baseMarkdown, currentMarkdown)
  }

  function verifyAnnotations(
    annotations: readonly ReviewAnnotation[],
    beforeMarkdown: string,
    afterMarkdown: string
  ): AnnotationVerificationReport {
    const report = verifyAnnotationsAfterExternalReload(annotations, beforeMarkdown, afterMarkdown)
    lastVerification.value = report
    return report
  }

  function batchResolveAnnotations(
    annotations: readonly ReviewAnnotation[],
    targetIds: readonly string[] = lastVerification.value?.resolvedCandidateIds ?? []
  ): BatchResolveAnnotationsResult {
    return batchResolveAnnotatedCandidates(annotations, targetIds)
  }

  function sliceSectionHistory(
    snapshots: readonly SectionHistorySnapshotInput[],
    currentMarkdown: string,
    anchor: SectionAnchorSpec,
    guard?: DocumentMutationGuard
  ): SectionHistoryVersionDiff[] {
    return computeSectionHistoryTimeline(snapshots, currentMarkdown, anchor, guard)
  }

  function restoreSectionVersion(
    currentMarkdown: string,
    snapshotContent: string,
    anchor: SectionAnchorSpec,
    guard?: DocumentMutationGuard
  ): SectionRestoreTransactionResult {
    return restoreSectionFromSnapshot(currentMarkdown, snapshotContent, anchor, guard)
  }

  function restoreSectionVersionAndApply(
    documentId: string,
    currentMarkdown: string,
    snapshotContent: string,
    anchor: SectionAnchorSpec,
    guard?: DocumentMutationGuard
  ): SectionRestoreTransactionResult {
    const res = restoreSectionVersion(currentMarkdown, snapshotContent, anchor, guard)
    if (res.ok && res.nextMarkdown !== currentMarkdown) {
      emitMarkdownWrite(documentId, res.nextMarkdown)
      recomputeHunks(res.nextMarkdown)
    }
    return res
  }

  function issueSignoffSealAndClear(input: {
    markdown: string
    reviewer: string
    note?: string
    isEncrypted?: boolean
    isReadOnly?: boolean
  }): ReviewSignoffCreateResult {
    if (input.isReadOnly) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        error: 'Read-only documents cannot issue a review signoff seal.'
      }
    }
    const res = createReviewSignoffSeal({
      markdown: input.markdown,
      reviewer: input.reviewer,
      note: input.note,
      isEncrypted: input.isEncrypted
    })
    if (res.ok) {
      signoffSeal.value = res.seal
      hunks.value = hunks.value.map((h) => ({ ...h, status: 'accepted' }))
      lastAuditReceipt.value = formatSignoffAuditReceipt(input.markdown, res.seal, 'markdown')
    }
    return res
  }

  function verifyCurrentSignoff(
    markdown: string,
    options?: { isEncrypted?: boolean }
  ): ReviewSignoffVerifyResult {
    return verifyReviewSignoff(markdown, signoffSeal.value, options)
  }

  function exportReviewBundleJson(input: {
    documentPath: string
    documentMarkdown: string
    annotations?: readonly ReviewAnnotation[]
    reviewer?: string
    isEncrypted?: boolean
  }): ReviewBundleResult<InkivaReviewBundleV1> {
    const items: ReviewBundleItem[] = (input.annotations ?? []).map((ann) => ({
      id: ann.id,
      author: input.reviewer ?? 'Reviewer',
      colorSemantic: 'edit-amber',
      lineStart: ann.anchor.startLine,
      lineEnd: ann.anchor.endLine,
      quote: ann.anchor.quote,
      comment: ann.comment,
      status: ann.status,
      createdAt: ann.createdAt
    }))
    const res = exportReviewBundle({
      documentPath: input.documentPath,
      documentMarkdown: input.documentMarkdown,
      items,
      isEncrypted: input.isEncrypted
    })
    if (res.ok) {
      lastBundleJson.value = serializeReviewBundle(res.value)
    }
    return res
  }

  function importReviewBundleJson(
    rawJson: string,
    options?: { currentMarkdown?: string; isEncrypted?: boolean }
  ): ReviewBundleResult<InkivaReviewBundleV1> {
    return importReviewBundle(rawJson, options)
  }

  function jumpToLine(pathname: string, documentId: string, line: number): void {
    bus.emit('navigate-document-line', {
      pathname,
      documentId,
      line: Math.max(1, Math.trunc(line || 1))
    })
  }

  async function persistSidecar(
    pathname: string,
    currentMarkdown: string
  ): Promise<boolean> {
    if (typeof window === 'undefined' || !window.inlineReview?.saveState) return false
    const res = await window.inlineReview.saveState(pathname, {
      storageMode: storageMode.value,
      baselineSource: baselineSource.value,
      baselineLabel: baselineLabel.value,
      baselineText: baselineText.value,
      hunks: hunks.value,
      lockedRegions: parseLockedRegions(currentMarkdown),
      currentMarkdown
    })
    return Boolean(res?.ok)
  }

  return {
    reviewBarOpen,
    activeSheet,
    semanticFilterEnabled,
    followEditEnabled,
    storageMode,
    baselineSource,
    baselineLabel,
    baselineText,
    hunks,
    activeMerge,
    lastFollowTarget,
    lastViolations,
    lastVerification,
    signoffSeal,
    lastAuditReceipt,
    lastBundleJson,
    sectionHistoryAnchor,
    sectionSnapshots,
    pendingHunkCount,
    hasMergeConflicts,
    openReviewBar,
    closeReviewBar,
    toggleSheet,
    setStorageMode,
    setBaseline,
    recomputeHunks,
    decideHunk,
    decideAndApplyHunk,
    exportCriticMarkupPreview,
    computeSemanticDiff,
    startThreeWayMerge,
    resolveMergeConflict,
    resolveMergeConflictAndApply,
    trackFollowEdit,
    parseLocks,
    checkLocks,
    restoreLocks,
    restoreViolatedLocksAndApply,
    localSummary,
    verifyAnnotations,
    batchResolveAnnotations,
    sliceSectionHistory,
    restoreSectionVersion,
    restoreSectionVersionAndApply,
    issueSignoffSealAndClear,
    verifyCurrentSignoff,
    exportReviewBundleJson,
    importReviewBundleJson,
    jumpToLine,
    persistSidecar
  }
})
