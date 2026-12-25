<template>
  <div class="typst-export-layer">
    <!-- Non-blocking Success Toast -->
    <div
      v-if="successToast"
      class="te-toast"
      data-testid="typst-export-success-toast"
      role="status"
      aria-live="polite"
      @mouseenter="pauseToastTimer"
      @mouseleave="resumeToastTimer"
    >
      <div class="te-toast__main">
        <div class="te-toast__title">
          <span
            class="te-success-mark"
            aria-hidden="true"
          >
            ✓
          </span>
          <span>{{ t('export.typstPdf.toastSuccess') }}</span>
        </div>
        <p class="te-toast__desc">
          {{ successToast.filePath }}
        </p>
      </div>
      <div class="te-toast__actions">
        <button
          type="button"
          class="te-btn te-btn--secondary te-btn--sm"
          data-testid="typst-export-show-in-folder"
          @click="handleShowInFolder"
        >
          {{ t('documentExport.success.showInFolder') }}
        </button>
        <button
          type="button"
          class="te-toast__close"
          data-testid="typst-export-toast-close"
          :aria-label="t('dialog.close')"
          @click="dismissSuccessToast"
        >
          ×
        </button>
      </div>
    </div>

    <!-- Typst PDF Template & Options Modal -->
    <div
      v-if="visible"
      class="te-modal-backdrop"
      data-testid="typst-export-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="te-modal-title"
      @click.self="closeModal"
    >
      <div class="te-modal-card">
        <header class="te-modal-head">
          <div class="te-modal-head-text">
            <h3 id="te-modal-title">
              {{ t('export.typstPdf.title') }}
            </h3>
            <span
              v-if="probe?.available"
              class="te-version-chip"
              data-testid="typst-export-version"
            >
              Typst {{ probe.version || 'CLI' }}
            </span>
          </div>
          <button
            type="button"
            class="te-modal-close"
            data-testid="typst-export-close"
            :aria-label="t('dialog.close')"
            :disabled="exporting"
            @click="closeModal"
          >
            ×
          </button>
        </header>

        <div class="te-modal-body">
          <!-- Missing Typst CLI Banner -->
          <div
            v-if="probe && !probe.available"
            class="te-cli-banner"
            data-testid="typst-export-cli-missing"
            role="status"
            aria-live="polite"
          >
            <div class="te-cli-banner__text">
              <span
                class="te-cli-banner__icon"
                aria-hidden="true"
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
                >
                  <path d="M8 2.25 14.25 13.25H1.75L8 2.25Z" />
                  <path d="M8 6.25v3.25M8 11.5h.01" />
                </svg>
              </span>
              <span>{{ t('export.typstPdf.cliMissing') }}</span>
            </div>
            <div class="te-cli-banner__actions">
              <button
                type="button"
                class="te-btn te-btn--secondary te-btn--sm"
                data-testid="typst-export-install-guide"
                @click="openInstallGuide"
              >
                {{ t('diagram.installGuide') }}
              </button>
              <button
                type="button"
                class="te-btn te-btn--secondary te-btn--sm"
                data-testid="typst-export-recheck"
                :disabled="checkingCli"
                :class="{ 'is-loading': checkingCli }"
                @click="refreshProbe"
              >
                {{ checkingCli ? t('diagram.rechecking') : t('diagram.recheck') }}
              </button>
            </div>
          </div>

          <!-- Template Picker (3 horizontal radio cards) -->
          <section class="te-section">
            <span class="te-section__label">{{ t('export.typstPdf.templateLabel') }}</span>
            <div
              class="te-template-grid"
              role="radiogroup"
              :aria-label="t('export.typstPdf.templateLabel')"
            >
              <button
                v-for="tpl in TEMPLATE_OPTIONS"
                :key="tpl.id"
                type="button"
                role="radio"
                class="te-template-card"
                :class="{ 'is-selected': selectedTemplate === tpl.id }"
                :aria-checked="selectedTemplate === tpl.id"
                :data-testid="`typst-template-${tpl.id}`"
                @click="selectedTemplate = tpl.id"
              >
                <span class="te-template-card__title">{{ t(tpl.titleKey) }}</span>
                <span class="te-template-card__desc">{{ t(tpl.descKey) }}</span>
              </button>
            </div>
          </section>

          <!-- Page Options -->
          <section class="te-options-row">
            <div class="te-option-group">
              <span class="te-section__label">{{ t('export.typstPdf.paperSizeLabel') }}</span>
              <div
                class="te-segmented"
                role="radiogroup"
                :aria-label="t('export.typstPdf.paperSizeLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  class="te-seg-btn"
                  :class="{ 'is-active': paperSize === 'a4' }"
                  :aria-checked="paperSize === 'a4'"
                  data-testid="typst-paper-a4"
                  @click="paperSize = 'a4'"
                >
                  A4
                </button>
                <button
                  type="button"
                  role="radio"
                  class="te-seg-btn"
                  :class="{ 'is-active': paperSize === 'us-letter' }"
                  :aria-checked="paperSize === 'us-letter'"
                  data-testid="typst-paper-letter"
                  @click="paperSize = 'us-letter'"
                >
                  Letter
                </button>
              </div>
            </div>

            <div class="te-option-group">
              <span class="te-section__label">{{ t('export.typstPdf.marginLabel') }}</span>
              <div
                class="te-segmented"
                role="radiogroup"
                :aria-label="t('export.typstPdf.marginLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  class="te-seg-btn"
                  :class="{ 'is-active': marginPreset === 'normal' }"
                  :aria-checked="marginPreset === 'normal'"
                  data-testid="typst-margin-normal"
                  @click="marginPreset = 'normal'"
                >
                  {{ t('export.typstPdf.marginNormal') }}
                </button>
                <button
                  type="button"
                  role="radio"
                  class="te-seg-btn"
                  :class="{ 'is-active': marginPreset === 'compact' }"
                  :aria-checked="marginPreset === 'compact'"
                  data-testid="typst-margin-compact"
                  @click="marginPreset = 'compact'"
                >
                  {{ t('export.typstPdf.marginCompact') }}
                </button>
              </div>
            </div>
          </section>

          <!-- Compile / Export Failure Diagnostics -->
          <div
            v-if="failure"
            class="te-failure-box"
            data-testid="typst-export-failure"
            role="alert"
          >
            <div class="te-failure-box__head">
              <span class="te-failure-box__msg">{{ failure.message }}</span>
              <button
                type="button"
                class="te-btn te-btn--secondary te-btn--sm"
                data-testid="typst-export-copy-error"
                @click="copyFailureDetails"
              >
                {{ copiedError ? t('documentExport.failure.copiedBtn') : t('documentExport.failure.copyBtn') }}
              </button>
            </div>
            <details
              v-if="failure.stderr"
              class="te-failure-details"
            >
              <summary>{{ t('diagram.stderr') }}</summary>
              <pre class="te-failure-stderr">{{ failure.stderr }}</pre>
            </details>
          </div>
        </div>

        <footer class="te-modal-foot">
          <button
            type="button"
            class="te-btn te-btn--ghost"
            data-testid="typst-export-cancel"
            :disabled="exporting"
            @click="closeModal"
          >
            {{ t('dialog.cancel') }}
          </button>
          <button
            type="button"
            class="te-btn te-btn--primary"
            data-testid="typst-export-submit"
            :disabled="exporting || !probe?.available"
            @click="handleExport"
          >
            {{ exporting ? t('export.typstPdf.exportingBtn') : t('export.typstPdf.exportBtn') }}
          </button>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import {
  TYPST_INSTALL_URL,
  type TypstCliProbeResult,
  type TypstMarginPreset,
  type TypstPaperSize,
  type TypstTemplateId
} from '@shared/types/typstExport'

