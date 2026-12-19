<template>
  <div
    class="lightbox-redact-tools"
    data-testid="lightbox-redact-toolbar"
  >
    <button
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
      :class="{ 'is-active': activeTool === 'mosaic' }"
      :disabled="!canEdit"
      :title="t('lightbox.redact.mosaic')"
      :aria-pressed="activeTool === 'mosaic'"
      data-testid="lightbox-redact-mosaic"
      @click="emit('select-tool', 'mosaic')"
    >
      {{ t('lightbox.redact.mosaic') }}
    </button>

    <button
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
      :class="{ 'is-active': activeTool === 'rect' }"
      :disabled="!canEdit"
      :title="t('lightbox.redact.rect')"
      :aria-pressed="activeTool === 'rect'"
      data-testid="lightbox-redact-rect"
      @click="emit('select-tool', 'rect')"
    >
      {{ t('lightbox.redact.rect') }}
    </button>

    <button
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
      :class="{ 'is-active': activeTool === 'arrow' }"
      :disabled="!canEdit"
      :title="t('lightbox.redact.arrow')"
      :aria-pressed="activeTool === 'arrow'"
      data-testid="lightbox-redact-arrow"
      @click="emit('select-tool', 'arrow')"
    >
      {{ t('lightbox.redact.arrow') }}
    </button>

    <button
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
      :disabled="!canEdit || !canUndo"
      :title="t('lightbox.redact.undo')"
      data-testid="lightbox-redact-undo"
      @click="emit('undo')"
    >
      {{ t('lightbox.redact.undo') }}
    </button>

    <button
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
      :disabled="!canEdit || commandCount === 0"
      :title="t('lightbox.redact.clear')"
      data-testid="lightbox-redact-clear"
      @click="emit('clear')"
    >
      {{ t('lightbox.redact.clear') }}
    </button>

    <button
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text is-save"
      :disabled="!canEdit || commandCount === 0 || saving"
      :title="t('lightbox.redact.applyAndWriteBack')"
      data-testid="lightbox-redact-save"
      @click="emit('save')"
    >
      {{ saving ? t('lightbox.redact.saving') : t('lightbox.redact.applyAndWriteBack') }}
    </button>

    <button
      v-if="hasBackup"
      type="button"
      class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
      :disabled="isReadOnly || saving"
      :title="t('lightbox.redact.revertBackup')"
      data-testid="lightbox-redact-revert"
      @click="emit('revert')"
    >
      {{ t('lightbox.redact.revertBackup') }}
    </button>

    <span
      v-if="isReadOnly"
      class="lightbox-redact-readonly"
      data-testid="lightbox-redact-readonly-badge"
    >
      {{ t('lightbox.redact.readOnlyDisabled') }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { LightboxRedactTool } from '@shared/types/lightboxRedact'

defineProps<{
  activeTool: LightboxRedactTool | null
  commandCount: number
  canUndo: boolean
  canEdit: boolean
  hasBackup: boolean
  saving: boolean
  isReadOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'select-tool', tool: LightboxRedactTool): void
  (e: 'undo'): void
  (e: 'clear'): void
  (e: 'save'): void
  (e: 'revert'): void
}>()

const { t } = useI18n()
</script>

<style scoped>
.lightbox-redact-tools {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.inkiva-lightbox-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  height: 28px;
  min-width: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #e8ebf0;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.inkiva-lightbox-btn:hover:not(:disabled) {
  background: rgb(255 255 255 / 14%);
  color: #ffffff;
}

.inkiva-lightbox-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px rgb(96 165 250 / 80%);
}

.inkiva-lightbox-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.inkiva-lightbox-btn.is-active {
  background: var(--color-accent-solid, #2563eb);
  color: #ffffff;
}

.inkiva-lightbox-btn.is-save:not(:disabled) {
  background: rgb(59 130 246 / 24%);
  color: #93c5fd;
}

.inkiva-lightbox-btn.is-save:hover:not(:disabled) {
  background: rgb(59 130 246 / 36%);
  color: #dbeafe;
}

.lightbox-redact-readonly {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 22px;
  margin-left: 4px;
  padding: 0 8px;
  border-radius: 999px;
  background: rgb(245 158 11 / 18%);
  border: 1px solid rgb(245 158 11 / 35%);
  color: #fbbf24;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
</style>
