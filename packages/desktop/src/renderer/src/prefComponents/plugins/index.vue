<template>
  <div
    class="pref-plugins"
    data-testid="pref-plugins-page"
  >
    <div class="plugins-header">
      <h4>{{ t('preferences.plugins.title') }}</h4>
      <span class="kernel-badge">@inkiva/kernel</span>
    </div>

    <section
      class="plugin-card"
      data-testid="bibtex-plugin-card"
    >
      <div class="plugin-row">
        <div class="plugin-meta">
          <div class="plugin-title">
            {{ t('preferences.plugins.citation.enableTitle') }}
          </div>
          <div class="plugin-subtitle">
            {{ t('preferences.plugins.citation.enableSubtitle') }}
          </div>
        </div>
        <el-switch
          :model-value="bibtexPluginEnabled"
          data-testid="bibtex-plugin-toggle"
          @change="onToggleEnabled"
        />
      </div>

      <div
        class="plugin-fields"
        :class="{ 'is-disabled': !bibtexPluginEnabled }"
        data-testid="bibtex-plugin-fields"
      >
        <div class="form-field">
          <div class="field-label-row">
            <label for="bibtex-library-input">
              {{ t('preferences.plugins.citation.bibPathLabel') }}
            </label>
            <span
              v-if="bibtexPluginEnabled && citationStatusText"
              class="library-count-pill"
              :class="{ 'is-error': Boolean(citationStore.snapshot.error) }"
              data-testid="bibtex-library-status"
            >
              {{ citationStatusText }}
            </span>
          </div>
          <div class="input-row">
            <el-input
              id="bibtex-library-input"
              v-model="bibPathDraft"
              class="mono-input"
              size="mini"
              :disabled="!bibtexPluginEnabled"
              :placeholder="t('preferences.plugins.citation.bibPathPlaceholder')"
              data-testid="bibtex-library-input"
              @change="commitBibPath"
              @blur="commitBibPath"
            />
            <el-button
              size="mini"
              :disabled="!bibtexPluginEnabled"
              data-testid="bibtex-library-browse-btn"
              @click="pickBibFile"
            >
              {{ t('preferences.plugins.citation.browse') }}
            </el-button>
          </div>
        </div>

        <div class="form-field">
          <label for="bibtex-csl-input">
            {{ t('preferences.plugins.citation.cslPathLabel') }}
          </label>
          <div class="input-row">
            <el-input
              id="bibtex-csl-input"
              v-model="cslPathDraft"
              class="mono-input"
              size="mini"
              :disabled="!bibtexPluginEnabled"
              :placeholder="t('preferences.plugins.citation.cslPathPlaceholder')"
              data-testid="bibtex-csl-input"
              @change="commitCslPath"
              @blur="commitCslPath"
            />
            <el-button
              size="mini"
              :disabled="!bibtexPluginEnabled"
              data-testid="bibtex-csl-browse-btn"
              @click="pickCslFile"
            >
              {{ t('preferences.plugins.citation.browse') }}
            </el-button>
          </div>
        </div>

        <div
          class="export-linkage-hint"
          data-testid="bibtex-export-hint"
        >
          {{ t('preferences.plugins.citation.exportLinkageHint') }}
        </div>
      </div>
    </section>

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

    <section
      class="plugin-card"
      data-testid="style-linter-plugin-card"
    >
      <div class="plugin-row">
        <div class="plugin-meta">
          <div class="plugin-title-row">
            <span class="plugin-title">{{ t('styleLinter.settings.title') }}</span>
            <span
              class="style-linter-offline-pill"
              data-testid="style-linter-settings-offline-badge"
            >
              {{ t('styleLinter.offlineBadge') }}
            </span>
          </div>
          <div class="plugin-subtitle">
            {{ t('styleLinter.settings.subtitle') }}
          </div>
        </div>
        <el-switch
          :model-value="styleLinterPluginEnabled"
          data-testid="style-linter-plugin-toggle"
          @change="onToggleStyleLinterEnabled"
        />
      </div>

      <div
        v-if="styleIgnoredList.length > 0"
        class="lt-ignored-rules style-linter-ignored"
      >
        <div class="lt-ignored-header">
          <span>{{ t('styleLinter.settings.ignoredTitle') }} ({{ styleIgnoredList.length }})</span>
          <button
            type="button"
            class="lt-link-btn"
            :disabled="!styleLinterPluginEnabled"
            @click="handleClearStyleIgnored"
          >
            {{ t('styleLinter.settings.clearIgnored') }}
          </button>
        </div>
        <div class="lt-ignored-chips">
          <span
            v-for="key in styleIgnoredList"
            :key="key"
            class="lt-ignored-chip"
          >
            <span>{{ key }}</span>
            <button
              type="button"
              class="lt-ignored-remove"
              :disabled="!styleLinterPluginEnabled"
              :aria-label="t('styleLinter.settings.restoreItem')"
              @click="handleRestoreStyleIgnored(key)"
            >
              ×
            </button>
          </span>
        </div>
      </div>
    </section>

    <section
      class="plugin-card"
      data-testid="blog-publish-plugin-card"
    >
      <div class="plugin-row">
        <div class="plugin-meta">
          <div class="plugin-title">
            {{ t('preferences.plugins.blogPublish.enableTitle') }}
          </div>
          <div class="plugin-subtitle">
            {{ t('preferences.plugins.blogPublish.enableSubtitle') }}
          </div>
        </div>
        <el-switch
          :model-value="blogPublishPluginEnabled"
          data-testid="blog-publish-plugin-toggle"
          @change="onToggleBlogPublishEnabled"
        />
      </div>

      <div
        class="plugin-fields"
        :class="{ 'is-disabled': !blogPublishPluginEnabled }"
        :aria-disabled="!blogPublishPluginEnabled"
        data-testid="blog-publish-plugin-fields"
      >
        <div
          v-if="blockRemoteImages"
          class="lt-offline-warning"
          role="alert"
          data-testid="blog-publish-offline-warning"
        >
          {{ t('preferences.plugins.blogPublish.offlineBlockedWarning') }}
        </div>

        <div class="form-field">
          <label for="blog-publish-platform-select">
            {{ t('preferences.plugins.blogPublish.platformLabel') }}
          </label>
          <select
            id="blog-publish-platform-select"
            :value="activeBlogPlatform"
            class="lt-select-input"
            :disabled="!blogPublishPluginEnabled"
            data-testid="blog-publish-platform-select"
            @change="onChangeBlogPlatform"
          >
            <option value="devto">Dev.to / Forem</option>
            <option value="ghost">Ghost Admin API</option>
            <option value="hashnode">Hashnode</option>
            <option value="github-gist">GitHub Gist (Secret Draft)</option>
          </select>
        </div>

        <div class="form-field">
          <label for="blog-publish-endpoint-input">
            {{ t('preferences.plugins.blogPublish.endpointLabel') }}
          </label>
          <input
            id="blog-publish-endpoint-input"
            v-model="blogEndpointDraft"
            type="url"
            class="lt-text-input"
            :disabled="!blogPublishPluginEnabled"
            :placeholder="BLOG_PUBLISH_DEFAULT_ENDPOINTS[activeBlogPlatform]"
            data-testid="blog-publish-endpoint-input"
            @blur="commitBlogEndpoint"
            @keydown.enter="commitBlogEndpoint"
          >
        </div>

        <div
          v-if="activeBlogPlatform === 'hashnode'"
          class="form-field"
        >
          <label for="blog-publish-pubid-input">
            {{ t('preferences.plugins.blogPublish.hashnodePubIdLabel') }}
          </label>
          <input
            id="blog-publish-pubid-input"
            v-model="blogPubIdDraft"
            type="text"
            class="lt-text-input"
            :disabled="!blogPublishPluginEnabled"
            data-testid="blog-publish-pubid-input"
            @blur="commitBlogPubId"
            @keydown.enter="commitBlogPubId"
          >
        </div>

        <div class="form-field">
          <div class="field-label-row">
            <label for="blog-publish-token-input">
              {{ t('preferences.plugins.blogPublish.tokenLabel') }}
            </label>
            <span
              class="library-count-pill"
              :class="{ 'is-error': !blogTokenStatus.encryptedWithSafeStorage }"
              data-testid="blog-publish-token-status"
            >
              {{ blogTokenStatusText }}
            </span>
          </div>
          <div class="input-row">
            <input
              id="blog-publish-token-input"
              v-model="blogTokenDraft"
              :type="showBlogToken ? 'text' : 'password'"
              class="lt-text-input"
              :disabled="!blogPublishPluginEnabled"
              :placeholder="t('preferences.plugins.blogPublish.tokenPlaceholder')"
              autocomplete="off"
              data-testid="blog-publish-token-input"
            >
            <button
              type="button"
              class="lt-test-btn"
              :disabled="!blogPublishPluginEnabled"
              data-testid="blog-publish-token-reveal-btn"
              @click="showBlogToken = !showBlogToken"
            >
              {{ showBlogToken ? t('preferences.plugins.blogPublish.hideToken') : t('preferences.plugins.blogPublish.showToken') }}
            </button>
            <button
              type="button"
              class="lt-test-btn"
              :disabled="!blogPublishPluginEnabled || !blogTokenDraft.trim()"
              data-testid="blog-publish-token-save-btn"
              @click="saveBlogToken"
            >
              {{ t('preferences.plugins.blogPublish.saveToken') }}
            </button>
            <button
              v-if="blogTokenStatus.configured"
              type="button"
              class="lt-test-btn"
              :disabled="!blogPublishPluginEnabled"
              data-testid="blog-publish-token-clear-btn"
              @click="clearBlogToken"
            >
              {{ t('preferences.plugins.blogPublish.clearToken') }}
            </button>
          </div>
          <div class="export-linkage-hint" data-testid="blog-publish-safestorage-hint">
            {{ t('preferences.plugins.blogPublish.safeStorageNote') }}
          </div>
          <div
            v-if="blogTokenMessage"
            class="lt-connection-status"
            :class="blogTokenMessageOk ? 'is-ok' : 'is-error'"
            data-testid="blog-publish-token-message"
          >
            {{ blogTokenMessage }}
          </div>
        </div>
      </div>
    </section>

    <section
      class="plugin-card"
      data-testid="code-run-plugin-card"
    >
      <div class="plugin-row">
        <div class="plugin-meta">
          <div class="plugin-title">
            {{ t('codeRun.settings.title') }}
          </div>
          <div class="plugin-subtitle">
            {{ t('codeRun.settings.subtitle') }}
          </div>
        </div>
        <el-switch
          :model-value="codeRunPluginEnabled"
          data-testid="code-run-plugin-toggle"
          @change="onToggleCodeRunEnabled"
        />
      </div>

      <div
        class="lt-offline-warning code-run-safety-card"
        data-testid="code-run-safety-notice"
      >
        {{ t('codeRun.settings.safetyNotice') }}
      </div>

      <div
        class="plugin-fields"
        :class="{ 'is-disabled': !codeRunPluginEnabled }"
        data-testid="code-run-plugin-fields"
      >
        <div class="code-run-limits-grid">
          <div class="form-field">
            <label for="code-run-timeout-input">
              {{ t('codeRun.settings.timeoutLabel') }}
            </label>
            <input
              id="code-run-timeout-input"
              v-model.number="codeRunTimeoutDraft"
              type="number"
              min="1"
              max="120"
              class="lt-text-input code-run-number-input"
              :disabled="!codeRunPluginEnabled"
              data-testid="code-run-timeout-input"
              @change="commitCodeRunTimeout"
              @blur="commitCodeRunTimeout"
            >
          </div>
          <div class="form-field">
            <label for="code-run-output-kb-input">
              {{ t('codeRun.settings.maxOutputLabel') }}
            </label>
            <input
              id="code-run-output-kb-input"
              v-model.number="codeRunMaxOutputDraft"
              type="number"
              min="4"
              max="1024"
              class="lt-text-input code-run-number-input"
              :disabled="!codeRunPluginEnabled"
              data-testid="code-run-output-kb-input"
              @change="commitCodeRunMaxOutput"
              @blur="commitCodeRunMaxOutput"
            >
          </div>
        </div>

        <div
          v-if="codeRunPluginEnabled && codeRunStore.runtimes.length > 0"
          class="code-run-runtime-pills"
          data-testid="code-run-runtime-pills"
        >
          <span
            v-for="rt in codeRunStore.runtimes"
            :key="rt.language"
            class="code-run-runtime-pill"
            :class="rt.available ? 'is-ok' : 'is-missing'"
            :title="rt.executablePath || t('codeRun.runtimeMissing', { runtime: rt.language })"
          >
            {{ rt.language }}: {{ rt.available ? t('codeRun.settings.detected') : t('codeRun.settings.notFound') }}
          </span>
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
import {
  BLOG_PUBLISH_DEFAULT_ENDPOINTS,
  type BlogPublishPlatform,
  type BlogTokenStatus
} from '@shared/types/publishCopy'
import { useCitationStore } from '@/store/citation'
import { useCodeRunStore } from '@/store/codeRun'
import { usePreferencesStore } from '@/store/preferences'
import {
  clampCodeRunMaxOutputKb,
  clampCodeRunTimeoutSeconds
} from '@shared/types/codeRun'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()
const citationStore = useCitationStore()
const codeRunStore = useCodeRunStore()

