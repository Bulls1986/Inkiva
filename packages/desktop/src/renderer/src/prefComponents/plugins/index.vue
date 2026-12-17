<template>
  <div
    class="pref-plugins"
    data-testid="pref-plugins-page"
  >
    <h4>{{ t('preferences.plugins.title') }}</h4>

    <section class="pref-plugins-section">
      <div class="pref-plugins-header">
        <div>
          <h5>LanguageTool</h5>
          <p class="pref-plugins-subtitle">
            {{ t('plugins.languagetool.subtitle') }}
          </p>
        </div>
      </div>

      <compound>
        <template #head>
          <bool
            :description="t('plugins.languagetool.enable')"
            :bool="languagetoolPluginEnabled"
            :on-change="handleToggleEnabled"
          />
        </template>
      </compound>

      <div
        class="lt-privacy-card"
        data-testid="lt-privacy-notice"
      >
        {{ t('plugins.languagetool.privacyNotice') }}
      </div>

      <div
        class="lt-config-panel"
        :class="{ 'is-disabled': !languagetoolPluginEnabled }"
        :aria-disabled="!languagetoolPluginEnabled"
        data-testid="lt-config-panel"
      >
        <div
          v-if="offlineExternalBlocked"
          class="lt-offline-warning"
          role="alert"
          data-testid="lt-offline-warning"
        >
          {{ t('plugins.languagetool.offlineBlockedWarning') }}
        </div>

        <div class="lt-field-row">
          <span class="lt-field-label">{{ t('plugins.languagetool.endpointModeLabel') }}</span>
          <div class="lt-preset-pills">
            <button
              type="button"
              class="lt-pill-btn"
              :class="{ 'is-active': isLocalPreset }"
              :disabled="!languagetoolPluginEnabled"
              data-testid="lt-preset-local-btn"
              @click="selectLocalPreset"
            >
              {{ t('plugins.languagetool.localPreset') }}
            </button>
            <button
              type="button"
              class="lt-pill-btn"
              :class="{ 'is-active': !isLocalPreset }"
              :disabled="!languagetoolPluginEnabled"
              data-testid="lt-preset-custom-btn"
              @click="focusCustomEndpoint"
            >
              {{ t('plugins.languagetool.customPreset') }}
            </button>
          </div>
        </div>

        <div class="lt-field-row">
          <label
            class="lt-field-label"
            for="lt-endpoint-input"
          >
            {{ t('plugins.languagetool.endpointUrlLabel') }}
          </label>
          <input
            id="lt-endpoint-input"
            ref="endpointInputRef"
            v-model="endpointDraft"
            type="url"
            class="lt-text-input"
            :disabled="!languagetoolPluginEnabled"
            :placeholder="LANGUAGETOOL_DEFAULT_ENDPOINT"
            data-testid="lt-endpoint-input"
            @blur="commitEndpoint"
            @keydown.enter="commitEndpoint"
          >
        </div>

        <div class="lt-field-row">
          <label
            class="lt-field-label"
            for="lt-language-select"
          >
            {{ t('plugins.languagetool.languageLabel') }}
          </label>
          <select
            id="lt-language-select"
            :value="languagetoolLanguage || 'auto'"
            class="lt-select-input"
            :disabled="!languagetoolPluginEnabled"
            data-testid="lt-language-select"
            @change="handleLanguageChange"
          >
            <option
              v-for="opt in languageOptions"
              :key="opt.value"
              :value="opt.value"
            >
              {{ opt.label }}
            </option>
          </select>
        </div>

        <div class="lt-actions-row">
          <button
            type="button"
            class="lt-test-btn"
            :disabled="!languagetoolPluginEnabled || testingConnection"
            data-testid="lt-test-connection-btn"
            @click="handleTestConnection"
          >
            {{
              testingConnection
                ? t('plugins.languagetool.testingConnection')
                : t('plugins.languagetool.testConnection')
            }}
          </button>

          <span
            v-if="connectionResult"
            class="lt-connection-status"
            :class="connectionResult.ok ? 'is-ok' : 'is-error'"
            data-testid="lt-connection-status"
          >
            {{ connectionResultText }}
          </span>
        </div>

        <div
          v-if="ignoredRulesList.length > 0"
          class="lt-ignored-rules"
        >
          <div class="lt-ignored-header">
            <span>{{ t('plugins.languagetool.ignoredRulesTitle') }} ({{ ignoredRulesList.length }})</span>
            <button
              type="button"
              class="lt-link-btn"
              :disabled="!languagetoolPluginEnabled"
              @click="handleClearIgnoredRules"
            >
              {{ t('plugins.languagetool.clearIgnoredRules') }}
            </button>
          </div>
          <div class="lt-ignored-chips">
            <span
              v-for="ruleId in ignoredRulesList"
              :key="ruleId"
              class="lt-ignored-chip"
            >
              <span>{{ ruleId }}</span>
              <button
                type="button"
                class="lt-ignored-remove"
                :disabled="!languagetoolPluginEnabled"
                :aria-label="t('plugins.languagetool.restoreRule')"
                @click="handleRestoreRule(ruleId)"
              >
                ×
              </button>
            </span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { LANGUAGETOOL_DEFAULT_ENDPOINT } from '@shared/types/languagetool'
import { usePreferencesStore } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'

const { t } = useI18n()
const preferencesStore = usePreferencesStore()
const {
  languagetoolPluginEnabled,
  languagetoolEndpoint,
  languagetoolLanguage,
  languagetoolIgnoredRules,
  blockRemoteImages
} = storeToRefs(preferencesStore)

