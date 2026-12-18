<template>
  <div
    class="timeline-date-list"
    data-testid="sidebar-timeline-list"
  >
    <div class="timeline-header-actions">
      <button
        type="button"
        class="timeline-action-btn timeline-today-btn"
        data-testid="timeline-today-note-btn"
        :disabled="isCurrentFileReadOnly"
        :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : t('viewMorph.createTodayNote')"
        @click="handleCreateTodayNote"
      >
        + {{ t('viewMorph.todayNote') }}
      </button>
      <button
        type="button"
        class="timeline-action-btn"
        data-testid="timeline-open-gantt-btn"
        :title="t('viewMorph.modes.gantt')"
        @click="viewMorphStore.setViewMode('gantt')"
      >
        {{ t('viewMorph.openGanttShort') }} ↗
      </button>
    </div>

    <div
      v-if="timelineGroups.length === 0"
      class="timeline-empty"
    >
      {{ t('viewMorph.noMatchingDocs') }}
    </div>

    <div
      v-for="group in timelineGroups"
      :key="group.dateIso"
      class="timeline-group"
    >
      <div class="timeline-group-label">
        <span>{{ group.dateIso }}</span>
        <span class="timeline-group-count">{{ group.entries.length }}</span>
      </div>
      <button
        v-for="entry in group.entries"
        :key="entry.relativePath"
        type="button"
        class="timeline-entry-row"
        :class="{ active: activeRelativePath === entry.relativePath }"
        :title="entry.relativePath"
        @click="viewMorphStore.openDocumentByRelativePath(entry.relativePath)"
      >
        <span class="timeline-time">{{ formatTime(entry.mtimeMs) }}</span>
        <span class="timeline-entry-title">{{ entry.title }}</span>
        <span
          v-if="entry.frontmatter.status"
          class="timeline-status-chip"
        >
          {{ entry.frontmatter.status }}
        </span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { timelineGroups, activeRelativePath, isCurrentFileReadOnly } = storeToRefs(viewMorphStore)

const formatTime = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return '--:--'
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

const handleCreateTodayNote = async (): Promise<void> => {
  const res = await viewMorphStore.createTodayNoteAndOpen()
  if (!res.ok) {
    notice.notify({
      title: t('viewMorph.todayNote'),
      type: 'warning',
      message: res.message || t('viewMorph.readOnlyTooltip')
    })
  }
}
</script>

<style scoped>
.timeline-date-list {
  display: flex;
  flex-direction: column;
  padding: 6px 8px 12px;
  gap: 6px;
}

.timeline-header-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-subtle);
}

.timeline-action-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}

.timeline-action-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.timeline-action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.timeline-today-btn {
  color: var(--color-accent-text);
  border-color: var(--color-accent-soft);
  background: var(--color-accent-soft);
}

.timeline-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--text-tertiary);
}

.timeline-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.timeline-group-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px 2px;
  font-size: 11px;
  font-weight: var(--font-weight-medium);
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}

.timeline-group-count {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--surface-hover);
}

.timeline-entry-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.timeline-entry-row:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.timeline-entry-row.active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.timeline-entry-row:focus-visible,
.timeline-action-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.timeline-time {
  font-size: 11px;
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.timeline-entry-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.timeline-status-chip {
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-tertiary);
  font-size: 10px;
  flex-shrink: 0;
}
</style>