const {
  bibtexPluginEnabled,
  bibtexLibraryPath,
  bibtexCslPath,
  languagetoolPluginEnabled,
  languagetoolEndpoint,
  languagetoolLanguage,
  languagetoolIgnoredRules,
  styleLinterPluginEnabled,
  styleLinterIgnoredItems,
  blockRemoteImages,
  blogPublishPluginEnabled: rawBlogPublishPluginEnabled,
  blogPublishPlatform,
  blogPublishEndpoint,
  blogPublishHashnodePubId,
  codeRunPluginEnabled,
  codeRunTimeoutSeconds,
  codeRunMaxOutputKb
} = storeToRefs(preferenceStore)

const bibPathDraft = ref(bibtexLibraryPath.value ?? '')
const cslPathDraft = ref(bibtexCslPath.value ?? '')

watch(bibtexLibraryPath, (value) => {
  bibPathDraft.value = value ?? ''
})

watch(bibtexCslPath, (value) => {
  cslPathDraft.value = value ?? ''
})

const citationStatusText = computed(() => {
  const snap = citationStore.snapshot
  if (citationStore.loading) return t('preferences.plugins.citation.loading')
  if (snap.error) return snap.error
  if (!snap.sourcePath) return ''
  return t('preferences.plugins.citation.entryCount', { count: snap.entries.length })
})

