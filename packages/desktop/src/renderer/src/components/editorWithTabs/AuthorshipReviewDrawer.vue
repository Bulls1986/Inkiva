<template>
  <aside
    class="authorship-review-drawer"
    data-testid="authorship-review-drawer"
    role="complementary"
    :aria-label="t('authorship.drawerTitle')"
  >
    <header class="drawer-header">
      <div class="drawer-title-group">
        <span class="drawer-title">{{ t('authorship.drawerTitle') }}</span>
        <span class="drawer-subtitle">{{ t('authorship.zeroPollutionNote') }}</span>
      </div>
      <button
        type="button"
        class="drawer-close-btn"
        :aria-label="t('authorship.closeDrawer')"
        :title="t('authorship.closeDrawer')"
        @click="authorshipStore.setReviewDrawerOpen(false)"
      >
        <span aria-hidden="true">×</span>
      </button>
    </header>

    <section class="summary-card">
      <div class="summary-head">
        <span class="summary-total tabular-nums">
          {{ t('authorship.charsTotal', { count: activeSummary.totalChars }) }}
        </span>
        <span class="summary-segments tabular-nums">
          {{ t('authorship.segmentsCount', { count: activeSummary.segmentCount }) }}
        </span>
      </div>

      <div class="summary-bar" aria-hidden="true">
        <span
          class="bar-seg is-human"
          :style="{ width: `${activeSummary.humanPct}%` }"
        />
        <span
          class="bar-seg is-ai"
          :style="{ width: `${activeSummary.aiPct}%` }"
        />
        <span
          class="bar-seg is-paste"
          :style="{ width: `${activeSummary.pastePct}%` }"
        />
      </div>

      <div class="summary-legend">
        <span class="legend-item">
          <i class="legend-dot is-human" />
          {{ t('authorship.source.human') }}
          <strong class="tabular-nums">{{ activeSummary.humanPct }}%</strong>
        </span>
        <span class="legend-item">
          <i class="legend-dot is-ai" />
          {{ t('authorship.source.ai') }}
          <strong class="tabular-nums">{{ activeSummary.aiPct }}%</strong>
        </span>
        <span class="legend-item">
          <i class="legend-dot is-paste" />
          {{ t('authorship.source.paste') }}
          <strong class="tabular-nums">{{ activeSummary.pastePct }}%</strong>
        </span>
      </div>
    </section>

    <nav class="filter-bar" :aria-label="t('authorship.filterLabel')">
      <button
        v-for="option in filterOptions"
        :key="option.value"
        type="button"
        class="filter-pill"
        :class="{ 'is-active': sourceFilter === option.value }"
        :aria-pressed="sourceFilter === option.value"
        @click="authorshipStore.setSourceFilter(option.value)"
      >
        {{ option.label }}
      </button>
    </nav>

    <div class="segment-list">
      <button
        v-for="segment in filteredSegments"
        :key="segment.id"
        type="button"
        class="segment-row"
        @click="jumpToSegment(segment)"
      >
        <span class="segment-dot" :class="`is-${segment.source}`" />
        <div class="segment-body">
          <div class="segment-row-top">
            <span class="segment-source">{{ sourceLabel(segment.source) }}</span>
            <span class="segment-range tabular-nums">{{ formatLineRange(segment) }}</span>
          </div>
          <div class="segment-row-meta tabular-nums">
            <span>{{ t('authorship.charsCount', { count: segment.charCount }) }}</span>
            <span v-if="segment.note">· {{ segment.note }}</span>
          </div>
        </div>
      </button>

      <div v-if="filteredSegments.length === 0" class="segment-empty">
        {{ t('authorship.emptySegments') }}
      </div>
    </div>

    <div class="drawer-options">
      <label class="companion-toggle">
        <input
          type="checkbox"
          :checked="companionEnabled"
          @change="handleCompanionChange"
        />
        <span>{{ t('authorship.companionToggle') }}</span>
      </label>
    </div>

    <footer class="drawer-footer">
      <button
        type="button"
        class="action-btn is-primary"
        :disabled="activeSegments.length === 0"
        @click="handleApproveAll"
      >
        {{ t('authorship.approveAllHuman') }}
      </button>

      <div class="action-row">
        <button
          type="button"
          class="action-btn"
          @click="handleExport('markdown')"
        >
          {{ t('authorship.exportReport') }} (MD)
        </button>
        <button
          type="button"
          class="action-btn"
          @click="handleExport('json')"
        >
          JSON
        </button>
        <button
          type="button"
          class="action-btn is-danger"
          :disabled="activeSegments.length === 0"
          @click="handleReset"
        >
          {{ t('authorship.reset') }}
        </button>
      </div>

      <p v-if="feedbackText" class="feedback-note">{{ feedbackText }}</p>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { AuthorshipReportFormat, AuthorshipSegment, AuthorshipSource } from '@shared/types/authorship'
