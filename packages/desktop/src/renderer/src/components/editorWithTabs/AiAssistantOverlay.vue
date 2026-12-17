<template>
  <div
    v-if="showAnySurface"
    class="ai-assistant-overlay"
    data-testid="ai-assistant-overlay"
  >
    <!-- 1. Compact selection floating toolbar (hidden when Diff card is visible or editor is read-only) -->
    <div
      v-if="showToolbar"
      class="ai-selection-bar"
      :style="floatingPositionStyle"
      role="toolbar"
      :aria-label="t('aiAssistant.toolbarAriaLabel')"
      data-testid="ai-selection-bar"
      @mousedown.prevent
    >
      <template v-if="aiStore.isRunning">
        <span class="ai-running-pill">
          <span
            class="ai-spinner"
            aria-hidden="true"
          />
          <span>{{ t('aiAssistant.running') }}</span>
        </span>
        <button
          type="button"
          class="ai-bar-btn ai-bar-cancel"
          data-testid="ai-cancel-run-btn"
          @click="handleCancelRun"
        >
          {{ t('aiAssistant.cancel') }}
        </button>
      </template>
      <template v-else>
        <span class="ai-bar-badge">{{ t('aiAssistant.badge') }}</span>
        <button
          v-for="action in actionButtons"
          :key="action.id"
          type="button"
          class="ai-bar-btn"
          :data-testid="`ai-action-${action.id}`"
          @click="emit('run', action.id)"
        >
          {{ action.label }}
        </button>
      </template>
    </div>

    <!-- 2. Inline transient error toast when a request fails or is blocked offline -->
    <div
      v-if="aiStore.lastError && !aiStore.preview.visible"
      class="ai-error-banner"
      :style="floatingPositionStyle"
      role="alert"
      data-testid="ai-error-banner"
    >
      <span>{{ resolvedErrorText }}</span>
      <button
        type="button"
        class="ai-error-dismiss"
        :aria-label="t('common.close')"
        @click="aiStore.discardPreview()"
      >
        ×
      </button>
    </div>

    <!-- 3. Non-destructive Diff Preview Card (explicit user consent required before writing back) -->
    <div
      v-if="aiStore.preview.visible"
      class="ai-diff-card"
      :style="diffPositionStyle"
      role="dialog"
      :aria-label="t('aiAssistant.diffTitle')"
      data-testid="ai-diff-card"
      @keydown.esc.stop="aiStore.discardPreview()"
    >
      <div class="ai-diff-header">
        <div class="ai-diff-title-group">
          <span class="ai-diff-title">{{ t('aiAssistant.diffTitle') }}</span>
          <span class="ai-diff-meta">
            {{ aiStore.preview.model || t('aiAssistant.localModel') }}
          </span>
        </div>
        <button
          type="button"
          class="ai-diff-close"
          :aria-label="t('aiAssistant.discard')"
          data-testid="ai-diff-discard-x"
          @click="aiStore.discardPreview()"
        >
          ×
        </button>
      </div>

      <div class="ai-diff-body">
        <div
          v-for="(row, idx) in aiStore.preview.diffRows"
          :key="idx"
          class="ai-diff-line"
          :class="`is-${row.kind}`"
        >
          <span class="ai-diff-gutter">
            {{ row.kind === 'del' ? '-' : row.kind === 'add' ? '+' : ' ' }}
          </span>
          <span class="ai-diff-text">{{ row.text || ' ' }}</span>
        </div>
      </div>

      <div class="ai-diff-footer">
        <span class="ai-diff-undo-hint">{{ t('aiAssistant.undoHint') }}</span>
        <div class="ai-diff-actions">
          <button
            type="button"
            class="ai-btn-ghost"
            data-testid="ai-diff-discard-btn"
            @click="aiStore.discardPreview()"
          >
            {{ t('aiAssistant.discard') }}
          </button>
          <button
            type="button"
            class="ai-btn-secondary"
            data-testid="ai-diff-insert-below-btn"
            @click="emit('apply', 'insert-below')"
          >
            {{ t('aiAssistant.insertBelow') }}
          </button>
          <button
            type="button"
            class="ai-btn-primary"
            data-testid="ai-diff-accept-btn"
            @click="emit('apply', 'replace')"
          >
            {{ t('aiAssistant.acceptReplace') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAiAssistantStore } from '@/store/aiAssistant'
import type { AiActionType } from '@shared/types/aiAssistant'

export interface AiSelectionAnchorRect {
  top: number
  left: number
  bottom: number
  width: number
}

const props = defineProps<{
  selectionRect: AiSelectionAnchorRect | null
  selectedText: string
  readOnly: boolean
}>()

const emit = defineEmits<{
  (e: 'run', action: AiActionType): void
  (e: 'apply', mode: 'replace' | 'insert-below'): void
}>()

const { t } = useI18n()
const aiStore = useAiAssistantStore()

const actionButtons = computed<Array<{ id: AiActionType; label: string }>>(() => [
  { id: 'polish', label: t('aiAssistant.actions.polish') },
  { id: 'translate', label: t('aiAssistant.actions.translate') },
  { id: 'summarize', label: t('aiAssistant.actions.summarize') },
  { id: 'continue', label: t('aiAssistant.actions.continue') }
])

const showToolbar = computed(() => {
  if (props.readOnly) return false
  if (aiStore.preview.visible) return false
  if (aiStore.isRunning) return true
  return Boolean(props.selectionRect && props.selectedText.trim().length > 0)
})

const showAnySurface = computed(
  () => showToolbar.value || aiStore.preview.visible || Boolean(aiStore.lastError)
)

const resolvedErrorText = computed(() => {
  if (aiStore.lastErrorCode === 'OFFLINE_BLOCKED') {
    return t('aiAssistant.offlineBlockedError')
  }
  return aiStore.lastError
})

const floatingPositionStyle = computed(() => {
  const rect = props.selectionRect
  if (!rect) {
    return { top: '64px', left: '50%', transform: 'translateX(-50%)' }
  }
  const top = Math.max(48, rect.top - 42)
  const left = Math.max(16, Math.min(rect.left, window.innerWidth - 360))
  return { top: `${top}px`, left: `${left}px` }
})

const diffPositionStyle = computed(() => {
  const rect = props.selectionRect
  if (!rect) {
    return { top: '84px', left: '50%', transform: 'translateX(-50%)' }
  }
  const maxTop = Math.max(64, window.innerHeight - 300)
  const top = Math.min(maxTop, Math.max(56, rect.bottom + 8))
  const left = Math.max(16, Math.min(rect.left, window.innerWidth - 460))
  return { top: `${top}px`, left: `${left}px` }
})

const handleCancelRun = (): void => {
  aiStore.cancelActiveRun().catch(() => {})
}
</script>

<style scoped>
.ai-assistant-overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: var(--z-floating);
}

