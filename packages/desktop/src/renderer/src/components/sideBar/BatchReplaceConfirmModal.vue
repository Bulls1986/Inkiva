<template>
  <InkModal
    :open="Boolean(session)"
    size="md"
    :close-aria-label="t('sideBar.search.cancel')"
    data-testid="batch-replace-confirm-modal"
    @update:open="handleOpenUpdate"
    @close="cancel"
  >
    <template #header="{ titleId }">
      <div class="batch-replace-modal-header">
        <h2
          :id="titleId"
          class="batch-replace-modal-title"
        >
          {{ t('sideBar.search.replaceConfirmTitle') }}
        </h2>
        <span
          v-if="session"
          class="batch-replace-count-badge tabular-nums"
        >
          {{
            t('sideBar.search.replaceMatchSummary', {
              fileCount: session.request.fileCount,
              matchCount: session.request.matchCount
            })
          }}
        </span>
      </div>
    </template>

    <div
      v-if="session"
      class="batch-replace-modal-body"
    >
      <p class="batch-replace-preview-copy">
        {{ t('sideBar.search.replaceConfirmLeadPrefix') }}
        <code class="diff-del-chip">{{ session.request.query }}</code>
        {{ t('sideBar.search.replaceConfirmLeadArrow') }}
        <code class="diff-add-chip">{{
          session.request.replacement || t('sideBar.search.replaceEmptyValue')
        }}</code>
      </p>

      <div
        v-if="session.request.dirtyFiles.length > 0"
        class="batch-replace-warn-banner"
        data-testid="batch-replace-dirty-warning"
      >
        <svg
          class="warn-icon"
          viewBox="0 0 16 16"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 2.2 14.2 13H1.8L8 2.2Z" />
          <path d="M8 6.4v3.2" />
          <circle
            cx="8"
            cy="11.4"
            r="0.5"
            fill="currentColor"
          />
        </svg>
        <div>
          <strong>
            {{
              t('sideBar.search.replaceDirtyWarningTitle', {
                count: session.request.dirtyFiles.length,
                files: dirtyFileNames
              })
            }}
          </strong>
          <span>
            {{
              t('sideBar.search.replaceDirtyWarningBody', {
                diskCount: session.request.diskAndCleanFileCount
              })
            }}
          </span>
        </div>
      </div>

      <div
        v-if="session.request.dirtyOtherWindowFiles.length > 0"
        class="batch-replace-warn-banner"
        data-testid="batch-replace-other-window-warning"
      >
        <div>
          {{
            t('sideBar.search.replaceOtherWindowDirtyWarning', {
              count: session.request.dirtyOtherWindowFiles.length
            })
          }}
        </div>
      </div>

      <label class="batch-replace-protection-card">
        <input
          v-model="createProtectionSnapshots"
          type="checkbox"
          data-testid="batch-replace-snapshot-checkbox"
        >
        <div>
          <div class="protection-title">
            {{ t('sideBar.search.replaceProtectionLabel') }}
          </div>
          <div class="protection-meta">
            {{
              t('sideBar.search.replaceProtectionMeta', {
                label: session.request.snapshotLabel
              })
            }}
          </div>
        </div>
      </label>
    </div>

    <template #footer>
      <div class="batch-replace-modal-footer">
        <span class="batch-replace-safety-note">
          {{ t('sideBar.search.replaceSafetyNote') }}
        </span>
        <div class="batch-replace-footer-actions">
          <button
            ref="cancelButtonRef"
            type="button"
            class="modal-btn modal-btn-secondary"
            autofocus
            data-testid="batch-replace-cancel-btn"
            @click="cancel"
          >
            {{ t('sideBar.search.cancel') }}
          </button>
          <button
            type="button"
            class="modal-btn modal-btn-primary"
            data-testid="batch-replace-confirm-btn"
            @click="confirm"
          >
            {{ t('sideBar.search.replaceConfirmAction') }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import {
  batchReplaceDialogState,
  resolveBatchReplaceConfirmDialog
} from '@/services/batchReplaceDialog'

const { t } = useI18n()

const session = computed(() => batchReplaceDialogState.value)
const createProtectionSnapshots = ref(true)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)

const dirtyFileNames = computed(() =>
  (session.value?.request.dirtyFiles ?? []).map((item) => item.relativePath).join(', ')
)

watch(
  session,
  (nextSession) => {
    if (nextSession) {
      createProtectionSnapshots.value = true
    }
  },
  { flush: 'post' }
)

const handleOpenUpdate = (open: boolean): void => {
  if (!open) cancel()
}

const cancel = (): void => {
  resolveBatchReplaceConfirmDialog({
    confirmed: false,
    createProtectionSnapshots: createProtectionSnapshots.value,
    snapshotLabel: session.value?.request.snapshotLabel ?? ''
  })
}

const confirm = (): void => {
  resolveBatchReplaceConfirmDialog({
    confirmed: true,
    createProtectionSnapshots: createProtectionSnapshots.value,
    snapshotLabel: session.value?.request.snapshotLabel ?? ''
  })
}
</script>

<style scoped>
.batch-replace-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.batch-replace-modal-title {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.batch-replace-count-badge {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.batch-replace-modal-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.batch-replace-preview-copy {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-primary);
  word-break: break-word;
}

.diff-del-chip {
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  text-decoration: line-through;
  font-family: var(--font-mono);
}

.diff-add-chip {
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-weight: 600;
  font-family: var(--font-mono);
}

.batch-replace-warn-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  border: 1px solid color-mix(in srgb, var(--color-warning) 35%, transparent);
  color: var(--color-warning-text);
  font-size: 12px;
  line-height: 1.45;
}

.warn-icon {
  flex: 0 0 auto;
  margin-top: 2px;
}

.batch-replace-protection-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  cursor: pointer;
}

.batch-replace-protection-card input {
  margin-top: 2px;
  accent-color: var(--color-accent-solid);
}

.batch-replace-protection-card input:focus-visible,
.modal-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.protection-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.protection-meta {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.batch-replace-modal-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.batch-replace-safety-note {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.batch-replace-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.modal-btn {
  height: var(--control-height-sm);
  padding: 0 13px;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.modal-btn-secondary {
  background: var(--surface-elevated);
  border-color: var(--border-default);
  color: var(--text-primary);
}

.modal-btn-secondary:hover {
  background: var(--surface-hover);
}

.modal-btn-primary {
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.modal-btn-primary:hover {
  background: var(--color-accent-solid-hover);
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}
</style>