const TEMPLATE_OPTIONS: Array<{
  id: TypstTemplateId
  titleKey: string
  descKey: string
}> = [
  {
    id: 'clean',
    titleKey: 'export.typstPdf.templates.clean',
    descKey: 'export.typstPdf.templateDesc.clean'
  },
  {
    id: 'academic',
    titleKey: 'export.typstPdf.templates.academic',
    descKey: 'export.typstPdf.templateDesc.academic'
  },
  {
    id: 'whitepaper',
    titleKey: 'export.typstPdf.templates.whitepaper',
    descKey: 'export.typstPdf.templateDesc.whitepaper'
  }
]

const { t } = useI18n()
const editorStore = useEditorStore()

const visible = ref(false)
const checkingCli = ref(false)
const exporting = ref(false)
const probe = ref<TypstCliProbeResult | null>(null)
const selectedTemplate = ref<TypstTemplateId>('clean')
const paperSize = ref<TypstPaperSize>('a4')
const marginPreset = ref<TypstMarginPreset>('normal')
const failure = ref<{ message: string; stderr: string } | null>(null)
const copiedError = ref(false)
const successToast = ref<{ filePath: string } | null>(null)

let toastTimer: ReturnType<typeof setTimeout> | null = null

const clearToastTimer = (): void => {
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
}

const scheduleToastDismiss = (): void => {
  clearToastTimer()
  toastTimer = setTimeout(() => {
    successToast.value = null
  }, 6000)
}

const pauseToastTimer = (): void => {
  clearToastTimer()
}

const resumeToastTimer = (): void => {
  if (successToast.value) scheduleToastDismiss()
}

const dismissSuccessToast = (): void => {
  clearToastTimer()
  successToast.value = null
}

const refreshProbe = async (): Promise<void> => {
  if (checkingCli.value) return
  checkingCli.value = true
  try {
    probe.value = await window.typstExport.probe(true)
  } catch {
    probe.value = {
      available: false,
      executablePath: null,
      version: null,
      source: 'missing',
      installUrl: TYPST_INSTALL_URL
    }
  } finally {
    checkingCli.value = false
  }
}

const openModal = (): void => {
  failure.value = null
  copiedError.value = false
  visible.value = true
  refreshProbe().catch(() => undefined)
}

const closeModal = (): void => {
  if (exporting.value) return
  visible.value = false
}

