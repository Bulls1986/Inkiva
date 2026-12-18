<template>
  <div
    class="om-backdrop"
    data-testid="shortcut-cheatsheet-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('onboarding.cheatsheet.title')"
    @click.self="store.closeCheatsheet()"
  >
    <div class="om-card is-wide">
      <header class="om-head">
        <div>
          <h2>{{ t('onboarding.cheatsheet.title') }}</h2>
          <p>{{ t('onboarding.cheatsheet.subtitle') }}</p>
        </div>
        <button
          type="button"
          class="om-close"
          data-testid="cheatsheet-close-btn"
          :aria-label="t('onboarding.common.close')"
          @click="store.closeCheatsheet()"
        >
          ×
        </button>
      </header>
      <div class="cs-grid">
        <section
          v-for="col in store.cheatsheetColumns"
          :key="col.engine"
          class="cs-col"
          :data-testid="`cheatsheet-col-e${col.engine}`"
        >
          <h3>{{ isZh ? col.titleZh : col.titleEn }}</h3>
          <p class="cs-val">
            {{ isZh ? col.valueZh : col.valueEn }}
          </p>
          <ul class="cs-list">
            <li
              v-for="item in col.items"
              :key="item.id"
            >
              <button
                type="button"
                class="cs-item"
                @click="tryItem(item.id, col.engine, item.commandId)"
              >
                <span>{{ isZh ? item.labelZh : item.labelEn }}</span>
                <kbd v-if="item.shortcut">{{ item.shortcut }}</kbd>
              </button>
            </li>
          </ul>
          <button
            type="button"
            class="cs-try"
            :data-testid="`cheatsheet-try-e${col.engine}`"
            @click="tryStage(col.sandboxStageId)"
          >
            {{ t('onboarding.cheatsheet.tryNow') }}
          </button>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'
import type { FusionEngineNumber, SandboxStageId } from '@shared/types/onboardingDiscovery'
import './onboarding.css'

const { t, locale } = useI18n()
const store = useOnboardingDiscoveryStore()
const isZh = computed(() => locale.value.startsWith('zh'))

function onKey (e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    store.closeCheatsheet()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKey, true)
  store.ensureIntentDiscoveryLoaded().catch(() => undefined)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))

function tryStage (stageId: SandboxStageId): void {
  store.closeCheatsheet()
  store.startSandbox(undefined, stageId).catch(() => undefined)
}

function tryItem (id: string, engine: FusionEngineNumber, commandId: string): void {
  store.closeCheatsheet()
  store.executeCapability({ id, engine, commandId })
}
</script>
