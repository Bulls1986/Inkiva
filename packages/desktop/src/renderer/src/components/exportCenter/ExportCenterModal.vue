<template>
  <InkModal
    :open="open"
    :hidden="hiddenForNativeSave"
    size="2xl"
    :flush-body="true"
    :close-on-backdrop="canClose"
    :close-on-esc="canClose"
    :show-close="canClose"
    :close-aria-label="t('dialog.close')"
    data-testid="export-center-modal"
    @update:open="handleModalOpenUpdate"
    @close="handleRequestClose"
  >
    <template #header="{ titleId }">
      <div class="ec-header-titles">
        <div class="ec-header-title-row">
          <h2
            :id="titleId"
            class="ec-header-title"
          >
            {{ t('exportCenter.title') }}
          </h2>
          <span
            v-if="currentDocName"
            class="ec-doc-pill"
            data-testid="export-center-doc-badge"
          >
            {{ currentDocName }}
          </span>
        </div>
        <p class="ec-header-subtitle">
          {{ t('exportCenter.subtitle') }}
        </p>
      </div>
    </template>

    <div class="ec-shell-body">
      <nav
        class="ec-nav"
        :aria-label="t('exportCenter.navAriaLabel')"
      >
        <div
          v-for="group in formatGroups"
          :key="group.id"
          class="ec-nav-group"
        >
          <div class="ec-nav-group-title">
            {{ t(group.labelKey) }}
          </div>
          <div class="ec-nav-list">
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              class="ec-nav-item"
              :class="{ 'is-active': activeFormat === item.id }"
              :aria-current="activeFormat === item.id ? 'page' : undefined"
              :data-testid="`ec-nav-${item.id}`"
              @click="selectFormat(item.id)"
            >
              <span
                class="ec-nav-icon"
                aria-hidden="true"
              >
                <svg
                  v-if="item.id === 'pdf'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <path d="M3.5 2h6l3 3v9a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                  <path d="M9.5 2v3h3" />
                </svg>
                <svg
                  v-else-if="item.id === 'html'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <circle cx="8" cy="8" r="6" />
                  <path d="M2.5 8h11M8 2a9 9 0 0 1 0 12M8 2a9 9 0 0 0 0 12" />
                </svg>
                <svg
                  v-else-if="item.id === 'png'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
                  <circle cx="5.5" cy="6" r="1.1" />
                  <path d="M2.5 11.5l3-3 2.5 2.5 2.5-3 3 3.5" />
                </svg>
                <svg
                  v-else-if="item.id === 'batch'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <path d="M2 4a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 5.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4z" />
                </svg>
                <svg
                  v-else-if="item.id === 'book'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <path d="M3 2.5h4.5a2 2 0 0 1 2 2v9a1.5 1.5 0 0 0-1.5-1.5H3v-9.5z" />
                  <path d="M13 2.5H8.5a2 2 0 0 0-2 2v9a1.5 1.5 0 0 1 1.5-1.5H13v-9.5z" />
                </svg>
                <svg
                  v-else-if="item.id === 'pandoc'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <path d="M3 2.5h10v11H3z" />
                  <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" />
                </svg>
                <svg
                  v-else-if="item.id === 'typst'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <path d="M3.5 3.5h9M8 3.5v9M6 12.5h4" />
                </svg>
                <svg
                  v-else-if="item.id === 'archive'"
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <rect x="2" y="3" width="12" height="3" rx="0.8" />
                  <path d="M3 6v6.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 9h3" />
                </svg>
                <svg
                  v-else
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <path d="M4.5 6V2.5h7V6M4.5 11H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1.5" />
                  <rect x="4.5" y="9" width="7" height="4.5" rx="0.5" />
                </svg>
              </span>
              <span class="ec-nav-text">
                <span class="ec-nav-name">{{ t(item.nameKey) }}</span>
                <span class="ec-nav-desc">{{ t(item.descKey) }}</span>
              </span>
            </button>
          </div>
        </div>
      </nav>

      <div class="ec-stage">
        <PdfExportPane
          v-show="activeFormat === 'pdf'"
          ref="pdfPaneRef"
          :modal-open="open"
          :active="open && activeFormat === 'pdf'"
          :hidden-for-native-save="hiddenForNativeSave"
          :repeat-export="repeatExport"
          :initial-page-numbers="initialPageNumbers"
          @update:hidden-for-native-save="hiddenForNativeSave = $event"
          @close-modal="closeWithoutCancel"
        />
        <HtmlExportPane
          v-if="activeFormat === 'html'"
          ref="htmlPaneRef"
          :active="open && activeFormat === 'html'"
          @close-modal="closeWithoutCancel"
        />
        <LongPngExportPane
          v-if="activeFormat === 'png'"
          ref="pngPaneRef"
          :active="open && activeFormat === 'png'"
          @close-modal="closeWithoutCancel"
        />
        <BatchExportPane
          v-show="activeFormat === 'batch'"
          ref="batchPaneRef"
          :active="open && activeFormat === 'batch'"
        />
        <BookExportPane
          v-show="activeFormat === 'book'"
          ref="bookPaneRef"
          :active="open && activeFormat === 'book'"
          :dir-path="bookDirPath"
        />
        <PandocExportPane
          v-if="activeFormat === 'pandoc'"
          ref="pandocPaneRef"
          :active="open && activeFormat === 'pandoc'"
          :initial-sub-format="activeSubFormat"
          @close-modal="closeWithoutCancel"
        />
        <TypstExportPane
          v-if="activeFormat === 'typst'"
          ref="typstPaneRef"
          :active="open && activeFormat === 'typst'"
          @close-modal="closeWithoutCancel"
        />
        <ArchiveExportPane
          v-if="activeFormat === 'archive'"
          ref="archivePaneRef"
          :active="open && activeFormat === 'archive'"
          :initial-sub-format="activeSubFormat"
          @close-modal="closeWithoutCancel"
        />
        <PrintExportPane
          v-if="activeFormat === 'print'"
          ref="printPaneRef"
          @close-modal="closeWithoutCancel"
        />
      </div>
    </div>

    <template #footer>
      <div class="ec-footer-row">
        <div
          class="ec-footer-hint"
          role="status"
          aria-live="polite"
        >
          <span
            class="ec-status-dot"
            :class="{ 'is-stale': footerContext.isWarning }"
            aria-hidden="true"
          />
          <span>{{ footerContext.statusText }}</span>
        </div>
        <div class="ec-footer-actions">
          <button
            type="button"
            class="ec-btn"
            data-testid="export-center-cancel"
            :disabled="!canClose"
            @click="handleRequestClose"
          >
            {{ t('dialog.cancel') }}
          </button>
          <button
            type="button"
            class="ec-btn ec-btn--primary"
            data-testid="export-center-primary"
            :disabled="footerContext.primaryDisabled"
            @click="handleExecutePrimary"
          >
            {{ footerContext.primaryLabel }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import { useEditorStore } from '@/store/editor'
import { getExportFormatAdapter, getExportFormatGroups } from './exportFormatRegistry'
import type { ExportCenterFooterContext, ExportCenterFormatId, ExportCenterOpenPayload } from './types'
import PdfExportPane from './panes/PdfExportPane.vue'
import './exportCenter.css'

const HtmlExportPane = defineAsyncComponent(() => import('./panes/HtmlExportPane.vue'))
const LongPngExportPane = defineAsyncComponent(() => import('./panes/LongPngExportPane.vue'))
const BatchExportPane = defineAsyncComponent(() => import('./panes/BatchExportPane.vue'))
const BookExportPane = defineAsyncComponent(() => import('./panes/BookExportPane.vue'))
const PandocExportPane = defineAsyncComponent(() => import('./panes/PandocExportPane.vue'))
const TypstExportPane = defineAsyncComponent(() => import('./panes/TypstExportPane.vue'))
const ArchiveExportPane = defineAsyncComponent(() => import('./panes/ArchiveExportPane.vue'))
const PrintExportPane = defineAsyncComponent(() => import('./panes/PrintExportPane.vue'))

const props = defineProps<{
  open: boolean
  initialPayload?: ExportCenterOpenPayload | null
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

const { t } = useI18n()
const editorStore = useEditorStore()
const formatGroups = getExportFormatGroups()

const activeFormat = ref<ExportCenterFormatId>('pdf')
const activeSubFormat = ref<string | undefined>(undefined)
const repeatExport = ref(false)
const initialPageNumbers = ref(false)
const bookDirPath = ref<string | undefined>(undefined)
const hiddenForNativeSave = ref(false)

interface PaneHandle {
  footerContext?: ExportCenterFooterContext
  executePrimary?: () => void | Promise<void>
}
interface PdfPaneHandle extends PaneHandle {
  prepareOnModalOpen?: () => void
  onTabActivated?: () => void
  onTabDeactivated?: () => void
  onModalClosed?: () => void
  onCancelAndClose?: () => void
}

const pdfPaneRef = ref<PdfPaneHandle | null>(null)
const htmlPaneRef = ref<PaneHandle | null>(null)
const pngPaneRef = ref<PaneHandle | null>(null)
const batchPaneRef = ref<PaneHandle | null>(null)
const bookPaneRef = ref<PaneHandle | null>(null)
const pandocPaneRef = ref<PaneHandle | null>(null)
const typstPaneRef = ref<PaneHandle | null>(null)
const archivePaneRef = ref<PaneHandle | null>(null)
const printPaneRef = ref<PaneHandle | null>(null)

const currentDocName = computed(() => editorStore.currentFile?.filename || '')

const activePaneHandle = computed<PaneHandle | null>(() => {
  switch (activeFormat.value) {
    case 'pdf':
      return pdfPaneRef.value
    case 'html':
      return htmlPaneRef.value
    case 'png':
      return pngPaneRef.value
    case 'batch':
      return batchPaneRef.value
    case 'book':
      return bookPaneRef.value
    case 'pandoc':
      return pandocPaneRef.value
    case 'typst':
      return typstPaneRef.value
    case 'archive':
      return archivePaneRef.value
    case 'print':
      return printPaneRef.value
    default:
      return null
  }
})

const footerContext = computed<ExportCenterFooterContext>(() => {
  const adapter = getExportFormatAdapter(activeFormat.value)
  const paneCtx = activePaneHandle.value?.footerContext
  return {
    statusText: paneCtx?.statusText ?? t('exportCenter.defaultFooterHint'),
    isWarning: paneCtx?.isWarning ?? false,
    primaryLabel: paneCtx?.primaryLabel ?? t(adapter.primaryActionKey),
    primaryDisabled: paneCtx?.primaryDisabled ?? false,
    primaryBusy: paneCtx?.primaryBusy ?? false
  }
})

const canClose = computed(() => !hiddenForNativeSave.value && !footerContext.value.primaryBusy)

const selectFormat = (next: ExportCenterFormatId): void => {
  if (next === activeFormat.value) return
  const prev = activeFormat.value
  activeFormat.value = next
  if (prev === 'pdf') {
    pdfPaneRef.value?.onTabDeactivated?.()
  }
  if (next === 'pdf') {
    nextTick(() => {
      if (props.open && activeFormat.value === 'pdf') {
        pdfPaneRef.value?.onTabActivated?.()
      }
    }).catch(() => {})
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      pdfPaneRef.value?.onModalClosed?.()
    }
  }
)

watch(
  () => [props.open, props.initialPayload] as const,
  ([isOpen, payload]) => {
    if (!isOpen) {
      pdfPaneRef.value?.onModalClosed?.()
      return
    }
    const targetFormat = payload?.format ?? 'pdf'
    activeSubFormat.value = payload?.subFormat
    repeatExport.value = Boolean(payload?.reuseLastPath)
    initialPageNumbers.value = Boolean(payload?.pageNumbers)
    bookDirPath.value = payload?.dirPath
    const prev = activeFormat.value
    activeFormat.value = targetFormat
    if (prev === 'pdf' && targetFormat !== 'pdf') {
      pdfPaneRef.value?.onTabDeactivated?.()
    }
    if (targetFormat === 'pdf') {
      nextTick(() => {
        if (props.open && activeFormat.value === 'pdf') {
          pdfPaneRef.value?.prepareOnModalOpen?.()
        }
      }).catch(() => {})
    }
  },
  { immediate: true, flush: 'post' }
)

const closeWithoutCancel = (): void => {
  emit('update:open', false)
}

const handleRequestClose = (): void => {
  if (!canClose.value) return
  pdfPaneRef.value?.onCancelAndClose?.()
  emit('update:open', false)
}

const handleModalOpenUpdate = (nextOpen: boolean): void => {
  if (!nextOpen) {
    handleRequestClose()
  }
}

const handleExecutePrimary = (): void => {
  activePaneHandle.value?.executePrimary?.()
}
</script>

<style scoped>
.ec-header-titles {
  min-width: 0;
  flex: 1;
}

.ec-header-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ec-header-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-primary);
}