const openInstallGuide = (): void => {
  const url = probe.value?.installUrl || TYPST_INSTALL_URL
  window.electron.shell.openExternal(url)
}

const handleShowInFolder = (): void => {
  if (!successToast.value?.filePath) return
  window.electron.shell.showItemInFolder(successToast.value.filePath)
}

const copyFailureDetails = async (): Promise<void> => {
  if (!failure.value) return
  const text = [failure.value.message, failure.value.stderr].filter(Boolean).join('\n\n')
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  } else {
    window.electron.clipboard.writeText(text)
  }
  copiedError.value = true
}

const handleExport = async (): Promise<void> => {
  if (exporting.value || !probe.value?.available) return
  const file = editorStore.currentFile
  if (!file) return

  exporting.value = true
  failure.value = null
  copiedError.value = false
  try {
    editorStore.flushActiveEditorForSave()
    const markdown =
      documentRevisionSnapshots.readMarkdown(
        file.id,
        documentRevisionSnapshots.currentRevision(file.id)
      ) ?? file.markdown

    const res = await window.typstExport.exportPdf({
      tabId: file.id,
      markdown,
      pathname: file.pathname ?? null,
      title: file.filename ?? null,
      template: selectedTemplate.value,
      paperSize: paperSize.value,
      margin: marginPreset.value
    })

    if (res.canceled) return
    if (res.ok && res.filePath) {
      visible.value = false
      successToast.value = { filePath: res.filePath }
      scheduleToastDismiss()
      return
    }

    if (res.errorCode === 'typst-missing') {
      await refreshProbe()
      return
    }

    failure.value = {
      message: res.message || t('export.typstPdf.exportFailed'),
      stderr: res.stderr || ''
    }
  } finally {
    exporting.value = false
  }
}

const handleKeyDown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape' && visible.value) {
    event.preventDefault()
    closeModal()
  }
}

onMounted(() => {
  bus.on('open-typst-export', openModal)
  window.addEventListener('keydown', handleKeyDown)
})

onBeforeUnmount(() => {
  bus.off('open-typst-export', openModal)
  window.removeEventListener('keydown', handleKeyDown)
  clearToastTimer()
})
</script>

<style scoped>
.te-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--overlay-backdrop);
}

.te-modal-card {
  width: min(440px, calc(100vw - 24px));
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
  overflow: hidden;
}

.te-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.te-modal-head-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.te-modal-head-text h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.te-version-chip {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
}

.te-modal-close {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 18px;
  line-height: 1;
  width: 26px;
  height: 26px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.te-modal-close:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.te-modal-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 16px;
}

.te-cli-banner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}

.te-cli-banner__text {
  display: flex;
  align-items: center;
  gap: 6px;
}

.te-cli-banner__actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.te-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.te-section__label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.te-template-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.te-template-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px;
  text-align: left;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
  cursor: pointer;
  transition: background var(--motion-fast), border-color var(--motion-fast);
}

.te-template-card:hover {
  background: var(--surface-hover);
}

.te-template-card.is-selected {
  background: var(--color-accent-soft);
  border-color: var(--border-focus);
  color: var(--color-accent-text);
}

.te-template-card__title {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
}

.te-template-card__desc {
  font-size: 11px;
  line-height: 1.3;
  color: var(--text-tertiary);
}

.te-options-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.te-option-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.te-segmented {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 2px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
}

.te-seg-btn {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.te-seg-btn.is-active {
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.te-failure-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}

.te-failure-box__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.te-failure-box__msg {
  min-width: 0;
  word-break: break-word;
}

.te-failure-details summary {
  cursor: pointer;
  font-size: 11px;
}

.te-failure-stderr {
  margin: 6px 0 0;
  padding: 8px;
  max-height: 7.5em;
  overflow: auto;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-word;
}

.te-modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.te-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 500;
  border-radius: var(--radius-md);
  cursor: pointer;
  border: 1px solid transparent;
}

.te-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.te-btn.is-loading {
  cursor: progress;
}

.te-btn--sm {
  padding: 4px 8px;
  font-size: 11px;
}

.te-btn--ghost {
  background: transparent;
  color: var(--text-secondary);
}

.te-btn--ghost:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.te-btn--secondary {
  background: var(--surface-elevated);
  border-color: var(--border-subtle);
  color: var(--text-primary);
}

.te-btn--secondary:hover:not(:disabled) {
  background: var(--surface-hover);
}

.te-btn--primary {
  background: var(--color-accent-solid);
  color: #ffffff;
}

.te-btn--primary:hover:not(:disabled) {
  filter: brightness(0.95);
}

.te-toast {
  position: fixed;
  right: 20px;
  bottom: 38px;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 420px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
}

.te-toast__main {
  min-width: 0;
  flex: 1;
}

.te-toast__title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.te-success-mark {
  color: var(--color-success-text);
}

.te-toast__desc {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.te-toast__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.te-toast__close {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

@media (prefers-reduced-motion: reduce) {
  .te-template-card {
    transition: none;
  }
}
</style>
