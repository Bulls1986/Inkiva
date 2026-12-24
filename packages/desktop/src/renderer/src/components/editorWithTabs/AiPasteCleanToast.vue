<template>
  <div
    v-if="visible"
    class="ai-paste-toast"
    data-testid="ai-paste-clean-toast"
    role="status"
    tabindex="-1"
    @mouseenter="pauseTimer"
    @mouseleave="resumeTimer"
  >
    <template v-if="status === 'prompt'">
      <span
        class="ai-paste-toast__summary"
        data-testid="ai-paste-toast-summary"
      >
        {{ t('aiPaste.detectedSummary', { count: appliedRules.length, rules: ruleLabels }) }}
      </span>
      <button
        type="button"
        class="ai-paste-toast__primary"
        data-testid="ai-paste-apply-btn"
        @click="$emit('apply')"
      >
        {{ t('aiPaste.applyFix') }}
      </button>
      <button
        type="button"
        class="ai-paste-toast__secondary"
        data-testid="ai-paste-dismiss-btn"
        @click="$emit('dismiss')"
      >
        {{ t('aiPaste.ignore') }}
      </button>
    </template>

    <template v-else>
      <span
        class="ai-paste-toast__summary"
        data-testid="ai-paste-toast-applied"
      >
        {{ t('aiPaste.fixedLabel') }}
      </span>
      <button
        type="button"
        class="ai-paste-toast__secondary"
        data-testid="ai-paste-undo-btn"
        @click="$emit('undo')"
      >
        {{ t('aiPaste.undo') }}
      </button>
    </template>

    <button
      type="button"
      class="ai-paste-toast__close"
      :aria-label="t('aiPaste.close')"
      @click="$emit('dismiss')"
    >
      ×
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const AUTO_DISMISS_MS = 8000

const props = defineProps<{
  visible: boolean
  status: 'prompt' | 'applied'
  appliedRules: string[]
}>()

const emit = defineEmits<{
  (e: 'apply'): void
  (e: 'undo'): void
  (e: 'dismiss'): void
}>()

const { t } = useI18n()
let timer: ReturnType<typeof setTimeout> | null = null

const ruleLabels = computed(() =>
  props.appliedRules.map((id) => t(`aiPaste.rules.${id}`, id)).join(' · ')
)

function clearAutoDismiss (): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

function startAutoDismiss (): void {
  clearAutoDismiss()
  if (!props.visible) return
  timer = setTimeout(() => {
    emit('dismiss')
  }, AUTO_DISMISS_MS)
}

function pauseTimer (): void {
  clearAutoDismiss()
}

function resumeTimer (): void {
  startAutoDismiss()
}

watch(
  () => [props.visible, props.status] as const,
  ([visible]) => {
    if (visible) {
      startAutoDismiss()
    } else {
      clearAutoDismiss()
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearAutoDismiss()
})
</script>

<style scoped>
.ai-paste-toast {
  position: fixed;
  left: 50%;
  bottom: calc(var(--status-bar-height, 26px) + 12px);
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(640px, calc(100vw - 32px));
  padding: 6px 10px 6px 12px;
  border-radius: 999px;
  background: var(--surface-elevated, var(--editorBgColor, #ffffff));
  color: var(--text-primary, #1f2937);
  border: 1px solid var(--border-default, rgba(128, 128, 128, 0.25));
  box-shadow: var(--elevation-floating, 0 8px 24px rgba(0, 0, 0, 0.16));
  font-size: 12px;
  z-index: var(--z-floating, 120);
}

.ai-paste-toast__summary {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-paste-toast__primary {
  flex-shrink: 0;
  padding: 3px 10px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 999px;
  border: none;
  background: var(--color-accent-solid, #2563eb);
  color: var(--text-on-accent, #ffffff);
  cursor: pointer;
}

.ai-paste-toast__primary:hover {
  background: var(--color-accent-solid-hover, #1d4ed8);
}

.ai-paste-toast__primary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px rgba(37, 99, 235, 0.25));
}

.ai-paste-toast__secondary {
  flex-shrink: 0;
  padding: 3px 8px;
  font-size: 11px;
  border-radius: 999px;
  border: 1px solid var(--border-default, rgba(128, 128, 128, 0.3));
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.ai-paste-toast__secondary:hover {
  background: var(--surface-hover, rgba(128, 128, 128, 0.1));
}

.ai-paste-toast__secondary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px rgba(37, 99, 235, 0.25));
}

.ai-paste-toast__close {
  flex-shrink: 0;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  padding: 0 4px;
  border-radius: 4px;
}

.ai-paste-toast__close:hover {
  background: var(--surface-hover, rgba(128, 128, 128, 0.1));
}

.ai-paste-toast__close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px rgba(37, 99, 235, 0.25));
}
</style>
