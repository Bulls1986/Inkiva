<template>
  <InkModal
    :open="viewMorphStore.batchRefactorOpen"
    size="md"
    :title="t('viewMorph.batchRefactorTitle')"
    :subtitle="t('viewMorph.batchRefactorSub')"
    :close-aria-label="t('common.close')"
    close-test-id="batch-refactor-close-btn"
    data-testid="batch-refactor-dialog"
    @close="close"
  >
    <div class="vm-refactor-body">
      <div
        v-if="!viewMorphStore.workspaceRoot"
        class="vm-warn-banner"
        role="alert"
        data-testid="batch-refactor-no-workspace"
      >
        <span>{{ t('viewMorph.batchRefactor.noWorkspaceError') }}</span>
        <button
          type="button"
          class="vm-modal-btn"
          data-testid="batch-refactor-open-folder-btn"
          @click="handleOpenFolder"
        >
          {{ t('viewMorph.browseFolder') }}
        </button>
      </div>

      <div
        class="vm-preset-bar"
        data-testid="batch-refactor-preset-bar"
        role="group"
        :aria-label="t('viewMorph.batchRefactor.presetLabel')"
      >
        <button
          type="button"
          class="vm-preset-chip"
          :class="{ 'is-active': activePreset === 'custom' }"
          data-testid="preset-chip-custom"
          :aria-pressed="activePreset === 'custom'"
          @click="selectPreset('custom')"
        >
          {{ t('viewMorph.batchRefactor.presetCustom') }}
        </button>
        <button
          type="button"
          class="vm-preset-chip"
          :class="{ 'is-active': activePreset === 'notion' }"
          data-testid="preset-chip-notion"
          :aria-pressed="activePreset === 'notion'"
          @click="selectPreset('notion')"
        >
          {{ t('viewMorph.batchRefactor.presetNotion') }}
        </button>
      </div>

      <label class="vm-rule-row">
        <input
          v-model="enableNotionStripHex"
          type="checkbox"
          data-testid="rule-notion-strip-hex-checkbox"
        >
        <span>{{ t('viewMorph.batchRefactor.ruleNotionStripHexId') }}</span>
      </label>

      <label class="vm-rule-row">
        <input
          v-model="enableDoubleEncodedFix"
          type="checkbox"
          data-testid="rule-double-encoded-checkbox"
        >
        <span>{{ t('viewMorph.batchRefactor.ruleFixDoubleEncodedLinks') }}</span>
      </label>

      <label class="vm-rule-row">
        <input
          v-model="enableBrokenImageRepair"
          type="checkbox"
          data-testid="rule-repair-broken-images-checkbox"
        >
        <span>{{ t('viewMorph.batchRefactor.ruleRepairBrokenImages') }}</span>
      </label>

      <label class="vm-rule-row">
        <input
          v-model="enableWikiMigrate"
          type="checkbox"
          data-testid="rule-wikilink-checkbox"
        >
        <span>{{ t('viewMorph.ruleWikilinkToMarkdown') }}</span>
      </label>

      <div class="vm-rule-group">
        <label class="vm-rule-row">
          <input
            v-model="enableFmRename"
            type="checkbox"
            data-testid="rule-fm-rename-checkbox"
          >
          <span>{{ t('viewMorph.ruleRenameFrontmatterKey') }}</span>
        </label>
        <div
          v-if="enableFmRename"
          class="vm-rule-inputs"
        >
          <input
            v-model="fromKey"
            type="text"
            class="vm-modal-input"
            :aria-label="t('viewMorph.fromKeyPlaceholder')"
            :placeholder="t('viewMorph.fromKeyPlaceholder')"
          >
          <span>→</span>
          <input
            v-model="toKey"
            type="text"
            class="vm-modal-input"
            :aria-label="t('viewMorph.toKeyPlaceholder')"
            :placeholder="t('viewMorph.toKeyPlaceholder')"
          >
        </div>
      </div>

      <div class="vm-rule-group">
        <label class="vm-rule-row">
          <input
            v-model="enablePrefixReplace"
            type="checkbox"
            data-testid="rule-prefix-replace-checkbox"
          >
          <span>{{ t('viewMorph.ruleReplaceLinkPrefix') }}</span>
        </label>
        <div
          v-if="enablePrefixReplace"
          class="vm-rule-inputs"
        >
          <input
            v-model="fromPrefix"
            type="text"
            class="vm-modal-input"
            :aria-label="t('viewMorph.fromPrefixPlaceholder')"
            :placeholder="t('viewMorph.fromPrefixPlaceholder')"
          >
          <span>→</span>
          <input
            v-model="toPrefix"
            type="text"
            class="vm-modal-input"
            :aria-label="t('viewMorph.toPrefixPlaceholder')"
            :placeholder="t('viewMorph.toPrefixPlaceholder')"
          >
        </div>
      </div>

      <div
        v-if="previewResult?.truncated"
        class="vm-warn-banner"
        role="alert"
        data-testid="batch-refactor-truncated-warning"
      >
        {{ t('viewMorph.batchRefactor.truncatedWarning') }}
      </div>

      <div
        v-if="previewResult && previewResult.ok"
        class="vm-preview-box"
        data-testid="batch-refactor-preview-box"
      >
        <div class="vm-preview-summary">
          {{ t('viewMorph.batchRefactor.previewSummaryDetailed', {
            changed: changedCount,
            fixes: totalFixCount,
            skipped: skippedProtectedCount
          }) }}
        </div>
        <ul
          v-if="changedEntries.length > 0"
          class="vm-preview-list"
        >
          <li
            v-for="item in changedEntries.slice(0, 20)"
            :key="item.filePath"
            class="vm-preview-item"
          >
            <span class="vm-preview-path">
              {{ formatPreviewLabel(item) }}
            </span>
            <span class="vm-preview-badge">{{ item.changeCount }}</span>
          </li>
        </ul>
        <ul
          v-if="nonMarkdownRenames.length > 0"
          class="vm-preview-list"
          data-testid="batch-refactor-extra-renames"
        >
          <li
            v-for="rename in nonMarkdownRenames.slice(0, 20)"
            :key="`${rename.kind}:${rename.fromPath}`"
            class="vm-preview-item"
          >
            <span class="vm-preview-path">
              {{ `[${rename.kind}] ${rename.fromPath} -> ${basenameOf(rename.toPath)}` }}
            </span>
          </li>
        </ul>
        <div
          v-if="diagnosticMessages.length > 0"
          class="vm-diagnostics-box"
          data-testid="batch-refactor-diagnostics"
        >
          <div
            v-for="(diag, idx) in diagnosticMessages.slice(0, 10)"
            :key="idx"
            class="vm-diagnostic-line"
          >
            {{ diag }}
          </div>
        </div>
      </div>

      <div
        v-if="lastBatchRefactorSnapshotId"
        class="vm-rollback-banner"
        data-testid="batch-refactor-rollback-banner"
      >
        <span>{{ t('viewMorph.refactorAppliedBanner', { modified: lastBatchRefactorModifiedCount, id: lastBatchRefactorSnapshotId }) }}</span>
        <button
          type="button"
          class="vm-modal-btn"
          data-testid="batch-refactor-rollback-btn"
          :disabled="busy"
          @click="handleRollback"
        >
          {{ t('viewMorph.batchRefactor.undoAll') }}
        </button>
      </div>
    </div>

    <template #footer>
      <button
        type="button"
        class="vm-modal-btn"
        data-testid="batch-refactor-preview-btn"
        :disabled="busy || activeRules.length === 0 || !viewMorphStore.workspaceRoot"
        @click="handlePreview"
      >
        {{ t('viewMorph.previewChanges') }}
      </button>
      <button
        type="button"
        class="vm-modal-btn vm-modal-btn-primary"
        data-testid="batch-refactor-execute-btn"
        :disabled="busy || activeRules.length === 0 || !viewMorphStore.workspaceRoot"
        @click="handleExecute"
      >
        {{ t('viewMorph.executeRefactor') }}
      </button>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type {
  BatchRefactorExecuteResult,
  BatchRefactorPreviewEntry,
  BatchRefactorRule
} from '@shared/types/workspaceExt'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'
import InkModal from '@/components/common/InkModal.vue'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const {
  batchRefactorPreset,
  lastBatchRefactorSnapshotId,
  lastBatchRefactorModifiedCount
} = storeToRefs(viewMorphStore)

