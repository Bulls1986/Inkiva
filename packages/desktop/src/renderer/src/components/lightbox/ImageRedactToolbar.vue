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
  gap: 2px;
}

.inkiva-lightbox-btn.is-active {
  background: var(--color-accent-solid);
  color: var(--capsule-text);
}

.inkiva-lightbox-btn.is-save:not(:disabled) {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.lightbox-redact-readonly {
  margin-left: 4px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
  white-space: nowrap;
}
</style>
