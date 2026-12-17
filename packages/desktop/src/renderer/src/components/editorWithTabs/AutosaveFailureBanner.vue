<template>
  <div v-if="banner" class="remote-image-banner as-fail" data-testid="autosave-failure-banner" role="alert">
    <div class="remote-image-banner__main">
      <span class="as-fail__i" aria-hidden="true">!</span>
      <div>
        <b>{{ t(getAutosaveBannerKey(banner.code)) }}</b>
        <span class="as-fail__s">{{ t('saveFailure.autosaveBannerSub') }}</span>
      </div>
    </div>
    <div class="remote-image-banner__actions">
      <button type="button" class="remote-image-banner__btn is-d" data-testid="autosave-banner-save-as-btn" @click="editorStore.FILE_SAVE_AS(banner.tabId)">
        {{ t('saveFailure.saveAs') }}
      </button>
      <button type="button" class="remote-image-banner__btn remote-image-banner__btn--secondary" data-testid="autosave-banner-retry-btn" @click="editorStore.RETRY_SAVE_TAB(banner.tabId)">
        {{ t('saveFailure.retry') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { getAutosaveBannerKey } from '@/util/saveRecovery'

const { t } = useI18n()
const editorStore = useEditorStore()

const banner = computed(() => {
  const f = editorStore.currentFile
  return f && !f.isSaved && editorStore.autosavePausedByTabId[f.id]
    ? editorStore.saveFailureByTabId[f.id] ?? null
    : null
})
</script>

<style>
.as-fail { background: var(--color-danger-soft); border-left: 3px solid var(--color-danger); }
.as-fail__i {
  width: 20px; height: 20px; border-radius: 50%; background: var(--color-danger); color: #fff; font: 700 12px/1 sans-serif;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.as-fail b { color: var(--color-danger-text); font-weight: 500; }
.as-fail__s { color: var(--text-secondary); font-size: 11.5px; margin-left: 6px; }
.as-fail button.is-d { background: var(--color-danger); border: 1px solid var(--color-danger); color: #fff; }
.as-fail button.is-d:hover { filter: brightness(0.95); }
</style>
