<template>
  <div
    class="universal-filter-wrap"
    data-testid="universal-filter-wrap"
    @keydown.esc.stop="syntaxOpen = false"
  >
    <div
      class="universal-filter-bar"
      data-testid="universal-filter-bar"
    >
      <span
        class="universal-filter-icon"
        aria-hidden="true"
      >⌕</span>
      <input
        ref="inputRef"
        :value="filterQuery"
        type="text"
        class="universal-filter-input"
        data-testid="universal-filter-input"
        :placeholder="t('viewMorph.filterPlaceholder')"
        :aria-label="t('viewMorph.filterAriaLabel')"
        @focus="syntaxOpen = true"
        @input="handleInput"
      >
      <button
        v-if="filterQuery"
        type="button"
        class="universal-filter-mini-btn"
        data-testid="universal-filter-clear-btn"
        :title="t('viewMorph.clearFilter')"
        :aria-label="t('viewMorph.clearFilter')"
        @click="clearFilter"
      >
        ×
      </button>
      <button
        type="button"
        class="universal-filter-mini-btn"
        :class="{ starred: currentQueryIsStarred }"
        data-testid="pin-filter-btn"
        :disabled="!filterQuery.trim()"
        :title="t('viewMorph.pinFilterTitle')"
        :aria-label="t('viewMorph.pinFilterTitle')"
        :aria-pressed="currentQueryIsStarred"
        @click="handleTogglePin"
      >
        {{ currentQueryIsStarred ? '★' : '☆' }}
      </button>
    </div>

    <div
      v-if="syntaxOpen"
      class="syntax-popover"
      data-testid="filter-syntax-popover"
      role="listbox"
      :aria-label="t('viewMorph.syntaxHintsLabel')"
    >
      <button
        v-for="hint in SYNTAX_HINTS"
        :key="hint.token"
        type="button"
        class="syntax-item"
        role="option"
        @mousedown.prevent="appendSyntaxToken(hint.token)"
      >
        <span class="syntax-code">{{ hint.token }}</span>
        <span class="syntax-desc">{{ t(hint.labelKey) }}</span>
      </button>
    </div>

    <div class="view-morph-row">
      <div
        class="morph-group"
        role="group"
        :aria-label="t('viewMorph.morphGroupLabel')"
      >
        <button
          v-for="item in MORPH_MODES"
          :key="item.mode"
          type="button"
          class="morph-btn"
          :class="{ active: isModeActive(item.mode) }"
          :data-testid="`morph-btn-${item.mode}`"
          :title="t(item.titleKey)"
          :aria-label="t(item.titleKey)"
          :aria-pressed="isModeActive(item.mode)"
          @click="viewMorphStore.setViewMode(item.mode)"
        >
          {{ item.glyph }}
        </button>
      </div>
      <div class="morph-row-actions">
        <button
          type="button"
          class="morph-action-btn"
          data-testid="morph-bundle-btn"
          :title="t('viewMorph.portableBundleShortTitle')"
          :aria-label="t('viewMorph.portableBundleShortTitle')"
          @click="viewMorphStore.portableBundleOpen = true"
        >
          {{ t('viewMorph.bundleShort') }}
        </button>
        <button
          type="button"
          class="morph-action-btn"
          data-testid="morph-switcher-btn"
          :title="t('viewMorph.workspaceSwitcherTooltip')"
          :aria-label="t('viewMorph.workspaceSwitcherTooltip')"
          @click="viewMorphStore.openWorkspaceSwitcher()"
        >
          ⇄
        </button>
      </div>
    </div>

    <div
      v-if="starredViews.length > 0"
      class="pinned-views-section"
      data-testid="pinned-smart-views"
    >
      <div class="pinned-views-label">
        <span>{{ t('viewMorph.pinnedSmartViews') }}</span>
        <span class="pinned-count-pill">{{ starredViews.length }}</span>
      </div>
      <div class="pinned-views-list">
        <div
          v-for="view in starredViews"
          :key="view.id"
          class="pinned-view-row"
          :class="{ active: activeStarredViewId === view.id }"
          role="button"
          tabindex="0"
          :title="view.query"
          @click="viewMorphStore.applyStarredView(view)"
          @keydown.enter.prevent="viewMorphStore.applyStarredView(view)"
        >
          <span
            class="pinned-star-glyph"
            aria-hidden="true"
          >★</span>
          <span class="pinned-view-name">{{ view.name }}</span>
          <button
            type="button"
            class="pinned-unstar-btn"
            :title="t('viewMorph.unpinView')"
            :aria-label="t('viewMorph.unpinView')"
            @click.stop="viewMorphStore.removeStarredView(view.id)"
          >
            ×
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { WorkspaceViewMode } from '@shared/types/workspaceExt'
import { useViewMorphStore } from '@/store/viewMorph'
import bus from '@/bus'

const SYNTAX_HINTS = [
  { token: '#release ', labelKey: 'viewMorph.syntax.tag' },
  { token: 'status:review ', labelKey: 'viewMorph.syntax.status' },
  { token: '@todo ', labelKey: 'viewMorph.syntax.todo' },
  { token: '@code ', labelKey: 'viewMorph.syntax.code' },
  { token: '@images ', labelKey: 'viewMorph.syntax.images' },
  { token: 'modified:7d ', labelKey: 'viewMorph.syntax.modified' },
  { token: 'heading:', labelKey: 'viewMorph.syntax.heading' }
] as const

