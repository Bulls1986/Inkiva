<template>
  <Teleport to="body">
    <div
      v-if="state.visible && state.inspection"
      class="assets-rename-backdrop"
      data-testid="assets-rename-dialog"
      @click.self="onCancel"
    >
      <div
        class="assets-rename-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assets-rename-dialog-title"
        @keydown.escape.prevent="onCancel"
      >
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
            <h3 id="assets-rename-dialog-title" class="assets-rename-title">
              {{
                state.inspection.isShared
                  ? t('editor.assetsRename.titleShared')
                  : t('editor.assetsRename.titleExclusive')
              }}
            </h3>
          </div>
          <span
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

        <div class="assets-rename-flow" data-testid="assets-rename-flow">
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
          <p v-if="state.inspection.sharedByDocuments.length > 0" class="assets-rename-warning-text">
            {{
              t('editor.assetsRename.sharedWarning', {
                docs: state.inspection.sharedByDocuments.join(', ')
              })
            }}
          </p>
          <p v-if="state.inspection.isFailClosedShared" class="assets-rename-warning-text">
            {{ t('editor.assetsRename.failClosedWarning') }}
          </p>
          <ul
            v-if="state.inspection.sharedByDocuments.length > 0"
            class="assets-rename-shared-list"
            data-testid="assets-rename-shared-list"
          >
            <li v-for="doc in state.inspection.sharedByDocuments" :key="doc">
              <code>{{ doc }}</code>
            </li>
          </ul>
        </div>

        <p v-else class="assets-rename-note">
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

        <div class="assets-rename-actions">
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
              state.inspection.isShared
                ? t('editor.assetsRename.confirmShared')
                : t('editor.assetsRename.confirm')
            }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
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
.assets-rename-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(15, 23, 42, 0.44);
}

.assets-rename-dialog {
  width: min(490px, 100%);
  padding: 18px;
  border-radius: 10px;
  background: var(--surface-elevated, var(--editorBgColor));
  color: var(--text-primary, var(--editorColor));
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.26);
}

.assets-rename-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.assets-rename-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.assets-rename-icon {
  color: var(--color-accent-text, var(--themeColor));
  flex-shrink: 0;
}

.assets-rename-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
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
  background: var(--color-accent-soft, rgba(37, 99, 235, 0.14));
  color: var(--color-accent-text, #2563eb);
}

.assets-rename-badge.is-shared {
  background: var(--color-warning-soft, rgba(217, 119, 6, 0.16));
  color: var(--color-warning-text, #b45309);
}

.assets-rename-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--surface-chrome, rgba(128, 128, 128, 0.08));
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.assets-rename-arrow {
  color: var(--text-secondary, var(--sideBarColor));
}

.assets-rename-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  line-height: 1.45;
  cursor: pointer;
}

.assets-rename-checkbox-row input {
  margin-top: 3px;
  accent-color: var(--color-accent-solid, var(--themeColor));
}

.assets-rename-checkbox-row.is-disabled {
  opacity: 0.72;
  cursor: not-allowed;
}

.assets-rename-warning {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid rgba(217, 119, 6, 0.35);
  background: var(--color-warning-soft, rgba(217, 119, 6, 0.08));
  color: var(--color-warning-text, inherit);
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
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.assets-rename-note,
.assets-rename-meta {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary, var(--sideBarColor));
  font-variant-numeric: tabular-nums;
}

.assets-rename-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.assets-rename-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.assets-rename-btn:focus-visible,
.assets-rename-checkbox-row input:focus-visible {
  outline: 2px solid var(--color-accent-solid, var(--themeColor));
  outline-offset: 2px;
}

.assets-rename-btn-secondary {
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  background: transparent;
  color: var(--text-primary, var(--editorColor));
}

.assets-rename-btn-primary {
  border: 1px solid transparent;
  background: var(--color-accent-solid, var(--themeColor));
  color: #ffffff;
}
</style>
