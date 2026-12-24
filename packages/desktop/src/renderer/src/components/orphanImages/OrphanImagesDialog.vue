<template>
  <div
    v-if="visible"
    class="orphan-images-overlay"
    role="presentation"
    @click.self="close"
  >
    <section
      class="orphan-images-dialog"
      role="dialog"
      aria-modal="true"
      data-testid="orphan-images-dialog"
      :aria-label="t('editor.orphanImages.title')"
    >
      <header class="orphan-images-dialog__header">
        <h3>{{ t('editor.orphanImages.title') }}</h3>
        <div class="orphan-images-dialog__header-right">
          <span
            v-if="scanResult && scanResult.mode !== 'no-document'"
            class="orphan-badge orphan-badge--info tabular"
            data-testid="orphan-images-scope-badge"
          >
            {{
              scanResult.mode === 'single-file'
                ? t('editor.orphanImages.scopeBadgeSingle')
                : t('editor.orphanImages.scopeBadgeFolder', {
                  docs: scanResult.checkedDocumentCount,
                  dirty: scanResult.dirtyBufferCount
                })
            }}
          </span>
          <button
            type="button"
            class="orphan-close-btn"
            data-testid="orphan-images-close"
            :aria-label="t('editor.orphanImages.cancel')"
            @click="close"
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
        </div>
      </header>

      <div
        v-if="scanning"
        class="orphan-images-dialog__state"
        role="status"
        data-testid="orphan-images-loading"
      >
        {{ t('editor.orphanImages.scanning') }}
      </div>

      <div
        v-else-if="scanError"
        class="orphan-images-dialog__body"
      >
        <div
          class="orphan-banner orphan-banner--danger"
          role="alert"
          data-testid="orphan-images-error"
        >
          {{ scanError }}
        </div>
      </div>

      <div
        v-else-if="!scanResult || scanResult.mode === 'no-document'"
        class="orphan-images-dialog__state"
        data-testid="orphan-images-no-document"
      >
        <p>{{ t('editor.orphanImages.noDocument') }}</p>
        <button
          type="button"
          class="orphan-btn orphan-btn--primary"
          @click="close"
        >
          {{ t('editor.orphanImages.gotIt') }}
        </button>
      </div>

      <div
        v-else-if="isEmptyState"
        class="orphan-images-dialog__body"
        data-testid="orphan-images-empty"
      >
        <div class="orphan-empty-box">
          <div class="orphan-empty-icon">✓</div>
          <div class="orphan-empty-title">
            {{ t('editor.orphanImages.emptyTitle') }}
          </div>
          <p class="orphan-empty-desc">
            {{
              t('editor.orphanImages.emptyDescription', {
                docs: scanResult.checkedDocumentCount
              })
            }}
          </p>
          <button
            type="button"
            class="orphan-btn orphan-btn--primary"
            data-testid="orphan-images-got-it"
            @click="close"
          >
            {{ t('editor.orphanImages.gotIt') }}
          </button>
        </div>
      </div>

      <div
        v-else
        class="orphan-images-dialog__body"
        data-testid="orphan-images-body"
      >
        <div
          v-if="scanResult.mode === 'single-file'"
          class="orphan-banner orphan-banner--warn"
          role="note"
          data-testid="orphan-images-single-file-warning"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M8 2.25 14.25 13.25H1.75L8 2.25Z" />
            <path d="M8 6.25v3.25M8 11.5h.01" />
          </svg>
          <div>
            <strong>{{ t('editor.orphanImages.singleFileWarningTitle') }}</strong>
            <span>{{ t('editor.orphanImages.singleFileWarningBody') }}</span>
          </div>
        </div>

        <div
          v-if="scanResult.unreadableFiles.length > 0"
          class="orphan-banner orphan-banner--warn"
          role="alert"
          data-testid="orphan-images-unreadable-warning"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M8 2.25 14.25 13.25H1.75L8 2.25Z" />
            <path d="M8 6.25v3.25M8 11.5h.01" />
          </svg>
          <div>
            {{
              t('editor.orphanImages.unreadableFailClosed', {
                files: scanResult.unreadableFiles.join(', ')
              })
            }}
          </div>
        </div>

        <div
          v-if="trashResult"
          class="orphan-banner"
          :class="trashResult.failedCount > 0 || trashResult.skippedCount > 0 ? 'orphan-banner--warn' : 'orphan-banner--success'"
          role="status"
          data-testid="orphan-images-trash-result"
        >
          <div>
            <div>
              {{
                t('editor.orphanImages.trashResultSummary', {
                  trashed: trashResult.trashedCount,
                  skipped: trashResult.skippedCount,
                  failed: trashResult.failedCount
                })
              }}
            </div>
            <ul
              v-if="nonTrashedOutcomes.length > 0"
              class="orphan-outcome-list"
            >
              <li
                v-for="item in nonTrashedOutcomes"
                :key="item.filePath"
              >
                <code>{{ item.relativePath }}</code> —
                <template v-if="item.status === 'skipped-newly-referenced'">
                  {{
                    t('editor.orphanImages.newlyReferencedReason', {
                      docs: (item.referencedBy ?? []).join(', ')
                    })
                  }}
                </template>
                <template v-else>
                  {{ item.reason }}
                </template>
              </li>
            </ul>
          </div>
        </div>

        <div
          v-if="scanResult.orphans.length > 0"
          class="orphan-select-bar"
        >
          <label class="orphan-select-all">
            <input
              type="checkbox"
              :checked="allSelected"
              :indeterminate="partiallySelected"
              data-testid="orphan-images-select-all"
              @change="toggleSelectAll"
            >
            <span class="tabular">
              {{
                t('editor.orphanImages.selectAll', {
                  count: scanResult.orphans.length,
                  size: formatBytes(totalOrphanBytes)
                })
              }}
            </span>
          </label>
          <span class="orphan-lazy-hint">
            {{ t('editor.orphanImages.lazyHint') }}
          </span>
        </div>

        <div
          v-if="scanResult.orphans.length > 0"
          class="orphan-thumb-list"
          data-testid="orphan-images-list"
        >
          <label
            v-for="item in scanResult.orphans"
            :key="item.filePath"
            class="orphan-thumb-row"
            data-testid="orphan-images-row"
          >
            <input
              type="checkbox"
              :checked="selectedPaths.has(item.filePath)"
              :aria-label="item.fileName || item.filePath"
              data-testid="orphan-images-item-checkbox"
              @change="toggleItem(item.filePath)"
            >
            <div
              class="orphan-thumb-box"
              :class="{ 'orphan-thumb-box--broken': brokenPaths.has(item.filePath) }"
            >
              <img
                v-if="!brokenPaths.has(item.filePath)"
                :src="item.previewUrl"
                :alt="item.fileName"
                loading="lazy"
                class="orphan-thumb-img"
                @error="markBroken(item.filePath)"
              >
              <span
                v-else
                class="orphan-thumb-broken-label"
                data-testid="orphan-images-broken-placeholder"
              >
                {{ t('editor.orphanImages.brokenPlaceholder') }}
              </span>
            </div>
            <div class="orphan-thumb-meta">
              <div class="orphan-thumb-name">
                <span>{{ item.fileName }}</span>
                <span
                  v-if="brokenPaths.has(item.filePath)"
                  class="orphan-badge orphan-badge--danger"
                  data-testid="orphan-images-broken-badge"
                >
                  {{ t('editor.orphanImages.brokenPlaceholder') }}
                </span>
              </div>
              <div
                class="orphan-thumb-path"
                :title="item.relativePath"
              >
                {{ item.relativePath }}
              </div>
            </div>
            <span class="orphan-thumb-size tabular">
              {{ formatBytes(item.sizeBytes) }}
            </span>
          </label>
        </div>

        <details
          v-if="scanResult.skippedReferenced.length > 0"
          class="orphan-skipped-details"
          data-testid="orphan-images-skipped-details"
        >
          <summary class="orphan-skipped-summary">
            <span>
              {{
                t('editor.orphanImages.skippedSummary', {
                  count: scanResult.skippedReferenced.length
                })
              }}
            </span>
            <span class="orphan-skipped-toggle">
              {{ t('editor.orphanImages.skippedToggle') }} ▾
            </span>
          </summary>
          <div class="orphan-skipped-list">
            <div
              v-for="skipped in scanResult.skippedReferenced"
              :key="skipped.filePath"
              class="orphan-skipped-item"
              data-testid="orphan-images-skipped-item"
            >
              • <code>{{ skipped.relativePath }}</code> —
              <span v-if="skipped.reason === 'dynamic-path-guard'">
                {{ t('editor.orphanImages.dynamicGuardReason') }}
              </span>
              <span v-else>
                {{
                  t('editor.orphanImages.referencedBy', {
                    docs: skipped.referencedBy.join(', ')
                  })
                }}
              </span>
            </div>
          </div>
        </details>
      </div>

      <footer
        v-if="showFooter"
        class="orphan-images-dialog__footer"
        data-testid="orphan-images-footer"
      >
        <span class="orphan-footer-hint">
          {{ t('editor.orphanImages.footerHint') }}
        </span>
        <div class="orphan-footer-actions">
          <button
            type="button"
            class="orphan-btn orphan-btn--secondary"
            data-testid="orphan-images-cancel"
            :disabled="trashing"
            @click="close"
          >
            {{ t('editor.orphanImages.cancel') }}
          </button>
          <button
            type="button"
            class="orphan-btn orphan-btn--danger"
            data-testid="orphan-images-trash-btn"
            :disabled="selectedPaths.size === 0 || trashing"
            @click="confirmMoveToTrash"
          >
            {{
              trashing
                ? t('editor.orphanImages.trashing')
                : t('editor.orphanImages.moveToTrash', { count: selectedPaths.size })
            }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  OrphanImageOpenTabInput,
  OrphanImageScanRequest,
  OrphanImageScanResult,
  OrphanImageTrashOutcome,
  OrphanImageTrashResult
} from '@shared/types/orphanImages'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'

