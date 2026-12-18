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
import './onboarding.css'

const { t } = useI18n()
const store = useOnboardingDiscoveryStore()
const { sandboxSession: session, activeStage } = storeToRefs(store)
</script>
