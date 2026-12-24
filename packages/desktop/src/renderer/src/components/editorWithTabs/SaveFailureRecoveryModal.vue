<template>
  <InkModal
    :open="Boolean(failure)"
    size="sm"
    :flush-body="true"
    :close-aria-label="t('dialog.close')"
    data-testid="save-failure-recovery-modal"
    @update:open="handleOpenUpdate"
    @close="close"
  >
    <template #header="{ titleId }">
      <div class="sf-header">
        <span
          class="sf-ico"
          aria-hidden="true"
        >
          !
        </span>
        <div class="sf-header-copy">
          <h2
            :id="titleId"
            class="sf-title"
          >
            {{ t('saveFailure.modalTitle') }}
          </h2>
          <p
            v-if="failure"
            class="sf-desc"
            data-testid="save-failure-reason-desc"
          >
            {{ t(getSaveFailureDescriptionKey(failure.code)) }}
          </p>
        </div>
      </div>
    </template>

    <div
      v-if="failure"
      class="sf-body"
    >
      <div class="sf-path">
        <span>{{ failure.pathname || failure.filename }}</span>
      </div>
      <div class="sf-note">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3.5 8.5l3 3 6-6.5" />
        </svg>
        <span>{{ t('saveFailure.safetyNote') }}</span>
      </div>
    </div>

    <template #footer>
      <div
        v-if="failure"
        class="sf-footer"
      >
        <button
          type="button"
          class="sf-btn is-g"
          data-testid="save-failure-cancel-btn"
          @click="close"
        >
          {{ t('saveFailure.cancelKeepDirty') }}
        </button>
        <div class="sf-footer-actions">
          <button
            type="button"
            class="sf-btn"
            data-testid="save-failure-retry-btn"
            @click="editorStore.RETRY_SAVE_TAB(failure.tabId)"
          >
            {{ t('saveFailure.retry') }}
          </button>
          <button
            type="button"
            class="sf-btn is-p"
            autofocus
            data-testid="save-failure-save-as-btn"
            @click="editorStore.FILE_SAVE_AS(failure.tabId)"
          >
            {{ t('saveFailure.saveAs') }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { getSaveFailureDescriptionKey } from '@/util/saveRecovery'
import InkModal from '@/components/common/InkModal.vue'

const { t } = useI18n()
const editorStore = useEditorStore()

const failure = computed(() =>
  editorStore.activeSaveFailureModalTabId
    ? editorStore.saveFailureByTabId[editorStore.activeSaveFailureModalTabId] ?? null
    : null
)

const close = (): void => {
  if (failure.value) editorStore.DISMISS_SAVE_FAILURE_MODAL(failure.value.tabId)
}

const handleOpenUpdate = (open: boolean): void => {
  if (!open) close()
}
</script>

<style scoped>
.sf-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.sf-header-copy {
  min-width: 0;
}

.sf-ico {
  width: 34px;
  height: 34px;
  border-radius: var(--radius-lg);
  flex-shrink: 0;
  font: 700 16px/1 var(--font-ui);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.sf-title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.sf-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.sf-body {
  padding: 16px 20px;
}

.sf-path,
.sf-note {
  border-radius: var(--radius-md);
  padding: 8px 10px;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.sf-path {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  line-height: 1.4;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
}

.sf-path span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.sf-note {
  margin-top: 10px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.sf-note svg {
  flex-shrink: 0;
}

.sf-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.sf-footer-actions {
  display: flex;
  gap: 8px;
}

.sf-btn {
  height: var(--control-height-sm);
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
}

.sf-btn:hover {
  background: var(--surface-hover);
}

.sf-btn.is-p {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.sf-btn.is-p:hover {
  background: var(--color-accent-solid-hover);
}

.sf-btn.is-g {
  background: transparent;
  border-color: transparent;
  color: var(--text-secondary);
}

.sf-btn.is-g:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.sf-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
