<template>
  <InkModal
    :open="modal.visible"
    size="md"
    :title="t('imageGuide.title')"
    :subtitle="t('imageGuide.subtitle')"
    :close-aria-label="t('imageGuide.cancelBtn')"
    data-testid="image-storage-guide-modal"
    @close="handleCancel"
  >
    <div
      class="img-guide-body"
      role="radiogroup"
      :aria-label="t('imageGuide.title')"
      @keydown="handleRadioKeydown"
    >
      <button
        v-for="option in strategyOptions"
        :key="option.id"
        type="button"
        role="radio"
        class="img-guide-card"
        :class="{ 'is-selected': modal.selectedStrategy === option.id }"
        :aria-checked="modal.selectedStrategy === option.id"
        :data-testid="`img-guide-option-${option.id}`"
        @click="modal.selectedStrategy = option.id"
      >
        <span
          class="img-guide-radio"
          aria-hidden="true"
        >
          <span
            v-if="modal.selectedStrategy === option.id"
            class="img-guide-radio-dot"
          />
        </span>
        <span class="img-guide-card-content">
          <span class="img-guide-card-title-row">
            <span class="img-guide-card-title">{{ option.title }}</span>
            <span
              v-if="option.badge"
              class="img-guide-badge"
            >
              {{ option.badge }}
            </span>
          </span>
          <span class="img-guide-card-desc">{{ option.description }}</span>
        </span>
      </button>

      <div
        class="img-guide-preview"
        data-testid="img-guide-preview"
      >
        <div class="img-guide-preview-row">
          <span class="img-guide-preview-label">{{ t('imageGuide.previewSavedTo') }}</span>
          <code
            class="img-guide-preview-code"
            :title="preview.savedToFullPath"
          >
            {{ preview.savedToLabel }}
          </code>
        </div>
        <div class="img-guide-preview-row">
          <span class="img-guide-preview-label">{{ t('imageGuide.previewMarkdown') }}</span>
          <code class="img-guide-preview-code">{{ preview.markdownSnippet }}</code>
        </div>
      </div>

      <div
        v-if="collisionInfo.hasCollision"
        class="img-guide-collision"
        data-testid="img-guide-collision"
        role="status"
      >
        <div class="img-guide-collision-title">
          <span aria-hidden="true">!</span>
          <span>{{ t('imageGuide.collisionTitle', { name: modal.fileName }) }}</span>
        </div>
        <div class="img-guide-collision-options">
          <label class="img-guide-collision-label">
            <input
              v-model="modal.collisionMode"
              type="radio"
              value="rename"
              name="img-guide-collision-mode"
            >
            <span>{{ t('imageGuide.collisionRename', { name: collisionInfo.finalFileName }) }}</span>
          </label>
          <label class="img-guide-collision-label">
            <input
              v-model="modal.collisionMode"
              type="radio"
              value="overwrite"
              name="img-guide-collision-mode"
            >
            <span>{{ t('imageGuide.collisionOverwrite') }}</span>
          </label>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="img-guide-footer">
        <label class="img-guide-remember">
          <input
            v-model="modal.rememberChoice"
            type="checkbox"
            data-testid="img-guide-remember"
          >
          <span class="img-guide-remember-copy">
            <span>{{ t('imageGuide.rememberLabel') }}</span>
            <span class="img-guide-remember-hint">{{ t('imageGuide.rememberHint') }}</span>
          </span>
        </label>
        <div class="img-guide-actions">
          <button
            type="button"
            class="img-guide-btn"
            data-testid="img-guide-cancel"
            @click="handleCancel"
          >
            {{ t('imageGuide.cancelBtn') }}
          </button>
          <button
            ref="confirmBtnRef"
            type="button"
            class="img-guide-btn img-guide-btn--primary"
            data-testid="img-guide-confirm"
            @click="handleConfirm"
          >
            {{ t('imageGuide.confirmBtn') }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>

  <div
    v-if="undoToast && undoToast.visible"
    class="img-guide-undo-toast"
    role="status"
    aria-live="polite"
    data-testid="img-guide-undo-toast"
  >
    <span class="img-guide-undo-text">
      {{ t('imageGuide.savedUndoToast', { path: undoToast.savedLabel }) }}
    </span>
    <button
      type="button"
      class="img-guide-undo-btn"
      data-testid="img-guide-undo-btn"
      @click="handleUndo"
    >
      {{ t('imageGuide.undoBtn') }}
    </button>
    <button
      type="button"
      class="img-guide-undo-close"
      :aria-label="t('imageGuide.cancelBtn')"
      @click="imageInsertionCoordinator.dismissUndoToast()"
    >
      ×
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import { useEditorStore } from '@/store/editor'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import {
  buildImagePreview,
  imageInsertionCoordinator
} from '@/services/imageInsertionCoordinator'
import type { ImageStorageStrategy } from '@shared/types/imageAssets'

const { t } = useI18n()
const editorStore = useEditorStore()
const confirmBtnRef = ref<HTMLButtonElement | null>(null)

const modal = computed(() => imageInsertionCoordinator.state.guideModal)
const undoToast = computed(() => imageInsertionCoordinator.state.undoToast)

const strategyOptions = computed<Array<{
  id: ImageStorageStrategy
  title: string
  badge?: string
  description: string
}>>(() => [
  {
    id: 'assets',
    title: t('imageGuide.optionAssetsTitle'),
    badge: t('imageGuide.optionAssetsBadge'),
    description: t('imageGuide.optionAssetsDesc')
  },
  {
    id: 'global',
    title: t('imageGuide.optionGlobalTitle'),
    description: t('imageGuide.optionGlobalDesc')
  },
  {
    id: 'keep',
    title: t('imageGuide.optionKeepTitle'),
    description: t('imageGuide.optionKeepDesc')
  }
])

const preview = computed(() =>
  buildImagePreview({
    strategy: modal.value.selectedStrategy,
    fileName: modal.value.fileName,
    alt: modal.value.alt,
    documentPath: modal.value.documentPath,
    relativeDirName: modal.value.relativeDirName,
    globalImageDir: modal.value.globalImageDir,
    sourcePath: modal.value.sourcePath,
    existingFileNames: modal.value.existingFileNames,
    collisionMode: modal.value.collisionMode
  })
)

const collisionInfo = computed(() =>
  buildImagePreview({
    strategy: modal.value.selectedStrategy,
    fileName: modal.value.fileName,
    alt: modal.value.alt,
    documentPath: modal.value.documentPath,
    relativeDirName: modal.value.relativeDirName,
    globalImageDir: modal.value.globalImageDir,
    sourcePath: modal.value.sourcePath,
    existingFileNames: modal.value.existingFileNames,
    collisionMode: 'rename'
  })
)

watch(
  () => modal.value.visible,
  (open) => {
    if (open) {
      nextTick(() => confirmBtnRef.value?.focus()).catch(() => undefined)
    }
  }
)

const handleRadioKeydown = (event: KeyboardEvent): void => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const order: ImageStorageStrategy[] = ['assets', 'global', 'keep']
  const idx = order.indexOf(modal.value.selectedStrategy)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const next = order[(idx + delta + order.length) % order.length]
  event.preventDefault()
  modal.value.selectedStrategy = next
}

