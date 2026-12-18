<template>
  <div class="pref-theme">
    <h4>{{ t('preferences.theme.title') }}</h4>
    <section class="official-themes">
      <div
        v-for="themeItem of themes"
        :key="themeItem.name"
        class="theme"
        :class="[
          themeItem.name,
          {
            active: themeItem.name === theme,
            disabled: followSystemTheme
          }
        ]"
        role="button"
        tabindex="0"
        :aria-label="themeLabel(themeItem.name)"
        :aria-pressed="themeItem.name === theme"
        :aria-disabled="followSystemTheme ? 'true' : undefined"
        @click="!followSystemTheme && commitTheme(themeItem.name)"
        @keydown="handleThemeKeydown($event, themeItem.name)"
      >
        <div class="theme-schematic" aria-hidden="true">
          <div class="theme-schematic-title" />
          <div class="theme-schematic-line" />
          <div class="theme-schematic-line is-short" />
          <div class="theme-schematic-quote">
            <div class="theme-schematic-line is-quote" />
          </div>
        </div>
        <div class="theme-preview-label">
          <span>{{ themeLabel(themeItem.name) }}</span>
          <svg
            v-if="themeItem.name === theme"
            class="theme-check-icon"
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path
              d="M3.5 8.2 6.6 11.3 12.8 4.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </div>
      </div>
    </section>
    <separator />
    <preference-status
      :error="themeMutationError"
      :on-retry="retryTheme"
    />

    <Bool
      :description="t('preferences.theme.followSystemTheme')"
      :bool="followSystemTheme"
      :on-change="(value) => onSelectChange('followSystemTheme', value)"
    />

    <div class="custom-css">
      <label
        class="description"
        for="custom-css-input"
      >
        {{ t('preferences.theme.customCss') }}
      </label>
      <div class="custom-css-notes">
        {{ t('preferences.theme.customCssNotes') }}
      </div>
      <textarea
        id="custom-css-input"
        class="custom-css-input"
        rows="14"
        spellcheck="false"
        autocomplete="off"
        :aria-label="t('preferences.theme.customCss')"
        :placeholder="customCssPlaceholder"
        :value="customCss"
        @change="
          (event: Event) => commitCustomCss((event.target as HTMLTextAreaElement).value)
        "
      />
    </div>
    <separator />
    <preference-status
      :error="customCssMutationError"
      :on-retry="retryCustomCss"
    />

    <!-- CSS Snippets -->
    <section
      class="css-snippets-section"
      data-testid="css-snippets-section"
    >
      <div class="css-snippets-header">
        <div>
          <h5>{{ t('preferences.theme.snippetsTitle') }}</h5>
          <p class="css-snippets-subtitle">
            {{ t('preferences.theme.snippetsSubtitle') }}
          </p>
        </div>
        <div class="css-snippets-header-actions">
          <button
            type="button"
            class="snippet-btn snippet-btn-secondary"
            data-testid="css-snippets-open-dir"
            @click="handleOpenSnippetsDir"
          >
            {{ t('preferences.theme.openSnippetsDir') }}
          </button>
          <button
            type="button"
            class="snippet-btn snippet-btn-primary"
            data-testid="css-snippets-new-btn"
            @click="openNewSnippetForm"
          >
            {{ t('preferences.theme.newSnippet') }}
          </button>
        </div>
      </div>

      <div
        v-if="showNewSnippetForm"
        class="snippet-create-form"
        data-testid="css-snippet-create-form"
      >
        <input
          v-model="newSnippetName"
          type="text"
          class="snippet-input"
          :placeholder="t('preferences.theme.snippetNamePlaceholder')"
          :aria-label="t('preferences.theme.snippetNamePlaceholder')"
          data-testid="css-snippet-name-input"
        >
        <textarea
          v-model="newSnippetCss"
          rows="5"
          spellcheck="false"
          class="snippet-textarea"
          :placeholder="t('preferences.theme.snippetCssPlaceholder')"
          :aria-label="t('preferences.theme.snippetCssPlaceholder')"
          data-testid="css-snippet-css-input"
        />
        <div
          v-if="snippetFormError"
          class="snippet-banner snippet-banner-danger"
          data-testid="css-snippet-form-error"
        >
          {{ snippetFormError }}
        </div>
        <div class="snippet-form-actions">
          <button
            type="button"
            class="snippet-btn snippet-btn-secondary"
            @click="cancelNewSnippetForm"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            class="snippet-btn snippet-btn-primary"
            data-testid="css-snippet-save-btn"
            @click="handleSaveNewSnippet"
          >
            {{ t('common.save') }}
          </button>
        </div>
      </div>

      <div
        v-if="snippets.length === 0"
        class="css-snippets-empty"
        data-testid="css-snippets-empty"
      >
        {{ t('preferences.theme.snippetsEmpty') }}
      </div>

      <ul
        v-else
        class="css-snippets-list"
        data-testid="css-snippets-list"
      >
        <li
          v-for="item in snippets"
          :key="item.id"
          class="css-snippet-row"
          :data-testid="`css-snippet-row-${item.id}`"
        >
          <div class="css-snippet-info">
            <span class="css-snippet-name">{{ item.name }}</span>
            <span
              v-if="item.source === 'typora'"
              class="css-snippet-badge-typora"
            >
              Typora
            </span>
            <span
              v-if="item.parseError"
              class="snippet-inline-chip snippet-inline-danger"
              :title="item.parseError"
            >
              {{ t('preferences.theme.snippetParseError') }}
            </span>
            <span
              v-else-if="item.ignoredRuleCount > 0"
              class="snippet-inline-chip snippet-inline-warning"
            >
              {{ t('preferences.theme.snippetIgnoredRules', { count: item.ignoredRuleCount }) }}
            </span>
          </div>

          <div class="css-snippet-actions">
            <el-switch
              :model-value="item.enabled"
              :disabled="Boolean(item.parseError)"
              :aria-label="t('preferences.theme.toggleSnippet', { name: item.name })"
              @change="(val: unknown) => handleToggleSnippet(item, Boolean(val))"
            />
            <button
              type="button"
              class="snippet-icon-btn"
              :title="t('preferences.theme.openSnippetFile')"
              :aria-label="t('preferences.theme.openSnippetFile')"
              @click="handleOpenSnippetFile(item.fileName)"
            >
              ↗
            </button>
            <template v-if="pendingDeleteId === item.id">
              <button
                type="button"
                class="snippet-btn snippet-btn-danger"
                :data-testid="`css-snippet-confirm-delete-${item.id}`"
                @click="confirmDeleteSnippet(item.id)"
              >
                {{ t('preferences.theme.confirmDelete') }}
              </button>
              <button
                type="button"
                class="snippet-btn snippet-btn-secondary"
                @click="pendingDeleteId = null"
              >
                {{ t('common.cancel') }}
              </button>
            </template>
            <button
              v-else
              type="button"
              class="snippet-icon-btn"
              :title="t('preferences.theme.deleteSnippet')"
              :aria-label="t('preferences.theme.deleteSnippet')"
              :data-testid="`css-snippet-delete-${item.id}`"
              @click="pendingDeleteId = item.id"
            >
              ×
            </button>
          </div>
        </li>
      </ul>
    </section>

    <separator />

    <!-- Import Typora CSS Theme -->
    <section
      class="typora-import-section"
      data-testid="typora-import-section"
    >
      <div class="typora-import-card">
        <div class="typora-import-copy">
          <h5>{{ t('preferences.theme.importTyporaTitle') }}</h5>
          <p class="css-snippets-subtitle">
            {{ t('preferences.theme.importTyporaSubtitle') }}
          </p>
        </div>
        <button
          type="button"
          class="snippet-btn snippet-btn-secondary"
          data-testid="import-typora-css-btn"
          @click="handleImportTypora"
        >
          {{ t('preferences.theme.importTyporaButton') }}
        </button>
      </div>
      <div
        v-if="typoraNotice"
        class="snippet-banner"
        :class="typoraNotice.kind === 'error' ? 'snippet-banner-danger' : 'snippet-banner-warning'"
        data-testid="typora-import-notice"
      >
        {{ typoraNotice.message }}
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { themes as configThemes } from './config'
import Bool from '../common/bool/index.vue'
import Separator from '../common/separator/index.vue'
import PreferenceStatus from '../common/preferenceStatus.vue'
import { usePreferenceMutation } from '../common/usePreferenceMutation'
import type { CssSnippetItem } from '@shared/types/cssSnippets'
import { sanitizeCssSnippet } from '@shared/css/cssSnippetSanitizer'
import { syncCssSnippetStyles } from '@/util/theme'

