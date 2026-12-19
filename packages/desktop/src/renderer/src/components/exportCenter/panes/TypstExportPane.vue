<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('exportCenter.typst.title') }}</h3>
        <p>{{ t('exportCenter.typst.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-stack">
      <div
        v-if="probe && !probe.available"
        class="ec-cli-guide-card"
        data-testid="ec-typst-missing-card"
        role="status"
      >
        <div class="ec-cli-guide-head">
          <span
            class="ec-cli-guide-icon"
            aria-hidden="true"
          >
            !
          </span>
          <div>
            <h4 class="ec-cli-guide-title">
              {{ t('exportCenter.typst.missingTitle') }}
            </h4>
            <p class="ec-cli-guide-desc">
              {{ t('exportCenter.typst.missingDesc') }}
            </p>
          </div>
        </div>
        <div class="ec-cli-guide-steps">
          <span>{{ installCommand }}</span>
          <button
            type="button"
            class="ec-btn ec-btn--xs"
            data-testid="ec-typst-copy-cmd"
            @click="copyInstallCommand"
          >
            {{ copiedCmd ? t('exportCenter.common.copied') : t('exportCenter.common.copyCommand') }}
          </button>
        </div>
        <div class="ec-cli-guide-actions">
          <button
            type="button"
            class="ec-btn ec-btn--sm ec-btn--primary"
            data-testid="ec-typst-recheck"
            :disabled="checkingCli"
            @click="refreshProbe"
          >
            {{ checkingCli ? t('diagram.rechecking') : t('diagram.recheck') }}
          </button>
          <button
            type="button"
            class="ec-btn ec-btn--sm"
            data-testid="ec-typst-install-guide"
            @click="openInstallGuide"
          >
            {{ t('exportCenter.common.viewInstallGuide') }}
          </button>
        </div>
      </div>

      <div
        v-else-if="probe?.available"
        class="ec-cli-ready-bar"
        data-testid="ec-typst-ready-bar"
      >
        <span>✓ {{ t('exportCenter.typst.readyText', { version: probe.version || '0.12' }) }}</span>
        <span style="font-size: 11.5px; opacity: 0.85;">{{ t('exportCenter.typst.readyExtra') }}</span>
      </div>

      <div
        class="ec-stack"
        :class="{ 'ec-muted-block': probe && !probe.available }"
      >
        <div class="ec-field">
          <span class="ec-field-label">{{ t('export.typstPdf.templateLabel') }}</span>
          <div
            class="ec-card-grid-3"
            role="radiogroup"
            :aria-label="t('export.typstPdf.templateLabel')"
          >
            <button
              v-for="tpl in TEMPLATE_OPTIONS"
              :key="tpl.id"
              type="button"
              role="radio"
              class="ec-choice-card"
              :class="{ 'is-selected': selectedTemplate === tpl.id }"
              :aria-checked="selectedTemplate === tpl.id"
              :data-testid="`typst-template-${tpl.id}`"
              @click="selectedTemplate = tpl.id"
            >
              <span class="ec-choice-card__title">{{ t(tpl.titleKey) }}</span>
              <span class="ec-choice-card__desc">{{ t(tpl.descKey) }}</span>
            </button>
          </div>
        </div>

        <div class="ec-two-col-equal">
          <div class="ec-field">
            <span class="ec-field-label">{{ t('export.typstPdf.paperSizeLabel') }}</span>
            <div
              class="ec-segmented"
              role="radiogroup"
              :aria-label="t('export.typstPdf.paperSizeLabel')"
            >
              <button
                type="button"
                role="radio"
                class="ec-seg-btn"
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
                class="ec-seg-btn"
                :class="{ 'is-active': paperSize === 'us-letter' }"
                :aria-checked="paperSize === 'us-letter'"
                data-testid="typst-paper-letter"
                @click="paperSize = 'us-letter'"
              >
                Letter
              </button>
            </div>
          </div>

          <div class="ec-field">
            <span class="ec-field-label">{{ t('export.typstPdf.marginLabel') }}</span>
            <div
              class="ec-segmented"
              role="radiogroup"
              :aria-label="t('export.typstPdf.marginLabel')"
            >
              <button
                type="button"
                role="radio"
                class="ec-seg-btn"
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
                class="ec-seg-btn"
                :class="{ 'is-active': marginPreset === 'compact' }"
                :aria-checked="marginPreset === 'compact'"
                data-testid="typst-margin-compact"
                @click="marginPreset = 'compact'"
              >
                {{ t('export.typstPdf.marginCompact') }}
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="failure"
          class="ec-typst-failure"
          data-testid="typst-export-failure"
          role="alert"
        >
          <div class="ec-typst-failure__head">
            <span>{{ failure.message }}</span>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              data-testid="typst-export-copy-error"
              @click="copyFailureDetails"
            >
              {{ copiedError ? t('documentExport.failure.copiedBtn') : t('documentExport.failure.copyBtn') }}
            </button>
          </div>
          <details
            v-if="failure.stderr"
            class="ec-typst-stderr-wrap"
          >
            <summary>{{ t('diagram.stderr') }}</summary>
            <pre class="ec-typst-stderr">{{ failure.stderr }}</pre>
          </details>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import { useEditorStore } from '@/store/editor'
import {
  TYPST_INSTALL_URL,
  type TypstCliProbeResult,
  type TypstMarginPreset,
  type TypstPaperSize,
  type TypstTemplateId
} from '@shared/types/typstExport'
import type { ExportCenterFooterContext } from '../types'
import { showExportProgressToast, showExportSuccessToast } from '../useExportBackgroundToast'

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

const props = defineProps<{
  active: boolean
}>()

const emit = defineEmits<{
  'close-modal': []
}>()

const { t } = useI18n()
const editorStore = useEditorStore()

const checkingCli = ref(false)
const exporting = ref(false)
const probe = ref<TypstCliProbeResult | null>(null)
const selectedTemplate = ref<TypstTemplateId>('academic')
const paperSize = ref<TypstPaperSize>('a4')
const marginPreset = ref<TypstMarginPreset>('normal')
const failure = ref<{ message: string; stderr: string } | null>(null)
const copiedCmd = ref(false)
const copiedError = ref(false)

const installCommand = computed(() => {
  const plat = String(window.inkiva?.platform ?? navigator.platform ?? '').toLowerCase()
  if (plat.includes('win')) return 'winget install Typst.Typst'
  if (plat.includes('linux')) return 'cargo install typst-cli'
  return 'brew install typst'
})

const refreshProbe = async (): Promise<void> => {
  if (checkingCli.value) return
  checkingCli.value = true
  try {
    probe.value = await window.typstExport?.probe(true)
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

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      failure.value = null
      copiedError.value = false
      refreshProbe().catch(() => {})
    }
  },
  { immediate: true }
)

const copyInstallCommand = async (): Promise<void> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(installCommand.value)
    } else {
      window.electron?.clipboard?.writeText(installCommand.value)
    }
    copiedCmd.value = true
    setTimeout(() => {
      copiedCmd.value = false
    }, 1500)
  } catch {
    // ignore clipboard errors
  }
}

