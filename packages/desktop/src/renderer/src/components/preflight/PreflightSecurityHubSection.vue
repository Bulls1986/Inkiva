<template>
  <section
    class="pf-hub"
    data-testid="preflight-security-hub"
    :aria-label="t('preflight.hub.title')"
  >
    <div class="pf-hub-header">
      <strong class="pf-hub-heading">{{ t('preflight.hub.title') }}</strong>
      <button
        type="button"
        class="pf-hub-link-btn"
        data-testid="preflight-hub-rescan"
        :disabled="busy"
        @click="refreshHub"
      >
        {{ t('preflight.hub.rescan') }}
      </button>
    </div>

    <!-- 1. Security & Terminology Gate (BL-099 / BL-101) -->
    <div class="pf-hub-card">
      <div class="pf-hub-row">
        <span class="pf-hub-label">{{ t('preflight.hub.securityTitle') }}</span>
        <span
          class="pf-hub-pill tabular-nums"
          :class="securityRiskCount > 0 ? 'is-danger' : 'is-success'"
          data-testid="preflight-hub-risk-badge"
        >
          {{
            securityRiskCount > 0
              ? t('preflight.hub.riskCount', { count: securityRiskCount })
              : t('preflight.hub.riskClean')
          }}
        </span>
      </div>
      <div class="pf-hub-actions">
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-redact-btn"
          :disabled="isReadOnly || busy"
          @click="handleRedactSensitive"
        >
          {{ t('preflight.hub.redactSensitive') }}
        </button>
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-glossary-btn"
          :disabled="isReadOnly || busy"
          @click="handleUnifyGlossary"
        >
          {{ t('preflight.hub.unifyGlossary') }}
        </button>
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-orphans-btn"
          :disabled="isEncrypted"
          @click="handleOpenOrphanImages"
        >
          {{ t('preflight.hub.assetHygiene') }}
        </button>
      </div>
    </div>

    <!-- 2. Token-Diet & Clean Copy (BL-111 / BL-129) -->
    <div class="pf-hub-card">
      <div class="pf-hub-row">
        <span class="pf-hub-label">{{ t('preflight.hub.tokenDietTitle') }}</span>
        <span
          v-if="tokenDietSummary"
          class="pf-hub-pill is-accent tabular-nums"
          data-testid="preflight-hub-diet-badge"
        >
          {{
            t('preflight.hub.tokenSaved', {
              tokens: tokenDietSummary.savedTokens,
              percent: tokenDietSummary.savedPercent
            })
          }}
        </span>
      </div>
      <div class="pf-hub-actions">
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-copy-clean-btn"
          :disabled="isEncrypted || busy"
          @click="handleCopyCleanCopy"
        >
          {{ t('preflight.hub.copyCleanMarkdown') }}
        </button>
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-export-clean-btn"
          :disabled="isReadOnly || isEncrypted || busy"
          @click="handleExportCleanCopy"
        >
          {{ t('preflight.hub.exportCleanCopy') }}
        </button>
      </div>
    </div>

    <!-- 3. Batch EXIF Privacy Scrubbing (BL-101 / BL-129) -->
    <div class="pf-hub-card">
      <div class="pf-hub-row">
        <span class="pf-hub-label">{{ t('preflight.hub.exifTitle') }}</span>
        <span class="pf-hub-meta tabular-nums">
          {{ t('preflight.hub.exifEligibleCount', { count: bitmapStats.strippableTargets.length }) }}
        </span>
      </div>
      <div class="pf-hub-actions">
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-exif-btn"
          :disabled="isReadOnly || isEncrypted || busy || bitmapStats.strippableTargets.length === 0"
          @click="handleStripExif"
        >
          {{ t('preflight.hub.stripExifAction') }}
        </button>
      </div>
    </div>

    <!-- 4. Project Rules (.inkivarc.json) & Explicit Hook Runner (BL-130 / BL-131) -->
    <div class="pf-hub-card">
      <div class="pf-hub-row">
        <span class="pf-hub-label">{{ t('preflight.hub.rcTitle') }}</span>
        <span
          class="pf-hub-pill"
          :class="rcPillClass"
          data-testid="preflight-hub-rc-badge"
        >
          {{ rcStatusLabel }}
        </span>
      </div>
      <div
        v-if="rcStatus.status === 'error' && rcStatus.message"
        class="pf-hub-note is-danger"
      >
        {{ rcStatus.message }}
      </div>
      <div
        v-else-if="rcStatus.status === 'loaded'"
        class="pf-hub-note tabular-nums"
      >
        {{
          t('preflight.hub.rcStats', {
            glossary: rcStatus.glossaryTermsCount,
            patterns: rcStatus.sensitivePatternsCount
          })
        }}
      </div>
      <div class="pf-hub-hook-row">
        <input
          v-model="hookCommandInput"
          type="text"
          class="pf-hub-input"
          data-testid="preflight-hub-hook-input"
          :disabled="isReadOnly || isEncrypted"
          :placeholder="t('preflight.hub.hookPlaceholder')"
          :aria-label="t('preflight.hub.hookPlaceholder')"
        >
        <button
          type="button"
          class="pf-hub-btn"
          data-testid="preflight-hub-hook-btn"
          :disabled="isReadOnly || isEncrypted || busy || !hookCommandInput.trim()"
          @click="handlePrepareHook"
        >
          {{ t('preflight.hub.runHookAction') }}
        </button>
      </div>
      <div
        v-if="statusMessage"
        class="pf-hub-note"
        data-testid="preflight-hub-status"
      >
        {{ statusMessage }}
      </div>
    </div>

    <HookConfirmDialog
      :visible="hookDialogVisible"
      :running="hookRunning"
      :preview="pendingHookPreview"
      @cancel="handleHookCancel"
      @confirm="handleHookConfirm"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { usePreflightStore } from '@/store/preflight'