const customCssPlaceholder = ':root {\n  --color-accent: #0B63E5;\n}'
const themes = configThemes
const snippets = ref<CssSnippetItem[]>([])
const showNewSnippetForm = ref(false)
const newSnippetName = ref('')
const newSnippetCss = ref('')
const snippetFormError = ref('')
const pendingDeleteId = ref<string | null>(null)
const typoraNotice = ref<{ kind: 'warning' | 'error'; message: string } | null>(null)

const { t } = useI18n()
const preferenceStore = usePreferencesStore()
const {
  error: themeMutationError,
  commit: commitTheme,
  retry: retryTheme
} = usePreferenceMutation<string>(() => (value) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'theme', value })
)
const {
  error: customCssMutationError,
  commit: commitCustomCss,
  retry: retryCustomCss
} = usePreferenceMutation<string>(() => (value) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'customCss', value })
)

const { followSystemTheme, theme, customCss } = storeToRefs(preferenceStore)

const loadSnippets = async () => {
  if (!window.cssSnippets) return
  try {
    const list = await window.cssSnippets.list()
    snippets.value = list
    syncCssSnippetStyles(list)
  } catch {
    // Ignore load errors in isolated environments
  }
}

onMounted(() => {
  loadSnippets()
})

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })

const themeLabel = (name: string): string => t(`preferences.theme.options.${name}`)

