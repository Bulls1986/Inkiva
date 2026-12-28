<template>
  <div
    class="history-diff-overlay"
    role="presentation"
    @click.self="$emit('close')"
  >
    <section
      class="history-diff-dialog"
      role="dialog"
      aria-modal="true"
      data-testid="history-diff-dialog"
      :aria-label="headingText"
    >
      <header class="history-diff-dialog__header">
        <div class="history-diff-dialog__title-wrap">
          <h2 :title="headingText">
            {{ headingText }}
          </h2>
          <p>
            {{ reasonLabel }} · {{ formatSize(entry.size) }}
          </p>
        </div>
        <button
          type="button"
          class="history-diff-dialog__close"
          data-testid="history-diff-close"
          :aria-label="t('sideBar.documentIntelligence.closePreview')"
          @click="$emit('close')"
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div
        v-if="leftTitle || rightTitle"
        class="history-diff-dialog__compare-bar"
        data-testid="history-diff-compare-bar"
      >
        <span class="history-diff-dialog__compare-side">{{ leftTitle }}</span>
        <span
          class="history-diff-dialog__compare-arrow"
          aria-hidden="true"
        >→</span>
        <span class="history-diff-dialog__compare-side">{{ rightTitle }}</span>
      </div>

      <div class="history-diff-dialog__toolbar">
        <div
          class="history-diff-dialog__view-tabs"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            class="history-diff-dialog__tab"
            :class="{ active: viewMode === 'diff' }"
            :aria-selected="viewMode === 'diff'"
            data-testid="history-diff-tab-diff"
            @click="viewMode = 'diff'"
          >
            {{ t('sideBar.documentIntelligence.diffView') }}
          </button>
          <button
            type="button"
            role="tab"
            class="history-diff-dialog__tab"
            :class="{ active: viewMode === 'raw' }"
            :aria-selected="viewMode === 'raw'"
            data-testid="history-diff-tab-raw"
            @click="viewMode = 'raw'"
          >
            {{ t('sideBar.documentIntelligence.rawView') }}
          </button>
        </div>

        <div class="history-diff-dialog__toolbar-right">
          <div
            v-if="viewMode === 'diff' && hunkIds.length > 0"
            class="history-diff-dialog__hunk-nav"
          >
            <button
              type="button"
              class="history-diff-dialog__nav-btn"
              data-testid="history-diff-prev-hunk"
              :aria-label="t('sideBar.documentIntelligence.prevHunk')"
              :title="t('sideBar.documentIntelligence.prevHunk')"
              @click="jumpHunk(-1)"
            >
              ↑
            </button>
            <span
              class="history-diff-dialog__hunk-counter"
              data-testid="history-diff-hunk-counter"
            >
              {{ t('sideBar.documentIntelligence.hunkCounter', { current: activeHunkIndex + 1, total: hunkIds.length }) }}
            </span>
            <button
              type="button"
              class="history-diff-dialog__nav-btn"
              data-testid="history-diff-next-hunk"
              :aria-label="t('sideBar.documentIntelligence.nextHunk')"
              :title="t('sideBar.documentIntelligence.nextHunk')"
              @click="jumpHunk(1)"
            >
              ↓
            </button>
          </div>
          <label
            v-if="viewMode === 'diff'"
            class="history-diff-dialog__only-changed"
          >
            <input
              v-model="onlyChanged"
              type="checkbox"
              data-testid="history-diff-only-changed"
            >
            <span>{{ t('sideBar.documentIntelligence.onlyChangedLines') }}</span>
          </label>
          <div
            v-if="diffResult"
            class="history-diff-dialog__stats"
            data-testid="history-diff-stats"
          >
            <span class="history-diff-dialog__stat-add">+{{ diffResult.addedLines }}</span>
            <span class="history-diff-dialog__stat-del">-{{ diffResult.removedLines }}</span>
          </div>
        </div>
      </div>

      <div
        ref="viewportRef"
        class="history-diff-dialog__viewport"
      >
        <div
          v-if="viewMode === 'raw'"
          class="history-diff-dialog__raw"
        >
          <pre data-testid="history-diff-raw-content">{{ snapshot.content }}</pre>
        </div>

        <div
          v-else-if="computing"
          class="history-diff-dialog__empty"
          role="status"
        >
          {{ t('sideBar.documentIntelligence.computingDiff') }}
        </div>

        <div
          v-else-if="onlyChanged && diffResult && diffResult.hunks.length === 0"
          class="history-diff-dialog__empty"
          role="status"
        >
          {{ t('sideBar.documentIntelligence.noDiffChanges') }}
        </div>

        <div
          v-else-if="diffResult"
          class="diff-viewer"
          data-testid="history-diff-viewer"
        >
          <template
            v-for="item in displayEntries"
            :key="item.kind === 'collapsed' ? item.id : item.row.id"
          >
            <button
              v-if="item.kind === 'collapsed'"
              type="button"
              class="diff-collapsed-row"
              data-testid="history-diff-expand-collapsed"
              @click="expandCollapsed(item.id)"
            >
              {{ t('sideBar.documentIntelligence.expandUnchanged', { count: item.hiddenCount }) }}
            </button>

            <div
              v-else
              class="diff-row"
              :class="[
                `diff-row--${item.row.type}`,
                { 'diff-row--active-hunk': item.hunkId && item.hunkId === activeHunkId }
              ]"
              :data-hunk-id="item.hunkId || undefined"
            >
              <span class="diff-row__num">{{ item.row.oldLineNumber ?? '' }}</span>
              <span class="diff-row__num">{{ item.row.newLineNumber ?? '' }}</span>
              <span class="diff-row__sign">{{ rowSign(item.row.type) }}</span>
              <span class="diff-row__code">
                <template v-if="item.row.inlineParts?.length">
                  <span
                    v-for="(part, partIndex) in item.row.inlineParts"
                    :key="partIndex"
                    :class="part.changed ? `diff-word--${item.row.type}` : ''"
                  >{{ part.text }}</span>
                </template>
                <template v-else>{{ item.row.text || ' ' }}</template>
              </span>

              <button
                v-if="item.hunkId && hunkById.get(item.hunkId)?.removedText"
                type="button"
                class="diff-hunk-copy"
                :class="{ copied: copiedHunkId === item.hunkId }"
                data-testid="history-diff-copy-hunk"
                @click="copyHunk(hunkById.get(item.hunkId)!)"
              >
                {{
                  copiedHunkId === item.hunkId
                    ? `✓ ${t('sideBar.documentIntelligence.copied')}`
                    : t('sideBar.documentIntelligence.copyOldSegment')
                }}
              </button>
            </div>
          </template>
        </div>
      </div>

      <div
        v-if="confirmRestore"
        class="history-diff-dialog__confirm"
        role="alert"
      >
        <strong>{{ t('sideBar.documentIntelligence.confirmRestoreTitle') }}</strong>
        <p>{{ t('sideBar.documentIntelligence.confirmRestoreProtectedBody') }}</p>
        <p
          v-if="isReadOnly"
          class="history-diff-dialog__confirm-readonly"
        >
          {{ t('sideBar.documentIntelligence.confirmRestoreReadOnlyNotice') }}
        </p>
      </div>

      <footer class="history-diff-dialog__footer">
        <span class="history-diff-dialog__readonly-note">
          {{ t('sideBar.documentIntelligence.readonlyCompareNote') }}
        </span>
        <div
          v-if="mode === 'dirty-conflict'"
          class="history-diff-dialog__actions history-diff-dialog__actions--conflict"
        >
          <button
            type="button"
            class="history-diff-dialog__btn"
            data-testid="history-diff-cancel"
            @click="$emit('close')"
          >
            {{ t('externalConflict.cancel') }}
          </button>
          <button
            type="button"
            class="history-diff-dialog__btn"
            data-testid="history-diff-adopt-disk"
            @click="onAdoptDiskClick"
          >
            {{
              requireDiscardConfirm
                ? t('saveFailure.discardConfirm.trigger')
                : t('externalConflict.adoptExternal')
            }}
          </button>
          <button
            type="button"
            class="history-diff-dialog__btn"
            data-testid="history-diff-keep-local"
            @click="$emit('keep-local')"
          >
            {{ t('externalConflict.keepLocal') }}
          </button>
          <button
            ref="saveAsCopyBtnRef"
            type="button"
            class="history-diff-dialog__btn history-diff-dialog__btn--primary"
            autofocus
            data-testid="history-diff-save-as-copy"
            @click="$emit('save-as-copy')"
          >
            {{ t('externalConflict.saveAsCopy') }}
          </button>
        </div>
        <div
          v-else-if="mode === 'readonly-reload'"
          class="history-diff-dialog__actions"
        >
          <button
            type="button"
            class="history-diff-dialog__btn"
            data-testid="history-diff-restore-previous"
            @click="$emit('restore-previous')"
          >
            {{ t('externalConflict.restorePrevious') }}
          </button>
          <button
            type="button"
            class="history-diff-dialog__btn history-diff-dialog__btn--primary"
            data-testid="history-diff-close-btn"
            @click="$emit('close')"
          >
            {{ t('common.close') }}
          </button>
        </div>
        <div
          v-else-if="mode === 'git-head' || mode === 'compare-file'"
          class="history-diff-dialog__actions"
        >
          <button
            type="button"
            class="history-diff-dialog__btn history-diff-dialog__btn--primary"
            data-testid="history-diff-close-btn"
            @click="$emit('close')"
          >
            {{ t('common.close') }}
          </button>
        </div>
        <div
          v-else
          class="history-diff-dialog__actions"
        >
          <button
            type="button"
            class="history-diff-dialog__btn"
            @click="$emit('open-copy')"
          >
            {{ t('sideBar.documentIntelligence.openCopy') }}
          </button>
          <button
            type="button"
            class="history-diff-dialog__btn"
            @click="confirmRestore ? (confirmRestore = false) : $emit('close')"
          >
            {{ t('sideBar.documentIntelligence.cancel') }}
          </button>
          <button
            type="button"
            class="history-diff-dialog__btn history-diff-dialog__btn--primary"
            data-testid="history-diff-restore"
            :disabled="!canRestore || restoring"
            @click="confirmRestore ? $emit('restore') : (confirmRestore = true)"
          >
            {{
              restoring
                ? t('sideBar.documentIntelligence.restoring')
                : confirmRestore
                  ? t('sideBar.documentIntelligence.restore')
                  : t('sideBar.documentIntelligence.restoreVersionProtected')
            }}
          </button>
        </div>
      </footer>
    </section>

    <InkModal
      :open="confirmDiscardOpen"
      size="sm"
      :close-aria-label="t('dialog.close')"
      data-testid="discard-confirm-modal"
      @close="confirmDiscardOpen = false"
    >
      <template #header="{ titleId }">
        <div class="history-diff-discard-head">
          <span
            class="history-diff-discard-ico"
            aria-hidden="true"
          >
            !
          </span>
          <div>
            <h2
              :id="titleId"
              class="history-diff-discard-title"
            >
              {{ t('saveFailure.discardConfirm.title') }}
            </h2>
            <p class="history-diff-discard-desc">
              {{ t('saveFailure.discardConfirm.body') }}
            </p>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="history-diff-dialog__actions">
          <button
            type="button"
            class="history-diff-dialog__btn history-diff-dialog__btn--primary"
            autofocus
            data-testid="discard-confirm-back-btn"
            @click="confirmDiscardOpen = false"
          >
            {{ t('saveFailure.discardConfirm.back') }}
          </button>
          <button
            type="button"
            class="history-diff-dialog__btn history-diff-dialog__btn--danger"
            data-testid="discard-confirm-proceed-btn"
            @click="confirmAdoptDisk"
          >
            {{ t('saveFailure.discardConfirm.confirm') }}
          </button>
        </div>
      </template>
    </InkModal>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import type { LocalHistoryEntry, LocalHistorySnapshot } from '@shared/types/documentIntelligence'
