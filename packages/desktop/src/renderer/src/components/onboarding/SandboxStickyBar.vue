<template>
  <header
    v-if="session"
    class="sandbox-sticky-bar"
    data-testid="sandbox-sticky-bar"
    role="toolbar"
    :aria-label="t('onboarding.sandbox.toolbarLabel')"
  >
    <div class="sb-left">
      <span
        class="sb-progress-pill tabular-nums"
        data-testid="sandbox-progress-badge"
      >
        {{ t('onboarding.sandbox.progress', { done: session.completedCount, total: session.stages.length }) }}
      </span>
      <span class="sb-stage-title">{{ activeStage?.title }}</span>
      <span class="sb-memory-badge">{{ t('onboarding.sandbox.inMemoryBadge') }}</span>
    </div>

    <div class="sb-right">
      <div class="sb-steps">
        <button
          v-for="(stage, idx) in session.stages"
          :key="stage.id"
          type="button"
          class="sb-step-btn tabular-nums"
          :class="{ 'is-active': stage.id === session.activeStageId, 'is-done': stage.completed }"
          :data-testid="`sandbox-step-${stage.id}`"
          :title="stage.title"
          @click="store.selectSandboxStage(stage.id)"
        >
          {{ stage.completed ? '✓' : idx + 1 }}
        </button>
      </div>
      <button
        type="button"
        class="sb-btn"
        data-testid="sandbox-reset-btn"
        @click="store.resetSandbox()"
      >
        {{ t('onboarding.sandbox.reset') }}
      </button>
      <button
        type="button"
        class="sb-btn is-exit"
        data-testid="sandbox-exit-btn"
        @click="store.exitSandbox()"
      >
        {{ t('onboarding.sandbox.exit') }}
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'

const { t } = useI18n()
const store = useOnboardingDiscoveryStore()
const { sandboxSession: session, activeStage } = storeToRefs(store)
</script>

<style scoped>
.sandbox-sticky-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 32px;
  min-height: 32px;
  padding: 0 12px;
  box-sizing: border-box;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}
.sb-left,
.sb-right,
.sb-steps {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sb-progress-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
}
.sb-stage-title {
  font-size: 12px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sb-memory-badge {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-size: 11px;
  white-space: nowrap;
}
.sb-step-btn,
.sb-btn {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}
.sb-step-btn {
  width: 22px;
  padding: 0;
}
.sb-step-btn.is-active {
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}
.sb-step-btn.is-done {
  background: var(--color-success-soft);
  color: var(--color-success-text);
  border-color: var(--color-success);
}
.sb-btn.is-exit {
  color: var(--text-primary);
}
</style>
