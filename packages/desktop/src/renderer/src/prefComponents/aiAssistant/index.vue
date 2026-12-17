<template>
  <div class="pref-ai-assistant">
    <h4>{{ t('preferences.aiAssistant.title') }}</h4>
    <p class="ai-subtitle">
      {{ t('preferences.aiAssistant.subtitle') }}
    </p>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.aiAssistant.activationTitle') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.aiAssistant.enableLabel')"
          :notes="t('preferences.aiAssistant.enableNote')"
          :bool="aiAssistantEnabled"
          :on-change="onToggleEnabled"
          data-testid="ai-enable-toggle"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.aiAssistant.providerSectionTitle') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.aiAssistant.providerLabel')"
          :value="form.provider"
          :options="providerOptions"
          :on-change="onProviderChange"
          hide-status
        />

        <div class="ai-field-row">
          <label
            class="ai-field-label"
            for="ai-base-url-input"
          >
            {{ t('preferences.aiAssistant.baseUrlLabel') }}
          </label>
          <input
            id="ai-base-url-input"
            v-model="form.baseUrl"
            type="url"
            class="ai-text-input"
            :placeholder="baseUrlPlaceholder"
            data-testid="ai-base-url-input"
            @blur="handleFieldSave"
          >
          <p class="ai-field-hint">
            {{
              form.provider === 'ollama'
                ? t('preferences.aiAssistant.baseUrlHintOllama')
                : t('preferences.aiAssistant.baseUrlHintOpenAi')
            }}
          </p>
        </div>

        <div
          v-if="offlineBlockedNotice"
          class="ai-offline-banner"
          role="status"
          data-testid="ai-offline-banner"
        >
          {{ t('preferences.aiAssistant.offlineBlockedBanner') }}
        </div>

        <div class="ai-field-row">
          <label
            class="ai-field-label"
            for="ai-model-input"
          >
            {{ t('preferences.aiAssistant.modelLabel') }}
          </label>
          <input
            id="ai-model-input"
            v-model="form.model"
            type="text"
            class="ai-text-input"
            :placeholder="modelPlaceholder"
            data-testid="ai-model-input"
            @blur="handleFieldSave"
          >
          <div
            v-if="discoveredModels.length > 0"
            class="ai-model-chips"
          >
            <button
              v-for="modelName in discoveredModels"
              :key="modelName"
              type="button"
              class="ai-model-chip"
              :class="{ active: form.model === modelName }"
              @click="selectDiscoveredModel(modelName)"
            >
              {{ modelName }}
            </button>
          </div>
        </div>

        <div
          v-if="form.provider === 'openai-compatible'"
          class="ai-field-row"
        >
          <label
            class="ai-field-label"
            for="ai-api-key-input"
          >
            {{ t('preferences.aiAssistant.apiKeyLabel') }}
          </label>
          <div class="ai-key-input-row">
            <input
              id="ai-api-key-input"
              v-model="form.apiKeyInput"
              type="password"
              autocomplete="off"
              spellcheck="false"
              class="ai-text-input"
              :placeholder="
                aiStore.config.hasApiKey
                  ? aiStore.config.maskedApiKey
                  : t('preferences.aiAssistant.apiKeyPlaceholder')
              "
              data-testid="ai-api-key-input"
            >
            <button
              type="button"
              class="ai-secondary-btn"
              data-testid="ai-save-key-btn"
              @click="saveWithApiKey"
            >
              {{ t('preferences.aiAssistant.saveSettings') }}
            </button>
            <button
              v-if="aiStore.config.hasApiKey"
              type="button"
              class="ai-danger-ghost-btn"
              data-testid="ai-clear-key-btn"
              @click="clearStoredApiKey"
            >
              {{ t('preferences.aiAssistant.clearApiKey') }}
            </button>
          </div>
          <p class="ai-field-hint">
            <span
              v-if="aiStore.config.hasApiKey"
              class="ai-key-badge"
            >
              {{
                aiStore.config.encryptionMode === 'safeStorage'
                  ? t('preferences.aiAssistant.keyEncryptedBadge', {
                    masked: aiStore.config.maskedApiKey
                  })
                  : t('preferences.aiAssistant.keyStoredBadge', {
                    masked: aiStore.config.maskedApiKey
                  })
              }}
            </span>
            <span v-else>{{ t('preferences.aiAssistant.apiKeyHint') }}</span>
          </p>
        </div>

        <div class="ai-field-row">
          <label
            class="ai-field-label"
            for="ai-timeout-input"
          >
            {{ t('preferences.aiAssistant.timeoutLabel') }}
          </label>
          <input
            id="ai-timeout-input"
            v-model.number="form.timeoutSeconds"
            type="number"
            min="5"
            max="120"
            class="ai-text-input ai-timeout-input"
            data-testid="ai-timeout-input"
            @change="handleFieldSave"
          >
        </div>

        <div class="ai-test-row">
          <button
            type="button"
            class="ai-primary-btn"
            :disabled="testingConnection"
            data-testid="ai-test-connection-btn"
            @click="handleTestConnection"
          >
            {{
              testingConnection
                ? t('preferences.aiAssistant.testingConnection')
                : t('preferences.aiAssistant.testConnection')
            }}
          </button>

          <span
            v-if="testStatusMessage"
            class="ai-test-status"
            :class="testStatusSuccess ? 'is-ok' : 'is-error'"
            role="status"
            data-testid="ai-test-status"
          >
            {{ testStatusMessage }}
          </span>
        </div>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.aiAssistant.privacySectionTitle') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.aiAssistant.linkAuthorshipLabel')"
          :notes="t('preferences.aiAssistant.linkAuthorshipNote')"
          :bool="form.linkAuthorship"
          :on-change="onToggleLinkAuthorship"
          hide-status
          data-testid="ai-link-authorship-toggle"
        />
        <p class="ai-privacy-guarantee">
          {{ t('preferences.aiAssistant.privacyGuarantee') }}
        </p>
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'
import CurSelect from '../common/select/index.vue'
import { usePreferencesStore } from '@/store/preferences'
import { useAiAssistantStore } from '@/store/aiAssistant'
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  isLoopbackAiEndpoint
} from '@shared/ai/aiAssistantEngine'
import type { AiProviderType } from '@shared/types/aiAssistant'
import type { PreferenceMutationResult } from '@shared/types/ipc'