const activePreset = ref<'custom' | 'notion'>(batchRefactorPreset.value)
const enableNotionStripHex = ref(batchRefactorPreset.value === 'notion')
const enableDoubleEncodedFix = ref(batchRefactorPreset.value === 'notion')
const enableBrokenImageRepair = ref(batchRefactorPreset.value === 'notion')
const enableWikiMigrate = ref(batchRefactorPreset.value !== 'notion')
const enableFmRename = ref(false)
const fromKey = ref('')
const toKey = ref('')
const enablePrefixReplace = ref(false)
const fromPrefix = ref('')
const toPrefix = ref('')

const busy = ref(false)
const previewResult = ref<BatchRefactorExecuteResult | null>(null)

const selectPreset = (preset: 'custom' | 'notion'): void => {
  activePreset.value = preset
  if (preset === 'notion') {
    enableNotionStripHex.value = true
    enableDoubleEncodedFix.value = true
    enableBrokenImageRepair.value = true
    enableWikiMigrate.value = false
    enableFmRename.value = false
    enablePrefixReplace.value = false
  } else {
    enableNotionStripHex.value = false
    enableDoubleEncodedFix.value = false
    enableBrokenImageRepair.value = false
    enableWikiMigrate.value = true
  }
}

watch(batchRefactorPreset, (preset) => {
  selectPreset(preset)
})