import {
  buildDiffDisplayEntries,
  type DiffHunk,
  type DiffLineRow,
  type DiffResult
} from '@/services/diff/lineDiffEngine'
import { DiffWorkerClient } from '@/services/diff/diffWorkerClient'

const props = defineProps<{
  mode?: 'history' | 'external-sync' | 'readonly-reload' | 'dirty-conflict' | 'git-head' | 'compare-file'
  leftTitle?: string
  rightTitle?: string
  isReadOnly?: boolean
  documentTitle: string
  formattedDate: string
  reasonLabel: string
  currentMarkdown: string
  entry: LocalHistoryEntry
  snapshot: LocalHistorySnapshot
  canRestore: boolean
  restoring: boolean
  requireDiscardConfirm?: boolean
}>()

const emit = defineEmits<{
  close: []
  'open-copy': []
  restore: []
  'adopt-disk': []
  'keep-local': []
  'save-as-copy': []
  'restore-previous': []
}>()

const { t } = useI18n()
const viewMode = ref<'diff' | 'raw'>('diff')
const onlyChanged = ref(false)
const confirmRestore = ref(false)
const confirmDiscardOpen = ref(false)

const onAdoptDiskClick = (): void => {
  if (props.requireDiscardConfirm) {
    confirmDiscardOpen.value = true
    return
  }
  emit('adopt-disk')
}