import { useProjectStore } from '@/store/project'
import HookConfirmDialog from './HookConfirmDialog.vue'
import {
  buildSanitizedClipboardCopy,
  collectLocalBitmapStats,
  executeConfirmedHook,
  exportSanitizedCleanCopy,
  loadInkivaRcStatus,
  prepareHookConfirmation,
  stripLocalImagesExif,
  type HookConfirmationPreview,
  type InkivaRcStatusSummary
} from './preflightExtHubState'

const { t } = useI18n()
const editorStore = useEditorStore()
const preflightStore = usePreflightStore()
const projectStore = useProjectStore()

const { pipelineReport, lastTokenDiet } = storeToRefs(preflightStore)
const busy = ref(false)
const statusMessage = ref('')
const hookCommandInput = ref('')
const hookDialogVisible = ref(false)
const hookRunning = ref(false)
const pendingHookPreview = ref<HookConfirmationPreview | null>(null)
const rcStatus = ref<InkivaRcStatusSummary>({
  status: 'none',
  found: false,
  config: null,
  warnings: [],
  glossaryTermsCount: 0,
  sensitivePatternsCount: 0,
  hasCompression: false
})

const isReadOnly = computed(() => Boolean(editorStore.currentFile?.isReadOnly))
const isEncrypted = computed(() => Boolean(editorStore.currentFile?.isEncrypted))
const currentMarkdown = computed(() => editorStore.currentFile?.markdown ?? '')
const currentDocumentPath = computed(() => editorStore.currentFile?.pathname ?? null)
const workspaceRoot = computed(() =>
  projectStore.projectTree?.pathname ? String(projectStore.projectTree.pathname) : null
)

const bitmapStats = computed(() => collectLocalBitmapStats(currentMarkdown.value))
const tokenDietSummary = computed(() => {
  if (lastTokenDiet.value) return lastTokenDiet.value
  return preflightStore.runTokenDiet(currentMarkdown.value)
})

const securityRiskCount = computed(() => {
  const red = pipelineReport.value.redactedSummary
  return (red?.secretCount ?? 0) + (red?.piiCount ?? 0)
})

const rcPillClass = computed(() => {
  if (rcStatus.value.status === 'loaded') return 'is-success'
  if (rcStatus.value.status === 'error') return 'is-danger'
  return ''
})

const rcStatusLabel = computed(() => {
  if (rcStatus.value.status === 'loaded') return t('preflight.hub.rcLoaded')
  if (rcStatus.value.status === 'error') return t('preflight.hub.rcError')
  return t('preflight.hub.rcNone')
})

const refreshHub = async () => {
  busy.value = true
  try {
    await preflightStore.runUnifiedCheck()
    rcStatus.value = await loadInkivaRcStatus()
  } finally {
    busy.value = false
  }
}

const handleRedactSensitive = async () => {
  busy.value = true
  try {
    const res = await preflightStore.applySensitiveRedactionAction()
    statusMessage.value = res.ok
      ? t('preflight.hub.redactedResult', { count: res.replacedCount })
      : t('preflight.hub.noChanges')
  } finally {
    busy.value = false
  }
}