const handleConfirm = (): void => {
  imageInsertionCoordinator.confirmGuideModal()
}

const handleCancel = (): void => {
  imageInsertionCoordinator.cancelGuideModal()
}

const readLiveTabMarkdown = (tabId: string, fallback: string): string =>
  documentRevisionSnapshots.readMarkdown(tabId, documentRevisionSnapshots.currentRevision(tabId)) ?? fallback

const handleUndo = (): void => {
  const toastTabId = undoToast.value?.tabId ?? editorStore.currentFile?.id ?? ''
  imageInsertionCoordinator.triggerUndoLastInsertion({
    afterUndoFlush: async () => {
      await nextTick()
      await Promise.resolve()
      editorStore.flushActiveEditorForSave?.()
    },
    getCurrentMarkdown: () => {
      const targetTab = editorStore.tabs.find((item) => item.id === toastTabId) ?? editorStore.currentFile
      if (!targetTab) return ''
      return readLiveTabMarkdown(targetTab.id, targetTab.markdown ?? '')
    },
    getDocumentPath: () => {
      const targetTab = editorStore.tabs.find((item) => item.id === toastTabId) ?? editorStore.currentFile
      return targetTab?.pathname ?? null
    },
    getOtherDocs: () =>
      editorStore.tabs
        .filter((item) => item.id !== toastTabId)
        .map((item) => ({
          markdown: readLiveTabMarkdown(item.id, item.markdown ?? ''),
          documentPath: item.pathname ?? null
        }))
  }).catch(() => undefined)
}
</script>

<style scoped>
.img-guide-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.img-guide-card {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--motion-fast), background-color var(--motion-fast);
}

.img-guide-card:hover {
  background: var(--surface-hover);
}

.img-guide-card.is-selected {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.img-guide-card:focus-visible,
.img-guide-btn:focus-visible,
.img-guide-undo-btn:focus-visible,
.img-guide-undo-close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.img-guide-radio {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  border-radius: 50%;
  border: 1.5px solid var(--border-default);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--surface-editor);
}

.img-guide-card.is-selected .img-guide-radio {
  border-color: var(--color-accent);
}

.img-guide-radio-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-accent);
}

.img-guide-card-content {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.img-guide-card-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.img-guide-card-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.img-guide-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.img-guide-card-desc {
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.img-guide-preview {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.img-guide-preview-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.img-guide-preview-label {
  flex: 0 0 84px;
  font-size: 12px;
  color: var(--text-secondary);
}

.img-guide-preview-code {
  flex: 1;
  min-width: 0;
  font-family: var(--font-family-mono);
  font-size: 11.5px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.img-guide-collision {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-warning);
  background: var(--color-warning-soft);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.img-guide-collision-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-warning-text);
}

.img-guide-collision-options {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--text-primary);
}

.img-guide-collision-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 24px;
  cursor: pointer;
}

.img-guide-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.img-guide-remember {
  display: inline-flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
  min-height: 24px;
}

.img-guide-remember-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  color: var(--text-primary);
}

.img-guide-remember-hint {
  font-size: 11px;
  color: var(--text-secondary);
}

.img-guide-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.img-guide-btn {
  min-height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.img-guide-btn:hover {
  background: var(--surface-hover);
}

.img-guide-btn--primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
  font-weight: 600;
}

.img-guide-btn--primary:hover {
  background: var(--color-accent-solid-hover);
}

.img-guide-undo-toast {
  position: fixed;
  left: 50%;
  bottom: 42px;
  transform: translateX(-50%);
  z-index: var(--z-toast, 180);
  display: inline-flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 32px);
  padding: 8px 12px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
  font-size: 12.5px;
}

.img-guide-undo-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.img-guide-undo-btn {
  min-height: 24px;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.img-guide-undo-close {
  min-width: 24px;
  min-height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
</style>
