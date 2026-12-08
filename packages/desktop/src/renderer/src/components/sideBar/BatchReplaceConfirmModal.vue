<template>
  <Teleport to="body">
    <div
      v-if="session"
      class="batch-replace-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-replace-confirm-title"
      data-testid="batch-replace-confirm-modal"
      @keydown.esc.prevent="cancel"
    >
      <div class="batch-replace-modal-card">
        <header class="batch-replace-modal-header">
          <h3 id="batch-replace-confirm-title">
            {{ t('sideBar.search.replaceConfirmTitle') }}
          </h3>
          <span class="batch-replace-count-badge tabular-nums">
            {{
              t('sideBar.search.replaceMatchSummary', {
                fileCount: session.request.fileCount,
                matchCount: session.request.matchCount
              })
            }}
          </span>
        </header>

        <div class="batch-replace-modal-body">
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

        <footer class="batch-replace-modal-footer">
          <span class="batch-replace-safety-note">
            {{ t('sideBar.search.replaceSafetyNote') }}
          </span>
          <div class="batch-replace-footer-actions">
            <button
              ref="cancelButtonRef"
              type="button"
              class="modal-btn modal-btn-secondary"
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
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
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
      nextTick(() => {
        cancelButtonRef.value?.focus()
      })
    }
  },
  { flush: 'post' }
)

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
.batch-replace-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgb(15 23 42 / 38%);
}

.batch-replace-modal-card {
  width: min(560px, 100%);
  overflow: hidden;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
}

.batch-replace-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.batch-replace-modal-header h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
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
  padding: 14px 16px;
}

.batch-replace-preview-copy {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-primary);
  word-break: break-word;
}

.diff-del-chip {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--diff-del-bg);
  color: var(--diff-del-accent);
  text-decoration: line-through;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

.diff-add-chip {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--diff-add-bg);
  color: var(--diff-add-accent);
  font-weight: 600;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.batch-replace-safety-note {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.batch-replace-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.modal-btn {
  height: 30px;
  padding: 0 13px;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.modal-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.modal-btn-secondary {
  background: var(--surface-editor);
  border-color: var(--border-default);
  color: var(--text-primary);
}

.modal-btn-secondary:hover {
  background: var(--surface-hover);
}

.modal-btn-primary {
  background: var(--color-accent-solid);
  color: #ffffff;
}

.modal-btn-primary:hover {
  background: var(--color-accent-solid-hover);
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}
</style>
