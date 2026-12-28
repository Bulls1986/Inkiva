<template>
  <div class="ec-toast-layer">
    <div
      v-if="activeToast"
      class="ec-bg-toast"
      :class="`is-${activeToast.kind}`"
      :data-testid="activeToast.testId"
      role="status"
      aria-live="polite"
      @mouseenter="handleMouseEnter"
      @mouseleave="handleMouseLeave"
    >
      <div class="ec-bg-toast__top">
        <div class="ec-bg-toast__copy">
          <div class="ec-bg-toast__title">
            <span
              v-if="activeToast.kind === 'progress'"
              class="ec-spinner"
              aria-hidden="true"
            />
            <span
              v-else-if="activeToast.kind === 'success'"
              class="ec-toast-badge is-ok"
              aria-hidden="true"
            >
              ✓
            </span>
            <span
              v-else
              class="ec-toast-badge is-err"
              aria-hidden="true"
            >
              !
            </span>
            <span>{{ activeToast.title }}</span>
          </div>
          <p
            class="ec-bg-toast__desc"
            :title="activeToast.description"
          >
            {{ activeToast.description }}
          </p>
        </div>
        <button
          type="button"
          class="ec-toast-close"
          data-testid="export-bg-toast-close"
          :aria-label="t('dialog.close')"
          @click="handleDismiss"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>

      <div
        v-if="activeToast.kind === 'progress'"
        class="ec-meter-track"
      >
        <div
          class="ec-meter-fill"
          :style="{ width: `${activeToast.progressPercent ?? 45}%` }"
        />
      </div>

      <div
        v-if="activeToast.kind === 'success'"
        class="ec-bg-toast__actions"
      >
        <button
          type="button"
          class="ec-btn ec-btn--xs"
          data-testid="export-bg-toast-ack"
          @click="handleDismiss"
        >
          {{ t('exportCenter.toast.gotIt') }}
        </button>
        <button
          v-if="activeToast.filePath"
          type="button"
          class="ec-btn ec-btn--xs"
          data-testid="export-bg-toast-show-folder"
          @click="handleShowInFolder"
        >
          {{ t('exportFeedback.toast.revealInFolder') }}
        </button>
        <button
          v-if="activeToast.filePath"
          type="button"
          class="ec-btn ec-btn--xs ec-btn--primary"
          data-testid="export-bg-toast-open-file"
          @click="handleOpenFile"
        >
          {{ t('exportFeedback.toast.openFile') }}
        </button>
      </div>
    </div>

    <InkModal
      :open="preflightModal.visible"
      size="sm"
      :title="t('exportFeedback.preflight.title', { count: preflightModal.missingImages.length })"
      :subtitle="t('exportFeedback.preflight.subtitle')"
      :close-aria-label="t('dialog.close')"
      data-testid="export-preflight-missing-modal"
      @close="controller.closePreflightModal()"
    >
      <template #footer>
        <button
          type="button"
          class="ec-btn"
          data-testid="export-preflight-continue"
          @click="controller.continueExportIgnoringMissing()"
        >
          {{ t('exportFeedback.preflight.continueBtn') }}
        </button>
        <button
          type="button"
          class="ec-btn ec-btn--primary"
          data-testid="export-preflight-fix"
          @click="controller.fixMissingBeforeExport()"
        >
          {{ t('exportFeedback.preflight.fixFirstBtn') }}
        </button>
      </template>
    </InkModal>

    <InkModal
      :open="failureModal.visible"
      size="sm"
      :title="t('documentExport.failure.title', { format: formatLabel(failureModal.format) })"
      :subtitle="failureSummaryText"
      :close-aria-label="t('dialog.close')"
      @close="controller.closeFailureModal()"
    >
      <div class="ec-failure-body">
        <div
          v-if="failureModal.filePath"
          class="ec-path-chip"
        >
          {{ failureModal.filePath }}
        </div>
        <details
          v-if="failureTechnicalDetail"
          class="ec-stderr-details"
        >
          <summary>{{ t('documentExport.failure.stderrSummary') }}</summary>
          <pre class="ec-stderr-pre">{{ failureTechnicalDetail }}</pre>
        </details>
      </div>
      <template #footer>
        <button
          type="button"
          class="ec-btn"
          @click="handleCopyError"
        >
          {{ copiedError ? t('documentExport.failure.copiedBtn') : t('documentExport.failure.copyBtn') }}
        </button>
        <button
          v-if="hasMissingIssues"
          type="button"
          class="ec-btn"
          data-testid="export-failure-view-issues"
          @click="handleViewMissingIssues"
        >
          {{ t('exportFeedback.failure.viewIssuesBtn') }}
        </button>
        <button
          type="button"
          class="ec-btn"
          data-testid="export-failure-choose-location"
          @click="controller.chooseAnotherLocationAndExport()"
        >
          {{ t('exportFeedback.failure.chooseLocationBtn') }}
        </button>
        <button
          type="button"
          class="ec-btn ec-btn--primary"
          data-testid="export-failure-retry"
          @click="controller.retryExport()"
        >
          {{ t('exportFeedback.failure.retryBtn') }}
        </button>
      </template>
    </InkModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import type { DocumentExportFormat } from '@shared/types/documentExport'
