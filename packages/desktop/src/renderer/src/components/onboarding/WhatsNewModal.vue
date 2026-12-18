<template>
  <onboarding-modal-shell
    test-id="whats-new-modal"
    close-test-id="whats-new-close-btn"
    :title="t('onboarding.whatsNew.title', { version: displayVersion })"
    :subtitle="t('onboarding.whatsNew.subtitle')"
    :close-label="t('onboarding.common.close')"
    width="min(760px, calc(100vw - 32px))"
    @close="closeAndMarkSeen"
  >
    <div class="wn-grid">
      <article
        v-for="item in WHATS_NEW_ENGINE_HIGHLIGHTS"
        :key="item.engine"
        class="wn-card"
      >
        <h3>{{ isZh ? item.titleZh : item.titleEn }}</h3>
        <p>{{ isZh ? item.summaryZh : item.summaryEn }}</p>
        <button
          type="button"
          class="wn-try"
          @click="openSandboxStage(item.sandboxStageId)"
        >
          {{ t('onboarding.whatsNew.tryStage') }}
        </button>
      </article>
    </div>
  </onboarding-modal-shell>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMainStore } from '@/store'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'
import { WHATS_NEW_ENGINE_HIGHLIGHTS } from '@shared/onboardingDiscovery/whatsNewState'
import type { SandboxStageId } from '@shared/types/onboardingDiscovery'
import OnboardingModalShell from './OnboardingModalShell.vue'

const { t, locale } = useI18n()
const mainStore = useMainStore()
const store = useOnboardingDiscoveryStore()
const isZh = computed(() => locale.value.startsWith('zh'))
const displayVersion = computed(() => mainStore.appVersion || '0.15.0')

function closeAndMarkSeen (): void {
  store.acknowledgeWhatsNew(displayVersion.value).catch(() => undefined)
}

function openSandboxStage (stageId: SandboxStageId): void {
  closeAndMarkSeen()
  store.startSandbox(undefined, stageId)
}
</script>

<style scoped>
.wn-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
}
.wn-card {
  padding: 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wn-card h3 {
  margin: 0;
  font-size: 13px;
}
.wn-card p {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
  flex: 1;
}
.wn-try {
  align-self: flex-start;
  padding: 4px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--color-accent-text);
  font-size: 11px;
  cursor: pointer;
}
</style>
