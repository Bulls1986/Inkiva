<template>
  <Teleport to="body">
    <div
      v-if="visible && preview"
      class="hook-confirm-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="t('preflight.hub.hookDialog.title')"
      tabindex="-1"
      data-testid="hook-confirm-dialog"
      @click.self="emit('cancel')"
      @keydown.esc.stop="($event) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); emit('cancel') } }"
    >
      <div class="hook-confirm-card">
        <header class="hook-confirm-head">
          <strong class="hook-confirm-title">
            {{ t('preflight.hub.hookDialog.title') }}
          </strong>
          <button
            type="button"
            class="hook-close-btn"
            :title="t('preflight.hub.hookDialog.cancel')"
            :aria-label="t('preflight.hub.hookDialog.cancel')"
            @click="emit('cancel')"
          >
            ×
          </button>
        </header>

        <div class="hook-confirm-body">
          <div class="hook-warn-banner">
            {{
              preview.workspaceTrusted
                ? t('preflight.hub.hookDialog.trustedWarning')
                : t('preflight.hub.hookDialog.untrustedWarning')
            }}
          </div>

          <div class="hook-meta-row">
            <span class="hook-meta-label">{{ t('preflight.hub.hookDialog.workspaceLabel') }}</span>
            <span
              class="hook-trust-pill"
              :class="preview.workspaceTrusted ? 'is-trusted' : 'is-untrusted'"
            >
              {{
                preview.workspaceTrusted
                  ? t('preflight.hub.hookDialog.trustedBadge')
                  : t('preflight.hub.hookDialog.untrustedBadge')
              }}
            </span>
          </div>
          <code
            class="hook-code-box"
            data-testid="hook-confirm-workspace"
          >{{ preview.workspaceRoot || '-' }}</code>

          <div class="hook-meta-row">
            <span class="hook-meta-label">{{ t('preflight.hub.hookDialog.commandLabel') }}</span>
            <span
              class="hook-digest tabular-nums"
              data-testid="hook-confirm-digest"
            >
              #{{ preview.commandDigest }}
            </span>
          </div>
          <code
            class="hook-code-box"
            data-testid="hook-confirm-command"
          >{{ preview.commandLine }}</code>
        </div>

        <footer class="hook-confirm-foot">
          <button
            type="button"
            class="hook-btn"
            data-testid="hook-confirm-cancel"
            :disabled="running"
            @click="emit('cancel')"
          >
            {{ t('preflight.hub.hookDialog.cancel') }}
          </button>
          <button
            type="button"
            class="hook-btn hook-btn-primary"
            data-testid="hook-confirm-submit"
            :disabled="running"
            @click="emit('confirm')"
          >
            {{
              preview.workspaceTrusted
                ? t('preflight.hub.hookDialog.confirmRun')
                : t('preflight.hub.hookDialog.confirmTrustAndRun')
            }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { HookConfirmationPreview } from './preflightExtHubState'

defineProps<{
  visible: boolean
  running?: boolean
  preview: HookConfirmationPreview | null
}>()

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

const { t } = useI18n()
</script>

<style scoped>
.hook-confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 2000);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--backdrop-overlay, rgb(15 18 24 / 45%));
}

.hook-confirm-card {
  width: min(460px, 100%);
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.hook-confirm-head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hook-confirm-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.hook-close-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--icon-secondary);
  width: 24px;
  height: 24px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.hook-close-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.hook-confirm-body {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.hook-warn-banner {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  line-height: 1.45;
}

.hook-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}

.hook-meta-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
}

.hook-trust-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
}

.hook-trust-pill.is-trusted {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.hook-trust-pill.is-untrusted {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.hook-digest {
  font-family: var(--font-family-mono, monospace);
  font-size: 11px;
  color: var(--text-tertiary);
}

.hook-code-box {
  display: block;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
  font-size: 11.5px;
  line-height: 1.4;
  word-break: break-all;
}

.hook-confirm-foot {
  padding: 10px 14px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.hook-btn {
  appearance: none;
  height: 28px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.hook-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.hook-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.hook-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.hook-btn-primary:hover:not(:disabled) {
  background: var(--color-accent-hover);
  border-color: var(--color-accent-hover);
}

.hook-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
