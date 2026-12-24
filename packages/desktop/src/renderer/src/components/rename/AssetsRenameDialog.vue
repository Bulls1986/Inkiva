<template>
  <InkModal
    :open="Boolean(state.visible && state.inspection)"
    size="sm"
    :close-aria-label="t('editor.assetsRename.cancel')"
    data-testid="assets-rename-dialog"
    @update:open="handleOpenUpdate"
    @close="onCancel"
  >
    <template #header="{ titleId }">
      <div class="assets-rename-header">
        <div class="assets-rename-title-wrap">
          <svg
            class="assets-rename-icon"
            viewBox="0 0 16 16"
            width="16"
            height="16"
            aria-hidden="true"
          >
            <path
              d="M2 3.5A1.5 1.5 0 0 1 3.5 2h3.1l1.2 1.5h4.7A1.5 1.5 0 0 1 14 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-9z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-linejoin="round"
            />
          </svg>
          <h2
            :id="titleId"
            class="assets-rename-title"
          >
            {{
              state.inspection?.isShared
                ? t('editor.assetsRename.titleShared')
                : t('editor.assetsRename.titleExclusive')
            }}
          </h2>
        </div>
        <span
          v-if="state.inspection"
          class="assets-rename-badge"
          :class="state.inspection.isShared ? 'is-shared' : 'is-exclusive'"
          data-testid="assets-rename-badge"
        >
          {{
            state.inspection.isShared
              ? t('editor.assetsRename.badgeShared', {
                count: state.inspection.sharedByDocuments.length
              })
              : t('editor.assetsRename.badgeExclusive', {
                count: state.inspection.imageCount
              })
          }}
        </span>
      </div>
    </template>

    <template v-if="state.inspection">
      <div
        class="assets-rename-flow"
        data-testid="assets-rename-flow"
      >
        <code>{{ state.fromName }}</code>
        <span class="assets-rename-arrow">-&gt;</span>
        <code>{{ state.toName }}</code>
      </div>

      <label
        class="assets-rename-checkbox-row"
        :class="{ 'is-disabled': state.inspection.isShared }"
      >
        <input
          v-model="renameAssetsDir"
          type="checkbox"
          :disabled="state.inspection.isShared"
          data-testid="assets-rename-toggle"
        >
        <span>
          {{
            state.inspection.isShared
              ? t('editor.assetsRename.sharedToggle', {
                oldDir: state.inspection.oldAssetsName || ''
              })
              : t('editor.assetsRename.exclusiveToggle', {
                oldDir: state.inspection.oldAssetsName || '',
                newDir: state.inspection.newAssetsName || ''
              })
          }}
        </span>
      </label>

      <div
        v-if="state.inspection.isShared"
        class="assets-rename-warning"
        data-testid="assets-rename-shared-warning"
      >
        <p
          v-if="state.inspection.sharedByDocuments.length > 0"
          class="assets-rename-warning-text"
        >
          {{
            t('editor.assetsRename.sharedWarning', {
              docs: state.inspection.sharedByDocuments.join(', ')
            })
          }}
        </p>
        <p
          v-if="state.inspection.isFailClosedShared"
          class="assets-rename-warning-text"
        >
          {{ t('editor.assetsRename.failClosedWarning') }}
        </p>
        <ul
          v-if="state.inspection.sharedByDocuments.length > 0"
          class="assets-rename-shared-list"
          data-testid="assets-rename-shared-list"
        >
          <li
            v-for="doc in state.inspection.sharedByDocuments"
            :key="doc"
          >
            <code>{{ doc }}</code>
          </li>
        </ul>
      </div>

      <p
        v-else
        class="assets-rename-note"
      >
        {{
          t('editor.assetsRename.orderNote', {
            oldDir: state.inspection.oldAssetsName || '',
            to: state.toName
          })
        }}
      </p>

      <p class="assets-rename-meta">
        {{
          t('editor.assetsRename.refCount', {
            count: state.inspection.referenceCountInSourceDoc,
            doc: state.fromName
          })
        }}
      </p>
    </template>

    <template #footer>
      <button
        type="button"
        class="assets-rename-btn assets-rename-btn-secondary"
        data-testid="assets-rename-cancel"
        @click="onCancel"
      >
        {{ t('editor.assetsRename.cancel') }}
      </button>
      <button
        type="button"
        class="assets-rename-btn assets-rename-btn-primary"
        data-testid="assets-rename-confirm"
        @click="onConfirm"
      >
        {{
          state.inspection?.isShared
            ? t('editor.assetsRename.confirmShared')
            : t('editor.assetsRename.confirm')
        }}
      </button>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import {
  assetsRenameDialogState as state,
  resolveAssetsRenameDialog
} from '@/services/assetsRenameDialog'

const { t } = useI18n()
const renameAssetsDir = ref(true)

watch(
  () => [state.value.visible, state.value.inspection?.isShared] as const,
  ([visible, isShared]) => {
    if (!visible) return
    renameAssetsDir.value = !isShared
  }
)

const handleOpenUpdate = (open: boolean) => {
  if (!open) onCancel()
}

const onConfirm = () => {
  resolveAssetsRenameDialog({
    confirmed: true,
    renameAssetsDir: !state.value.inspection?.isShared && renameAssetsDir.value
  })
}

const onCancel = () => {
  resolveAssetsRenameDialog({
    confirmed: false,
    renameAssetsDir: false
  })
}
</script>

<style scoped>
.assets-rename-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.assets-rename-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.assets-rename-icon {
  color: var(--color-accent-text);
  flex-shrink: 0;
}

.assets-rename-title {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.assets-rename-badge {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 2px 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.assets-rename-badge.is-exclusive {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.assets-rename-badge.is-shared {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.assets-rename-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-primary);
}

.assets-rename-arrow {
  color: var(--text-secondary);
}

.assets-rename-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-primary);
  cursor: pointer;
}

.assets-rename-checkbox-row input {
  margin-top: 3px;
  accent-color: var(--color-accent-solid);
}

.assets-rename-checkbox-row.is-disabled {
  opacity: 0.72;
  cursor: not-allowed;
}

.assets-rename-warning {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid color-mix(in srgb, var(--color-warning) 35%, transparent);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12px;
  line-height: 1.5;
}

.assets-rename-warning-text {
  margin: 0 0 6px;
}

.assets-rename-warning-text:last-child {
  margin-bottom: 0;
}

.assets-rename-shared-list {
  margin: 6px 0 0;
  padding-left: 18px;
  font-family: var(--font-mono);
  font-size: 12px;
}

.assets-rename-note,
.assets-rename-meta {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.assets-rename-btn {
  height: var(--control-height-sm);
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.assets-rename-btn:focus-visible,
.assets-rename-checkbox-row input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.assets-rename-btn-secondary {
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
}

.assets-rename-btn-secondary:hover {
  background: var(--surface-hover);
}

.assets-rename-btn-primary {
  border: 1px solid transparent;
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.assets-rename-btn-primary:hover {
  background: var(--color-accent-solid-hover);
}
</style>
