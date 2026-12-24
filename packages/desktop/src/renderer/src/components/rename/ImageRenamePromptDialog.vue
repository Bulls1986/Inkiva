<template>
  <InkModal
    :open="state.visible"
    size="sm"
    :close-aria-label="t('editor.imageRenamePrompt.cancel')"
    data-testid="image-rename-prompt-dialog"
    @close="onCancel"
  >
    <template #header="{ titleId }">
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
          <circle
            cx="5.2"
            cy="6.2"
            r="1.2"
            fill="currentColor"
          />
          <path
            d="M3 11.5L6.5 8L9 10.5L11.2 8.5L13.5 11.5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <h2
          :id="titleId"
          class="image-rename-prompt-title"
        >
          {{ t('editor.imageRenamePrompt.title') }}
        </h2>
      </div>
    </template>

    <p class="image-rename-prompt-desc">
      {{ t('editor.imageRenamePrompt.description') }}
    </p>

    <label
      class="image-rename-prompt-label"
      for="image-rename-prompt-input"
    >
      {{ t('editor.imageRenamePrompt.inputLabel') }}
    </label>
    <input
      id="image-rename-prompt-input"
      ref="inputRef"
      v-model="draftName"
      type="text"
      class="image-rename-prompt-input"
      autofocus
      data-testid="image-rename-prompt-input"
      @keydown.enter="onEnterKey"
    >

    <div class="image-rename-prompt-preview-row">
      <span class="image-rename-prompt-preview-label">
        {{ t('editor.imageRenamePrompt.previewLabel') }}
      </span>
      <code
        class="image-rename-prompt-preview-code"
        data-testid="image-rename-prompt-preview"
      >
        {{ previewFileName }}
      </code>
    </div>

    <template #footer>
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
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { buildFormattedImageFilename, IMAGE_NAMING_TOKENS } from '@shared/imageNaming'
import InkModal from '@/components/common/InkModal.vue'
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

const onEnterKey = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  onConfirm()
}

const onConfirm = () => {
  resolveImageRenamePrompt(draftName.value.trim() || state.value.defaultBaseName)
}

const onCancel = () => {
  resolveImageRenamePrompt(null)
}
</script>

<style scoped>
.image-rename-prompt-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.image-rename-prompt-icon {
  color: var(--color-accent-text);
  flex-shrink: 0;
}

.image-rename-prompt-title {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.image-rename-prompt-desc {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.image-rename-prompt-label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary);
}

.image-rename-prompt-input {
  width: 100%;
  box-sizing: border-box;
  height: var(--control-height-md);
  padding: 0 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 12px;
}

.image-rename-prompt-input:focus-visible,
.image-rename-prompt-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.image-rename-prompt-input:focus-visible {
  border-color: var(--border-focus);
}

.image-rename-prompt-preview-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 6px 10px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}

.image-rename-prompt-preview-label {
  color: var(--text-secondary);
  flex-shrink: 0;
}

.image-rename-prompt-preview-code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--color-accent-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-rename-prompt-btn {
  height: var(--control-height-sm);
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.image-rename-prompt-btn-secondary {
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
}

.image-rename-prompt-btn-secondary:hover {
  background: var(--surface-hover);
}

.image-rename-prompt-btn-primary {
  border: 1px solid transparent;
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.image-rename-prompt-btn-primary:hover {
  background: var(--color-accent-solid-hover);
}
</style>