const openInstallGuide = (): void => {
  const url = probe.value?.installUrl || TYPST_INSTALL_URL
  window.electron?.shell?.openExternal(url).catch(() => {})
}

const copyFailureDetails = async (): Promise<void> => {
  if (!failure.value) return
  const text = [failure.value.message, failure.value.stderr].filter(Boolean).join('\n\n')
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  } else {
    window.electron?.clipboard?.writeText(text)
  }
  copiedError.value = true
}

const executePrimary = async (): Promise<void> => {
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

    showExportProgressToast({
      formatLabel: t('exportCenter.formats.typst.name'),
      description: file.filename || 'document.pdf',
      progressPercent: 40
    })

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
      emit('close-modal')
      showExportSuccessToast({
        formatLabel: t('exportCenter.formats.typst.name'),
        description: res.filePath,
        filePath: res.filePath
      })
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

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText:
    probe.value && !probe.value.available
      ? t('exportCenter.typst.footerMissing')
      : t('exportCenter.typst.footerReady'),
  isWarning: Boolean(probe.value && !probe.value.available),
  primaryLabel: exporting.value
    ? t('export.typstPdf.exportingBtn')
    : t('exportCenter.formats.typst.action'),
  primaryDisabled: exporting.value || !probe.value?.available,
  primaryBusy: exporting.value
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-typst-failure {
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  padding: 10px 12px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ec-typst-failure__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ec-typst-stderr-wrap summary {
  cursor: pointer;
  font-size: 11.5px;
}

.ec-typst-stderr {
  margin: 6px 0 0;
  padding: 8px;
  max-height: 120px;
  overflow: auto;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-family: var(--font-family-mono);
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
