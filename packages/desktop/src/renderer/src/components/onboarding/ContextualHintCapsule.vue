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
import './onboarding.css'

const { t, locale } = useI18n()
const store = useOnboardingDiscoveryStore()
const { activeHint } = storeToRefs(store)
const isZh = computed(() => locale.value.startsWith('zh'))
</script>
