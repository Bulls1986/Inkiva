<template>
  <InkModal
    :open="Boolean(tabId)"
    size="sm"
    :close-aria-label="t('dialog.close')"
    data-testid="close-guard-modal"
    @close="close"
  >
    <template #header="{ titleId }">
      <div class="cg-header">
        <span
          class="cg-ico"
          aria-hidden="true"
        >
          !
        </span>
        <div class="cg-header-copy">
          <h2
            :id="titleId"
            class="cg-title"
          >
            {{ t('saveFailure.closeGuard.title') }}
          </h2>
          <p class="cg-desc">
            {{ t('saveFailure.closeGuard.body') }}
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <div
        v-if="tabId"
        class="cg-footer"
      >
        <button
          type="button"
          class="cg-btn is-g"
          data-testid="close-guard-cancel-btn"
          @click="close"
        >
          {{ t('saveFailure.closeGuard.cancel') }}
        </button>
        <div class="cg-footer-actions">
          <button
            type="button"
            class="cg-btn"
            data-testid="close-guard-compare-btn"
            @click="onCompare"
          >
            {{ t('saveFailure.conflict.compareWithDisk') }}
          </button>
          <button
            type="button"
            class="cg-btn is-p"
            autofocus
            data-testid="close-guard-save-copy-btn"
            @click="onSaveCopy"
          >
            {{ t('saveFailure.conflict.saveAsCopy') }}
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
import InkModal from '@/components/common/InkModal.vue'

const { t } = useI18n()
const editorStore = useEditorStore()

const tabId = computed(() => editorStore.activeCloseGuardTabId)

const close = (): void => {
  editorStore.DISMISS_CLOSE_GUARD_MODAL()
}

const onCompare = (): void => {
  const id = tabId.value
  if (!id) return
  editorStore.OPEN_SAVE_CONFLICT_DIFF(id).catch(() => undefined)
}

const onSaveCopy = (): void => {
  const id = tabId.value
  if (!id) return
  editorStore.DISMISS_CLOSE_GUARD_MODAL()
  editorStore.FILE_SAVE_AS(id)
}
</script>

<style scoped>
.cg-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.cg-header-copy {
  min-width: 0;
}

.cg-ico {
  width: 34px;
  height: 34px;
  border-radius: var(--radius-lg);
  flex-shrink: 0;
  font: 700 16px/1 var(--font-ui);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.cg-title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.cg-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.cg-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.cg-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cg-btn {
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

.cg-btn:hover {
  background: var(--surface-hover);
}

.cg-btn.is-p {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.cg-btn.is-p:hover {
  background: var(--color-accent-solid-hover);
}

.cg-btn.is-g {
  background: transparent;
  border-color: transparent;
  color: var(--text-secondary);
}

.cg-btn.is-g:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.cg-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

@media (max-width: 600px) {
  .cg-footer {
    flex-direction: column-reverse;
    align-items: stretch;
  }

  .cg-footer-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
