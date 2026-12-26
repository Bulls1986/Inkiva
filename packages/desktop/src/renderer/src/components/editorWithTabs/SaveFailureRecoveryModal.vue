<template>
  <InkModal
    :open="Boolean(failure)"
    size="sm"
    :close-aria-label="t('dialog.close')"
    data-testid="save-failure-recovery-modal"
    :data-save-conflict="isConflict ? 'true' : 'false'"
    @close="close"
  >
    <template #header="{ titleId }">
      <div class="sf-header">
        <span
          class="sf-ico"
          :class="{ 'is-warning': isConflict }"
          aria-hidden="true"
        >
          !
        </span>
        <div class="sf-header-copy">
          <h2
            :id="titleId"
            class="sf-title"
          >
            {{ modalTitle }}
          </h2>
          <p
            v-if="failure"
            class="sf-desc"
            data-testid="save-failure-reason-desc"
          >
            {{ modalDesc }}
          </p>
        </div>
      </div>
    </template>

    <div
      v-if="failure"
      class="sf-body"
      :data-testid="isConflict ? 'save-conflict-modal' : undefined"
    >
      <div class="sf-path">
        <span>{{ failure.pathname || failure.filename }}</span>
      </div>
      <div
        class="sf-note"
        :class="{ 'is-conflict': isConflict }"
      >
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
        <span>{{ isConflict ? t('saveFailure.conflict.safetyNote') : t('saveFailure.safetyNote') }}</span>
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
          {{ isConflict ? t('saveFailure.conflict.laterKeepUnsaved') : t('saveFailure.cancelKeepDirty') }}
        </button>
        <div class="sf-footer-actions">
          <button
            v-if="isConflict"
            type="button"
            class="sf-btn"
            data-testid="save-conflict-compare-btn"
            @click="editorStore.OPEN_SAVE_CONFLICT_DIFF(failure.tabId)"
          >
            {{ t('saveFailure.conflict.compareWithDisk') }}
          </button>
          <button
            v-if="!isConflict"
            type="button"
            class="sf-btn"
            data-testid="save-failure-retry-btn"
            @click="editorStore.RETRY_SAVE_TAB(failure.tabId)"
          >
            {{ t('saveFailure.retry') }}
          </button>
          <button
            ref="saveAsBtnRef"
            type="button"
            class="sf-btn is-p"
            autofocus
            data-testid="save-failure-save-as-btn"
            @click="editorStore.FILE_SAVE_AS(failure.tabId)"
          >
            {{ isConflict ? t('saveFailure.conflict.saveAsCopy') : t('saveFailure.saveAs') }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { getSaveFailureDescriptionKey, isSaveConflictCode } from '@/util/saveRecovery'
import InkModal from '@/components/common/InkModal.vue'

const { t } = useI18n()
const editorStore = useEditorStore()
const saveAsBtnRef = ref<HTMLButtonElement | null>(null)

watch(
  () => editorStore.saveFailureModalFocusTick,
  async () => {
    if (!editorStore.activeSaveFailureModalTabId) return
    await nextTick()
    saveAsBtnRef.value?.focus()
  }
)

const failure = computed(() =>
  editorStore.activeSaveFailureModalTabId
    ? editorStore.saveFailureByTabId[editorStore.activeSaveFailureModalTabId] ?? null
    : null
)

const isConflict = computed(() => Boolean(failure.value && isSaveConflictCode(failure.value.code)))

const modalTitle = computed(() => {
  if (!failure.value) return ''
  if (failure.value.code === 'CONFLICT_EXTERNAL') {
    return t('saveFailure.conflict.titleExternal')
  }
  if (failure.value.code === 'CONFLICT_OTHER_WINDOW') {
    return t('saveFailure.conflict.titleOther')
  }
  return t('saveFailure.modalTitle')
})

const modalDesc = computed(() => {
  if (!failure.value) return ''
  if (failure.value.code === 'CONFLICT_EXTERNAL') {
    return t('saveFailure.conflict.descExternal')
  }
  if (failure.value.code === 'CONFLICT_OTHER_WINDOW') {
    return t('saveFailure.conflict.descOther')
  }
  return t(getSaveFailureDescriptionKey(failure.value.code))
})

const close = (): void => {
  if (failure.value) editorStore.DISMISS_SAVE_FAILURE_MODAL(failure.value.tabId)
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

.sf-ico.is-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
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

.sf-path,
.sf-note {
  border-radius: var(--radius-md);
  padding: 8px 10px;
  font-size: 12px;
  display: flex;
  align-items: flex-start;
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
  overflow-wrap: anywhere;
  word-break: break-word;
  min-width: 0;
}

.sf-note {
  margin-top: 10px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.sf-note.is-conflict {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.sf-note svg {
  flex-shrink: 0;
  margin-top: 2px;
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
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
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

@media (max-width: 600px) {
  .sf-footer {
    flex-direction: column-reverse;
    align-items: stretch;
  }

  .sf-footer-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
