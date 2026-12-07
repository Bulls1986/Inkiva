<template>
  <Teleport to="body">
    <div
      v-if="state.visible"
      class="image-rename-prompt-backdrop"
      data-testid="image-rename-prompt-dialog"
      @click.self="onCancel"
    >
      <div
        class="image-rename-prompt-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="image-rename-prompt-title"
        @keydown.escape.prevent="onCancel"
      >
        <div class="image-rename-prompt-header">
          <div class="image-rename-prompt-title-row">
            <svg
              class="image-rename-prompt-icon"
              viewBox="0 0 16 16"
              width="16"
              height="16"
              aria-hidden="true"
            >
              <rect
                x="1.5"
                y="2.5"
                width="13"
                height="11"
                rx="1.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.3"
              />
              <circle cx="5.2" cy="6.2" r="1.2" fill="currentColor" />
              <path
                d="M3 11.5L6.5 8L9 10.5L11.2 8.5L13.5 11.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.3"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <h3 id="image-rename-prompt-title" class="image-rename-prompt-title">
              {{ t('editor.imageRenamePrompt.title') }}
            </h3>
          </div>
          <button
            type="button"
            class="image-rename-prompt-close"
            :aria-label="t('editor.imageRenamePrompt.cancel')"
            @click="onCancel"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M4 4L12 12M12 4L4 12"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </div>

        <p class="image-rename-prompt-desc">
          {{ t('editor.imageRenamePrompt.description') }}
        </p>

        <label class="image-rename-prompt-label" for="image-rename-prompt-input">
          {{ t('editor.imageRenamePrompt.inputLabel') }}
        </label>
        <input
          id="image-rename-prompt-input"
          ref="inputRef"
          v-model="draftName"
          type="text"
          class="image-rename-prompt-input"
          data-testid="image-rename-prompt-input"
          @keydown.enter.prevent="onConfirm"
        >

        <div class="image-rename-prompt-preview-row">
          <span class="image-rename-prompt-preview-label">
            {{ t('editor.imageRenamePrompt.previewLabel') }}
          </span>
          <code class="image-rename-prompt-preview-code" data-testid="image-rename-prompt-preview">
            {{ previewFileName }}
          </code>
        </div>

        <div class="image-rename-prompt-actions">
          <button
            type="button"
            class="image-rename-prompt-btn image-rename-prompt-btn-secondary"
            data-testid="image-rename-prompt-cancel"
            @click="onCancel"
          >
            {{ t('editor.imageRenamePrompt.cancel') }}
          </button>
          <button
            type="button"
            class="image-rename-prompt-btn image-rename-prompt-btn-primary"
            data-testid="image-rename-prompt-confirm"
            @click="onConfirm"
          >
            {{ t('editor.imageRenamePrompt.confirm') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { buildFormattedImageFilename, IMAGE_NAMING_TOKENS } from '@shared/imageNaming'
import {
  imageRenamePromptState as state,
  resolveImageRenamePrompt
} from '@/services/imageRenamePrompt'

const { t } = useI18n()
const inputRef = ref<HTMLInputElement | null>(null)
const draftName = ref('')

const previewFileName = computed(() => {
  const built = buildFormattedImageFilename({
    template: IMAGE_NAMING_TOKENS.filename,
    customName: draftName.value,
    docFilename: state.value.docFilename,
    hash8: state.value.hash8,
    ext: state.value.ext
  })
  return built.fileName
})

watch(
  () => state.value.visible,
  (visible) => {
    if (!visible) return
    draftName.value = state.value.defaultBaseName
    nextTick(() => {
      inputRef.value?.focus()
      inputRef.value?.select()
    })
  }
)

const onConfirm = () => {
  resolveImageRenamePrompt(draftName.value.trim() || state.value.defaultBaseName)
}

const onCancel = () => {
  resolveImageRenamePrompt(null)
}
</script>

<style scoped>
.image-rename-prompt-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(15, 23, 42, 0.42);
}

.image-rename-prompt-card {
  width: min(440px, 100%);
  padding: 16px;
  border-radius: 10px;
  background: var(--surface-elevated, var(--editorBgColor));
  color: var(--text-primary, var(--editorColor));
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.24);
}

.image-rename-prompt-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.image-rename-prompt-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.image-rename-prompt-icon {
  color: var(--color-accent-text, var(--themeColor));
  flex-shrink: 0;
}

.image-rename-prompt-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, var(--editorColor));
}

.image-rename-prompt-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary, var(--sideBarColor));
  cursor: pointer;
}

.image-rename-prompt-close:hover {
  background: var(--surface-hover, rgba(128, 128, 128, 0.14));
  color: var(--text-primary, var(--editorColor));
}

.image-rename-prompt-close:focus-visible,
.image-rename-prompt-input:focus-visible,
.image-rename-prompt-btn:focus-visible {
  outline: 2px solid var(--color-accent-solid, var(--themeColor));
  outline-offset: 2px;
}

.image-rename-prompt-desc {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary, var(--sideBarColor));
}

.image-rename-prompt-label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary, var(--editorColor));
}

.image-rename-prompt-input {
  width: 100%;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  background: var(--surface-chrome, var(--editorBgColor));
  color: var(--text-primary, var(--editorColor));
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.image-rename-prompt-preview-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--surface-chrome, rgba(128, 128, 128, 0.08));
  font-size: 12px;
}

.image-rename-prompt-preview-label {
  color: var(--text-secondary, var(--sideBarColor));
  flex-shrink: 0;
}

.image-rename-prompt-preview-code {
  font-family: var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
  color: var(--color-accent-text, var(--themeColor));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-rename-prompt-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.image-rename-prompt-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.image-rename-prompt-btn-secondary {
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  background: transparent;
  color: var(--text-primary, var(--editorColor));
}

.image-rename-prompt-btn-primary {
  border: 1px solid transparent;
  background: var(--color-accent-solid, var(--themeColor));
  color: #ffffff;
}
</style>