const activeRules = computed<BatchRefactorRule[]>(() => {
  const rules: BatchRefactorRule[] = []
  if (enableNotionStripHex.value) {
    rules.push({ kind: 'notion-strip-hex-id' })
  }
  if (enableDoubleEncodedFix.value) {
    rules.push({ kind: 'fix-double-encoded-links' })
  }
  if (enableBrokenImageRepair.value) {
    rules.push({ kind: 'repair-broken-image-links' })
  }
  if (enableWikiMigrate.value) {
    rules.push({ kind: 'wikilink-to-markdown' })
  }
  if (enableFmRename.value && fromKey.value.trim() && toKey.value.trim()) {
    rules.push({
      kind: 'frontmatter-rename-key',
      fromKey: fromKey.value.trim(),
      toKey: toKey.value.trim()
    })
  }
  if (enablePrefixReplace.value && fromPrefix.value.trim()) {
    rules.push({
      kind: 'replace-link-prefix',
      fromPrefix: fromPrefix.value.trim(),
      toPrefix: toPrefix.value.trim()
    })
  }
  return rules
})

const changedEntries = computed(() =>
  (previewResult.value?.previews ?? []).filter((p) => p.changed)
)
const changedCount = computed(() => changedEntries.value.length)
const totalFixCount = computed(() =>
  changedEntries.value.reduce((sum, entry) => sum + entry.changeCount, 0)
)
const skippedProtectedCount = computed(() =>
  (previewResult.value?.skippedEncryption.length ?? 0) +
  (previewResult.value?.skippedReadOnly.length ?? 0)
)
const nonMarkdownRenames = computed(() => {
  const mdRenameSources = new Set(
    (previewResult.value?.previews ?? []).filter((p) => p.renameTo).map((p) => p.filePath)
  )
  return (previewResult.value?.renamedPaths ?? []).filter((r) => !mdRenameSources.has(r.fromPath))
})
const diagnosticMessages = computed(() => {
  const list: string[] = []
  for (const item of previewResult.value?.previews ?? []) {
    if (item.diagnostics?.length) list.push(...item.diagnostics)
  }
  for (const broken of previewResult.value?.brokenImageLinks ?? []) {
    const msg = `${broken.filePath}: ${broken.destination}`
    if (!list.includes(msg)) list.push(msg)
  }
  return list
})

const basenameOf = (p: string): string => p.split(/[\\/]/).pop() ?? p

const formatPreviewLabel = (entry: BatchRefactorPreviewEntry): string => {
  if (!entry.renameTo) return entry.filePath
  return `${entry.filePath} -> ${basenameOf(entry.renameTo)}`
}

const close = (): void => {
  viewMorphStore.batchRefactorPreset = 'custom'
  viewMorphStore.batchRefactorOpen = false
}