const confirmAdoptDisk = (): void => {
  confirmDiscardOpen.value = false
  emit('adopt-disk')
}
const computing = ref(true)
const diffResult = ref<DiffResult | null>(null)
const expandedCollapsedIds = ref(new Set<string>())
const copiedHunkId = ref<string | null>(null)
const viewportRef = ref<HTMLElement | null>(null)
const saveAsCopyBtnRef = ref<HTMLButtonElement | null>(null)
const activeHunkIndex = ref(0)

const focusPrimaryConflictAction = (): void => {
  if (props.mode !== 'dirty-conflict') return
  nextTick(() => {
    saveAsCopyBtnRef.value?.focus()
  }).catch(() => undefined)
}

const handleGlobalKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape' && !confirmDiscardOpen.value) {
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown, true)
  focusPrimaryConflictAction()
})

watch(() => props.mode, () => {
  focusPrimaryConflictAction()
})
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null

const workerClient = new DiffWorkerClient()

const headingText = computed(() => {
  if (props.mode === 'readonly-reload') {
    return t('externalConflict.readonlyReloadTitle')
  }
  if (props.mode === 'dirty-conflict') {
    return t('externalConflict.dialogTitle')
  }
  if (props.mode === 'git-head') {
    return `${t('git.diff.compareHead')} — ${props.documentTitle}`
  }
  if (props.mode === 'compare-file') {
    return `${t('diff.compareWithFileTitle')} — ${props.documentTitle}`
  }
  const base = t('sideBar.documentIntelligence.previewCompareHeading', {
    name: props.documentTitle,
    date: props.formattedDate
  })
  return props.entry.label ? `${base} (★ ${props.entry.label})` : base
})

