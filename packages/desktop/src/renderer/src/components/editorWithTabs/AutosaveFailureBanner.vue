<template>
  <div v-if="banner" class="as-fail" data-testid="autosave-failure-banner" role="alert">
    <div class="as-fail__l">
      <span class="as-fail__i" aria-hidden="true">!</span>
      <div>
        <b>{{ t(getAutosaveBannerKey(banner.code)) }}</b>
        <span class="as-fail__s">{{ t('saveFailure.autosaveBannerSub') }}</span>
      </div>
    </div>
    <div>
      <button type="button" class="is-d" data-testid="autosave-banner-save-as-btn" @click="editorStore.FILE_SAVE_AS(banner.tabId)">
        {{ t('saveFailure.saveAs') }}
      </button>
      <button type="button" data-testid="autosave-banner-retry-btn" @click="editorStore.RETRY_SAVE_TAB(banner.tabId)">
        {{ t('saveFailure.retry') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { getAutosaveBannerKey } from '@/util/saveRecovery'

const { t } = useI18n()
const editorStore = useEditorStore()
const { currentFile, autosavePausedByTabId, saveFailureByTabId } = storeToRefs(editorStore)

const banner = computed(() => {
  const f = currentFile.value
  return f && !f.isSaved && autosavePausedByTabId.value[f.id]
    ? saveFailureByTabId.value[f.id] ?? null
    : null
})
</script>

<style>
.as-fail {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px;
  padding: 8px 14px; background: var(--color-danger-soft); border-bottom: 1px solid rgb(214 69 69 / 26%); font-size: 12.5px;
}
.as-fail > div { display: flex; align-items: center; gap: 8px; }
.as-fail__l { min-width: 0; flex: 1; }
.as-fail__i {
  width: 20px; height: 20px; border-radius: 50%; background: var(--color-danger); color: #fff; font: 700 12px/1 sans-serif;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.as-fail b { color: var(--color-danger-text); font-weight: 500; }
.as-fail__s { color: var(--text-secondary); font-size: 11.5px; margin-left: 6px; }
.as-fail button {
  height: 26px; padding: 0 10px; border-radius: var(--radius-md); font-size: 12px; cursor: pointer; white-space: nowrap;
  border: 1px solid var(--border-default); background: var(--surface-elevated); color: var(--text-primary);
}
.as-fail button.is-d { background: var(--color-danger); border-color: transparent; color: #fff; }
.as-fail button:hover { filter: brightness(0.95); }
.as-fail button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
</style>
