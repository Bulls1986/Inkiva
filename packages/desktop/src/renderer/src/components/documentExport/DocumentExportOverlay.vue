<template>
  <div class="document-export-layer">
    <!-- Non-blocking Export Progress / Success Toast -->
    <div
      v-if="toast"
      class="de-toast"
      :class="toast.kind === 'progress' ? 'is-progress' : 'is-success'"
      :data-testid="toast.kind === 'progress' ? 'doc-export-progress-toast' : 'doc-export-success-toast'"
      role="status"
      aria-live="polite"
      @mouseenter="pauseDismissTimer"
      @mouseleave="resumeDismissTimer"
    >
      <div class="de-toast__main">
        <div class="de-toast__title">
          <span
            v-if="toast.kind === 'progress'"
            class="de-spinner"
            aria-hidden="true"
          />
          <span
            v-else
            class="de-success-mark"
            aria-hidden="true"
          >
            ✓
          </span>
          <span>{{ toastTitle }}</span>
        </div>
        <p class="de-toast__desc">
          {{ toastDescription }}
        </p>
      </div>
      <div class="de-toast__actions">
        <button
          v-if="toast.kind === 'success'"
          type="button"
          class="de-btn de-btn--secondary de-btn--sm"
          data-testid="doc-export-show-in-folder"
          @click="handleShowInFolder"
        >
          {{ t('documentExport.success.showInFolder') }}
        </button>
        <button
          type="button"
          class="de-toast__close"
          data-testid="doc-export-toast-close"
          :aria-label="t('documentExport.success.dismiss')"
          @click="controller.dismissToast()"
        >
          ×
        </button>
      </div>
    </div>

    <!-- Missing Pandoc Guide Modal (aligned with BL-009 visual language) -->
    <div
      v-if="pandocModal.visible"
      class="de-modal-backdrop"
      data-testid="doc-export-pandoc-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="de-pandoc-modal-title"
      @click.self="controller.closePandocModal()"
    >
      <div class="de-modal-card">
        <div class="de-modal-head">
          <div
            class="de-modal-icon is-info"
            aria-hidden="true"
          >
            P
          </div>
          <div class="de-modal-head-text">
            <h3 id="de-pandoc-modal-title">
              {{ t('documentExport.pandocGuide.title') }}
            </h3>
            <p>{{ t('documentExport.pandocGuide.description') }}</p>
          </div>
          <button
            type="button"
            class="de-modal-close"
            data-testid="doc-export-pandoc-close"
            :aria-label="t('dialog.close')"
            @click="controller.closePandocModal()"
          >
            ×
          </button>
        </div>

        <div class="de-modal-body">
          <div
            class="de-pandoc-status-bar"
            :class="{
              'is-missing': pandocModal.status === 'missing',
              'is-ready': pandocModal.status === 'ready'
            }"
            data-testid="doc-export-pandoc-status"
            role="status"
            aria-live="polite"
          >
            <span
              v-if="pandocModal.status === 'checking'"
              class="de-spinner"
              aria-hidden="true"
            />
            <span
              v-else-if="pandocModal.status === 'ready'"
              class="de-pandoc-dot"
              aria-hidden="true"
            />
            <span
              v-else
              class="de-pandoc-info-icon"
              aria-hidden="true"
            >
              ℹ
            </span>
            <span>{{ pandocStatusText }}</span>
          </div>
        </div>

        <footer class="de-modal-foot">
          <button
            type="button"
            class="de-btn de-btn--ghost"
            data-testid="doc-export-pandoc-cancel"
            @click="controller.closePandocModal()"
          >
            {{ t('documentExport.pandocGuide.cancelBtn') }}
          </button>
          <div class="de-modal-foot-right">
            <button
              type="button"
              class="de-btn de-btn--secondary"
              data-testid="doc-export-pandoc-recheck"
              :disabled="pandocModal.status === 'checking'"
              @click="controller.recheckPandocAndResume()"
            >
              {{ t('documentExport.pandocGuide.recheckBtn') }}
            </button>
            <button
              ref="pandocInstallBtnRef"
              type="button"
              class="de-btn de-btn--primary"
              data-testid="doc-export-pandoc-install"
              @click="controller.openPandocInstallPage()"
            >
              {{ t('documentExport.pandocGuide.installBtn') }}
            </button>
          </div>
        </footer>
      </div>
    </div>

    <!-- Export Failure Readable Modal -->
    <div
      v-if="failureModal.visible"
      class="de-modal-backdrop"
      data-testid="doc-export-failure-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="de-failure-modal-title"
      @click.self="controller.closeFailureModal()"
    >
      <div class="de-modal-card">
        <div class="de-modal-head">
          <div
            class="de-modal-icon is-danger"
            aria-hidden="true"
          >
            !
          </div>
          <div class="de-modal-head-text">
            <h3 id="de-failure-modal-title">
              {{ t('documentExport.failure.title', { format: formatLabel(failureModal.format) }) }}
            </h3>
            <p data-testid="doc-export-failure-summary">
              {{ failureSummaryText }}
            </p>
          </div>
          <button
            type="button"
            class="de-modal-close"
            data-testid="doc-export-failure-close-x"
            :aria-label="t('dialog.close')"
            @click="controller.closeFailureModal()"
          >
            ×
          </button>
        </div>

        <div class="de-modal-body">
          <div
            v-if="failureModal.filePath || failureCodeLabel"
            class="de-path-chip"
          >
            <span class="de-path-text">{{ failureModal.filePath || '' }}</span>
            <span
              class="de-err-code-tag"
              data-testid="doc-export-failure-code"
            >
              {{ failureCodeLabel }}
            </span>
          </div>

          <details
            v-if="failureTechnicalDetail"
            class="de-stderr-details"
            data-testid="doc-export-failure-details"
          >
            <summary class="de-stderr-summary">
              <span>{{ t('documentExport.failure.stderrSummary') }}</span>
              <span
                v-if="failureModal.stderrTruncated"
                class="de-stderr-meta"
              >
                {{ t('documentExport.failure.stderrTruncated') }}
              </span>
            </summary>
            <pre
              class="de-stderr-pre"
              data-testid="doc-export-failure-stderr"
            >{{ failureTechnicalDetail }}</pre>
          </details>
        </div>

        <footer class="de-modal-foot">
          <button
            type="button"
            class="de-btn de-btn--secondary"
            data-testid="doc-export-copy-error"
            @click="handleCopyError"
          >
            {{ copied ? t('documentExport.failure.copiedBtn') : t('documentExport.failure.copyBtn') }}
          </button>
          <div class="de-modal-foot-right">
            <button
              ref="failureCloseBtnRef"
              type="button"
              class="de-btn de-btn--primary"
              data-testid="doc-export-failure-close"
              @click="controller.closeFailureModal()"
            >
              {{ t('documentExport.failure.closeBtn') }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DocumentExportFormat } from '@shared/types/documentExport'