import type { createDocumentExportController } from '@/services/documentExport'
import { useEditorStore } from '@/store/editor'
import { imageInsertionCoordinator } from '@/services/imageInsertionCoordinator'
import { useExportBackgroundToast } from './useExportBackgroundToast'

const TOAST_AUTO_DISMISS_MS = 10_000

const props = defineProps<{
  controller: ReturnType<typeof createDocumentExportController>
}>()

const { t } = useI18n()
const editorStore = useEditorStore()
const bgToast = useExportBackgroundToast()
const copiedError = ref(false)
let docDismissTimer: ReturnType<typeof setTimeout> | null = null
let copyTimer: ReturnType<typeof setTimeout> | null = null

const docToast = computed(() => props.controller.state.toast)
const failureModal = computed(() => props.controller.state.failureModal)
const preflightModal = computed(() => props.controller.state.preflightModal)
const hasMissingIssues = computed(
  () => imageInsertionCoordinator.getMissingImagesForTab(editorStore.currentFile?.id).length > 0
)

const formatLabel = (format: DocumentExportFormat): string =>
  t(`documentExport.formats.${format}`)

const getBaseName = (filePath: string): string => {
  if (!filePath) return ''
  if (window.path?.basename) return window.path.basename(filePath)
  return filePath.split(/[\\/]/).pop() ?? filePath
}

const activeToast = computed(() => {
  const custom = bgToast.toastState.value
  if (custom) {
    return {
      source: 'custom' as const,
      kind: custom.kind,
      title:
        custom.kind === 'progress'
          ? t('exportCenter.toast.exporting', { format: custom.formatLabel })
          : custom.kind === 'success'
            ? t('exportCenter.toast.completed', { format: custom.formatLabel })
            : t('exportCenter.toast.failed', { format: custom.formatLabel }),
      description: custom.description,
      filePath: custom.filePath,
      progressPercent: custom.progressPercent,
      testId:
        custom.kind === 'progress'
          ? 'export-bg-progress-toast'
          : custom.kind === 'success'
            ? 'export-bg-success-toast'
            : 'export-bg-error-toast'
    }
  }

  const doc = docToast.value
  if (!doc) return null
  const label = formatLabel(doc.format)
  if (doc.kind === 'progress') {
    return {
      source: 'doc' as const,
      kind: 'progress' as const,
      title: t('exportCenter.toast.exporting', { format: label }),
      description: getBaseName(doc.filePath) || t('exportCenter.toast.runningInBackground'),
      filePath: doc.filePath,
      progressPercent: 45,
      testId: 'doc-export-progress-toast'
    }
  }
  return {
    source: 'doc' as const,
    kind: 'success' as const,
    title: t('exportCenter.toast.completed', { format: label }),
    description: doc.filePath,
    filePath: doc.filePath,
    progressPercent: 100,
    testId: 'doc-export-success-toast'
  }
})

const clearDocTimer = (): void => {
  if (docDismissTimer) {
    clearTimeout(docDismissTimer)
    docDismissTimer = null
  }
}

const startDocTimer = (): void => {
  clearDocTimer()
  if (docToast.value?.kind !== 'success') return
  docDismissTimer = setTimeout(() => {
    props.controller.dismissToast()
  }, TOAST_AUTO_DISMISS_MS)
}

watch(
  () => [docToast.value?.kind ?? null, docToast.value?.filePath ?? null] as const,
  ([kind]) => {
    if (kind === 'success') startDocTimer()
    else clearDocTimer()
  },
  { immediate: true }
)

const handleMouseEnter = (): void => {
  if (activeToast.value?.source === 'custom') {
    bgToast.pauseExportBackgroundToast()
  } else {
    clearDocTimer()
  }
}