const onToggleEnabled = (value: string | number | boolean): void => {
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'bibtexPluginEnabled',
      value: Boolean(value)
    })
    .catch(() => undefined)
}

const commitBibPath = (): void => {
  const trimmed = bibPathDraft.value.trim()
  bibPathDraft.value = trimmed
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'bibtexLibraryPath',
      value: trimmed
    })
    .catch(() => undefined)
}

const commitCslPath = (): void => {
  const trimmed = cslPathDraft.value.trim()
  cslPathDraft.value = trimmed
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'bibtexCslPath',
      value: trimmed
    })
    .catch(() => undefined)
}

const pickBibFile = async (): Promise<void> => {
  if (!bibtexPluginEnabled.value || !window.citation?.pickFile) return
  const selected = await window.citation.pickFile({ kind: 'bib' })
  if (!selected) return
  bibPathDraft.value = selected
  commitBibPath()
}

const pickCslFile = async (): Promise<void> => {
  if (!bibtexPluginEnabled.value || !window.citation?.pickFile) return
  const selected = await window.citation.pickFile({ kind: 'csl' })
  if (!selected) return
  cslPathDraft.value = selected
  commitCslPath()
}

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
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolPluginEnabled',
      value: Boolean(value)
    })
    .catch(() => {})
}

function selectLocalPreset (): void {
  endpointDraft.value = LANGUAGETOOL_DEFAULT_ENDPOINT
  connectionResult.value = null
  preferenceStore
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
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolEndpoint',
      value: normalized
    })
    .catch(() => {})
}