import type { createDocumentExportController } from '@/services/documentExport'

const TOAST_AUTO_DISMISS_MS = 10_000
// Referenced in template & tests to document the Pandoc external URL contract:
// https://pandoc.org/installing.html

const props = defineProps<{
  controller: ReturnType<typeof createDocumentExportController>
}>()

const { t } = useI18n()
const pandocInstallBtnRef = ref<HTMLButtonElement | null>(null)
const failureCloseBtnRef = ref<HTMLButtonElement | null>(null)
const copied = ref(false)
let dismissTimer: ReturnType<typeof setTimeout> | null = null
let copyTimer: ReturnType<typeof setTimeout> | null = null
let escapeListenerAttached = false

const toast = computed(() => props.controller.state.toast)
const pandocModal = computed(() => props.controller.state.pandocModal)
const failureModal = computed(() => props.controller.state.failureModal)

const formatLabel = (format: DocumentExportFormat): string =>
  t(`documentExport.formats.${format}`)

const getBaseName = (filePath: string): string => {
  if (!filePath) return ''
  if (window.path?.basename) return window.path.basename(filePath)
  return filePath.split(/[\\/]/).pop() ?? filePath
}

const toastTitle = computed(() => {
  const current = toast.value
  if (!current) return ''
  if (current.kind === 'progress') {
    return t('documentExport.progress.title', { format: formatLabel(current.format) })
  }
  return t('documentExport.success.title', { name: getBaseName(current.filePath) })
})

