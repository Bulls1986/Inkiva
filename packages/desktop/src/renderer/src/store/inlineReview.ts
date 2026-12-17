import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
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

/**
 * Wave 8A Engine 1 (Inline Change Lens) Pinia store.
 * Pure reactive orchestration with zero eager startup watchers or blocking imports.
 */
export const useInlineReviewStore = defineStore('inlineReview', () => {
  const storageMode = ref<ReviewStorageMode>('sidecar')
  const baselineSource = ref<InlineReviewBaselineSource>('pre-ai')
  const baselineLabel = ref<string>('Before AI Rewrite')
  const baselineText = ref<string>('')
  const hunks = ref<InlineReviewHunk[]>([])
  const activeMerge = ref<ThreeWayMergeResult | null>(null)
  const lastFollowTarget = ref<FollowEditTarget | null>(null)
  const lastViolations = ref<LockedRegionViolation[]>([])
  const lastVerification = ref<AnnotationVerificationReport | null>(null)

  const pendingHunkCount = computed(
    () => hunks.value.filter((h) => h.status === 'pending').length
  )
  const hasMergeConflicts = computed(() => Boolean(activeMerge.value?.hasConflicts))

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
    } else {
      hunks.value = []
    }
  }

  function recomputeHunks(currentMarkdown: string): InlineReviewHunk[] {
    const next = buildInlineReviewHunks(
      baselineText.value,
      currentMarkdown,
      baselineSource.value
    )
    hunks.value = next
    return next
  }

  function decideHunk(
    currentMarkdown: string,
    hunkId: string,
    decision: 'accept' | 'reject',
    guard?: DocumentMutationGuard
  ): HunkDecisionResult {
    const res = applyHunkDecision(currentMarkdown, hunks.value, hunkId, decision, guard)
    if (res.ok && res.hunk) {
      hunks.value = hunks.value.map((h) => (h.id === res.hunk!.id ? res.hunk! : h))
    }
    return res
  }

  function exportCriticMarkupPreview(): string {
    return serializeWithCriticMarkup(baselineText.value, hunks.value)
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
    storageMode,
    baselineSource,
    baselineLabel,
    baselineText,
    hunks,
    activeMerge,
    lastFollowTarget,
    lastViolations,
    lastVerification,
    pendingHunkCount,
    hasMergeConflicts,
    setStorageMode,
    setBaseline,
    recomputeHunks,
    decideHunk,
    exportCriticMarkupPreview,
    startThreeWayMerge,
    resolveMergeConflict,
    trackFollowEdit,
    parseLocks,
    checkLocks,
    restoreLocks,
    localSummary,
    verifyAnnotations,
    batchResolveAnnotations,
    sliceSectionHistory,
    restoreSectionVersion,
    persistSidecar
  }
})