import { useAuthorshipStore, type AuthorshipFilter } from '@/store/authorship'
import bus from '@/bus'

const { t } = useI18n()
const authorshipStore = useAuthorshipStore()
const {
  activeSegments,
  filteredSegments,
  activeSummary,
  sourceFilter,
  companionEnabled,
  activeDocumentId,
  activeFilePath
} = storeToRefs(authorshipStore)

const feedbackText = ref('')

const filterOptions = computed<Array<{ value: AuthorshipFilter; label: string }>>(() => [
  { value: 'all', label: t('authorship.filter.all') },
  { value: 'human', label: t('authorship.source.human') },
  { value: 'ai', label: t('authorship.source.ai') },
  { value: 'paste', label: t('authorship.source.paste') }
])

const sourceLabel = (source: AuthorshipSource): string => {
  if (source === 'ai') return t('authorship.source.ai')
  if (source === 'paste') return t('authorship.source.paste')
  return t('authorship.source.human')
}

const formatLineRange = (segment: AuthorshipSegment): string =>
  segment.startLine === segment.endLine
    ? `L${segment.startLine}`
    : `L${segment.startLine}–L${segment.endLine}`

const jumpToSegment = (segment: AuthorshipSegment): void => {
  if (!activeFilePath.value && !activeDocumentId.value) return
  bus.emit('navigate-document-line', {
    pathname: activeFilePath.value ?? '',
    documentId: activeDocumentId.value ?? '',
    line: Math.max(1, segment.startLine)
  })
}

const handleCompanionChange = (event: Event): void => {
  const checked = (event.target as HTMLInputElement).checked
  authorshipStore.setCompanionEnabled(checked)
}

const handleApproveAll = (): void => {
  authorshipStore.approveAllAsHuman()
  feedbackText.value = t('authorship.approvedMessage')
}

const handleReset = (): void => {
  authorshipStore.resetDocument().then(() => {
    feedbackText.value = t('authorship.resetMessage')
  }).catch(() => undefined)
}

const handleExport = (format: AuthorshipReportFormat): void => {
  authorshipStore.exportProvenanceReport(undefined, undefined, format, true).then((res) => {
    if (res?.ok && !res.canceled) {
      feedbackText.value = t('authorship.exportedMessage')
    }
  }).catch(() => undefined)
}
</script>

<style scoped>
.authorship-review-drawer {
  position: absolute;
  top: 10px;
  right: 12px;
  bottom: 12px;
  z-index: var(--z-floating);
  width: min(304px, calc(100% - 24px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
  font-size: 12px;
}

.drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.drawer-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.drawer-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.drawer-subtitle {
  font-size: 11px;
  color: var(--text-tertiary);
}

.drawer-close-btn {
  appearance: none;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.drawer-close-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
}

.summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-secondary);
}

.summary-bar {
  display: flex;
  width: 100%;
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--border-subtle);
}

.bar-seg {
  height: 100%;
}

.bar-seg.is-human,
.legend-dot.is-human,
.segment-dot.is-human {
  background: var(--authorship-human);
}

.bar-seg.is-ai,
.legend-dot.is-ai,
.segment-dot.is-ai {
  background: var(--authorship-ai);
}

.bar-seg.is-paste,
.legend-dot.is-paste,
.segment-dot.is-paste {
  background: var(--authorship-agent);
}

.summary-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 10px;
  font-size: 11px;
  color: var(--text-secondary);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.legend-dot,
.segment-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.filter-bar {
  display: flex;
  gap: 4px;
}

.filter-pill {
  appearance: none;
  flex: 1;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.filter-pill:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.filter-pill.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
  font-weight: 600;
}

.segment-list {
  flex: 1;
  min-height: 80px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.segment-row {
  appearance: none;
  width: 100%;
  text-align: left;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.segment-row:hover {
  background: var(--surface-hover);
  border-color: var(--border-subtle);
}

.segment-dot {
  margin-top: 4px;
}

.segment-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.segment-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.segment-source {
  font-weight: 600;
  font-size: 12px;
}

.segment-range {
  font-size: 11px;
  color: var(--text-secondary);
}

.segment-row-meta {
  font-size: 11px;
  color: var(--text-tertiary);
}

.segment-empty {
  padding: 20px 8px;
  text-align: center;
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.drawer-options {
  padding-top: 4px;
  border-top: 1px solid var(--border-subtle);
}

.companion-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
  cursor: pointer;
}

.drawer-footer {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.action-row {
  display: flex;
  gap: 6px;
}

.action-btn {
  appearance: none;
  flex: 1;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.action-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.action-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.action-btn.is-primary {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
}

.action-btn.is-danger {
  color: var(--color-danger-text);
}

.feedback-note {
  margin: 0;
  font-size: 11px;
  color: var(--color-success-text);
}
</style>