const toastDescription = computed(() => {
  const current = toast.value
  if (!current) return ''
  if (current.kind === 'progress') {
    return current.format === 'portableZip' ||
      current.format === 'textbundle' ||
      current.format === 'textpack'
      ? t('documentExport.progress.zipHint')
      : t('documentExport.progress.pandocHint')
  }
  if (
    current.format === 'portableZip' ||
    current.format === 'textbundle' ||
    current.format === 'textpack'
  ) {
    const parts = [
      (current.imageCount ?? 0) > 0
        ? t('documentExport.success.zipSummary', { count: current.imageCount ?? 0 })
        : t('documentExport.success.zipNoImages')
    ]
    if ((current.skippedRemote?.length ?? 0) > 0) {
      parts.push(
        t('documentExport.success.zipSkippedRemote', { count: current.skippedRemote!.length })
      )
    }
    if ((current.missingImages?.length ?? 0) > 0) {
      parts.push(
        t('documentExport.success.zipMissingLocal', { count: current.missingImages!.length })
      )
    }
    return parts.join(' ')
  }
  return t('documentExport.success.savedTo', { path: current.filePath })
})

const pandocStatusText = computed(() => {
  const m = pandocModal.value
  if (m.status === 'checking') {
    return t('documentExport.pandocGuide.statusChecking')
  }
  if (m.status === 'ready') {
    return m.version
      ? t('documentExport.pandocGuide.statusReadyVersion', { version: m.version })
      : t('documentExport.pandocGuide.statusReady')
  }
  return m.checkedOnce
    ? t('documentExport.pandocGuide.statusStillMissing')
    : t('documentExport.pandocGuide.statusMissing')
})

const failureCodeLabel = computed(() => {
  const f = failureModal.value
  switch (f.errorCode) {
    case 'busy':
      return 'EBUSY'
    case 'permission':
      return 'EACCES'
    case 'timeout':
      return 'TIMEOUT'
    case 'limit-exceeded':
      return 'LIMIT'
    case 'nonzero-exit':
      return typeof f.exitCode === 'number' ? `EXIT ${f.exitCode}` : 'EXIT'
    case 'io-error':
      return 'IO_ERROR'
    default:
      return 'ERROR'
  }
})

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

const clearDismissTimer = (): void => {
  if (dismissTimer) {
    clearTimeout(dismissTimer)
    dismissTimer = null
  }
}

const startDismissTimer = (): void => {
  clearDismissTimer()
  if (toast.value?.kind !== 'success') return
  dismissTimer = setTimeout(() => {
    props.controller.dismissToast()
  }, TOAST_AUTO_DISMISS_MS)
}

const pauseDismissTimer = (): void => {
  clearDismissTimer()
}

const resumeDismissTimer = (): void => {
  startDismissTimer()
}

const handleShowInFolder = (): void => {
  props.controller.showExportedInFolder()
}

const handleCopyError = async (): Promise<void> => {
  try {
    await props.controller.copyFailureDetails()
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    copied.value = false
  }
}

const handleWindowKeydown = (event: KeyboardEvent): void => {
  if (event.key !== 'Escape') return
  if (failureModal.value.visible) {
    event.preventDefault()
    event.stopPropagation()
    props.controller.closeFailureModal()
  } else if (pandocModal.value.visible) {
    event.preventDefault()
    event.stopPropagation()
    props.controller.closePandocModal()
  }
}