const MORPH_MODES: Array<{ mode: WorkspaceViewMode; glyph: string; titleKey: string }> = [
  { mode: 'tree', glyph: '▤', titleKey: 'viewMorph.modes.tree' },
  { mode: 'table', glyph: '⊞', titleKey: 'viewMorph.modes.table' },
  { mode: 'kanban', glyph: '▥', titleKey: 'viewMorph.modes.kanban' },
  { mode: 'timeline', glyph: '◷', titleKey: 'viewMorph.modes.timeline' },
  { mode: 'canvas', glyph: '◇', titleKey: 'viewMorph.modes.canvas' }
]

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const {
  filterQuery,
  viewMode,
  starredViews,
  activeStarredViewId,
  currentQueryIsStarred
} = storeToRefs(viewMorphStore)

const inputRef = ref<HTMLInputElement | null>(null)
const syntaxOpen = ref(false)

const isModeActive = (mode: WorkspaceViewMode): boolean => {
  if (mode === 'timeline' && viewMode.value === 'gantt') return true
  return viewMode.value === mode
}

const handleInput = (event: Event): void => {
  const val = (event.target as HTMLInputElement).value
  viewMorphStore.setFilterQuery(val)
}

const clearFilter = (): void => {
  viewMorphStore.setFilterQuery('')
  inputRef.value?.focus()
}

const appendSyntaxToken = (token: string): void => {
  const current = filterQuery.value.trimEnd()
  const next = current ? `${current} ${token}` : token
  viewMorphStore.setFilterQuery(next)
  inputRef.value?.focus()
}

const handleTogglePin = (): void => {
  viewMorphStore.togglePinCurrentFilter().catch(() => undefined)
}

const handleOutsideClick = (event: MouseEvent): void => {
  const target = event.target as HTMLElement | null
  if (!target?.closest('[data-testid="universal-filter-wrap"]')) {
    syntaxOpen.value = false
  }
}

const handleFocusFilter = (): void => {
  inputRef.value?.focus()
  syntaxOpen.value = true
}

onMounted(() => {
  document.addEventListener('click', handleOutsideClick)
  bus.on('viewMorph:focus-filter', handleFocusFilter)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleOutsideClick)
  bus.off('viewMorph:focus-filter', handleFocusFilter)
})
</script>

<style scoped>
.universal-filter-wrap {
  position: relative;
  padding: 8px 8px 6px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.universal-filter-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  transition: border-color var(--motion-fast), box-shadow var(--motion-fast);
}

.universal-filter-bar:focus-within {
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}

.universal-filter-icon {
  color: var(--icon-secondary);
  font-size: 12px;
  flex-shrink: 0;
}

.universal-filter-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-ui-sm);
  font-family: inherit;
}

.universal-filter-input::placeholder {
  color: var(--text-tertiary);
}

.universal-filter-mini-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  flex-shrink: 0;
}

.universal-filter-mini-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.universal-filter-mini-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.universal-filter-mini-btn.starred {
  color: var(--favorite-star, var(--color-warning));
}

.universal-filter-mini-btn:focus-visible,
.morph-btn:focus-visible,
.morph-action-btn:focus-visible,
.pinned-view-row:focus-visible,
.pinned-unstar-btn:focus-visible,
.syntax-item:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.syntax-popover {
  position: absolute;
  top: 44px;
  left: 8px;
  right: 8px;
  z-index: var(--z-floating, 100);
  padding: 4px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.syntax-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font-size: 11px;
  text-align: left;
}

.syntax-item:hover {
  background: var(--surface-hover);
}

.syntax-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--color-accent-text);
  font-weight: var(--font-weight-medium);
}

.syntax-desc {
  color: var(--text-tertiary);
}

.view-morph-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-top: 6px;
}

.morph-group {
  display: flex;
  align-items: center;
  gap: 2px;
}

.morph-btn {
  width: 26px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.morph-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.morph-btn.active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.morph-row-actions {
  display: flex;
  align-items: center;
  gap: 3px;
}

.morph-action-btn {
  height: 24px;
  padding: 0 7px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 11px;
  font-family: inherit;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.morph-action-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pinned-views-section {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}

.pinned-views-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-tertiary);
  padding: 0 4px 4px;
}

.pinned-count-pill {
  padding: 0 5px;
  height: 15px;
  line-height: 15px;
  border-radius: 999px;
  background: var(--surface-hover);
  font-variant-numeric: tabular-nums;
}

.pinned-views-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 96px;
  overflow: auto;
}

.pinned-view-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 6px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  color: var(--text-secondary);
}

.pinned-view-row:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pinned-view-row.active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.pinned-star-glyph {
  color: var(--favorite-star, var(--color-warning));
  flex-shrink: 0;
}

.pinned-view-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinned-unstar-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}

.pinned-unstar-btn:hover {
  background: var(--surface-elevated);
  color: var(--text-primary);
}
</style>