const endpointInputRef = ref<HTMLInputElement | null>(null)
const endpointDraft = ref(languagetoolEndpoint.value || LANGUAGETOOL_DEFAULT_ENDPOINT)
const testingConnection = ref(false)
const connectionResult = ref<{
  ok: boolean
  latencyMs?: number
  code?: string
  error?: string
} | null>(null)

watch(
  languagetoolEndpoint,
  (val) => {
    endpointDraft.value = val || LANGUAGETOOL_DEFAULT_ENDPOINT
  },
  { immediate: true }
)

const languageOptions = computed(() => [
  { value: 'auto', label: t('plugins.languagetool.langAuto') },
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'zh-CN', label: '中文（简体）' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'fr', label: 'Français' },
  { value: 'es', label: 'Español' },
  { value: 'ja-JP', label: '日本語' }
])

const ignoredRulesList = computed(() =>
  Array.isArray(languagetoolIgnoredRules.value) ? languagetoolIgnoredRules.value : []
)

function isLoopbackEndpoint (raw: string): boolean {
  try {
    const parsed = new URL((raw || '').trim())
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host.startsWith('127.')
  } catch {
    return false
  }
}

const isLocalPreset = computed(() => isLoopbackEndpoint(endpointDraft.value))

const offlineExternalBlocked = computed(
  () => Boolean(blockRemoteImages.value) && !isLoopbackEndpoint(endpointDraft.value)
)

const connectionResultText = computed(() => {
  const res = connectionResult.value
  if (!res) return ''
  if (res.ok) {
    return t('plugins.languagetool.connectionOk', { ms: res.latencyMs ?? 0 })
  }
  if (res.code === 'OFFLINE_BLOCKED') {
    return t('plugins.languagetool.offlineBlockedWarning')
  }
  return res.error || t('plugins.languagetool.connectionFailed')
})

function handleToggleEnabled (value: boolean): void {
  connectionResult.value = null
  preferencesStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolPluginEnabled',
      value: Boolean(value)
    })
    .catch(() => {})
}

function selectLocalPreset (): void {
  endpointDraft.value = LANGUAGETOOL_DEFAULT_ENDPOINT
  connectionResult.value = null
  preferencesStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolEndpoint',
      value: LANGUAGETOOL_DEFAULT_ENDPOINT
    })
    .catch(() => {})
}

function focusCustomEndpoint (): void {
  if (isLocalPreset.value) {
    endpointDraft.value = ''
  }
  endpointInputRef.value?.focus()
}

function commitEndpoint (): void {
  const normalized = endpointDraft.value.trim() || LANGUAGETOOL_DEFAULT_ENDPOINT
  endpointDraft.value = normalized
  connectionResult.value = null
  preferencesStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolEndpoint',
      value: normalized
    })
    .catch(() => {})
}

function handleLanguageChange (event: Event): void {
  const nextLang = (event.target as HTMLSelectElement).value || 'auto'
  preferencesStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolLanguage',
      value: nextLang
    })
    .catch(() => {})
}

async function handleTestConnection (): Promise<void> {
  commitEndpoint()
  if (!window.languagetool?.testConnection) return
  testingConnection.value = true
  connectionResult.value = null
  try {
    const res = await window.languagetool.testConnection({
      endpoint: String(endpointDraft.value.trim() || LANGUAGETOOL_DEFAULT_ENDPOINT),
      language: String(languagetoolLanguage.value || 'auto')
    })
    connectionResult.value = res
  } catch (error) {
    connectionResult.value = {
      ok: false,
      error: error instanceof Error ? error.message : t('plugins.languagetool.connectionFailed')
    }
  } finally {
    testingConnection.value = false
  }
}

function handleRestoreRule (ruleId: string): void {
  const next = ignoredRulesList.value.filter((r) => r !== ruleId)
  preferencesStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: [...next]
    })
    .catch(() => {})
}

function handleClearIgnoredRules (): void {
  preferencesStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: []
    })
    .catch(() => {})
}
</script>

<style scoped>
.pref-plugins {
  & h4 {
    margin: 0 0 18px;
    font-size: 20px;
    color: var(--text-primary);
  }
}

.pref-plugins-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pref-plugins-header h5 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.pref-plugins-subtitle {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.lt-privacy-card {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 12.5px;
  line-height: 1.5;
}

.lt-config-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  transition: opacity var(--motion-fast);
}

.lt-config-panel.is-disabled {
  opacity: 0.42;
  pointer-events: none;
}

.lt-offline-warning {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12.5px;
  line-height: 1.45;
}

.lt-field-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lt-field-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-secondary);
}

.lt-preset-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.lt-pill-btn {
  padding: 5px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 12.5px;
  cursor: pointer;
  transition: background var(--motion-fast), border-color var(--motion-fast), color var(--motion-fast);
}

.lt-pill-btn.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 600;
}

.lt-text-input,
.lt-select-input {
  width: 100%;
  max-width: 480px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 13px;
}

.lt-text-input:focus,
.lt-select-input:focus {
  outline: none;
  border-color: var(--border-focus);
}

.lt-actions-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 4px;
}

.lt-test-btn {
  padding: 6px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--motion-fast);
}

.lt-test-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.lt-connection-status {
  font-size: 12.5px;
  font-weight: 500;
}

.lt-connection-status.is-ok {
  color: var(--color-success-text);
}

.lt-connection-status.is-error {
  color: var(--color-danger-text);
}

.lt-ignored-rules {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
}

.lt-ignored-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-secondary);
}

.lt-link-btn {
  border: none;
  background: transparent;
  color: var(--color-accent-text);
  font-size: 12px;
  cursor: pointer;
}

.lt-ignored-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.lt-ignored-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  border: 1px solid var(--border-subtle);
  font-size: 11.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--text-secondary);
}

.lt-ignored-remove {
  border: none;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  padding: 0 2px;
  font-size: 13px;
}
</style>
