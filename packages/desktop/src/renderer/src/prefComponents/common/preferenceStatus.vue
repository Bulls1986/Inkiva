<template>
  <div
    v-if="statusView.visible"
    class="pref-effect-status"
    :class="{
      error: statusView.variant === 'error',
      'is-app-restart': statusView.variant === 'app-restart',
      'is-window-reopen': statusView.variant === 'window-reopen'
    }"
  >
    <span
      class="pref-status-pill"
      :class="`is-${statusView.variant}`"
    >{{ statusView.pillLabel }}</span>
    <button
      v-if="statusView.showRestartAction"
      type="button"
      class="apply-action"
      @click="quitInkiva"
    >
      {{ statusView.restartActionLabel }}
    </button>
    <template v-if="statusView.showRetryAction">
      <button
        type="button"
        class="retry"
        @click="onRetry"
      >
        {{ statusView.retryActionLabel }}
      </button>
      <span
        class="reason"
        :title="statusView.errorTitle"
      >{{ statusView.errorTitle }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { resolvePreferenceStatusState } from './preferenceStatusState'
import type { PreferenceEffectTiming } from './types'

interface Props {
  timing?: PreferenceEffectTiming
  error?: string
  onRetry?: () => void
  pending?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  timing: 'immediate',
  error: '',
  onRetry: () => {},
  pending: false
})
const { locale } = useI18n()
const isChinese = computed(() => String(locale.value).toLowerCase().startsWith('zh'))
const statusView = computed(() =>
  resolvePreferenceStatusState({
    timing: props.timing,
    error: props.error,
    pending: props.pending,
    isChinese: isChinese.value
  })
)
const quitInkiva = (): void => window.electron.commands.tryQuit()
</script>

<style scoped>
.pref-effect-status {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  font-size: var(--font-size-metadata);
  line-height: 1.4;
}

.pref-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: var(--font-size-metadata);
  font-weight: var(--font-weight-medium);
  line-height: 1;
  white-space: nowrap;
}

.pref-status-pill.is-app-restart {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.pref-status-pill.is-window-reopen {
  background: var(--color-info-soft);
  color: #2563A8;
}

.pref-status-pill.is-error {
  background: var(--color-danger-soft);
  color: #C23030;
}

:global(:root[data-inkiva-appearance='dark']) .pref-status-pill.is-window-reopen {
  color: #7CB7FF;
}

:global(:root[data-inkiva-appearance='dark']) .pref-status-pill.is-error {
  color: #F87171;
}

.apply-action,
.retry {
  padding: 0;
  border: 0;
  background: transparent;
  font-size: var(--font-size-shortcut);
  line-height: 1.2;
  cursor: pointer;
  text-decoration: underline;
}

.apply-action {
  color: var(--color-accent);
}

.retry {
  color: #C23030;
}

:global(:root[data-inkiva-appearance='dark']) .retry {
  color: #F87171;
}

.reason {
  overflow: hidden;
  max-width: 240px;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