const handleThemeKeydown = (event: KeyboardEvent, name: string): void => {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  if (!followSystemTheme.value) commitTheme(name)
}

const openNewSnippetForm = () => {
  snippetFormError.value = ''
  newSnippetName.value = ''
  newSnippetCss.value = ''
  showNewSnippetForm.value = true
}

const cancelNewSnippetForm = () => {
  showNewSnippetForm.value = false
  snippetFormError.value = ''
}

const handleSaveNewSnippet = async () => {
  snippetFormError.value = ''
  const name = newSnippetName.value.trim()
  const css = newSnippetCss.value
  if (!name) {
    snippetFormError.value = t('preferences.theme.snippetNameRequired')
    return
  }
  const check = sanitizeCssSnippet(css)
  if (!check.ok) {
    snippetFormError.value = check.parseError ?? t('preferences.theme.snippetParseError')
    return
  }
  try {
    await window.cssSnippets.save({ name, css, enabled: true, source: 'user' })
    showNewSnippetForm.value = false
    await loadSnippets()
  } catch (err) {
    snippetFormError.value = err instanceof Error ? err.message : t('preferences.theme.snippetParseError')
  }
}

const handleToggleSnippet = async (item: CssSnippetItem, enabled: boolean) => {
  if (!window.cssSnippets) return
  await window.cssSnippets.toggle(item.id, enabled)
  await loadSnippets()
}

const handleOpenSnippetsDir = async () => {
  await window.cssSnippets?.openDir()
}

const handleOpenSnippetFile = async (fileName: string) => {
  await window.cssSnippets?.openFile(fileName)
}

const confirmDeleteSnippet = async (id: string) => {
  if (!window.cssSnippets) return
  await window.cssSnippets.remove(id)
  pendingDeleteId.value = null
  await loadSnippets()
}

const handleImportTypora = async () => {
  if (!window.cssSnippets) return
  typoraNotice.value = null
  const result = await window.cssSnippets.importTypora()
  if (result.canceled) return
  if (result.error) {
    typoraNotice.value = { kind: 'error', message: result.error }
    return
  }
  if (result.item && result.item.ignoredRuleCount > 0) {
    typoraNotice.value = {
      kind: 'warning',
      message: t('preferences.theme.snippetIgnoredRules', { count: result.item.ignoredRuleCount })
    }
  }
  await loadSnippets()
}
</script>

<style>
.official-themes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.official-themes .theme {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 100%;
  height: 112px;
  margin: 0;
  padding: 12px 14px 10px;
  overflow: hidden;
  cursor: pointer;
  color: var(--text-secondary);
  background: var(--surface-editor);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  transition:
    color var(--motion-fast) ease,
    background-color var(--motion-fast) ease,
    border-color var(--motion-fast) ease,
    opacity var(--motion-fast) ease;
}

.official-themes .theme:hover {
  border-color: var(--border-default);
}

.official-themes .theme:focus-visible {
  outline: 2px solid var(--color-accent-focus);
  outline-offset: -2px;
}

.official-themes .theme.light {
  color: #59636e;
  background: #fff;
  --schematic-heading: #1f2329;
  --schematic-line: #d0d5dd;
  --schematic-accent: #0b63e5;
}