function handleLanguageChange (event: Event): void {
  const nextLang = (event.target as HTMLSelectElement).value || 'auto'
  preferenceStore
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
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: [...next]
    })
    .catch(() => {})
}

function handleClearIgnoredRules (): void {
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: []
    })
    .catch(() => {})
}

const styleIgnoredList = computed(() =>
  Array.isArray(styleLinterIgnoredItems.value) ? styleLinterIgnoredItems.value : []
)

function onToggleStyleLinterEnabled (value: string | number | boolean): void {
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'styleLinterPluginEnabled',
      value: Boolean(value)
    })
    .catch(() => undefined)
}

function handleRestoreStyleIgnored (itemKey: string): void {
  const next = styleIgnoredList.value.filter((k) => k !== itemKey)
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'styleLinterIgnoredItems',
      value: next
    })
    .catch(() => undefined)
}

function handleClearStyleIgnored (): void {
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'styleLinterIgnoredItems',
      value: []
    })
    .catch(() => undefined)
}

const blogPublishPluginEnabled = computed(() => Boolean(rawBlogPublishPluginEnabled?.value))
const activeBlogPlatform = computed<BlogPublishPlatform>(
  () => (blogPublishPlatform?.value as BlogPublishPlatform | undefined) || 'devto'
)
const blogEndpointDraft = ref(
  blogPublishEndpoint?.value || BLOG_PUBLISH_DEFAULT_ENDPOINTS[activeBlogPlatform.value]
)
const blogPubIdDraft = ref(blogPublishHashnodePubId?.value || '')
const blogTokenDraft = ref('')
const showBlogToken = ref(false)
const blogTokenMessage = ref('')
const blogTokenMessageOk = ref(true)
const blogTokenStatus = ref<BlogTokenStatus>({
  configured: false,
  encryptedWithSafeStorage: true,
  storageBackend: ''
})