const handleOpenFolder = (): void => {
  window.electron?.commands?.openFolderDialog?.()
}

const handlePreview = async (): Promise<void> => {
  if (!viewMorphStore.workspaceRoot) {
    notice.notify({
      title: t('viewMorph.batchRefactorTitle'),
      type: 'warning',
      message: t('viewMorph.batchRefactor.noWorkspaceError')
    })
    return
  }
  busy.value = true
  try {
    const res = await viewMorphStore.previewRefactor(activeRules.value)
    previewResult.value = res
    if (!res.ok) {
      notice.notify({
        title: t('viewMorph.batchRefactorTitle'),
        type: 'warning',
        message: res.message || t('viewMorph.batchRefactor.noWorkspaceError')
      })
    }
  } finally {
    busy.value = false
  }
}

const handleExecute = async (): Promise<void> => {
  if (!viewMorphStore.workspaceRoot) {
    notice.notify({
      title: t('viewMorph.batchRefactorTitle'),
      type: 'warning',
      message: t('viewMorph.batchRefactor.noWorkspaceError')
    })
    return
  }
  busy.value = true
  try {
    const res = await viewMorphStore.executeRefactor(activeRules.value)
    previewResult.value = res
    if (res.snapshotId) {
      viewMorphStore.lastBatchRefactorSnapshotId = res.snapshotId
      viewMorphStore.lastBatchRefactorModifiedCount = res.modifiedFiles.length
    }
    if (res.ok && res.snapshotId) {
      notice.notify({
        title: t('viewMorph.batchRefactorTitle'),
        type: 'primary',
        message: t('viewMorph.refactorAppliedBanner', {
          modified: res.modifiedFiles.length,
          id: res.snapshotId
        })
      })
    } else if (!res.ok) {
      notice.notify({
        title: t('viewMorph.batchRefactorTitle'),
        type: 'warning',
        message: res.message || t('viewMorph.batchRefactor.refactorFailed')
      })
    }
  } finally {
    busy.value = false
  }
}

const handleRollback = async (): Promise<void> => {
  const snapshotId = viewMorphStore.lastBatchRefactorSnapshotId
  if (!snapshotId) return
  busy.value = true
  try {
    const res = await viewMorphStore.rollbackRefactor(snapshotId)
    if (res.ok) {
      notice.notify({
        title: t('viewMorph.rollbackSnapshot'),
        type: 'primary',
        message: t('viewMorph.rollbackSuccess', { count: res.restoredFiles.length })
      })
      viewMorphStore.lastBatchRefactorSnapshotId = null
      viewMorphStore.lastBatchRefactorModifiedCount = 0
      previewResult.value = null
    } else {
      notice.notify({
        title: t('viewMorph.rollbackSnapshot'),
        type: 'warning',
        message: res.message || t('viewMorph.batchRefactor.rollbackFailed')
      })
    }
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.vm-refactor-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.vm-warn-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12px;
  line-height: 1.45;
}

.vm-warn-banner .vm-modal-btn {
  flex-shrink: 0;
}

.vm-preset-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-subtle);
}

.vm-preset-chip {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  transition: background-color var(--motion-fast), border-color var(--motion-fast), color var(--motion-fast);
}

.vm-preset-chip:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.vm-preset-chip.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-weight: var(--font-weight-medium);
}

.vm-preset-chip:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.vm-rule-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.vm-rule-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.vm-rule-inputs {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 22px;
}

.vm-modal-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
}

.vm-preview-box {
  padding: 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.vm-preview-summary {
  font-size: 12px;
  font-weight: var(--font-weight-medium);
}

.vm-preview-list {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  max-height: 140px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.vm-preview-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--text-secondary);
}

.vm-preview-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vm-preview-badge {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-variant-numeric: tabular-nums;
}

.vm-diagnostics-box {
  margin-top: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
  max-height: 100px;
  overflow: auto;
}

.vm-diagnostic-line {
  word-break: break-all;
}

.vm-rollback-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-size: 12px;
}

.vm-modal-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}

.vm-modal-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.vm-modal-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.vm-modal-btn:focus-visible,
.vm-modal-input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
