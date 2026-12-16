<template>
  <div class="pref-privacy">
    <h4>{{ t('preferences.privacy.title') }}</h4>
    <p class="pref-privacy-lead">
      {{ t('preferences.privacy.lead') }}
    </p>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.privacy.remoteImages.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.privacy.remoteImages.blockRemoteImages')"
          :notes="t('preferences.privacy.remoteImages.blockRemoteImagesNotes')"
          :bool="blockRemoteImages"
          data-testid="pref-block-remote-images-toggle"
          :on-change="(value) => onSelectChange('blockRemoteImages', value)"
        />
        <div
          class="privacy-callout"
          data-testid="pref-privacy-disclosure"
        >
          <strong class="privacy-callout__title">{{ t('preferences.privacy.disclosure.title') }}</strong>
          <ul class="privacy-callout__list">
            <li>{{ t('preferences.privacy.disclosure.zeroOutbound') }}</li>
            <li>{{ t('preferences.privacy.disclosure.zeroMutation') }}</li>
            <li>{{ t('preferences.privacy.disclosure.exportPrompt') }}</li>
          </ul>
        </div>
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore, type PreferencesState } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()
const { blockRemoteImages } = storeToRefs(preferenceStore)

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
</script>

<style scoped>
.pref-privacy-lead {
  margin: 4px 0 18px;
  font-size: var(--font-ui-sm, 12px);
  color: var(--text-tertiary);
  line-height: 1.5;
}

.privacy-callout {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: var(--radius-md, 6px);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-size: var(--font-ui-sm, 12px);
  color: var(--text-secondary);
  line-height: 1.55;
}

.privacy-callout__title {
  display: block;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.privacy-callout__list {
  margin: 0;
  padding-left: 18px;
}

.privacy-callout__list li + li {
  margin-top: 4px;
}
</style>
