<template>
  <div
    v-if="toast.visible"
    class="inkiva-rename-toast"
    data-testid="assets-rename-concurrent-toast"
    role="status"
    aria-live="polite"
    tabindex="-1"
    @mouseenter="pauseTimer"
    @mouseleave="resumeTimer"
  >
    <span
      class="toast-ico"
      aria-hidden="true"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
      >
        <circle
          cx="8"
          cy="8"
          r="6.5"
          stroke="currentColor"
          stroke-width="1.4"
        />
        <path
          d="M8 7v4m0-6h.01"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        />
      </svg>
    </span>
    <div class="toast-body">
      <div class="toast-title">
        {{ t('editor.assetsRename.concurrentToastTitle') }}
      </div>
      <div class="toast-text">
        {{ t('editor.assetsRename.concurrentToastBody') }}
      </div>
    </div>
    <button
      type="button"
      class="toast-close"
      :aria-label="t('dialog.close')"
      @mousedown.prevent
      @click="dismiss"
    >
      ×
    </button>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  assetsRenameConcurrentToast as toast,
  dismissAssetsRenameConcurrentToast
} from '@/services/assetsRenameRecovery'

const AUTO_DISMISS_MS = 5500
const RESUME_DISMISS_MS = 3500

const { t } = useI18n()
let timer: ReturnType<typeof setTimeout> | null = null

const clearTimer = (): void => {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

const scheduleDismiss = (ms: number): void => {
  clearTimer()
  if (!toast.value.visible) return
  timer = setTimeout(() => {
    dismissAssetsRenameConcurrentToast()
  }, ms)
}

const pauseTimer = (): void => {
  clearTimer()
}

const resumeTimer = (): void => {
  scheduleDismiss(RESUME_DISMISS_MS)
}

const dismiss = (): void => {
  clearTimer()
  dismissAssetsRenameConcurrentToast()
}

watch(
  () => [toast.value.visible, toast.value.seq] as const,
  ([visible]) => {
    if (visible) {
      scheduleDismiss(AUTO_DISMISS_MS)
    } else {
      clearTimer()
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearTimer()
})
</script>

<style scoped>
.inkiva-rename-toast {
  position: fixed;
  right: 16px;
  bottom: calc(var(--status-bar-height, 26px) + 14px);
  max-width: min(380px, calc(100vw - 32px));
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--surface-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  border-left: 3px solid var(--color-info, var(--color-accent));
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating, 120);
}

.toast-ico {
  margin-top: 1px;
  color: var(--color-info-text, var(--color-accent-text));
  flex-shrink: 0;
}

.toast-body {
  min-width: 0;
  flex: 1;
}

.toast-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.toast-text {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.toast-close {
  width: 22px;
  height: 22px;
  padding: 0;
  flex-shrink: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.toast-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.toast-close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