const hunkById = computed(() => {
  const map = new Map<string, DiffHunk>()
  for (const hunk of diffResult.value?.hunks ?? []) {
    map.set(hunk.id, hunk)
  }
  return map
})

const hunkIds = computed(() => (diffResult.value?.hunks ?? []).map((h) => h.id))

const activeHunkId = computed(() => hunkIds.value[activeHunkIndex.value] ?? null)

const jumpHunk = (delta: number): void => {
  const total = hunkIds.value.length
  if (total === 0) return
  activeHunkIndex.value = (activeHunkIndex.value + delta + total) % total
  const targetId = hunkIds.value[activeHunkIndex.value]
  if (!targetId) return
  nextTick(() => {
    const row = viewportRef.value?.querySelector<HTMLElement>(`[data-hunk-id="${targetId}"]`)
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }).catch(() => {})
}

const displayEntries = computed(() => {
  if (!diffResult.value) return []
  return buildDiffDisplayEntries(diffResult.value, {
    onlyChanged: onlyChanged.value,
    expandedCollapsedIds: expandedCollapsedIds.value
  })
})

const formatSize = (size: number): string => {
  if (size < 1_024) return t('sideBar.documentIntelligence.bytes', { count: size })
  return t('sideBar.documentIntelligence.kilobytes', { count: Math.ceil(size / 1_024) })
}