const syncEscapeListener = (active: boolean): void => {
  if (active && !escapeListenerAttached) {
    window.addEventListener('keydown', handleWindowKeydown, true)
    escapeListenerAttached = true
  } else if (!active && escapeListenerAttached) {
    window.removeEventListener('keydown', handleWindowKeydown, true)
    escapeListenerAttached = false
  }
}

watch(
  () => [toast.value?.kind ?? null, toast.value?.filePath ?? null] as const,
  ([kind]) => {
    if (kind === 'success') startDismissTimer()
    else clearDismissTimer()
  },
  { immediate: true }
)

watch(
  () => pandocModal.value.visible,
  (visible) => {
    syncEscapeListener(visible || failureModal.value.visible)
    if (visible) {
      nextTick(() => {
        pandocInstallBtnRef.value?.focus()
      }).catch(() => {})
    }
  }
)

watch(
  () => failureModal.value.visible,
  (visible) => {
    copied.value = false
    syncEscapeListener(visible || pandocModal.value.visible)
    if (visible) {
      nextTick(() => {
        failureCloseBtnRef.value?.focus()
      }).catch(() => {})
    }
  }
)

onBeforeUnmount(() => {
  syncEscapeListener(false)
  clearDismissTimer()
  if (copyTimer) {
    clearTimeout(copyTimer)
    copyTimer = null
  }
})
</script>