const { t } = useI18n()
const preferencesStore = usePreferencesStore()
const aiStore = useAiAssistantStore()
const { aiAssistantEnabled, blockRemoteImages } = storeToRefs(preferencesStore)

const form = reactive({
  provider: 'ollama' as AiProviderType,
  baseUrl: DEFAULT_OLLAMA_BASE_URL,
  model: DEFAULT_OLLAMA_MODEL,
  apiKeyInput: '',
  timeoutSeconds: 30,
  linkAuthorship: true
})

const testingConnection = ref(false)
const testStatusMessage = ref('')
const testStatusSuccess = ref(false)
const discoveredModels = ref<string[]>([])

const providerOptions = computed(() => [
  { label: t('preferences.aiAssistant.providerOllama'), value: 'ollama' },
  { label: t('preferences.aiAssistant.providerOpenAi'), value: 'openai-compatible' }
])

const baseUrlPlaceholder = computed(() =>
  form.provider === 'ollama' ? DEFAULT_OLLAMA_BASE_URL : DEFAULT_OPENAI_BASE_URL
)

const modelPlaceholder = computed(() =>
  form.provider === 'ollama' ? DEFAULT_OLLAMA_MODEL : DEFAULT_OPENAI_MODEL
)

const offlineBlockedNotice = computed(
  () => Boolean(blockRemoteImages.value) && Boolean(form.baseUrl.trim()) && !isLoopbackAiEndpoint(form.baseUrl)
)

const syncFormFromConfig = (): void => {
  form.provider = aiStore.config.provider
  form.baseUrl = aiStore.config.baseUrl
  form.model = aiStore.config.model
  form.timeoutSeconds = Math.round(aiStore.config.timeoutMs / 1000)
  form.linkAuthorship = aiStore.config.linkAuthorship
}

onMounted(async () => {
  await aiStore.hydrateConfig()
  syncFormFromConfig()
})

const persistConfig = async (extra?: { apiKey?: string; clearApiKey?: boolean; enabled?: boolean }): Promise<void> => {
  await aiStore.saveConfig({
    enabled: extra?.enabled ?? aiAssistantEnabled.value,
    provider: form.provider,
    baseUrl: form.baseUrl,
    model: form.model,
    apiKey: extra?.apiKey,
    clearApiKey: extra?.clearApiKey,
    timeoutMs: Math.round((Number(form.timeoutSeconds) || 30) * 1000),
    linkAuthorship: form.linkAuthorship
  })
  syncFormFromConfig()
}

const onToggleEnabled = async (value: boolean): Promise<PreferenceMutationResult> => {
  const result = await preferencesStore.SET_SINGLE_PREFERENCE({
    type: 'aiAssistantEnabled',
    value
  })
  if (result.ok !== false) {
    await persistConfig({ enabled: value })
  }
  return result
}