.official-themes .theme.dark {
  color: #e8ebf0;
  background: #1b1d21;
  --schematic-heading: #e8ebf0;
  --schematic-line: #3a404c;
  --schematic-accent: #4c9aff;
}

.official-themes .theme.paper {
  color: #666a70;
  background: #f8f8f6;
  --schematic-heading: #303236;
  --schematic-line: #d3d6d2;
  --schematic-accent: #0b63e5;
}

.official-themes .theme.disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.official-themes .theme.disabled:hover {
  border-color: var(--border-subtle);
}

.official-themes .theme.active {
  border-color: var(--color-accent);
  outline: 2px solid var(--color-accent-soft);
  outline-offset: -2px;
}

.official-themes .theme.disabled.active {
  opacity: 0.72;
}

.theme-schematic {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.theme-schematic-title {
  width: 56%;
  height: 7px;
  border-radius: 3px;
  background: var(--schematic-heading);
}

.theme-schematic-line {
  width: 92%;
  height: 4px;
  border-radius: 2px;
  background: var(--schematic-line);
}

.theme-schematic-line.is-short {
  width: 72%;
}

.theme-schematic-quote {
  margin-top: 2px;
  padding-left: 7px;
  border-left: 2.5px solid var(--schematic-accent);
}

.theme-schematic-line.is-quote {
  width: 64%;
}

.theme-preview-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  color: currentColor;
  font-size: var(--font-size-secondary);
  font-weight: var(--font-weight-medium);
  line-height: 18px;
}

.theme-check-icon {
  color: var(--schematic-accent);
  flex-shrink: 0;
}

.custom-css {
  margin: var(--space-6) 0;
  color: var(--text-primary);
  font-size: var(--font-ui-lg);
}

.custom-css .description {
  display: block;
  margin-bottom: var(--space-2);
}

.custom-css .custom-css-notes {
  margin: 0 0 var(--space-2);
  color: var(--text-tertiary);
  font-size: var(--font-ui-sm);
  line-height: 1.5;
}

.custom-css .custom-css-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 220px;
  padding: 10px 12px;
  resize: vertical;
  color: var(--text-primary);
  background: var(--surface-editor);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  font-family: 'DejaVu Sans Mono', 'Source Code Pro', 'Droid Sans Mono', Consolas, monospace;
  font-size: var(--font-ui-sm);
  line-height: 1.5;
  transition:
    border-color var(--motion-fast) ease,
    background-color var(--motion-fast) ease;
}

.custom-css .custom-css-input:focus {
  border-color: var(--border-focus);
  outline: none;
  box-shadow: 0 0 0 1px var(--border-focus) inset;
}

.custom-css .custom-css-input:focus-visible {
  outline: none;
}

.import-themes {
  display: flex;
  justify-content: space-around;
  padding: 10px 0;
  color: var(--text-secondary);
}

.import-themes > div {
  display: flex;
  flex-direction: column;
}

.import-themes > div > span {
  display: inline-block;
  margin-bottom: var(--space-6);
}

.css-snippets-section,
.typora-import-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.css-snippets-header,
.typora-import-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.css-snippets-header h5,
.typora-import-card h5 {
  margin: 0 0 2px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.css-snippets-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.css-snippets-header-actions,
.snippet-form-actions,
.css-snippet-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.snippet-btn,
.snippet-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  color: var(--text-primary);
}

.snippet-icon-btn {
  width: 28px;
  padding: 0;
}

.snippet-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: #fff;
}

.snippet-btn-danger {
  background: var(--color-danger-soft);
  border-color: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.snippet-btn:focus-visible,
.snippet-icon-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.snippet-create-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated, var(--surface-editor));
}

.snippet-input,
.snippet-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 12px;
}

.snippet-textarea {
  font-family: monospace;
  resize: vertical;
}

.css-snippets-empty {
  padding: 12px;
  border-radius: 8px;
  border: 1px dashed var(--border-subtle);
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
}

.css-snippets-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.css-snippet-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 40px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated, var(--surface-editor));
}

.css-snippet-info {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.css-snippet-name {
  font-size: 13px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.css-snippet-badge-typora {
  padding: 2px 6px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--color-info-soft);
  color: var(--color-accent-text);
}

.snippet-inline-chip {
  padding: 2px 6px;
  border-radius: 999px;
  font-size: 11px;
}

.snippet-inline-warning,
.snippet-banner-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.snippet-inline-danger,
.snippet-banner-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.snippet-banner {
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 12px;
}
</style>
