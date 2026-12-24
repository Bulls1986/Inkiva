<template>
  <Teleport to="body">
    <div
      class="vm-switcher-backdrop"
      data-testid="workspace-switcher-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="t('viewMorph.workspaceSwitcherTitle')"
      @click.self="close"
      @keydown.esc.stop="($event) => { if (!$event.isComposing && $event.keyCode !== 229) close() }"
    >
      <div class="vm-switcher-card">
        <div class="vm-switcher-head">
          <input
            ref="searchInputRef"
            v-model="query"
            type="text"
            class="vm-switcher-input"
            data-testid="workspace-switcher-input"
            :placeholder="t('viewMorph.workspaceSwitcherPlaceholder')"
            :aria-label="t('viewMorph.workspaceSwitcherPlaceholder')"
            @keydown.down.prevent="moveActive(1)"
            @keydown.up.prevent="moveActive(-1)"
            @keydown.enter.exact="($event) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); openSelected(false) } }"
            @keydown.meta.enter="($event) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); openSelected(true) } }"
            @keydown.ctrl.enter="($event) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); openSelected(true) } }"
          >
          <button
            type="button"
            class="vm-switcher-browse-btn"
            data-testid="workspace-switcher-browse-btn"
            @click="browseFolder"
          >
            {{ t('viewMorph.browseFolder') }}
          </button>
        </div>

        <div
          v-if="pinnedBookmarks.length > 0"
          class="vm-switcher-bookmarks"
        >
          <button
            v-for="bm in pinnedBookmarks"
            :key="bm.realPath"
            type="button"
            class="vm-bookmark-chip"
            @click="viewMorphStore.switchToWorkspace(bm.realPath, false)"
          >
            ★ {{ bm.title }}
          </button>
        </div>

        <div class="vm-switcher-list">
          <div
            v-if="filteredWorkspaces.length === 0"
            class="vm-switcher-empty"
          >
            {{ t('viewMorph.noRecentWorkspaces') }}
          </div>

          <div
            v-for="(ws, idx) in filteredWorkspaces"
            :key="ws.realPath"
            class="vm-switcher-row"
            :class="{ active: idx === activeIndex }"
            role="button"
            tabindex="0"
            :data-testid="`workspace-switcher-row-${idx}`"
            @click="viewMorphStore.switchToWorkspace(ws.realPath, false)"
            @keydown.enter="($event) => { if (!isImeComposing($event)) { $event.preventDefault(); viewMorphStore.switchToWorkspace(ws.realPath, false) } }"
          >
            <div class="vm-switcher-row-main">
              <div class="vm-switcher-row-title">
                <strong>{{ ws.title }}</strong>
                <span class="vm-switcher-mode-pill">{{ ws.viewMode }}</span>
                <span
                  v-if="ws.filterQuery"
                  class="vm-switcher-query-pill"
                >
                  {{ ws.filterQuery }}
                </span>
              </div>
              <div class="vm-switcher-row-path">
                {{ ws.realPath }}
              </div>
            </div>
            <div class="vm-switcher-row-actions">
              <button
                type="button"
                class="vm-switcher-mini-btn"
                :class="{ pinned: ws.pinned }"
                :title="t('viewMorph.toggleWorkspaceBookmark')"
                :aria-label="t('viewMorph.toggleWorkspaceBookmark')"
                @click.stop="viewMorphStore.toggleWorkspaceBookmark(ws)"
              >
                {{ ws.pinned ? '★' : '☆' }}
              </button>
              <button
                type="button"
                class="vm-switcher-mini-btn"
                :title="t('viewMorph.openInNewWindow')"
                :aria-label="t('viewMorph.openInNewWindow')"
                @click.stop="viewMorphStore.switchToWorkspace(ws.realPath, true)"
              >
                ↗
              </button>
            </div>
          </div>
        </div>

        <footer class="vm-switcher-foot">
          <span>{{ t('viewMorph.workspaceSwitcherHints') }}</span>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'
import { isImeComposing } from '@/components/common/inputGuards'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { recentWorkspaces } = storeToRefs(viewMorphStore)

const query = ref('')
const activeIndex = ref(0)
const searchInputRef = ref<HTMLInputElement | null>(null)

const pinnedBookmarks = computed(() => recentWorkspaces.value.filter((w) => w.pinned))

const filteredWorkspaces = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return recentWorkspaces.value
  return recentWorkspaces.value.filter((w) => {
    const haystack = [w.title, w.realPath, w.filterQuery, ...w.openTabs].join('\n').toLowerCase()
    return haystack.includes(q)
  })
})

const close = (): void => {
  viewMorphStore.workspaceSwitcherOpen = false
}

const moveActive = (delta: number): void => {
  const len = filteredWorkspaces.value.length
  if (len === 0) return
  activeIndex.value = (activeIndex.value + delta + len) % len
}

const openSelected = (newWindow: boolean): void => {
  const target = filteredWorkspaces.value[activeIndex.value] ?? filteredWorkspaces.value[0]
  if (!target) return
  viewMorphStore.switchToWorkspace(target.realPath, newWindow)
}

const browseFolder = (): void => {
  close()
  window.electron?.commands?.openFolderDialog?.()
}

onMounted(() => {
  nextTick(() => {
    searchInputRef.value?.focus()
  })
})
</script>

<style scoped>
.vm-switcher-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 200);
  background: rgb(15 23 42 / 36%);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 72px;
}

.vm-switcher-card {
  width: min(600px, 94vw);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
}

.vm-switcher-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.vm-switcher-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  font-family: inherit;
}

.vm-switcher-browse-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}

.vm-switcher-browse-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.vm-switcher-bookmarks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.vm-bookmark-chip {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--color-accent-soft);
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}

.vm-switcher-list {
  max-height: 320px;
  overflow: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.vm-switcher-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--text-tertiary);
}

.vm-switcher-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.vm-switcher-row:hover,
.vm-switcher-row.active {
  background: var(--surface-selected);
}

.vm-switcher-row-main {
  flex: 1;
  min-width: 0;
}

.vm-switcher-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.vm-switcher-mode-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-secondary);
  font-size: 10px;
}

.vm-switcher-query-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 10px;
}

.vm-switcher-row-path {
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vm-switcher-row-actions {
  display: flex;
  gap: 4px;
}

.vm-switcher-mini-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
}

.vm-switcher-mini-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.vm-switcher-mini-btn.pinned {
  color: var(--favorite-star, var(--color-warning));
}

.vm-switcher-foot {
  padding: 8px 12px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  font-size: 11px;
  color: var(--text-tertiary);
}

.vm-switcher-browse-btn:focus-visible,
.vm-bookmark-chip:focus-visible,
.vm-switcher-mini-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
