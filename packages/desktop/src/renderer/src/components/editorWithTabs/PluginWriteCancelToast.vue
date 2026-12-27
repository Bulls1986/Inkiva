<template>
  <div
    v-if="visible"
    class="inkiva-plugin-cancel-toast"
    :class="{ 'is-info': variant === 'info' }"
    data-testid="plugin-write-cancel-toast"
    role="status"
    aria-live="polite"
    tabindex="-1"
    @mouseenter="pauseTimer"
    @mouseleave="resumeTimer"
    @focusin="pauseTimer"
    @focusout="resumeTimer"
    @keydown.esc.stop="dismiss"
  >
    <span
      class="toast-ico"
      aria-hidden="true"
    >
      <svg
        v-if="variant === 'warn'"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
      >
        <path
          d="M8 2 1.5 13.5h13L8 2Zm0 4v3.5m0 2h.01"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <svg
        v-else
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
        <span>{{ titleText }}</span>
        <span
          v-if="count > 1"
          class="toast-count"
        >
          {{ t('pluginWriteCancel.foldedCount', { count }) }}
        </span>
      </div>
      <div class="toast-text">
        {{ bodyText }}
      </div>
      <div
        v-if="actionLabel"
        class="toast-actions"
      >
        <button
          type="button"
          class="toast-action-btn"
          data-testid="plugin-write-cancel-action"
          @mousedown.prevent
          @click="handleAction"
        >
          {{ actionLabel }}
        </button>
      </div>
    </div>

    <button
      type="button"
      class="toast-close"
      :aria-label="t('pluginWriteCancel.close')"
      @mousedown.prevent
      @click="dismiss"
    >
      ×
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  PluginWriteCancelDetail,
  PluginWriteCancelReason
} from '@/editor/ai/liveTabBridgeConsumer'

const AUTO_DISMISS_MS = 8000
const RESUME_DISMISS_MS = 4000

const props = withDefaults(
  defineProps<{
    visible: boolean
    docPath: string
    reason: PluginWriteCancelReason
    detail: PluginWriteCancelDetail
    count?: number
    seq?: number
    variant?: 'warn' | 'info'
  }>(),
  {
    count: 1,
    seq: 0,
    variant: 'warn'
  }
)

const emit = defineEmits<{
  (e: 'switch-back', docPath: string): void
  (e: 'unlock', docPath: string): void
  (e: 'dismiss'): void
}>()

const { t } = useI18n()
let timer: ReturnType<typeof setTimeout> | null = null

const fileName = computed(() => {
  const normalized = props.docPath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
})

const titleText = computed(() =>
  props.variant === 'info'
    ? t('pluginWriteCancel.switchedToastTitle')
    : t('pluginWriteCancel.title')
)

const bodyText = computed(() => {
  const file = fileName.value
  if (props.variant === 'info') {
    return t('pluginWriteCancel.switchedToastBody', { file })
  }
  if (props.detail === 'tab_switched') {
    return t('pluginWriteCancel.reasonSwitch', { file })
  }
  if (props.detail === 'document_locked') {
    return t('pluginWriteCancel.reasonLock', { file })
  }
  if (props.reason === 'user_edit_conflict') {
    return t('pluginWriteCancel.reasonEdit', { file })
  }
  if (props.reason === 'context_switched') {
    return t('pluginWriteCancel.reasonClosed', { file })
  }
  return t('pluginWriteCancel.reasonTimeout', { file })
})

const actionKind = computed<'switch-back' | 'unlock' | null>(() => {
  if (props.variant === 'info') return null
  if (props.detail === 'tab_switched') return 'switch-back'
  if (props.detail === 'document_locked') return 'unlock'
  return null
})

const actionLabel = computed(() => {
  if (actionKind.value === 'switch-back') return t('pluginWriteCancel.switchBack')
  if (actionKind.value === 'unlock') return t('pluginWriteCancel.unlock')
  return ''
})

const clearTimer = (): void => {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

const scheduleDismiss = (ms: number): void => {
  clearTimer()
  if (!props.visible) return
  timer = setTimeout(() => {
    emit('dismiss')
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
  emit('dismiss')
}

const handleAction = (): void => {
  clearTimer()
  if (actionKind.value === 'switch-back') {
    emit('switch-back', props.docPath)
  } else if (actionKind.value === 'unlock') {
    emit('unlock', props.docPath)
  }
}

watch(
  () => [props.visible, props.seq] as const,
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
.inkiva-plugin-cancel-toast {
  position: fixed;
  right: 16px;
  bottom: calc(var(--status-bar-height, 26px) + 14px);
  max-width: min(440px, calc(100vw - 32px));
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-lg, 8px);
  background: var(--surface-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  border-left: 3px solid var(--color-warning);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-toast, 180);
}

.inkiva-plugin-cancel-toast.is-info {
  border-left-color: var(--color-accent);
}

.toast-ico {
  margin-top: 1px;
  color: var(--color-warning-text);
  flex-shrink: 0;
}

.inkiva-plugin-cancel-toast.is-info .toast-ico {
  color: var(--color-accent-text);
}

.toast-body {
  min-width: 0;
  flex: 1;
}

.toast-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.toast-count {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
  background: var(--surface-hover);
  border-radius: 999px;
  padding: 0 6px;
}

.toast-text {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
  word-break: break-word;
}

.toast-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.toast-action-btn {
  padding: 5px 11px;
  min-height: 28px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  color: var(--text-on-accent);
  background: var(--color-accent-solid);
  border: 1px solid var(--color-accent-solid);
  border-radius: var(--radius-sm, 4px);
  white-space: nowrap;
}

.toast-action-btn:hover {
  background: var(--color-accent-solid-hover);
  border-color: var(--color-accent-solid-hover);
}

.toast-action-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.toast-close {
  width: 24px;
  height: 24px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--radius-sm, 4px);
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