async function refreshBlogTokenStatus (): Promise<void> {
  if (!window.blogPublish?.getTokenStatus) return
  try {
    blogTokenStatus.value = await window.blogPublish.getTokenStatus(activeBlogPlatform.value)
  } catch {
    // Keep last known status
  }
}

watch(
  activeBlogPlatform,
  (platform) => {
    const stored = (blogPublishEndpoint?.value || '').trim()
    blogEndpointDraft.value = stored || BLOG_PUBLISH_DEFAULT_ENDPOINTS[platform]
    blogTokenMessage.value = ''
    refreshBlogTokenStatus().catch(() => undefined)
  },
  { immediate: true }
)

watch(
  () => blogPublishEndpoint?.value,
  (val) => {
    if (typeof val === 'string' && val.trim()) {
      blogEndpointDraft.value = val.trim()
    }
  }
)

watch(
  () => blogPublishHashnodePubId?.value,
  (val) => {
    blogPubIdDraft.value = val || ''
  }
)

const blogTokenStatusText = computed(() => {
  if (!blogTokenStatus.value.encryptedWithSafeStorage) {
    return t('preferences.plugins.blogPublish.safeStorageUnavailable')
  }
  if (blogTokenStatus.value.configured) {
    return t('preferences.plugins.blogPublish.tokenEncryptedReady', {
      hint: blogTokenStatus.value.maskedHint ?? '••••'
    })
  }
  return t('preferences.plugins.blogPublish.tokenNotConfigured')
})

function onToggleBlogPublishEnabled (value: string | number | boolean): void {
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'blogPublishPluginEnabled',
      value: Boolean(value)
    })
    .catch(() => undefined)
}

function onChangeBlogPlatform (event: Event): void {
  const nextPlatform = ((event.target as HTMLSelectElement).value || 'devto') as BlogPublishPlatform
  const nextDefault = BLOG_PUBLISH_DEFAULT_ENDPOINTS[nextPlatform]
  blogEndpointDraft.value = nextDefault
  preferenceStore
    .SET_SINGLE_PREFERENCE({ type: 'blogPublishPlatform', value: nextPlatform })
    .catch(() => undefined)
  preferenceStore
    .SET_SINGLE_PREFERENCE({ type: 'blogPublishEndpoint', value: nextDefault })
    .catch(() => undefined)
}

function commitBlogEndpoint (): void {
  const normalized = blogEndpointDraft.value.trim() || BLOG_PUBLISH_DEFAULT_ENDPOINTS[activeBlogPlatform.value]
  blogEndpointDraft.value = normalized
  preferenceStore
    .SET_SINGLE_PREFERENCE({ type: 'blogPublishEndpoint', value: normalized })
    .catch(() => undefined)
}

