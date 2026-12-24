<template>
  <section
    class="inline-review-wrap"
    data-testid="inline-review-bar"
    role="region"
    :aria-label="t('inlineReview.title')"
  >
    <div class="ir-sticky-bar">
      <div class="ir-left">
        <select
          v-model="selectedBaseline"
          class="ir-baseline-select"
          data-testid="inline-review-baseline-select"
          :aria-label="t('inlineReview.baselineLabel')"
          @change="handleBaselineChange"
        >
          <option value="pre-ai">
            {{ t('inlineReview.baselines.preAi') }}
          </option>
          <option value="git-head">
            {{ t('inlineReview.baselines.gitHead') }}
          </option>
          <option value="history-snapshot">
            {{ t('inlineReview.baselines.historySnapshot') }}
          </option>
          <option value="external-file">
            {{ t('inlineReview.baselines.externalFile') }}
          </option>
        </select>

        <button
          type="button"
          class="ir-pill ir-pill-neutral tabular-nums"
          :class="{ 'is-active': activeSheet === 'summary' }"
          data-testid="inline-review-summary-toggle"
          @click="inlineStore.toggleSheet('summary')"
        >
          <span class="ir-add-count">+{{ summary.addedLines }}</span>
          <span>/</span>
          <span class="ir-del-count">-{{ summary.removedLines }}</span>
          <span aria-hidden="true">▾</span>
        </button>

        <button
          v-if="lastViolations.length > 0"
          type="button"
          class="ir-pill ir-pill-danger tabular-nums"
          :class="{ 'is-active': activeSheet === 'locks' }"
          data-testid="inline-review-lock-alert"
          @click="inlineStore.toggleSheet('locks')"
        >
          <span>{{ t('inlineReview.lockAlertPill', { count: lastViolations.length }) }}</span>
        </button>

        <button
          v-if="hasMergeConflicts"
          type="button"
          class="ir-pill ir-pill-warning tabular-nums"
          :class="{ 'is-active': activeSheet === 'merge' }"
          data-testid="inline-review-conflict-pill"
          @click="inlineStore.toggleSheet('merge')"
        >
          <span>{{ t('inlineReview.conflictPill', { count: activeMerge?.conflictCount ?? 0 }) }}</span>
        </button>
      </div>

      <div class="ir-right">
        <button
          type="button"
          class="ir-pill ir-pill-outline"
          :class="{ 'is-on': semanticFilterEnabled }"
          data-testid="inline-review-semantic-toggle"
          :aria-pressed="semanticFilterEnabled"
          @click="semanticFilterEnabled = !semanticFilterEnabled"
        >
          {{ t('inlineReview.semanticToggle') }}
        </button>

        <button
          type="button"
          class="ir-pill ir-pill-outline"
          :class="{ 'is-on': followEditEnabled }"
          data-testid="inline-review-follow-toggle"
          :aria-pressed="followEditEnabled"
          @click="followEditEnabled = !followEditEnabled"
        >
          ◎ {{ t('inlineReview.followEdit') }}
        </button>

        <button
          type="button"
          class="ir-pill ir-pill-neutral tabular-nums"
          :class="{ 'is-active': activeSheet === 'hunks' }"
          data-testid="inline-review-hunks-btn"
          @click="inlineStore.toggleSheet('hunks')"
        >
          {{ t('inlineReview.hunksBtn', { count: hunks.length }) }}
        </button>

        <button
          v-if="verifyCandidateCount > 0 && !isReadOnly"
          type="button"
          class="ir-pill ir-pill-success tabular-nums"
          data-testid="inline-review-verify-btn"
          @click="handleBatchVerify"
        >
          ✓ {{ t('inlineReview.verifyResolved', { count: verifyCandidateCount }) }}
        </button>

        <button
          type="button"
          class="ir-pill tabular-nums"
          :class="signoffPillClass"
          data-testid="inline-review-signoff-pill"
          @click="inlineStore.toggleSheet('signoff')"
        >
          {{ signoffStatusLabel }}
        </button>

        <button
          type="button"
          class="ir-pill ir-pill-neutral"
          :class="{ 'is-active': reviewPanelOpen }"
          data-testid="inline-review-comments-btn"
          @click="openReviewDrawer"
        >
          {{ t('inlineReview.commentsBtn') }}
        </button>

        <button
          type="button"
          class="ir-icon-btn"
          data-testid="inline-review-close-btn"
          :title="t('inlineReview.close')"
          :aria-label="t('inlineReview.close')"
          @click="inlineStore.closeReviewBar()"
        >
          ×
        </button>
      </div>
    </div>

    <div
      v-if="activeSheet"
      class="ir-sheet"
      data-testid="inline-review-sheet"
    >
      <div
        class="ir-sheet-tabs"
        role="tablist"
      >
        <button
          v-for="tab in sheetTabs"
          :key="tab.key"
          type="button"
          role="tab"
          class="ir-tab-btn"
          :class="{ 'is-active': activeSheet === tab.key }"
          :aria-selected="activeSheet === tab.key"
          @click="inlineStore.activeSheet = tab.key"
        >
          {{ tab.label }}
        </button>
        <span
          v-if="isReadOnly"
          class="ir-ro-badge"
          data-testid="inline-review-readonly-guard"
        >
          {{ t('inlineReview.readOnlyGuard') }}
        </span>
      </div>

      <!-- 1. Summary & Semantic Diff Overview (BL-103 + BL-112) -->
      <div
        v-if="activeSheet === 'summary'"
        class="ir-sheet-body"
      >
        <div class="ir-stat-row tabular-nums">
          <span>{{ t('inlineReview.summary.hunkCount', { count: summary.hunkCount }) }}</span>
          <span>{{ t('inlineReview.summary.movedSections', { count: semanticDiff.movedCount }) }}</span>
          <span>{{ t('inlineReview.summary.renamedHeadings', { count: semanticDiff.renamedHeadingCount }) }}</span>
          <span>{{ t('inlineReview.summary.tableCells', { count: semanticDiff.tableCellDiffCount }) }}</span>
          <span v-if="semanticFilterEnabled && semanticDiff.suppressedMoveNoiseLines > 0">
            {{ t('inlineReview.summary.suppressedNoise', { count: semanticDiff.suppressedMoveNoiseLines }) }}
          </span>
        </div>

        <div
          v-if="summary.touchedHeadings.length > 0"
          class="ir-list"
        >
          <button
            v-for="heading in summary.touchedHeadings"
            :key="`${heading.line}-${heading.title}`"
            type="button"
            class="ir-row-card"
            @click="jumpTo(heading.line)"
          >
            <span class="ir-card-title">{{ heading.title }}</span>
            <span class="ir-line-tag tabular-nums">L{{ heading.line }}</span>
          </button>
        </div>
        <div
          v-else
          class="ir-empty"
        >
          {{ t('inlineReview.summary.noHeadings') }}
        </div>
      </div>

      <!-- 2. Hunk Decisions (BL-082) -->
      <div
        v-else-if="activeSheet === 'hunks'"
        class="ir-sheet-body"
      >
        <div class="ir-mode-row">
          <span class="ir-muted">{{ t('inlineReview.storageModeLabel') }}: {{ storageMode }}</span>
        </div>
        <div
          v-if="hunks.length === 0"
          class="ir-empty"
        >
          {{ t('inlineReview.hunksEmpty') }}
        </div>
        <div
          v-else
          class="ir-list"
        >
          <div
            v-for="hunk in hunks"
            :key="hunk.id"
            class="ir-block-card"
            :data-testid="`inline-review-hunk-${hunk.id}`"
          >
            <div class="ir-card-head">
              <span class="ir-card-title">
                L{{ hunk.currentStartLine }}–L{{ hunk.currentEndLine }} · {{ hunk.kind }} ({{ hunk.status }})
              </span>
              <div
                v-if="hunk.status === 'pending' && !isReadOnly && !isEncrypted"
                class="ir-btn-group"
              >
                <button
                  type="button"
                  class="ir-mini-btn is-success"
                  @click="handleDecideHunk(hunk.id, 'accept')"
                >
                  ✓ {{ t('inlineReview.accept') }}
                </button>
                <button
                  type="button"
                  class="ir-mini-btn is-danger"
                  @click="handleDecideHunk(hunk.id, 'reject')"
                >
                  ✕ {{ t('inlineReview.reject') }}
                </button>
              </div>
            </div>
            <pre
              v-if="hunk.removedText"
              class="ir-diff-pre is-del"
            >- {{ hunk.removedText }}</pre>
            <pre
              v-if="hunk.addedText"
              class="ir-diff-pre is-add"
            >+ {{ hunk.addedText }}</pre>
          </div>
        </div>
      </div>

      <!-- 3. Dirty-Page Three-Way Merge Conflicts (BL-102 + BL-112) -->
      <div
        v-else-if="activeSheet === 'merge'"
        class="ir-sheet-body"
      >
        <div
          v-if="!activeMerge || !activeMerge.blocks.some((b) => b.kind === 'conflict')"
          class="ir-empty"
        >
          {{ t('inlineReview.mergeEmpty') }}
        </div>
        <div
          v-else
          class="ir-list"
        >
          <div
            v-for="block in activeMerge.blocks.filter((b) => b.kind === 'conflict')"
            :key="block.id"
            class="ir-block-card is-warn"
            :data-testid="`inline-review-conflict-${block.id}`"
          >
            <div class="ir-card-head">
              <span class="ir-card-title">L{{ block.baseStartLine }}–L{{ block.baseEndLine }}</span>
              <div
                v-if="!isReadOnly && !isEncrypted"
                class="ir-btn-group"
              >
                <button
                  type="button"
                  class="ir-mini-btn is-accent"
                  @click="handleResolveConflict(block.id, 'keep-mine')"
                >
                  {{ t('inlineReview.merge.keepMine') }}
                </button>
                <button
                  type="button"
                  class="ir-mini-btn is-success"
                  @click="handleResolveConflict(block.id, 'accept-theirs')"
                >
                  {{ t('inlineReview.merge.acceptTheirs') }}
                </button>
                <button
                  type="button"
                  class="ir-mini-btn"
                  @click="handleResolveConflict(block.id, 'keep-both')"
                >
                  {{ t('inlineReview.merge.keepBoth') }}
                </button>
              </div>
            </div>
            <pre class="ir-diff-pre is-del">{{ block.mineText }}</pre>
            <pre class="ir-diff-pre is-add">{{ block.theirsText }}</pre>
          </div>
        </div>
      </div>

      <!-- 4. Locked Regions Protection (BL-103) -->
      <div
        v-else-if="activeSheet === 'locks'"
        class="ir-sheet-body"
      >
        <div
          v-if="lastViolations.length === 0"
          class="ir-empty"
        >
          {{ t('inlineReview.locksClean') }}
        </div>
        <div
          v-else
          class="ir-list"
        >
          <div class="ir-action-bar">
            <span>{{ t('inlineReview.locksWarning') }}</span>
            <button
              v-if="!isReadOnly && !isEncrypted"
              type="button"
              class="ir-mini-btn is-danger"
              data-testid="inline-review-restore-locks-btn"
              @click="handleRestoreLocks"
            >
              {{ t('inlineReview.restoreLocks') }}
            </button>
          </div>
          <div
            v-for="viol in lastViolations"
            :key="viol.regionId"
            class="ir-block-card is-danger"
          >
            <div class="ir-card-head">
              <span class="ir-card-title">{{ viol.label || viol.regionId }}</span>
              <span class="ir-line-tag tabular-nums">L{{ viol.startLine }}</span>
            </div>
            <pre class="ir-diff-pre is-del">{{ viol.expectedContent }}</pre>
          </div>
        </div>
      </div>

      <!-- 5. Section Time-Travel Slider (BL-084) -->
      <div
        v-else-if="activeSheet === 'time-travel'"
        class="ir-sheet-body"
      >
        <div
          v-if="timelineDiffs.length === 0"
          class="ir-empty"
        >
          {{ t('inlineReview.timeTravelEmpty') }}
        </div>
        <div
          v-else
          class="ir-list"
        >
          <div class="ir-card-head">
            <span class="ir-card-title">
              {{ t('inlineReview.timeTravelStep', { current: sliderIndex + 1, total: timelineDiffs.length }) }}
            </span>
            <button
              v-if="!isReadOnly && !isEncrypted && activeTimelineDiff"
              type="button"
              class="ir-mini-btn is-accent"
              data-testid="inline-review-restore-section-btn"
              @click="handleRestoreSection"
            >
              {{ t('inlineReview.restoreSection') }}
            </button>
          </div>
          <input
            v-model.number="sliderIndex"
            type="range"
            min="0"
            :max="Math.max(0, timelineDiffs.length - 1)"
            :aria-label="t('inlineReview.restoreSection')"
            class="ir-slider"
          >
          <pre
            v-if="activeTimelineDiff"
            class="ir-diff-pre"
          >{{ activeTimelineDiff.sectionText }}</pre>
        </div>
      </div>

      <!-- 6. Review Bundle & SHA-256 Signoff Seal (BL-113 + BL-115) -->
      <div
        v-else-if="activeSheet === 'signoff'"
        class="ir-sheet-body"
      >
        <div
          v-if="isEncrypted"
          class="ir-readonly-banner"
          data-testid="inline-review-encrypted-guard"
        >
          {{ t('inlineReview.signoff.encryptedBlocked') }}
        </div>
        <div
          v-else
          class="ir-list"
        >
          <div class="ir-signoff-row">
            <input
              v-model="reviewerDraft"
              type="text"
              class="ir-input"
              :placeholder="t('inlineReview.signoff.reviewerPlaceholder')"
              :aria-label="t('inlineReview.signoff.reviewerPlaceholder')"
              data-testid="inline-review-reviewer-input"
            >
            <input
              v-model="noteDraft"
              type="text"
              class="ir-input"
              :placeholder="t('inlineReview.signoff.notePlaceholder')"
              :aria-label="t('inlineReview.signoff.notePlaceholder')"
            >
            <button
              type="button"
              class="ir-mini-btn is-accent"
              :disabled="isReadOnly || !reviewerDraft.trim()"
              data-testid="inline-review-seal-submit-btn"
              @click="handleSealSignoff"
            >
              {{ t('inlineReview.signoff.sealBtn') }}
            </button>
          </div>

          <div
            v-if="signoffSeal"
            class="ir-block-card"
          >
            <div class="ir-card-head">
              <span class="ir-card-title">{{ signoffStatusLabel }} · {{ signoffSeal.reviewer }}</span>
              <span class="ir-line-tag tabular-nums">{{ signoffSeal.contentSha256.slice(0, 12) }}</span>
            </div>
            <div
              v-if="lastAuditReceipt"
              class="ir-btn-group"
            >
              <button
                type="button"
                class="ir-mini-btn"
                data-testid="inline-review-copy-receipt-btn"
                @click="copyReceipt"
              >
                {{ t('inlineReview.signoff.copyReceipt') }}
              </button>
              <button
                type="button"
                class="ir-mini-btn"
                data-testid="inline-review-export-bundle-btn"
                @click="handleExportBundle"
              >
                {{ t('inlineReview.bundle.exportBtn') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { InlineReviewBaselineSource } from '@shared/types/inlineReview'
import { useInlineReviewStore, type InlineReviewSheetKind } from '@/store/inlineReview'
import { useReviewAnnotationsStore } from '@/store/reviewAnnotations'
import { useEditorStore } from '@/store/editor'

const { t } = useI18n()
const inlineStore = useInlineReviewStore()
const reviewAnnotationsStore = useReviewAnnotationsStore()
const editorStore = useEditorStore()

const {
  activeSheet,
  semanticFilterEnabled,
  followEditEnabled,
  storageMode,
  baselineSource,
  baselineText,
  hunks,
  activeMerge,
  hasMergeConflicts,
  lastViolations,
  lastVerification,
  signoffSeal,
  lastAuditReceipt,
  sectionHistoryAnchor,
  sectionSnapshots
} = storeToRefs(inlineStore)
const { panelOpen: reviewPanelOpen, annotations } = storeToRefs(reviewAnnotationsStore)
const { currentFile } = storeToRefs(editorStore)

const selectedBaseline = ref<InlineReviewBaselineSource>(baselineSource.value)
const sliderIndex = ref(0)
const reviewerDraft = ref('')
const noteDraft = ref('')

watch(baselineSource, (next) => {
  selectedBaseline.value = next
})

const currentMarkdown = computed(() => currentFile.value?.markdown ?? '')
const currentDocId = computed(() => String(currentFile.value?.id ?? ''))
const currentPathname = computed(() => String(currentFile.value?.pathname ?? ''))
const isReadOnly = computed(() => Boolean(currentFile.value?.isReadOnly))
const isEncrypted = computed(() => Boolean(currentFile.value?.isEncrypted))
const mutationGuard = computed(() => ({
  isReadOnly: isReadOnly.value,
  isEncrypted: isEncrypted.value,
  isLockedEncrypted: Boolean(currentFile.value?.isLocked)
}))

const summary = computed(() => inlineStore.localSummary(baselineText.value, currentMarkdown.value))
const semanticDiff = computed(() => inlineStore.computeSemanticDiff(baselineText.value, currentMarkdown.value))
const verifyCandidateCount = computed(() => lastVerification.value?.resolvedCandidateIds.length ?? 0)

const signoffVerify = computed(() =>
  inlineStore.verifyCurrentSignoff(currentMarkdown.value, { isEncrypted: isEncrypted.value })
)

const signoffPillClass = computed(() => {
  if (!signoffVerify.value.ok) return 'ir-pill-danger'
  if (signoffVerify.value.status === 'signed-valid') return 'ir-pill-success'
  if (signoffVerify.value.status === 'drifted') return 'ir-pill-warning'
  return 'ir-pill-neutral'
})

const signoffStatusLabel = computed(() => {
  if (!signoffVerify.value.ok) return t('inlineReview.signoff.blocked')
  if (signoffVerify.value.status === 'signed-valid') return t('inlineReview.signoff.valid')
  if (signoffVerify.value.status === 'drifted') return t('inlineReview.signoff.drifted')
  return t('inlineReview.signoff.unsigned')
})

const timelineDiffs = computed(() => {
  if (!sectionHistoryAnchor.value || sectionSnapshots.value.length === 0) return []
  return inlineStore.sliceSectionHistory(
    sectionSnapshots.value,
    currentMarkdown.value,
    sectionHistoryAnchor.value,
    mutationGuard.value
  )
})

const activeTimelineDiff = computed(() => timelineDiffs.value[sliderIndex.value] ?? null)

const sheetTabs = computed<Array<{ key: InlineReviewSheetKind; label: string }>>(() => [
  { key: 'summary', label: t('inlineReview.tabs.summary') },
  { key: 'hunks', label: t('inlineReview.tabs.hunks') },
  { key: 'merge', label: t('inlineReview.tabs.merge') },
  { key: 'locks', label: t('inlineReview.tabs.locks') },
  { key: 'time-travel', label: t('inlineReview.tabs.timeTravel') },
  { key: 'signoff', label: t('inlineReview.tabs.signoff') }
])

const handleBaselineChange = (): void => {
  inlineStore.setBaseline(selectedBaseline.value, selectedBaseline.value, baselineText.value, currentMarkdown.value)
}

const jumpTo = (line: number): void => {
  inlineStore.jumpToLine(currentPathname.value, currentDocId.value, line)
}

const handleDecideHunk = (hunkId: string, decision: 'accept' | 'reject'): void => {
  inlineStore.decideAndApplyHunk(
    currentDocId.value,
    currentMarkdown.value,
    hunkId,
    decision,
    mutationGuard.value
  )
}

const handleResolveConflict = (
  blockId: string,
  choice: 'keep-mine' | 'accept-theirs' | 'keep-both'
): void => {
  inlineStore.resolveMergeConflictAndApply(
    currentDocId.value,
    blockId,
    choice,
    mutationGuard.value
  )
}

const handleRestoreLocks = (): void => {
  inlineStore.restoreViolatedLocksAndApply(
    currentDocId.value,
    currentMarkdown.value,
    mutationGuard.value
  )
}

const handleRestoreSection = (): void => {
  if (!sectionHistoryAnchor.value || !activeTimelineDiff.value) return
  const snapshot = sectionSnapshots.value.find((s) => s.id === activeTimelineDiff.value?.snapshotId)
  if (!snapshot) return
  inlineStore.restoreSectionVersionAndApply(
    currentDocId.value,
    currentMarkdown.value,
    snapshot.content,
    sectionHistoryAnchor.value,
    mutationGuard.value
  )
}

const handleBatchVerify = (): void => {
  if (isReadOnly.value) return
  const candidateIds = lastVerification.value?.resolvedCandidateIds ?? []
  for (const id of candidateIds) {
    const target = annotations.value.find((a) => a.id === id)
    if (target && target.status === 'open') {
      reviewAnnotationsStore.toggleResolved(id).catch(() => undefined)
    }
  }
}

const handleSealSignoff = (): void => {
  inlineStore.issueSignoffSealAndClear({
    markdown: currentMarkdown.value,
    reviewer: reviewerDraft.value,
    note: noteDraft.value,
    isEncrypted: isEncrypted.value,
    isReadOnly: isReadOnly.value
  })
}

const copyReceipt = (): void => {
  if (!lastAuditReceipt.value) return
  if (window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(lastAuditReceipt.value)
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(lastAuditReceipt.value).catch(() => undefined)
  }
}

const handleExportBundle = (): void => {
  inlineStore.exportReviewBundleJson({
    documentPath: currentPathname.value || 'untitled.md',
    documentMarkdown: currentMarkdown.value,
    annotations: annotations.value,
    reviewer: reviewerDraft.value || 'Reviewer',
    isEncrypted: isEncrypted.value
  })
}

const openReviewDrawer = (): void => {
  reviewAnnotationsStore.openPanel()
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    inlineStore.closeReviewBar()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
})
</script>

<style scoped>
.inline-review-wrap {
  position: relative;
  z-index: var(--z-floating);
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  color: var(--text-primary);
  font-size: 12px;
}

.ir-sticky-bar {
  min-height: 32px;
  padding: 4px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ir-left,
.ir-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ir-baseline-select {
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--color-accent-focus);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.ir-pill {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.ir-pill.is-active,
.ir-pill.is-on {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
  font-weight: 600;
}

.ir-pill-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  border-color: transparent;
  font-weight: 600;
}

.ir-pill-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  border-color: transparent;
  font-weight: 600;
}

.ir-pill-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
  border-color: transparent;
  font-weight: 600;
}

