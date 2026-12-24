<template>
  <Teleport to="body">
    <div
      class="vm-modal-backdrop"
      data-testid="batch-refactor-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="t('viewMorph.batchRefactorTitle')"
      @click.self="close"
      @keydown.esc.stop="close"
    >
      <div class="vm-modal-card">
        <header class="vm-modal-head">
          <div>
            <h3>{{ t('viewMorph.batchRefactorTitle') }}</h3>
            <p class="vm-modal-sub">
              {{ t('viewMorph.batchRefactorSub') }}
            </p>
          </div>
          <button
            type="button"
            class="vm-modal-close"
            data-testid="batch-refactor-close-btn"
            :aria-label="t('common.close')"
            @click="close"
          >
            ×
          </button>
        </header>

        <div class="vm-modal-body">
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
                :placeholder="t('viewMorph.fromKeyPlaceholder')"
              >
              <span>→</span>
              <input
                v-model="toKey"
                type="text"
                class="vm-modal-input"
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
                :placeholder="t('viewMorph.fromPrefixPlaceholder')"
              >
              <span>→</span>
              <input
                v-model="toPrefix"
                type="text"
                class="vm-modal-input"
                :placeholder="t('viewMorph.toPrefixPlaceholder')"
              >
            </div>
          </div>

          <div
            v-if="previewResult"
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
          </div>

          <div
            v-if="lastSnapshotId"
            class="vm-rollback-banner"
            data-testid="batch-refactor-rollback-banner"
          >
            <span>{{ t('viewMorph.refactorAppliedBanner', { modified: lastModifiedCount, id: lastSnapshotId }) }}</span>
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

        <footer class="vm-modal-foot">
          <button
            type="button"
            class="vm-modal-btn"
            data-testid="batch-refactor-preview-btn"
            :disabled="busy || activeRules.length === 0"
            @click="handlePreview"
          >
            {{ t('viewMorph.previewChanges') }}
          </button>
          <button
            type="button"
            class="vm-modal-btn vm-modal-btn-primary"
            data-testid="batch-refactor-execute-btn"
            :disabled="busy || activeRules.length === 0 || isCurrentFileReadOnly"
            @click="handleExecute"
          >
            {{ t('viewMorph.executeRefactor') }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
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

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { isCurrentFileReadOnly, batchRefactorPreset } = storeToRefs(viewMorphStore)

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
const lastSnapshotId = ref<string | null>(null)
const lastModifiedCount = ref(0)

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

const formatPreviewLabel = (entry: BatchRefactorPreviewEntry): string => {
  if (!entry.renameTo) return entry.filePath
  const toName = entry.renameTo.split(/[\\/]/).pop() ?? entry.renameTo
  return `${entry.filePath} -> ${toName}`
}

const close = (): void => {
  viewMorphStore.batchRefactorPreset = 'custom'
  viewMorphStore.batchRefactorOpen = false
}

const handlePreview = async (): Promise<void> => {
  busy.value = true
  try {
    previewResult.value = await viewMorphStore.previewRefactor(activeRules.value)
  } finally {
    busy.value = false
  }
}

const handleExecute = async (): Promise<void> => {
  busy.value = true
  try {
    const res = await viewMorphStore.executeRefactor(activeRules.value)
    previewResult.value = res
    if (res.ok && res.snapshotId) {
      lastSnapshotId.value = res.snapshotId
      lastModifiedCount.value = res.modifiedFiles.length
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
        message: res.message || 'Refactor failed'
      })
    }
  } finally {
    busy.value = false
  }
}

const handleRollback = async (): Promise<void> => {
  if (!lastSnapshotId.value) return
  busy.value = true
  try {
    const res = await viewMorphStore.rollbackRefactor(lastSnapshotId.value)
    if (res.ok) {
      notice.notify({
        title: t('viewMorph.rollbackSnapshot'),
        type: 'primary',
        message: t('viewMorph.rollbackSuccess', { count: res.restoredFiles.length })
      })
      lastSnapshotId.value = null
      previewResult.value = null
    }
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.vm-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 200);
  background: rgb(15 23 42 / 36%);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.vm-modal-card {
  width: min(560px, 95vw);
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
}

.vm-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.vm-modal-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: var(--font-weight-emphasis);
}

.vm-modal-sub {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--text-secondary);
}

.vm-modal-close {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: 18px;
  cursor: pointer;
}

.vm-modal-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: auto;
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

.vm-modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--border-subtle);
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
  color: var(--capsule-text);
}

.vm-modal-btn:focus-visible,
.vm-modal-input:focus-visible,
.vm-modal-close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