const handleMouseLeave = (): void => {
  if (activeToast.value?.source === 'custom') {
    bgToast.resumeExportBackgroundToast()
  } else {
    startDocTimer()
  }
}

const handleDismiss = (): void => {
  if (activeToast.value?.source === 'custom') {
    bgToast.dismissExportBackgroundToast()
  } else {
    clearDocTimer()
    props.controller.dismissToast()
  }
}

const handleShowInFolder = (): void => {
  if (activeToast.value?.source === 'custom') {
    if (activeToast.value.filePath) {
      window.electron?.shell?.showItemInFolder(activeToast.value.filePath)
    }
  } else {
    props.controller.showExportedInFolder()
  }
}

const handleOpenFile = (): void => {
  if (activeToast.value?.source === 'custom') {
    if (activeToast.value.filePath) {
      window.electron?.shell?.openPath(activeToast.value.filePath)?.catch(() => undefined)
    }
  } else {
    props.controller.openExportedFile().catch(() => undefined)
  }
}

const handleViewMissingIssues = (): void => {
  props.controller.closeFailureModal()
  props.controller.fixMissingBeforeExport()
}

const failureSummaryText = computed(() => {
  const f = failureModal.value
  switch (f.errorCode) {
    case 'busy':
      return t('documentExport.failure.summaryBusy')
    case 'timeout':
      return t('documentExport.failure.summaryTimeout')
    case 'permission':
      return t('documentExport.failure.summaryPermission')
    case 'limit-exceeded':
      return t('documentExport.failure.summaryLimit')
    case 'nonzero-exit':
      return t('documentExport.failure.summaryNonzeroExit', {
        code: typeof f.exitCode === 'number' ? f.exitCode : '?'
      })
    case 'io-error':
      return t('documentExport.failure.summaryIo')
    default:
      return t('documentExport.failure.summaryUnknown')
  }
})

const failureTechnicalDetail = computed(() => {
  const f = failureModal.value
  if (f.stderr?.trim()) return f.stderr.trim()
  if (f.message?.trim()) return f.message.trim()
  return ''
})

const handleCopyError = async (): Promise<void> => {
  try {
    await props.controller.copyFailureDetails()
    copiedError.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copiedError.value = false
    }, 1500)
  } catch {
    copiedError.value = false
  }
}

onBeforeUnmount(() => {
  clearDocTimer()
  if (copyTimer) {
    clearTimeout(copyTimer)
    copyTimer = null
  }
})
</script>

<style scoped>
.ec-bg-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: var(--z-toast, 180);
  width: 356px;
  max-width: calc(100vw - 32px);
  background: var(--surface-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: var(--font-family-ui);
}

.ec-bg-toast__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.ec-bg-toast__copy {
  min-width: 0;
  flex: 1;
}

.ec-bg-toast__title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.ec-bg-toast__desc {
  margin: 3px 0 0 24px;
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-toast-badge {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  flex: 0 0 16px;
}

.ec-toast-badge.is-ok {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.ec-toast-badge.is-err {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.ec-spinner {
  width: 15px;
  height: 15px;
  border: 2px solid var(--border-default);
  border-top-color: var(--color-accent);
  border-radius: 50%;
  flex: 0 0 15px;
  animation: ec-spin 750ms linear infinite;
}

@keyframes ec-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ec-spinner {
    animation: none;
  }
}

.ec-toast-close {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex: 0 0 24px;
}

.ec-toast-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ec-toast-close:focus-visible,
.ec-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ec-meter-track {
  height: 6px;
  border-radius: 99px;
  background: var(--border-subtle);
  overflow: hidden;
}

.ec-meter-fill {
  height: 100%;
  border-radius: 99px;
  background: var(--color-accent);
  transition: width 240ms ease;
}

.ec-bg-toast__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-left: 24px;
}

.ec-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.ec-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.ec-btn--xs {
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
}

.ec-btn--primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.ec-btn--primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.ec-failure-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ec-path-chip {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-family: var(--font-family-mono);
  font-size: 11.5px;
  color: var(--text-secondary);
  word-break: break-all;
}

.ec-stderr-details {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  padding: 8px 10px;
  font-size: 12px;
}

.ec-stderr-pre {
  margin: 8px 0 0;
  max-height: 160px;
  overflow: auto;
  font-family: var(--font-family-mono);
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