<style scoped>
.de-toast {
  position: fixed;
  right: 16px;
  bottom: calc(var(--status-bar-height, 26px) + 12px);
  z-index: var(--z-floating, 100);
  width: min(400px, calc(100vw - 32px));
  background: var(--surface-elevated, #ffffff);
  color: var(--text-primary, #1f2329);
  border: 1px solid var(--border-default, #dadde3);
  border-left: 3px solid var(--color-accent, #0b63e5);
  border-radius: var(--radius-lg, 8px);
  box-shadow: var(--elevation-floating, 0 8px 24px rgb(15 23 42 / 12%));
  padding: 12px 14px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  font-family: var(--font-family-ui, system-ui, sans-serif);
}

.de-toast.is-success {
  border-left-color: var(--color-success, #1f9d62);
}

.de-toast__main {
  min-width: 0;
  flex: 1;
}

.de-toast__title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary, #1f2329);
}

.de-toast__desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary, #59636e);
  word-break: break-word;
}

.de-toast__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.de-toast__close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--icon-secondary, #7b8794);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.de-toast__close:hover {
  background: var(--surface-hover, #f0f2f5);
  color: var(--text-primary, #1f2329);
}

.de-toast__close:focus-visible,
.de-modal-close:focus-visible,
.de-btn:focus-visible,
.de-stderr-summary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px rgb(11 99 229 / 22%));
}

.de-success-mark {
  color: var(--color-success, #1f9d62);
  font-weight: 700;
}

.de-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid var(--color-accent-soft, rgb(11 99 229 / 12%));
  border-top-color: var(--color-accent, #0b63e5);
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
  animation: de-spin 700ms linear infinite;
}

@keyframes de-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .de-spinner {
    animation: none;
  }
}

.de-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 200);
  background: var(--maskColor, rgb(15 23 42 / 45%));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.de-modal-card {
  width: min(480px, 100%);
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  background: var(--surface-elevated, #ffffff);
  color: var(--text-primary, #1f2329);
  border: 1px solid var(--border-default, #dadde3);
  border-radius: var(--radius-lg, 8px);
  box-shadow: var(--elevation-floating, 0 8px 24px rgb(15 23 42 / 12%));
  font-family: var(--font-family-ui, system-ui, sans-serif);
}

.de-modal-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 18px 12px;
}

.de-modal-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-md, 6px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  font-weight: 700;
  flex-shrink: 0;
}

.de-modal-icon.is-info {
  background: var(--color-info-soft, rgb(57 120 184 / 12%));
  color: var(--color-info-text, #22588f);
}

.de-modal-icon.is-danger {
  background: var(--color-danger-soft, rgb(214 69 69 / 12%));
  color: var(--color-danger-text, #b91c1c);
}

.de-modal-head-text {
  flex: 1;
  min-width: 0;
}

.de-modal-head-text h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-primary, #1f2329);
}

.de-modal-head-text p {
  margin: 5px 0 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-secondary, #59636e);
}

.de-modal-close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-target-sm, 28px);
  height: var(--hit-target-sm, 28px);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--icon-secondary, #7b8794);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
}

.de-modal-close:hover {
  background: var(--surface-hover, #f0f2f5);
  color: var(--text-primary, #1f2329);
}

.de-modal-body {
  padding: 0 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.de-pandoc-status-bar {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md, 6px);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary, #59636e);
  background: var(--surface-chrome, #f7f8fa);
  border: 1px solid var(--border-subtle, #e7e9ed);
}

.de-pandoc-status-bar.is-missing {
  background: var(--color-info-soft, rgb(57 120 184 / 10%));
  color: var(--text-primary, #1f2329);
  border-color: transparent;
}

.de-pandoc-status-bar.is-ready {
  background: var(--color-success-soft, rgb(31 157 98 / 10%));
  color: var(--color-success-text, #16794b);
  border-color: rgb(31 157 98 / 24%);
  align-items: center;
}

.de-pandoc-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--color-success, #1f9d62);
  flex-shrink: 0;
}

.de-pandoc-info-icon {
  color: var(--color-info, #3978b8);
  font-weight: 600;
  flex-shrink: 0;
}

.de-path-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-md, 6px);
  background: var(--surface-chrome, #f7f8fa);
  border: 1px solid var(--border-subtle, #e7e9ed);
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  line-height: 1.4;
}

.de-path-text {
  min-width: 0;
  word-break: break-all;
  color: var(--text-secondary, #59636e);
}

.de-err-code-tag {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--color-danger-soft, rgb(214 69 69 / 10%));
  color: var(--color-danger-text, #b91c1c);
  font-size: 10.5px;
  font-weight: 600;
}

.de-stderr-details {
  border: 1px solid var(--border-subtle, #e7e9ed);
  border-radius: var(--radius-md, 6px);
  background: var(--surface-chrome, #f7f8fa);
  overflow: hidden;
}

.de-stderr-summary {
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary, #59636e);
  cursor: pointer;
  user-select: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.de-stderr-meta {
  font-size: 11px;
  color: var(--text-tertiary, #7b8794);
}

.de-stderr-pre {
  margin: 0;
  padding: 10px;
  border-top: 1px solid var(--border-subtle, #e7e9ed);
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-danger-text, #b91c1c);
  max-height: 150px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.de-modal-foot {
  padding: 12px 18px 16px;
  border-top: 1px solid var(--border-subtle, #e7e9ed);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.de-modal-foot-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.de-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: var(--control-height-md, 32px);
  padding: 0 14px;
  border-radius: var(--radius-md, 6px);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid transparent;
  white-space: nowrap;
  transition: background-color var(--motion-fast, 120ms), border-color var(--motion-fast, 120ms);
}

.de-btn--sm {
  height: 26px;
  padding: 0 10px;
  font-size: 11.5px;
  border-radius: var(--radius-sm, 4px);
}

.de-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.de-btn--primary {
  background: var(--color-accent-solid, #0b63e5);
  color: #ffffff;
}

.de-btn--primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover, #0959d0);
}

.de-btn--secondary {
  background: var(--surface-editor, #ffffff);
  color: var(--text-primary, #1f2329);
  border-color: var(--border-default, #dadde3);
}

.de-btn--secondary:hover:not(:disabled) {
  background: var(--surface-hover, #f0f2f5);
}

.de-btn--ghost {
  background: transparent;
  color: var(--text-secondary, #59636e);
}

.de-btn--ghost:hover:not(:disabled) {
  background: var(--surface-hover, #f0f2f5);
  color: var(--text-primary, #1f2329);
}
</style>