.ai-selection-bar,
.ai-error-banner,
.ai-diff-card {
  position: fixed;
  pointer-events: auto;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
}

.ai-selection-bar {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 6px;
  border-radius: var(--radius-lg);
}

.ai-bar-badge {
  font-size: var(--font-size-metadata);
  font-weight: var(--font-weight-emphasis);
  color: var(--color-accent-text);
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  margin-right: 2px;
}

.ai-bar-btn {
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-size-metadata);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.ai-bar-btn:hover {
  background: var(--surface-hover);
}

.ai-bar-cancel {
  color: var(--color-danger-text);
}

.ai-running-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  font-size: var(--font-size-metadata);
  color: var(--text-secondary);
}

.ai-spinner {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  border: 2px solid var(--border-default);
  border-top-color: var(--color-accent);
  animation: ai-spin var(--motion-loading) linear infinite;
}

@keyframes ai-spin {
  to {
    transform: rotate(360deg);
  }
}

.ai-error-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 420px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: var(--font-size-metadata);
}

.ai-error-dismiss {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.ai-diff-card {
  width: min(440px, calc(100vw - 32px));
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.ai-diff-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.ai-diff-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ai-diff-title {
  font-size: var(--font-size-secondary);
  font-weight: var(--font-weight-emphasis);
}

.ai-diff-meta {
  font-size: var(--font-size-metadata);
  color: var(--text-tertiary);
}

.ai-diff-close {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 16px;
  cursor: pointer;
}

.ai-diff-body {
  max-height: 220px;
  overflow-y: auto;
  padding: 8px 0;
  font-size: var(--font-size-metadata);
  line-height: 1.55;
}

.ai-diff-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 2px 12px;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-diff-line.is-del {
  background: var(--diff-del-bg);
  color: var(--diff-del-accent);
  text-decoration: line-through;
}

.ai-diff-line.is-add {
  background: var(--diff-add-bg);
  color: var(--diff-add-accent);
}

.ai-diff-gutter {
  flex: 0 0 10px;
  user-select: none;
  font-weight: var(--font-weight-emphasis);
}

.ai-diff-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: var(--surface-chrome);
  border-top: 1px solid var(--border-subtle);
}

.ai-diff-undo-hint {
  font-size: var(--font-size-metadata);
  color: var(--text-tertiary);
}

.ai-diff-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-btn-ghost,
.ai-btn-secondary,
.ai-btn-primary {
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-metadata);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.ai-btn-ghost {
  border: none;
  background: transparent;
  color: var(--text-secondary);
}

.ai-btn-ghost:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ai-btn-secondary {
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
}

.ai-btn-secondary:hover {
  background: var(--surface-hover);
}

.ai-btn-primary {
  border: none;
  background: var(--color-accent-solid);
  color: var(--capsule-text);
}

.ai-btn-primary:hover {
  background: var(--color-accent-solid-hover);
}
</style>