.ir-add-count {
  color: var(--color-success-text);
  font-weight: 600;
}

.ir-del-count {
  color: var(--color-danger-text);
  font-weight: 600;
}

.ir-icon-btn {
  appearance: none;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.ir-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ir-sheet {
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  max-height: 240px;
  display: flex;
  flex-direction: column;
}

.ir-sheet-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}

.ir-tab-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.ir-tab-btn.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-weight: 600;
}

.ir-ro-badge {
  margin-left: auto;
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.ir-sheet-body {
  padding: 10px 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ir-stat-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--text-secondary);
}

.ir-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ir-row-card,
.ir-block-card {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
}

.ir-row-card {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
}

.ir-row-card:hover {
  background: var(--surface-hover);
}

.ir-block-card.is-warn {
  border-color: var(--color-warning);
}

.ir-block-card.is-danger {
  border-color: var(--color-danger);
}

.ir-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ir-card-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.ir-line-tag {
  font-size: 11px;
  color: var(--text-tertiary);
}

.ir-btn-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ir-mini-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.ir-mini-btn.is-accent {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
}

.ir-mini-btn.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.ir-mini-btn.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.ir-mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ir-diff-pre {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  font-family: var(--font-family-mono, monospace);
  font-size: 11px;
  white-space: pre-wrap;
  background: var(--surface-editor);
}

.ir-diff-pre.is-del {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.ir-diff-pre.is-add {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.ir-signoff-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.ir-input {
  height: 24px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
}

.ir-readonly-banner,
.ir-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
}

.ir-empty,
.ir-muted {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.ir-slider {
  width: 100%;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

button:focus-visible,
select:focus-visible,
input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