.ec-doc-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 99px;
  font-size: 11px;
  font-weight: 500;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-header-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.ec-shell-body {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  width: 100%;
  overflow: hidden;
}

.ec-nav {
  width: 216px;
  flex: 0 0 216px;
  box-sizing: border-box;
  background: var(--surface-chrome);
  border-right: 1px solid var(--border-subtle);
  padding: 12px 10px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ec-nav-group-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-tertiary);
  padding: 0 10px 6px;
  letter-spacing: 0.03em;
}

.ec-nav-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ec-nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  position: relative;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.ec-nav-item:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ec-nav-item:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ec-nav-item.is-active {
  background: var(--color-accent-selected);
  color: var(--color-accent-text);
}

.ec-nav-item.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  bottom: 7px;
  width: 2.5px;
  border-radius: 2px;
  background: var(--color-accent);
}

.ec-nav-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.85;
}

.ec-nav-text {
  min-width: 0;
  flex: 1;
}

.ec-nav-name {
  display: block;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
}

.ec-nav-desc {
  display: block;
  font-size: 11px;
  color: var(--text-tertiary);
  margin-top: 1px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-nav-item.is-active .ec-nav-desc {
  color: var(--color-accent-text);
  opacity: 0.78;
}

.ec-stage {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-elevated);
}

.ec-footer-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ec-footer-hint {
  font-size: 12px;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.ec-footer-hint span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 7px;
  background: var(--color-success);
}

.ec-status-dot.is-stale {
  background: var(--color-warning);
}

.ec-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

@media (max-width: 680px) {
  .ec-shell-body {
    flex-direction: column;
  }

  .ec-nav {
    width: 100%;
    flex: 0 0 auto;
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    border-right: 0;
    border-bottom: 1px solid var(--border-subtle);
    padding: 8px 10px;
    gap: 8px;
  }

  .ec-nav-group {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }

  .ec-nav-group-title {
    display: none;
  }

  .ec-nav-list {
    flex-direction: row;
    gap: 4px;
  }

  .ec-nav-item {
    width: auto;
    padding: 6px 10px;
    white-space: nowrap;
  }

  .ec-nav-desc {
    display: none;
  }
}
</style>