const rowSign = (type: DiffLineRow['type']): string => {
  if (type === 'add') return '+'
  if (type === 'del') return '-'
  return ''
}

const expandCollapsed = (id: string): void => {
  const next = new Set(expandedCollapsedIds.value)
  next.add(id)
  expandedCollapsedIds.value = next
}

const copyHunk = async (hunk: DiffHunk): Promise<void> => {
  const text = hunk.removedText || hunk.addedText
  if (!text) return
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  } else {
    window.electron.clipboard.writeText(text)
  }
  copiedHunkId.value = hunk.id
  if (copiedResetTimer) clearTimeout(copiedResetTimer)
  copiedResetTimer = setTimeout(() => {
    copiedResetTimer = null
    copiedHunkId.value = null
  }, 1_500)
}

watch(
  () => [props.snapshot.content, props.currentMarkdown] as const,
  async ([oldText, newText]) => {
    computing.value = true
    expandedCollapsedIds.value = new Set()
    activeHunkIndex.value = 0
    confirmRestore.value = false
    try {
      const next = await workerClient.compute(oldText, newText)
      if (next) diffResult.value = next
    } finally {
      computing.value = false
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown, true)
  if (copiedResetTimer) clearTimeout(copiedResetTimer)
  copiedResetTimer = null
  workerClient.dispose()
})
</script>

<style scoped>
.history-diff-overlay {
  position: fixed;
  z-index: var(--z-modal);
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  background: var(--overlay-backdrop);
}

.history-diff-dialog {
  display: flex;
  flex-direction: column;
  width: min(920px, calc(100vw - 48px));
  max-height: 82vh;
  overflow: hidden;
  color: var(--text-primary);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
}

.history-diff-dialog__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.history-diff-dialog__title-wrap {
  min-width: 0;
  flex: 1;
}