const { t } = useI18n()
const editorStore = useEditorStore()
const projectStore = useProjectStore()
const preferencesStore = usePreferencesStore()

const visible = ref(false)
const scanning = ref(false)
const trashing = ref(false)
const scanError = ref<string | null>(null)
const scanResult = ref<OrphanImageScanResult | null>(null)
const trashResult = ref<OrphanImageTrashResult | null>(null)
const selectedPaths = ref<Set<string>>(new Set())
const brokenPaths = ref<Set<string>>(new Set())

const isEmptyState = computed(() => {
  if (!scanResult.value) return false
  return (
    scanResult.value.orphans.length === 0 &&
    scanResult.value.unreadableFiles.length === 0 &&
    !trashResult.value
  )
})

const showFooter = computed(() => {
  if (!scanResult.value || scanResult.value.mode === 'no-document') return false
  return scanResult.value.orphans.length > 0 || scanResult.value.unreadableFiles.length > 0
})

const allSelected = computed(() => {
  const orphans = scanResult.value?.orphans ?? []
  return orphans.length > 0 && selectedPaths.value.size === orphans.length
})

const partiallySelected = computed(() => {
  const orphans = scanResult.value?.orphans ?? []
  return selectedPaths.value.size > 0 && selectedPaths.value.size < orphans.length
})

