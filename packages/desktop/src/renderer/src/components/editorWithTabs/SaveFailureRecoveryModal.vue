<template>
  <Teleport to="body">
    <div v-if="failure" class="sf-bg" data-testid="save-failure-recovery-modal" @click.self="close">
      <div ref="cardRef" class="sf-card" role="dialog" aria-modal="true" aria-labelledby="sf-title" tabindex="-1">
        <header>
          <span class="sf-ico" aria-hidden="true">!</span>
          <div>
            <h3 id="sf-title">{{ t('saveFailure.modalTitle') }}</h3>
            <p data-testid="save-failure-reason-desc">{{ t(getSaveFailureDescriptionKey(failure.code)) }}</p>
          </div>
        </header>
        <div class="sf-body">
          <div class="sf-path">
            <span>{{ failure.pathname || failure.filename }}</span>
            <b data-testid="save-failure-code-tag">{{ failure.code }}</b>
          </div>
          <div class="sf-note">✓ {{ t('saveFailure.safetyNote') }}</div>
        </div>
        <footer>
          <button type="button" class="is-g" data-testid="save-failure-cancel-btn" @click="close">
            {{ t('saveFailure.cancelKeepDirty') }}
          </button>
          <div>
            <button type="button" data-testid="save-failure-retry-btn" @click="editorStore.RETRY_SAVE_TAB(failure.tabId)">
              {{ t('saveFailure.retry') }}
            </button>
            <button type="button" class="is-p" data-testid="save-failure-save-as-btn" @click="editorStore.FILE_SAVE_AS(failure.tabId)">
              {{ t('saveFailure.saveAs') }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { getSaveFailureDescriptionKey } from '@/util/saveRecovery'

const { t } = useI18n()
const editorStore = useEditorStore()

const cardRef = ref<HTMLElement | null>(null)

const failure = computed(() =>
  editorStore.activeSaveFailureModalTabId
    ? editorStore.saveFailureByTabId[editorStore.activeSaveFailureModalTabId] ?? null
    : null
)
const close = (): void => {
  if (failure.value) editorStore.DISMISS_SAVE_FAILURE_MODAL(failure.value.tabId)
}

const onKeydown = (e: KeyboardEvent): void => {
  if (e.key === 'Escape' && failure.value) {
    e.preventDefault()
    e.stopPropagation()
    close()
  }
}

watch(
  () => Boolean(failure.value),
  (open) => {
    if (open) {
      window.addEventListener('keydown', onKeydown, true)
      nextTick(() => {
        if (failure.value) (cardRef.value?.querySelector<HTMLElement>('.is-p') ?? cardRef.value)?.focus()
      })
    } else {
      window.removeEventListener('keydown', onKeydown, true)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<style>
.sf-bg {
  position: fixed; inset: 0; background: rgb(15 23 42 / 34%);
  display: flex; align-items: center; justify-content: center; padding: 20px; z-index: var(--z-modal);
}
:root[data-inkiva-appearance='dark'] .sf-bg { background: rgb(0 0 0 / 56%); }
.sf-card {
  width: 100%; max-width: 476px; background: var(--surface-elevated); border: 1px solid var(--border-default);
  border-radius: var(--radius-lg); box-shadow: var(--elevation-floating); overflow: hidden; outline: none;
}
.sf-card header, .sf-card footer { padding: 14px 18px; display: flex; gap: 12px; }
.sf-card header { align-items: flex-start; }
.sf-ico {
  width: 34px; height: 34px; border-radius: 8px; flex-shrink: 0; font: 700 16px/1 sans-serif;
  background: var(--color-danger-soft); color: var(--color-danger-text); display: inline-flex; align-items: center; justify-content: center;
}
.sf-card h3 { margin: 0; font-size: 15px; font-weight: 600; color: var(--text-primary); }
.sf-card p { margin: 4px 0 0; font-size: 12.5px; color: var(--text-secondary); line-height: 1.5; }
.sf-body { padding: 0 18px 16px; }
.sf-path, .sf-note { border-radius: var(--radius-md); padding: 7px 10px; font-size: 12px; display: flex; align-items: center; gap: 8px; }
.sf-path {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px; line-height: 1.4; background: var(--surface-chrome);
  border: 1px solid var(--border-subtle); color: var(--text-secondary); justify-content: space-between;
}
.sf-path span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.sf-path b { font-size: 10.5px; padding: 1px 6px; border-radius: 4px; flex-shrink: 0; background: var(--color-danger-soft); color: var(--color-danger-text); }
.sf-note { margin-top: 10px; background: var(--color-success-soft); color: var(--color-success-text); }
.sf-card footer { background: var(--surface-chrome); border-top: 1px solid var(--border-subtle); align-items: center; justify-content: space-between; flex-wrap: wrap; }
.sf-card footer div { display: flex; gap: 8px; }
.sf-card button {
  height: 30px; padding: 0 13px; border-radius: var(--radius-md); font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
  border: 1px solid var(--border-default); background: var(--surface-elevated); color: var(--text-primary);
}
.sf-card button:hover { background: var(--surface-hover); }
.sf-card button.is-p { background: var(--color-accent-solid); border-color: transparent; color: #fff; }
.sf-card button.is-p:hover { background: var(--color-accent-solid-hover); }
.sf-card button.is-g { background: transparent; border-color: transparent; color: var(--text-secondary); }
.sf-card button.is-g:hover { color: var(--text-primary); }
.sf-card button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
</style>