.history-diff-dialog__title-wrap h2 {
  margin: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: var(--font-ui-lg);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-diff-dialog__title-wrap p {
  margin: 2px 0 0;
  color: var(--text-tertiary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.history-diff-dialog__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  padding: 0;
  color: var(--icon-secondary);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.history-diff-dialog__close:hover {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.history-diff-dialog__close:focus-visible,
.history-diff-dialog__tab:focus-visible,
.history-diff-dialog__btn:focus-visible,
.diff-hunk-copy:focus-visible,
.diff-collapsed-row:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.history-diff-dialog__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 40px;
  padding: 0 16px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.history-diff-dialog__view-tabs {
  display: inline-flex;
  padding: 2px;
  gap: 2px;
  border-radius: var(--radius-md);
  background: var(--surface-hover);
}

.history-diff-dialog__tab {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.history-diff-dialog__tab.active {
  color: var(--text-primary);
  background: var(--surface-elevated);
  box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
}

.history-diff-dialog__toolbar-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.history-diff-dialog__only-changed {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.history-diff-dialog__stats {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.history-diff-dialog__stat-add {
  color: var(--diff-add-accent);
}

.history-diff-dialog__stat-del {
  color: var(--diff-del-accent);
}

.history-diff-dialog__viewport {
  flex: 1;
  min-height: 220px;
  max-height: 68vh;
  overflow: auto;
  background: var(--surface-editor);
}

.history-diff-dialog__empty {
  padding: 40px 16px;
  text-align: center;
  color: var(--text-tertiary);
  font-size: 13px;
}

.history-diff-dialog__raw {
  padding: 12px 16px;
}

.history-diff-dialog__raw pre {
  margin: 0;
  font-family: var(--font-family-mono, 'Consolas', monospace);
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.diff-viewer {
  font-family: var(--font-family-mono, 'Consolas', monospace);
  font-size: 12.5px;
  line-height: 1.6;
}

.diff-row {
  position: relative;
  display: grid;
  grid-template-columns: 44px 44px 20px minmax(0, 1fr);
  align-items: start;
  min-height: 20px;
  border-left: 3px solid transparent;
}

.diff-row--add {
  background: var(--diff-add-bg);
  border-left-color: var(--diff-add-accent);
}

.diff-row--del {
  background: var(--diff-del-bg);
  border-left-color: var(--diff-del-accent);
}

.diff-row--active-hunk {
  outline: 1px solid var(--color-accent);
  outline-offset: -1px;
}

.history-diff-dialog__compare-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 16px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--surface-subtle, var(--surface-hover));
  border-bottom: 1px solid var(--border-subtle);
}

.history-diff-dialog__compare-side {
  font-weight: 500;
  color: var(--text-primary);
}

.history-diff-dialog__hunk-nav {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.history-diff-dialog__nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.history-diff-dialog__nav-btn:hover {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.history-diff-dialog__hunk-counter {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.history-diff-dialog__confirm-readonly {
  margin-top: 4px;
  color: var(--color-warning-text);
  font-weight: 500;
}

.diff-row__num,
.diff-row__sign {
  padding: 0 6px;
  color: var(--text-tertiary);
  text-align: right;
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.diff-row__sign {
  text-align: center;
  font-weight: 600;
}

.diff-row--add .diff-row__num,
.diff-row--add .diff-row__sign {
  color: var(--diff-add-accent);
}

.diff-row--del .diff-row__num,
.diff-row--del .diff-row__sign {
  color: var(--diff-del-accent);
}

.diff-row__code {
  padding: 0 92px 0 6px;
  color: var(--text-primary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.diff-word--add {
  background: var(--diff-add-word-bg);
  border-radius: 2px;
}

.diff-word--del {
  background: var(--diff-del-word-bg);
  border-radius: 2px;
}

.diff-hunk-copy {
  position: absolute;
  top: 2px;
  right: 8px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: var(--font-family-ui);
  cursor: pointer;
  transition: border-color var(--motion-fast), color var(--motion-fast);
}

.diff-hunk-copy:hover {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.diff-hunk-copy.copied {
  border-color: var(--color-success);
  color: var(--color-success-text);
}

.diff-collapsed-row {
  display: block;
  width: 100%;
  height: 24px;
  padding: 0 12px;
  border: 0;
  border-top: 1px solid var(--border-subtle);
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-tertiary);
  font-family: var(--font-family-ui);
  font-size: 11px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.diff-collapsed-row:hover {
  color: var(--color-accent);
  background: var(--surface-hover);
}

.history-diff-dialog__confirm {
  margin: 0 16px 12px;
  padding: 10px 12px;
  color: var(--text-primary);
  background: var(--surface-hover);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  font-size: 12px;
}

.history-diff-dialog__confirm p {
  margin: 4px 0 0;
  color: var(--text-secondary);
}

.history-diff-dialog__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
}

.history-diff-dialog__readonly-note {
  color: var(--text-tertiary);
  font-size: 12px;
}

.history-diff-dialog__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.history-diff-dialog__btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.history-diff-dialog__btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.history-diff-dialog__btn--primary {
  color: #FFFFFF;
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
}

.history-diff-dialog__btn--primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
  border-color: var(--color-accent-solid-hover);
}

.history-diff-dialog__btn--danger {
  background: var(--color-danger-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.history-diff-dialog__btn--danger:hover:not(:disabled) {
  filter: brightness(0.95);
}

.history-diff-discard-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.history-diff-discard-ico {
  width: 34px;
  height: 34px;
  border-radius: var(--radius-lg);
  flex-shrink: 0;
  font: 700 16px/1 var(--font-ui);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.history-diff-discard-title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.history-diff-discard-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.history-diff-dialog__btn:disabled {
  color: var(--text-disabled);
  background: var(--surface-hover);
  border-color: var(--border-subtle);
  cursor: not-allowed;
}
</style>