const totalOrphanBytes = computed(() =>
  (scanResult.value?.orphans ?? []).reduce((sum, item) => sum + item.sizeBytes, 0)
)

const nonTrashedOutcomes = computed<OrphanImageTrashOutcome[]>(() =>
  (trashResult.value?.outcomes ?? []).filter((item) => item.status !== 'trashed')
)

const formatBytes = (bytes: number): string => {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`
  }
  return `${bytes} B`
}

const collectCurrentTabs = (): OrphanImageOpenTabInput[] => {
  return editorStore.tabs
    .filter((tab) => Boolean(tab.pathname))
    .map((tab) => ({
      tabId: tab.id,
      pathname: tab.pathname,
      markdown: tab.markdown ?? '',
      isSaved: Boolean(tab.isSaved)
    }))
}

const buildScanPayload = (): OrphanImageScanRequest => {
  const base = preferencesStore.imageRelativeDirectoryBase
  return {
    rootPath: projectStore.projectTree?.pathname ?? null,
    currentFilePath: editorStore.currentFile?.pathname ?? null,
    openTabs: collectCurrentTabs(),
    imagePreferRelativeDirectory: preferencesStore.imagePreferRelativeDirectory,
    imageRelativeDirectoryBase: base === 'folder' ? 'folder' : base === 'file' ? 'file' : undefined,
    imageRelativeDirectoryName: preferencesStore.imageRelativeDirectoryName
  }
}

const applyScanSelection = (result: OrphanImageScanResult): void => {
  if (result.mode === 'single-file') {
    // Safety invariant: single-file mode must default all checkboxes to unchecked.
    selectedPaths.value = new Set()
  } else {
    selectedPaths.value = new Set(result.orphans.map((o) => o.filePath))
  }
}

const runScan = async (): Promise<void> => {
  scanning.value = true
  scanError.value = null
  brokenPaths.value = new Set()
  bus.emit('flush-active-editor')
  try {
    const result = await window.orphanImages.scan(buildScanPayload())
    scanResult.value = result
    applyScanSelection(result)
  } catch (error) {
    scanError.value = error instanceof Error ? error.message : String(error)
    scanResult.value = null
  } finally {
    scanning.value = false
  }
}

const open = (): void => {
  visible.value = true
  trashResult.value = null
  runScan().catch(() => undefined)
}

const close = (): void => {
  if (trashing.value) return
  visible.value = false
}

const toggleSelectAll = (): void => {
  const orphans = scanResult.value?.orphans ?? []
  if (allSelected.value) {
    selectedPaths.value = new Set()
  } else {
    selectedPaths.value = new Set(orphans.map((o) => o.filePath))
  }
}

const toggleItem = (filePath: string): void => {
  const next = new Set(selectedPaths.value)
  if (next.has(filePath)) {
    next.delete(filePath)
  } else {
    next.add(filePath)
  }
  selectedPaths.value = next
}

const markBroken = (filePath: string): void => {
  if (brokenPaths.value.has(filePath)) return
  const next = new Set(brokenPaths.value)
  next.add(filePath)
  brokenPaths.value = next
}

const confirmMoveToTrash = async (): Promise<void> => {
  if (selectedPaths.value.size === 0 || trashing.value) return
  trashing.value = true
  bus.emit('flush-active-editor')
  try {
    const res = await window.orphanImages.trash({
      ...buildScanPayload(),
      filePaths: [...selectedPaths.value]
    })
    trashResult.value = res
    const updatedScan = await window.orphanImages.scan(buildScanPayload())
    scanResult.value = updatedScan
    applyScanSelection(updatedScan)
  } catch (error) {
    scanError.value = error instanceof Error ? error.message : String(error)
  } finally {
    trashing.value = false
  }
}

const onKeyDown = (event: KeyboardEvent): void => {
  if (visible.value && event.key === 'Escape') {
    event.preventDefault()
    close()
  }
}

onMounted(() => {
  bus.on('open-orphan-images', open)
  window.addEventListener('keydown', onKeyDown)
})

onBeforeUnmount(() => {
  bus.off('open-orphan-images', open)
  window.removeEventListener('keydown', onKeyDown)
})
</script>

<style scoped>
.orphan-images-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--overlay-backdrop);
}

.orphan-images-dialog {
  width: min(640px, 100%);
  max-height: min(82vh, 720px);
  display: flex;
  flex-direction: column;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: 10px;
  box-shadow: 0 18px 46px rgb(15 23 42 / 18%), 0 2px 6px rgb(15 23 42 / 8%);
  color: var(--text-primary);
  overflow: hidden;
}

.orphan-images-dialog__header {
  padding: 13px 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.orphan-images-dialog__header h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.orphan-images-dialog__header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.orphan-close-btn {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  display: grid;
  place-items: center;
}

.orphan-close-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.orphan-close-btn:focus-visible,
.orphan-btn:focus-visible,
.orphan-skipped-summary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.orphan-images-dialog__state {
  padding: 28px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: var(--text-secondary);
  font-size: 13px;
  text-align: center;
}

.orphan-images-dialog__body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}

.orphan-images-dialog__footer {
  padding: 11px 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.orphan-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 500;
  white-space: nowrap;
}

.orphan-badge--info {
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.orphan-badge--danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.tabular {
  font-variant-numeric: tabular-nums;
}

.orphan-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.45;
}

.orphan-banner--warn {
  background: var(--color-warning-soft);
  border: 1px solid color-mix(in srgb, var(--color-warning) 35%, transparent);
  color: var(--color-warning-text);
}

.orphan-banner--danger {
  background: var(--color-danger-soft);
  border: 1px solid color-mix(in srgb, var(--color-danger) 35%, transparent);
  color: var(--color-danger-text);
}

.orphan-banner--success {
  background: var(--color-success-soft);
  border: 1px solid color-mix(in srgb, var(--color-success) 35%, transparent);
  color: var(--color-success-text);
}

.orphan-outcome-list {
  margin: 6px 0 0 16px;
  padding: 0;
  font-size: 11.5px;
}

.orphan-select-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.orphan-select-all {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  cursor: pointer;
}

.orphan-select-all input,
.orphan-thumb-row input {
  accent-color: var(--color-accent-solid);
}

.orphan-lazy-hint {
  font-size: 11px;
  color: var(--text-tertiary);
}

.orphan-thumb-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
}

.orphan-thumb-row {
  display: grid;
  grid-template-columns: 18px 54px 1fr auto;
  gap: 10px;
  align-items: center;
  padding: 8px 10px;
  border-radius: 7px;
  background: var(--surface-editor);
  border: 1px solid var(--border-subtle);
  cursor: pointer;
}

.orphan-thumb-row:hover {
  background: var(--surface-hover);
}

.orphan-thumb-box {
  width: 54px;
  height: 38px;
  border-radius: 5px;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  display: grid;
  place-items: center;
}

.orphan-thumb-box--broken {
  border-style: dashed;
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
}

.orphan-thumb-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.orphan-thumb-broken-label {
  font-size: 10px;
  color: var(--color-danger-text);
  font-weight: 600;
}

.orphan-thumb-meta {
  min-width: 0;
}

.orphan-thumb-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.orphan-thumb-path {
  font-family: ui-monospace, Consolas, 'SF Mono', monospace;
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.orphan-thumb-size {
  font-size: 11.5px;
  color: var(--text-secondary);
}

.orphan-skipped-details {
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--surface-chrome);
}

.orphan-skipped-summary {
  padding: 7px 10px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  list-style: none;
  display: flex;
  justify-content: space-between;
}

.orphan-skipped-toggle {
  font-size: 11px;
  color: var(--text-tertiary);
}

.orphan-skipped-list {
  padding: 8px 10px;
  border-top: 1px solid var(--border-subtle);
  font-size: 11.5px;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.orphan-empty-box {
  padding: 20px 12px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.orphan-empty-icon {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
  display: grid;
  place-items: center;
  font-size: 20px;
}

.orphan-empty-title {
  font-size: 15px;
  font-weight: 600;
}

.orphan-empty-desc {
  margin: 0;
  max-width: 380px;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.orphan-footer-hint {
  font-size: 11px;
  color: var(--text-tertiary);
}

.orphan-footer-actions {
  display: flex;
  gap: 8px;
}

.orphan-btn {
  height: 29px;
  padding: 0 13px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.orphan-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.orphan-btn--secondary {
  background: var(--surface-editor);
  border-color: var(--border-default);
  color: var(--text-primary);
}

.orphan-btn--secondary:hover:not(:disabled) {
  background: var(--surface-hover);
}

.orphan-btn--primary {
  background: var(--color-accent-solid);
  color: #FFFFFF;
}

.orphan-btn--primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.orphan-btn--danger {
  background: #C81E1E;
  color: #FFFFFF;
}

.orphan-btn--danger:hover:not(:disabled) {
  background: #B91C1C;
}
</style>