const onProviderChange = async (value: unknown): Promise<PreferenceMutationResult> => {
  const nextProvider: AiProviderType =
    value === 'openai-compatible' ? 'openai-compatible' : 'ollama'
  form.provider = nextProvider
  if (nextProvider === 'ollama' && (!form.baseUrl || form.baseUrl === DEFAULT_OPENAI_BASE_URL)) {
    form.baseUrl = DEFAULT_OLLAMA_BASE_URL
    if (form.model === DEFAULT_OPENAI_MODEL) form.model = DEFAULT_OLLAMA_MODEL
  } else if (nextProvider === 'openai-compatible' && (!form.baseUrl || form.baseUrl === DEFAULT_OLLAMA_BASE_URL)) {
    form.baseUrl = DEFAULT_OPENAI_BASE_URL
    if (form.model === DEFAULT_OLLAMA_MODEL) form.model = DEFAULT_OPENAI_MODEL
  }
  discoveredModels.value = []
  testStatusMessage.value = ''
  await persistConfig()
  return { ok: true, applied: {} }
}

const handleFieldSave = async (): Promise<void> => {
  await persistConfig()
}

const saveWithApiKey = async (): Promise<void> => {
  const key = form.apiKeyInput.trim()
  await persistConfig(key ? { apiKey: key } : undefined)
  form.apiKeyInput = ''
}

const clearStoredApiKey = async (): Promise<void> => {
  form.apiKeyInput = ''
  await persistConfig({ clearApiKey: true })
}

const selectDiscoveredModel = async (modelName: string): Promise<void> => {
  form.model = modelName
  await persistConfig()
}

const onToggleLinkAuthorship = async (value: boolean): Promise<PreferenceMutationResult> => {
  form.linkAuthorship = value
  await persistConfig()
  return { ok: true, applied: {} }
}

const handleTestConnection = async (): Promise<void> => {
  testingConnection.value = true
  testStatusMessage.value = ''
  discoveredModels.value = []
  try {
    await persistConfig()
    const res = await aiStore.testConnection({
      provider: form.provider,
      baseUrl: form.baseUrl,
      model: form.model,
      apiKey: form.apiKeyInput.trim() || undefined
    })
    testStatusSuccess.value = res.ok
    if (res.ok) {
      discoveredModels.value = res.models ?? []
      testStatusMessage.value = t('preferences.aiAssistant.testSuccess', { ms: res.latencyMs })
    } else if (res.errorCode === 'OFFLINE_BLOCKED') {
      testStatusMessage.value = t('preferences.aiAssistant.offlineBlockedBanner')
    } else {
      testStatusMessage.value = t('preferences.aiAssistant.testFailed', {
        reason: res.message || res.errorCode || 'Unknown'
      })
    }
  } finally {
    testingConnection.value = false
  }
}
</script>

<style scoped>
.pref-ai-assistant h4 {
  margin: 0 0 6px;
}

.ai-subtitle {
  margin: 0 0 20px;
  font-size: var(--font-size-secondary);
  color: var(--text-secondary);
  line-height: 1.5;
}

.ai-field-row {
  margin-bottom: 16px;
}

.ai-field-label {
  display: block;
  margin-bottom: 6px;
  font-size: var(--font-size-secondary);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
}

.ai-text-input {
  width: 100%;
  max-width: 460px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: var(--font-size-secondary);
  outline: none;
  box-sizing: border-box;
}

.ai-text-input:focus {
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}

.ai-timeout-input {
  max-width: 120px;
}

.ai-key-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ai-key-input-row .ai-text-input {
  flex: 1 1 260px;
}

.ai-field-hint {
  margin: 6px 0 0;
  font-size: var(--font-size-metadata);
  color: var(--text-tertiary);
  line-height: 1.45;
}

.ai-key-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-weight: var(--font-weight-medium);
}

.ai-offline-banner {
  margin: 0 0 14px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: var(--font-size-metadata);
  border: 1px solid var(--border-subtle);
}

.ai-model-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.ai-model-chip {
  padding: 2px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: var(--font-size-metadata);
  cursor: pointer;
}

.ai-model-chip:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ai-model-chip.active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.ai-test-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 8px;
}

.ai-primary-btn {
  height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-accent-solid);
  color: var(--capsule-text);
  font-size: var(--font-size-secondary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.ai-primary-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.ai-primary-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.ai-secondary-btn,
.ai-danger-ghost-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: var(--font-size-metadata);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.ai-secondary-btn {
  border: 1px solid var(--border-default);
  background: var(--surface-chrome);
  color: var(--text-primary);
}

.ai-secondary-btn:hover {
  background: var(--surface-hover);
}

.ai-danger-ghost-btn {
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--color-danger-text);
}

.ai-danger-ghost-btn:hover {
  background: var(--color-danger-soft);
}

.ai-test-status {
  font-size: var(--font-size-metadata);
  padding: 4px 8px;
  border-radius: var(--radius-sm);
}

.ai-test-status.is-ok {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.ai-test-status.is-error {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.ai-privacy-guarantee {
  margin: 8px 0 0;
  font-size: var(--font-size-metadata);
  color: var(--text-secondary);
  line-height: 1.5;
}
</style>
