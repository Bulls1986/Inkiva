<template>
  <aside
    v-if="activeHint"
    class="contextual-hint-capsule"
    data-testid="contextual-hint-capsule"
    role="status"
    aria-live="polite"
    @mouseenter="store.setHintHoverPaused(true)"
    @mouseleave="store.setHintHoverPaused(false)"
    @focusin="store.setHintHoverPaused(true)"
    @focusout="store.setHintHoverPaused(false)"
  >
    <span class="ch-engine">E{{ activeHint.engine }}</span>
    <span class="ch-text">{{ isZh ? activeHint.titleZh : activeHint.titleEn }}</span>
    <button
      type="button"
      class="ch-try"
      data-testid="contextual-hint-try"
      @click="store.runActiveHintAction()"
    >
      {{ isZh ? activeHint.ctaLabelZh : activeHint.ctaLabelEn }}
    </button>
    <button
      type="button"
      class="ch-dismiss"
      data-testid="contextual-hint-dismiss"
      @click="store.dismissActiveHint()"
    >
      {{ t('onboarding.hints.neverShow') }}
    </button>
    <button
      type="button"
      class="ch-close"
      :aria-label="t('onboarding.common.close')"
      @click="store.closeActiveHint()"
    >
      ×
    </button>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'

const { t, locale } = useI18n()
const store = useOnboardingDiscoveryStore()
const { activeHint } = storeToRefs(store)
const isZh = computed(() => locale.value.startsWith('zh'))
</script>

<style scoped>
.contextual-hint-capsule {
  position: fixed;
  right: 16px;
  bottom: 34px;
  z-index: var(--z-popover, 40);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(560px, calc(100vw - 32px));
  padding: 6px 10px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--shadow-md);
  font-size: 12px;
}
.ch-engine {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-weight: var(--font-weight-semibold);
}
.ch-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ch-try,
.ch-dismiss,
.ch-close {
  border: none;
  background: transparent;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.ch-try {
  color: var(--color-accent-text);
  font-weight: var(--font-weight-medium);
}
.ch-dismiss,
.ch-close {
  color: var(--text-tertiary);
}
</style>
