<template>
  <div
    class="om-backdrop"
    data-testid="whats-new-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('onboarding.whatsNew.title', { version: displayVersion })"
    @click.self="closeAndMarkSeen"
  >
    <div class="om-card">
      <header class="om-head">
        <div>
          <h2>{{ t('onboarding.whatsNew.title', { version: displayVersion }) }}</h2>
          <p>{{ t('onboarding.whatsNew.subtitle') }}</p>
        </div>
        <button
          type="button"
          class="om-close"
          data-testid="whats-new-close-btn"
          :aria-label="t('onboarding.common.close')"
          @click="closeAndMarkSeen"
        >
          ×
        </button>
      </header>
      <section
        class="wn-release-section"
        data-testid="whats-new-release-highlights"
      >
        <div class="wn-release-grid">
          <article
            v-for="item in WHATS_NEW_RELEASE_HIGHLIGHTS"
            :key="item.id"
            class="wn-card wn-release-card"
          >
            <h3>{{ isZh ? item.titleZh : item.titleEn }}</h3>
            <p>{{ isZh ? item.summaryZh : item.summaryEn }}</p>
          </article>
        </div>
      </section>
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
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMainStore } from '@/store'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'
import {
  WHATS_NEW_ENGINE_HIGHLIGHTS,
  WHATS_NEW_RELEASE_HIGHLIGHTS
} from '@shared/onboardingDiscovery/whatsNewState'
import type { SandboxStageId } from '@shared/types/onboardingDiscovery'
import './onboarding.css'

const { t, locale } = useI18n()
const mainStore = useMainStore()
const store = useOnboardingDiscoveryStore()
const isZh = computed(() => locale.value.startsWith('zh'))
const displayVersion = computed(() => (mainStore.appVersion || '0.16.1').replace(/^v/i, ''))

function closeAndMarkSeen (): void {
  store.acknowledgeWhatsNew(displayVersion.value).catch(() => undefined)
}

function openSandboxStage (stageId: SandboxStageId): void {
  closeAndMarkSeen()
  store.startSandbox(undefined, stageId).catch(() => undefined)
}

function onKey (e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    closeAndMarkSeen()
  }
}

onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>
