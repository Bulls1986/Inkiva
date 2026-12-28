<template>
  <InkModal
    :open="modal.visible"
    size="lg"
    :title="t('missingImage.batchTitle', { count: modal.missingItems.length })"
    :subtitle="t('missingImage.batchSubtitle')"
    :close-aria-label="t('missingImage.batchCancelBtn')"
    data-testid="missing-images-batch-modal"
    @close="imageInsertionCoordinator.closeBatchFixModal()"
  >
    <div class="img-missing-batch-body">
      <div class="img-missing-batch-toolbar">
        <button
          type="button"
          class="img-missing-btn img-missing-btn--primary"
          data-testid="missing-batch-pick-folder"
          :disabled="modal.scanning"
          @click="handlePickFolder"
        >
          {{ t('missingImage.batchPickFolderBtn') }}
        </button>
        <span
          v-if="modal.selectedFolder"
          class="img-missing-folder-path"
          :title="modal.selectedFolder"
        >
          {{ modal.selectedFolder }}
        </span>
      </div>

      <label class="img-missing-copy-toggle">
        <input
          v-model="modal.copyToAssets"
          type="checkbox"
          data-testid="missing-batch-copy-toggle"
          @change="handleRescanIfSelected"
        >
        <span>{{ t('missingImage.batchCopyToAssets') }}</span>
      </label>

      <div class="img-missing-table-wrap">
        <table class="img-missing-table">
          <thead>
            <tr>
              <th>{{ t('missingImage.colFileName') }}</th>
              <th>{{ t('missingImage.colStatus') }}</th>
              <th>{{ t('missingImage.colNewPath') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in modal.matches"
              :key="row.rawSrc"
            >
              <td class="img-missing-mono">
                {{ row.fileName }}
              </td>
              <td>
                <span
                  class="img-missing-status-badge"
                  :class="row.status === 'found' ? 'is-found' : 'is-missing'"
                >
                  <span aria-hidden="true">{{ row.status === 'found' ? '✓' : '!' }}</span>
                  <span>
                    {{ row.status === 'found' ? t('missingImage.statusFound') : t('missingImage.statusNotFound') }}
                  </span>
                </span>
              </td>
              <td
                class="img-missing-mono"
                :title="row.newMarkdownSrc || ''"
              >
                {{ row.newMarkdownSrc || '—' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template #footer>
      <div class="img-missing-batch-footer">
        <button
          type="button"
          class="img-missing-btn"
          @click="imageInsertionCoordinator.closeBatchFixModal()"
        >
          {{ t('missingImage.batchCancelBtn') }}
        </button>
        <button
          type="button"
          class="img-missing-btn img-missing-btn--primary"
          data-testid="missing-batch-apply"
          :disabled="matchedCount === 0 || modal.applying"
          @click="handleApply"
        >
          {{ t('missingImage.batchApplyBtn', { count: matchedCount }) }}
        </button>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { imageInsertionCoordinator } from '@/services/imageInsertionCoordinator'

const { t } = useI18n()
const editorStore = useEditorStore()

const modal = computed(() => imageInsertionCoordinator.state.batchFixModal)
const matchedCount = computed(() => modal.value.matches.filter((m) => m.status === 'found').length)

const handlePickFolder = (): void => {
  imageInsertionCoordinator.pickAndScanBatchFolder().catch(() => undefined)
}

const handleRescanIfSelected = (): void => {
  if (modal.value.selectedFolder) {
    imageInsertionCoordinator.pickAndScanBatchFolder(modal.value.selectedFolder).catch(() => undefined)
  }
}

const handleApply = (): void => {
  const tab = editorStore.tabs.find((item) => item.id === modal.value.tabId) ?? editorStore.currentFile
  if (!tab) return
  imageInsertionCoordinator.applyBatchFix(tab.markdown, (nextMarkdown) => {
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id: tab.id,
      markdown: nextMarkdown,
      preserveTrailingNewlines: true
    })
    bus.emit('file-loaded', { id: tab.id, markdown: nextMarkdown })
  }).catch(() => undefined)
}
</script>

<style scoped>
.img-missing-batch-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.img-missing-batch-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.img-missing-folder-path {
  font-family: var(--font-family-mono);
  font-size: 11.5px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 340px;
}

.img-missing-copy-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  font-size: 12.5px;
  color: var(--text-primary);
  cursor: pointer;
}

.img-missing-table-wrap {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  max-height: 260px;
  overflow: auto;
}

.img-missing-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.img-missing-table th,
.img-missing-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
  color: var(--text-primary);
}

.img-missing-table th {
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-weight: 600;
}

.img-missing-mono {
  font-family: var(--font-family-mono);
  font-size: 11.5px;
  word-break: break-all;
}

.img-missing-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.img-missing-status-badge.is-found {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.img-missing-status-badge.is-missing {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.img-missing-batch-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.img-missing-btn {
  min-height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.img-missing-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.img-missing-btn--primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
  font-weight: 600;
}

.img-missing-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
