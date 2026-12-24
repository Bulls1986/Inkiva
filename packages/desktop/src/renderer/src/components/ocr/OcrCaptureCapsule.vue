<template>
  <div
    v-if="visible"
    class="ocr-capture-capsule"
    role="status"
    aria-live="polite"
    data-testid="ocr-capture-capsule"
    @mouseenter="emit('pause')"
    @mouseleave="emit('resume')"
    @focusin="emit('pause')"
    @focusout="emit('resume')"
  >
    <div class="ocr-capsule-head">
      <span class="ocr-capsule-title">
        {{ t('ocr.capsuleTitle') }}
      </span>
      <span class="ocr-capsule-badge">
        {{ t('ocr.offlineBadge') }}
      </span>
      <button
        type="button"
        class="ocr-capsule-close"
        data-testid="ocr-capsule-close"
        :title="t('ocr.close')"
        :aria-label="t('ocr.close')"
        @click="emit('close')"
      >
        ×
      </button>
    </div>

    <div
      class="ocr-capsule-preview"
      data-testid="ocr-capsule-preview"
    >
      {{ text }}
    </div>

    <div class="ocr-capsule-actions">
      <button
        type="button"
        class="ocr-capsule-btn"
        data-testid="ocr-capsule-copy"
        @click="emit('copy')"
      >
        {{ copied ? t('ocr.copied') : t('ocr.copyText') }}
      </button>
      <button
        type="button"
        class="ocr-capsule-btn is-primary"
        data-testid="ocr-capsule-insert"
        :disabled="isReadOnly"
        @click="emit('insert')"
      >
        {{ t('ocr.insertMarkdown') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{
  visible: boolean
  text: string
  copied?: boolean
  isReadOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'insert'): void
  (e: 'copy'): void
  (e: 'close'): void
  (e: 'pause'): void
  (e: 'resume'): void
}>()

const { t } = useI18n()
</script>

<style scoped>
.ocr-capture-capsule {
  position: fixed;
  right: 20px;
  bottom: 40px;
  z-index: var(--z-floating, 1200);
  width: min(340px, calc(100vw - 32px));
  padding: 10px 12px;
  border-radius: var(--radius-lg);
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ocr-capsule-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ocr-capsule-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  flex: 1;
  min-width: 0;
}

.ocr-capsule-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.ocr-capsule-close {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--icon-secondary);
  width: 22px;
  height: 22px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.ocr-capsule-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ocr-capsule-preview {
  max-height: 76px;
  overflow: hidden;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-family: var(--font-family-mono, monospace);
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

.ocr-capsule-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.ocr-capsule-btn {
  appearance: none;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.ocr-capsule-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.ocr-capsule-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ocr-capsule-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.ocr-capsule-btn.is-primary:hover:not(:disabled) {
  background: var(--color-accent-hover);
  border-color: var(--color-accent-hover);
}

.ocr-capsule-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
