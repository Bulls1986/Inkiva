<template>
  <div
    v-if="visible"
    class="img-missing-banner"
    role="status"
    data-testid="missing-images-doc-banner"
  >
    <div class="img-missing-banner__main">
      <span
        class="img-missing-banner__icon"
        aria-hidden="true"
      >
        !
      </span>
      <span class="img-missing-banner__text">
        {{ t('missingImage.bannerText', { count: missingItems.length }) }}
      </span>
    </div>
    <div class="img-missing-banner__actions">
      <button
        type="button"
        class="img-missing-banner__btn img-missing-banner__btn--primary"
        data-testid="missing-banner-locate"
        @click="handleLocateFirst"
      >
        {{ t('missingImage.locateFirstBtn') }}
      </button>
      <button
        v-if="missingItems.length >= 2"
        type="button"
        class="img-missing-banner__btn"
        data-testid="missing-banner-batch"
        @click="handleOpenBatchFix"
      >
        {{ t('missingImage.batchFixBtn') }}
      </button>
      <button
        type="button"
        class="img-missing-banner__dismiss"
        :aria-label="t('missingImage.dismissBanner')"
        @click="handleDismiss"
      >
        ×
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { imageInsertionCoordinator } from '@/services/imageInsertionCoordinator'

const { t } = useI18n()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const currentTabId = computed(() => editorStore.currentFile?.id ?? '')
const missingItems = computed(() =>
  imageInsertionCoordinator.getMissingImagesForTab(currentTabId.value)
)
const visible = computed(
  () =>
    missingItems.value.length > 0 &&
    !imageInsertionCoordinator.isMissingBannerDismissed(currentTabId.value)
)

const handleLocateFirst = (): void => {
  const card = document.querySelector<HTMLElement>('[data-testid="missing-image-card"]')
  card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  card?.querySelector<HTMLButtonElement>('[data-missing-action="relocate"]')?.focus()
}

const handleOpenBatchFix = (): void => {
  const file = editorStore.currentFile
  if (!file) return
  imageInsertionCoordinator.openBatchFixModal({
    tabId: file.id,
    documentPath: file.pathname ?? null,
    relativeDirName: preferencesStore.imageRelativeDirectoryName || 'assets'
  })
}

const handleDismiss = (): void => {
  if (currentTabId.value) {
    imageInsertionCoordinator.dismissMissingBanner(currentTabId.value)
  }
}
</script>

<style scoped>
.img-missing-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: nowrap;
  padding: 3px 12px;
  min-height: 30px;
  border-bottom: 1px solid var(--color-warning);
  background: var(--color-warning-soft);
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.25;
}

.img-missing-banner__main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.img-missing-banner__icon {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--color-warning);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.img-missing-banner__text {
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.img-missing-banner__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.img-missing-banner__btn {
  min-height: 24px;
  padding: 0 8px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.img-missing-banner__btn--primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
  font-weight: 600;
}

.img-missing-banner__dismiss {
  min-width: 24px;
  min-height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.img-missing-banner__btn:focus-visible,
.img-missing-banner__dismiss:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