const handleUnifyGlossary = async () => {
  busy.value = true
  try {
    const res = await preflightStore.applyGlossaryFixesAction()
    statusMessage.value = res.ok
      ? t('preflight.hub.glossaryResult', { count: res.replacedCount })
      : t('preflight.hub.noChanges')
  } finally {
    busy.value = false
  }
}

const handleOpenOrphanImages = (): void => {
  bus.emit('open-orphan-images')
}

const handleCopyCleanCopy = async () => {
  const res = buildSanitizedClipboardCopy(currentMarkdown.value, {
    isEncryptedDocument: isEncrypted.value
  })
  if (!res.ok) {
    statusMessage.value = t('preflight.hub.encryptedBlocked')
    return
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(res.markdown)
  } else {
    window.electron?.clipboard?.writeText?.(res.markdown)
  }
  statusMessage.value = t('preflight.hub.copiedClean', {
    tokens: res.diet?.savedTokens ?? 0
  })
}

const handleExportCleanCopy = async () => {
  busy.value = true
  try {
    const res = await exportSanitizedCleanCopy({
      markdown: currentMarkdown.value,
      documentPath: currentDocumentPath.value,
      isReadOnly: isReadOnly.value,
      isEncryptedDocument: isEncrypted.value
    })
    statusMessage.value = res.ok
      ? t('preflight.hub.exportedClean', { path: res.outputPath ?? '' })
      : res.message || t('preflight.hub.actionFailed')
  } finally {
    busy.value = false
  }
}

const handleStripExif = async () => {
  busy.value = true
  try {
    const summary = await stripLocalImagesExif({
      markdown: currentMarkdown.value,
      documentPath: currentDocumentPath.value,
      isReadOnly: isReadOnly.value,
      isEncryptedDocument: isEncrypted.value
    })
    if (summary.strippedFiles > 0) {
      bus.emit('invalidate-image-cache')
    }
    statusMessage.value = t('preflight.hub.exifResult', {
      stripped: summary.strippedFiles,
      bytes: summary.removedBytesTotal
    })
  } finally {
    busy.value = false
  }
}

const handlePrepareHook = async () => {
  const parts = hookCommandInput.value.trim().split(/\s+/).filter(Boolean)
  const executable = parts[0] ?? ''
  if (!executable) return
  pendingHookPreview.value = await prepareHookConfirmation({
    hookId: `manual-${Date.now()}`,
    trigger: 'manual',
    executable,
    args: parts.slice(1),
    workspaceRoot: workspaceRoot.value,
    documentPath: currentDocumentPath.value
  })
  hookDialogVisible.value = true
}

const handleHookCancel = (): void => {
  hookDialogVisible.value = false
  pendingHookPreview.value = null
}

const handleHookConfirm = async () => {
  if (!pendingHookPreview.value) return
  hookRunning.value = true
  try {
    const outcome = await executeConfirmedHook(pendingHookPreview.value, { confirmed: true })
    hookDialogVisible.value = false
    pendingHookPreview.value = null
    if (outcome.ok) {
      statusMessage.value = t('preflight.hub.hookSuccess', {
        code: outcome.result?.exitCode ?? 0
      })
    } else {
      statusMessage.value =
        outcome.trustError || outcome.result?.message || t('preflight.hub.actionFailed')
    }
  } finally {
    hookRunning.value = false
  }
}

onMounted(() => {
  refreshHub().catch(() => undefined)
})
</script>

<style scoped>
.pf-hub {
  margin-top: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pf-hub-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pf-hub-heading {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
}

.pf-hub-link-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--color-accent-text);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--radius-sm);
}

.pf-hub-link-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.pf-hub-card {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pf-hub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pf-hub-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.pf-hub-meta {
  font-size: 11px;
  color: var(--text-tertiary);
}

.pf-hub-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--surface-chrome);
  color: var(--text-secondary);
}

.pf-hub-pill.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.pf-hub-pill.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.pf-hub-pill.is-accent {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.pf-hub-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pf-hub-btn {
  appearance: none;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.pf-hub-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.pf-hub-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.pf-hub-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pf-hub-hook-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pf-hub-input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 7px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
  font-size: 11px;
}

.pf-hub-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
}

.pf-hub-note {
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-secondary);
  word-break: break-word;
}

.pf-hub-note.is-danger {
  color: var(--color-danger-text);
}
</style>
