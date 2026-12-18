<template>
  <onboarding-modal-shell
    test-id="shortcut-cheatsheet-modal"
    close-test-id="cheatsheet-close-btn"
    :title="t('onboarding.cheatsheet.title')"
    :subtitle="t('onboarding.cheatsheet.subtitle')"
    :close-label="t('onboarding.common.close')"
    width="min(1040px, calc(100vw - 32px))"
    @close="store.closeCheatsheet()"
  >
    <div class="cheatsheet-grid">
      <section
        v-for="col in store.cheatsheetColumns"
        :key="col.engine"
        class="cs-col"
        :data-testid="`cheatsheet-col-e${col.engine}`"
      >
        <h3>{{ isZh ? col.titleZh : col.titleEn }}</h3>
        <p class="cs-value">
          {{ isZh ? col.valueZh : col.valueEn }}
        </p>
        <ul class="cs-list">
          <li
            v-for="item in col.items"
            :key="item.id"
          >
            <button
              type="button"
              class="cs-item-btn"
              @click="tryItem(item.id, col.engine, item.commandId)"
            >
              <span>{{ isZh ? item.labelZh : item.labelEn }}</span>
              <kbd v-if="item.shortcut">{{ item.shortcut }}</kbd>
            </button>
          </li>
        </ul>
        <button
          type="button"
          class="cs-try-btn"
          :data-testid="`cheatsheet-try-e${col.engine}`"
          @click="tryStage(col.sandboxStageId)"
        >
          {{ t('onboarding.cheatsheet.tryNow') }}
        </button>
      </section>
    </div>
  </onboarding-modal-shell>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'
import type { FusionEngineNumber, SandboxStageId } from '@shared/types/onboardingDiscovery'
import OnboardingModalShell from './OnboardingModalShell.vue'

const { t, locale } = useI18n()
const store = useOnboardingDiscoveryStore()
const isZh = computed(() => locale.value.startsWith('zh'))

function tryStage (stageId: SandboxStageId): void {
  store.closeCheatsheet()
  store.startSandbox(undefined, stageId)
}

function tryItem (id: string, engine: FusionEngineNumber, commandId: string): void {
  store.closeCheatsheet()
  store.executeCapability({ id, engine, commandId })
}
</script>

<style scoped>
.cheatsheet-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}
.cs-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
}
.cs-col h3 {
  margin: 0;
  font-size: 12px;
  color: var(--color-accent-text);
}
.cs-value {
  margin: 0;
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.45;
}
.cs-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.cs-item-btn {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.cs-item-btn:hover {
  background: var(--surface-hover);
}
.cs-item-btn kbd {
  padding: 1px 4px;
  border-radius: 3px;
  border: 1px solid var(--border-default);
  font-size: 10px;
  color: var(--text-secondary);
}
.cs-try-btn {
  padding: 5px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--color-accent-text);
  font-size: 11px;
  cursor: pointer;
}
@media (max-width: 960px) {
  .cheatsheet-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 560px) {
  .cheatsheet-grid {
    grid-template-columns: 1fr;
  }
}
</style>
