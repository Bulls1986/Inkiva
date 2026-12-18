<template>
  <div
    class="view-morph-sticky-bar"
    data-testid="view-morph-sticky-bar"
    role="toolbar"
    :aria-label="t('viewMorph.stickyToolbarLabel')"
  >
    <div
      v-if="scanning && totalFiles > 500"
      class="view-morph-scan-progress"
      data-testid="view-morph-scan-progress"
      role="progressbar"
      :aria-label="t('viewMorph.scanningLargeWorkspace')"
    />
    <div class="sticky-left">
      <span
        class="sticky-mode-pill"
        data-testid="sticky-view-title"
      >
        {{ modeLabel }} · {{ t('viewMorph.matchedCount', { count: filteredEntries.length }) }}
      </span>
      <span
        v-if="skippedEncryptedCount > 0"
        class="sticky-sub-badge"
        :title="t('viewMorph.encryptedSkippedHint', { count: skippedEncryptedCount })"
      >
        {{ t('viewMorph.encryptedSkippedBadge', { count: skippedEncryptedCount }) }}
      </span>
      <span
        v-else
        class="sticky-sub-hint"
      >
        {{ t('viewMorph.sharedFilterZeroVault') }}
      </span>
    </div>

    <div class="sticky-right">
      <div
        v-if="viewMode === 'gantt'"
        class="sticky-inline-switch"
      >
        <button
          type="button"
          class="sticky-btn"
          data-testid="sticky-today-note-btn"
          :disabled="isCurrentFileReadOnly"
          :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : t('viewMorph.createTodayNote')"
          @click="handleCreateTodayNote"
        >
          + {{ t('viewMorph.todayNote') }}
        </button>
      </div>
      <button
        type="button"
        class="sticky-btn"
        data-testid="sticky-gantt-toggle-btn"
        :class="{ active: viewMode === 'gantt' }"
        @click="viewMorphStore.setViewMode(viewMode === 'gantt' ? 'table' : 'gantt')"
      >
        {{ t('viewMorph.modes.gantt') }}
      </button>
      <button
        type="button"
        class="sticky-btn"
        data-testid="sticky-refactor-btn"
        :disabled="isCurrentFileReadOnly"
        :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : t('viewMorph.batchRefactorTitle')"
        @click="viewMorphStore.batchRefactorOpen = true"
      >
        {{ t('viewMorph.refactorShort') }}
      </button>
      <button
        type="button"
        class="sticky-btn"
        data-testid="sticky-bundle-btn"
        @click="viewMorphStore.portableBundleOpen = true"
      >
        {{ t('viewMorph.bundleShort') }}
      </button>
      <button
        type="button"
        class="sticky-btn sticky-btn-primary"
        data-testid="sticky-return-edit-btn"
        @click="viewMorphStore.returnToEditor()"
      >
        ← {{ t('viewMorph.returnToEditor') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const {
  viewMode,
  filteredEntries,
  scanning,
  totalFiles,
  skippedEncryptedCount,
  isCurrentFileReadOnly
} = storeToRefs(viewMorphStore)

const modeLabel = computed(() => {
  switch (viewMode.value) {
    case 'table':
      return t('viewMorph.modes.table')
    case 'kanban':
      return t('viewMorph.modes.kanban')
    case 'gantt':
      return t('viewMorph.modes.gantt')
    case 'canvas':
      return t('viewMorph.modes.canvas')
    default:
      return t('viewMorph.modes.tree')
  }
})

const handleCreateTodayNote = async (): Promise<void> => {
  const res = await viewMorphStore.createTodayNoteAndOpen()
  if (res.ok) {
    viewMorphStore.returnToEditor()
  } else {
    notice.notify({
      title: t('viewMorph.todayNote'),
      type: 'warning',
      message: res.message || t('viewMorph.readOnlyTooltip')
    })
  }
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (
    event.key === 'Escape' &&
    !viewMorphStore.batchRefactorOpen &&
    !viewMorphStore.portableBundleOpen &&
    !viewMorphStore.workspaceSwitcherOpen
  ) {
    viewMorphStore.returnToEditor()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<style scoped>
.view-morph-sticky-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 32px;
  min-height: 32px;
  padding: 0 12px;
  box-sizing: border-box;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
  z-index: var(--z-chrome, 10);
}

.view-morph-scan-progress {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, var(--color-accent), var(--color-accent-hover));
  opacity: 0.9;
}

.sticky-left,
.sticky-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sticky-mode-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: var(--font-weight-medium);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.sticky-sub-badge {
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
  white-space: nowrap;
}

.sticky-sub-hint {
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sticky-inline-switch {
  display: flex;
  align-items: center;
  gap: 4px;
}

.sticky-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.sticky-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.sticky-btn.active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.sticky-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.sticky-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--capsule-text);
}

.sticky-btn-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
  color: var(--capsule-text);
}

.sticky-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

@media (max-width: 720px) {
  .sticky-sub-hint {
    display: none;
  }
}
</style>