function commitBlogPubId (): void {
  const normalized = blogPubIdDraft.value.trim()
  blogPubIdDraft.value = normalized
  preferenceStore
    .SET_SINGLE_PREFERENCE({ type: 'blogPublishHashnodePubId', value: normalized })
    .catch(() => undefined)
}

async function saveBlogToken (): Promise<void> {
  if (!window.blogPublish?.saveToken || !blogTokenDraft.value.trim()) return
  const res = await window.blogPublish.saveToken(activeBlogPlatform.value, blogTokenDraft.value.trim())
  blogTokenDraft.value = ''
  showBlogToken.value = false
  if (res.ok) {
    blogTokenMessageOk.value = true
    blogTokenMessage.value = t('preferences.plugins.blogPublish.tokenSaved')
  } else {
    blogTokenMessageOk.value = false
    blogTokenMessage.value = res.error || t('preferences.plugins.blogPublish.tokenSaveFailed')
  }
  await refreshBlogTokenStatus()
}

async function clearBlogToken (): Promise<void> {
  if (!window.blogPublish?.clearToken) return
  await window.blogPublish.clearToken(activeBlogPlatform.value)
  blogTokenMessageOk.value = true
  blogTokenMessage.value = t('preferences.plugins.blogPublish.tokenCleared')
  await refreshBlogTokenStatus()
}
const codeRunTimeoutDraft = ref(clampCodeRunTimeoutSeconds(codeRunTimeoutSeconds.value))
const codeRunMaxOutputDraft = ref(clampCodeRunMaxOutputKb(codeRunMaxOutputKb.value))

watch(codeRunTimeoutSeconds, (value) => {
  codeRunTimeoutDraft.value = clampCodeRunTimeoutSeconds(value)
})

watch(codeRunMaxOutputKb, (value) => {
  codeRunMaxOutputDraft.value = clampCodeRunMaxOutputKb(value)
})

function onToggleCodeRunEnabled (value: string | number | boolean): void {
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'codeRunPluginEnabled',
      value: Boolean(value)
    })
    .catch(() => undefined)
}

function commitCodeRunTimeout (): void {
  const normalized = clampCodeRunTimeoutSeconds(codeRunTimeoutDraft.value)
  codeRunTimeoutDraft.value = normalized
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'codeRunTimeoutSeconds',
      value: normalized
    })
    .catch(() => undefined)
}

function commitCodeRunMaxOutput (): void {
  const normalized = clampCodeRunMaxOutputKb(codeRunMaxOutputDraft.value)
  codeRunMaxOutputDraft.value = normalized
  preferenceStore
    .SET_SINGLE_PREFERENCE({
      type: 'codeRunMaxOutputKb',
      value: normalized
    })
    .catch(() => undefined)
}
</script>

<style scoped>
.pref-plugins {
  color: var(--text-secondary);
  font-size: 14px;
}

.plugins-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 18px;
}

.plugins-header h4 {
  margin: 0;
  font-size: 20px;
  color: var(--text-primary);
}

.kernel-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

.plugin-card {
  padding: 16px;
  margin-bottom: 20px;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
}

.plugin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.plugin-meta {
  min-width: 0;
}

.plugin-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.plugin-subtitle {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.plugin-fields {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--border-subtle);
  transition: opacity var(--motion-fast);
}

.plugin-fields.is-disabled {
  opacity: 0.42;
  pointer-events: none;
}

.form-field {
  margin-bottom: 14px;
}

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.form-field label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.library-count-pill {
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--color-success-text);
}

.library-count-pill.is-error {
  color: var(--color-danger-text);
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mono-input {
  flex: 1;
  min-width: 0;
}

.mono-input :deep(.el-input__inner) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.export-linkage-hint {
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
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

.plugin-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.style-linter-offline-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-size: 11px;
  font-weight: 600;
}

.style-linter-ignored {
  margin-top: 12px;
}

.code-run-safety-card {
  margin-top: 12px;
}

.code-run-limits-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
}

.code-run-number-input {
  max-width: 140px;
  font-variant-numeric: tabular-nums;
}

.code-run-runtime-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.code-run-runtime-pill {
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.code-run-runtime-pill.is-ok {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.code-run-runtime-pill.is-missing {
  background: var(--surface-editor);
  color: var(--text-tertiary);
}
</style>
