<template>
  <div class="pref-editor">
    <h4>{{ t('preferences.editor.title') }}</h4>
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.editor.textEditor.title') }}
        </h6>
      </template>
      <template #children>
        <range
          :description="t('preferences.editor.textEditor.fontSize')"
          :value="fontSize"
          :min="12"
          :max="32"
          unit="px"
          :step="1"
          :on-change="(value) => onSelectChange('fontSize', value)"
        />
        <range
          :description="t('preferences.editor.textEditor.lineHeight')"
          :value="lineHeight"
          :min="1.2"
          :max="2.0"
          :step="0.1"
          :on-change="(value) => onSelectChange('lineHeight', value)"
        />
        <range
          :description="t('preferences.editor.textEditor.paragraphSpacing')"
          :value="paragraphSpacing"
          :min="0"
          :max="2"
          unit="em"
          :step="0.1"
          :on-change="(value) => onSelectChange('paragraphSpacing', value)"
        />
        <font-text-box
          :description="t('preferences.editor.textEditor.fontFamily')"
          :value="editorFontFamily"
          :on-change="(value) => onSelectChange('editorFontFamily', value)"
        />
        <text-box
          :description="t('preferences.editor.textEditor.maxWidth')"
          :notes="t('preferences.editor.textEditor.maxWidthNotes')"
          :input="editorLineWidth"
          :regex-validator="/^(?:[1-9][0-9]?|100)%$/"
          :on-change="(value) => onSelectChange('editorLineWidth', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.editor.codeBlock.title') }}
        </h6>
      </template>
      <template #children>
        <range
          :description="t('preferences.editor.codeBlock.fontSize')"
          :value="codeFontSize"
          :min="12"
          :max="28"
          unit="px"
          :step="1"
          :on-change="(value) => onSelectChange('codeFontSize', value)"
        />
        <font-text-box
          :description="t('preferences.editor.codeBlock.fontFamily')"
          :only-monospace="true"
          :value="codeFontFamily"
          :on-change="(value) => onSelectChange('codeFontFamily', value)"
        />
        <bool
          :description="t('preferences.editor.codeBlock.showLineNumbers')"
          :bool="codeBlockLineNumbers"
          :on-change="(value) => onSelectChange('codeBlockLineNumbers', value)"
        />
        <bool
          :description="t('preferences.editor.codeBlock.removeEmptyLines')"
          :bool="trimUnnecessaryCodeBlockEmptyLines"
          :on-change="(value) => onSelectChange('trimUnnecessaryCodeBlockEmptyLines', value)"
        />
        <bool
          :description="t('preferences.editor.misc.wrapCodeBlocks')"
          :bool="wrapCodeBlocks"
          :on-change="(value) => onSelectChange('wrapCodeBlocks', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.editor.writingBehavior.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.editor.writingBehavior.autoCloseBrackets')"
          :bool="autoPairBracket"
          :on-change="(value) => onSelectChange('autoPairBracket', value)"
        />
        <bool
          :description="t('preferences.editor.writingBehavior.autoCompleteMarkdown')"
          :bool="autoPairMarkdownSyntax"
          :on-change="(value) => onSelectChange('autoPairMarkdownSyntax', value)"
        />
        <bool
          :description="t('preferences.editor.writingBehavior.autoCloseQuotes')"
          :bool="autoPairQuote"
          :on-change="(value) => onSelectChange('autoPairQuote', value)"
        />
        <bool
          :description="t('preferences.editor.writingBehavior.autoReplaceEnabled')"
          :notes="t('preferences.editor.writingBehavior.autoReplaceEnabledNotes')"
          :bool="autoReplaceEnabled"
          :on-change="(value) => onSelectChange('autoReplaceEnabled', value)"
          data-testid="pref-auto-replace-toggle"
        />
        <div
          v-if="autoReplaceEnabled"
          class="auto-replace-rules-panel"
          data-testid="pref-auto-replace-rules"
        >
          <div class="auto-replace-preset-list">
            <label
              v-for="preset in AUTO_REPLACE_PRESETS"
              :key="preset.id"
              class="auto-replace-preset-chip"
              :class="{ 'is-active': enabledPresetSet.has(preset.id) }"
              :data-testid="`pref-auto-replace-preset-${preset.id}`"
            >
              <input
                type="checkbox"
                class="auto-replace-preset-checkbox"
                :checked="enabledPresetSet.has(preset.id)"
                @change="toggleAutoReplacePreset(preset.id)"
              >
              <span class="auto-replace-preset-label">
                {{ t(`preferences.editor.writingBehavior.autoReplacePresets.${preset.id}`) }}
              </span>
              <code class="auto-replace-preset-token">{{ preset.tokenHint }}</code>
            </label>
          </div>
          <div class="auto-replace-custom">
            <div class="auto-replace-custom-title">
              {{ t('preferences.editor.writingBehavior.autoReplaceCustomTitle') }}
            </div>
            <div class="auto-replace-custom-form">
              <input
                v-model="draftReplaceTrigger"
                type="text"
                class="auto-replace-input auto-replace-mono"
                data-testid="pref-auto-replace-trigger-input"
                :aria-label="t('preferences.editor.writingBehavior.autoReplaceTriggerPlaceholder')"
                :placeholder="t('preferences.editor.writingBehavior.autoReplaceTriggerPlaceholder')"
              >
              <span class="auto-replace-arrow">→</span>
              <input
                v-model="draftReplaceTarget"
                type="text"
                class="auto-replace-input"
                maxlength="64"
                data-testid="pref-auto-replace-target-input"
                :aria-label="t('preferences.editor.writingBehavior.autoReplaceReplacementPlaceholder')"
                :placeholder="t('preferences.editor.writingBehavior.autoReplaceReplacementPlaceholder')"
              >
              <button
                type="button"
                class="auto-replace-add-btn"
                data-testid="pref-auto-replace-add-btn"
                :disabled="!canAddAutoReplaceRule"
                @click="addCustomAutoReplaceRule"
              >
                {{ t('preferences.editor.writingBehavior.autoReplaceAdd') }}
              </button>
            </div>
            <p
              v-if="autoReplaceTriggerErrorMessage"
              class="auto-replace-error"
              role="alert"
            >
              {{ autoReplaceTriggerErrorMessage }}
            </p>
            <ul
              v-if="normalizedCustomRules.length > 0"
              class="auto-replace-custom-list"
            >
              <li
                v-for="rule in normalizedCustomRules"
                :key="rule.id"
                class="auto-replace-custom-item"
                :data-testid="`pref-auto-replace-rule-${rule.id}`"
              >
                <code class="auto-replace-preset-token">{{ rule.trigger }}</code>
                <span class="auto-replace-arrow">→</span>
                <span class="auto-replace-target-val">{{ rule.replacement }}</span>
                <button
                  type="button"
                  class="auto-replace-remove-btn"
                  @click="removeCustomAutoReplaceRule(rule.id)"
                >
                  {{ t('preferences.editor.writingBehavior.autoReplaceRemove') }}
                </button>
              </li>
            </ul>
          </div>
        </div>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.editor.fileRepresentation.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.editor.fileRepresentation.tabWidth')"
          :value="tabSize"
          :options="tabSizeOptions"
          :on-change="(value) => onSelectChange('tabSize', value)"
        />
        <cur-select
          :description="t('preferences.editor.fileRepresentation.lineSeparator')"
          :value="endOfLine"
          :options="getEndOfLineOptions()"
          :on-change="(value) => onSelectChange('endOfLine', value)"
        />
        <cur-select
          :description="t('preferences.editor.fileRepresentation.defaultEncoding')"
          :value="defaultEncoding"
          :options="defaultEncodingOptions"
          :on-change="(value) => onSelectChange('defaultEncoding', value)"
        />
        <bool
          :description="t('preferences.editor.fileRepresentation.autoDetectEncoding')"
          :bool="autoGuessEncoding"
          :on-change="(value) => onSelectChange('autoGuessEncoding', value)"
        />
        <bool
          :description="t('preferences.editor.misc.autoNormalizeLineEndings')"
          :bool="autoNormalizeLineEndings"
          :on-change="(value) => onSelectChange('autoNormalizeLineEndings', value)"
        />
        <cur-select
          :description="t('preferences.editor.fileRepresentation.trailingNewlines.title')"
          :value="trimTrailingNewline"
          :options="getTrimTrailingNewlineOptions()"
          :on-change="(value) => onSelectChange('trimTrailingNewline', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.editor.misc.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.editor.misc.textDirection.title')"
          :value="textDirection"
          :options="getTextDirectionOptions()"
          :on-change="(value) => onSelectChange('textDirection', value)"
        />
        <bool
          :description="t('preferences.editor.misc.hideQuickInsertHint')"
          :bool="hideQuickInsertHint"
          :on-change="(value) => onSelectChange('hideQuickInsertHint', value)"
        />
        <bool
          :description="t('preferences.editor.misc.hideLinkPopup')"
          :bool="hideLinkPopup"
          :on-change="(value) => onSelectChange('hideLinkPopup', value)"
        />
        <bool
          :description="t('preferences.editor.misc.autoCheck')"
          :bool="autoCheck"
          :on-change="(value) => onSelectChange('autoCheck', value)"
        />
        <bool
          :description="t('preferences.editor.misc.wordCountExcludeFrontmatter')"
          :bool="wordCountExcludeFrontmatter"
          :on-change="(value) => onSelectChange('wordCountExcludeFrontmatter', value)"
        />
        <bool
          :description="t('preferences.editor.misc.editorBottomOverscroll')"
          :notes="t('preferences.editor.misc.editorBottomOverscrollNotes')"
          :bool="editorBottomOverscroll"
          :on-change="(value) => onSelectChange('editorBottomOverscroll', value)"
        />
        <bool
          :description="t('preferences.editor.misc.editorAutoNumberingHeadings')"
          :notes="t('preferences.editor.misc.editorAutoNumberingHeadingsNotes')"
          :bool="editorAutoNumberingHeadings"
          :on-change="(value) => onSelectChange('editorAutoNumberingHeadings', value)"
        />
      </template>
    </compound>
    <snippet-manager-section />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  AUTO_REPLACE_PRESETS,
  normalizeAutoReplacePresets,
  normalizeAutoReplaceRules,
  validateAutoReplaceTrigger
} from '@shared/snippets/snippetEngine'
import type { AutoReplacePresetId, AutoReplaceRule } from '@shared/types/snippets'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import FontTextBox from '../common/fontTextBox/index.vue'
import Range from '../common/range/index.vue'
import CurSelect from '../common/select/index.vue'
import Bool from '../common/bool/index.vue'
import TextBox from '../common/textBox/index.vue'
import SnippetManagerSection from './SnippetManagerSection.vue'
import {
  tabSizeOptions,
  getEndOfLineOptions,
  getTextDirectionOptions,
  getTrimTrailingNewlineOptions,
  getDefaultEncodingOptions
} from './config'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()

const defaultEncodingOptions = getDefaultEncodingOptions()

const {
  fontSize,
  editorFontFamily,
  lineHeight,
  paragraphSpacing,
  autoPairBracket,
  autoPairMarkdownSyntax,
  autoPairQuote,
  autoReplaceEnabled,
  autoReplaceEnabledPresets,
  customAutoReplaceRules,
  tabSize,
  endOfLine,
  textDirection,
  codeFontSize,
  codeFontFamily,
  codeBlockLineNumbers,
  trimUnnecessaryCodeBlockEmptyLines,
  hideQuickInsertHint,
  hideLinkPopup,
  autoCheck,
  autoNormalizeLineEndings,
  wrapCodeBlocks,
  editorLineWidth,
  defaultEncoding,
  autoGuessEncoding,
  trimTrailingNewline,
  wordCountExcludeFrontmatter,
  editorBottomOverscroll,
  editorAutoNumberingHeadings
} = storeToRefs(preferenceStore)

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })

const enabledPresetSet = computed(
  () => new Set<AutoReplacePresetId>(normalizeAutoReplacePresets(autoReplaceEnabledPresets.value))
)

const normalizedCustomRules = computed<AutoReplaceRule[]>(() =>
  normalizeAutoReplaceRules(customAutoReplaceRules.value)
)

const draftReplaceTrigger = ref('')
const draftReplaceTarget = ref('')

const MAX_AUTO_REPLACE_REPLACEMENT_LEN = 64

const autoReplaceTriggerError = computed(() => {
  if (!draftReplaceTrigger.value) return null
  return validateAutoReplaceTrigger(draftReplaceTrigger.value, normalizedCustomRules.value)
})

const autoReplaceReplacementTooLong = computed(
  () => draftReplaceTarget.value.length > MAX_AUTO_REPLACE_REPLACEMENT_LEN
)

const autoReplaceTriggerErrorMessage = computed(() => {
  const err = autoReplaceTriggerError.value
  if (err && err !== 'empty') {
    return t(`preferences.editor.writingBehavior.autoReplaceErrors.${err}`)
  }
  if (autoReplaceReplacementTooLong.value) {
    return t('preferences.editor.writingBehavior.autoReplaceErrors.replacement-too-long')
  }
  return ''
})

const canAddAutoReplaceRule = computed(
  () =>
    draftReplaceTrigger.value.trim().length > 0 &&
    autoReplaceTriggerError.value === null &&
    draftReplaceTarget.value.length > 0 &&
    !autoReplaceReplacementTooLong.value
)

const toggleAutoReplacePreset = (presetId: AutoReplacePresetId): void => {
  const current = new Set(enabledPresetSet.value)
  if (current.has(presetId)) current.delete(presetId)
  else current.add(presetId)
  onSelectChange('autoReplaceEnabledPresets', Array.from(current))
}

const addCustomAutoReplaceRule = (): void => {
  if (!canAddAutoReplaceRule.value) return
  const entry: AutoReplaceRule = {
    id: `ar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    trigger: draftReplaceTrigger.value.trim(),
    replacement: draftReplaceTarget.value,
    enabled: true
  }
  onSelectChange('customAutoReplaceRules', [...normalizedCustomRules.value, entry])
  draftReplaceTrigger.value = ''
  draftReplaceTarget.value = ''
}

const removeCustomAutoReplaceRule = (id: string): void => {
  onSelectChange(
    'customAutoReplaceRules',
    normalizedCustomRules.value.filter((rule) => rule.id !== id)
  )
}
</script>

<style scoped>
.pref-editor .image-ctrl {
  font-size: 14px;
  user-select: none;
  margin: 20px 0;
  color: var(--text-secondary);
}

.pref-editor .image-ctrl label {
  display: block;
  margin: 20px 0;
}

.auto-replace-rules-panel {
  margin-top: 8px;
  padding-left: 12px;
  border-left: 2px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.auto-replace-preset-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-replace-preset-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.auto-replace-preset-chip.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.auto-replace-preset-checkbox {
  margin: 0;
  accent-color: var(--color-accent);
}

.auto-replace-preset-checkbox:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.auto-replace-preset-token {
  font-family: var(--font-family-mono);
  font-size: 11px;
  color: var(--text-tertiary);
}

.auto-replace-preset-chip.is-active .auto-replace-preset-token {
  color: var(--color-accent-text);
}

.auto-replace-custom {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.auto-replace-custom-title {
  font-size: 12px;
  color: var(--text-secondary);
}

.auto-replace-custom-form {
  display: flex;
  align-items: center;
  gap: 6px;
}

.auto-replace-input {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  padding: 4px 8px;
}

.auto-replace-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}

.auto-replace-mono {
  font-family: var(--font-family-mono);
}

.auto-replace-arrow {
  font-size: 12px;
  color: var(--text-tertiary);
}

.auto-replace-add-btn {
  padding: 4px 10px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.auto-replace-add-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.auto-replace-add-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.auto-replace-add-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.auto-replace-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-danger-text);
}

.auto-replace-custom-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.auto-replace-custom-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-primary);
}

.auto-replace-target-val {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auto-replace-remove-btn {
  padding: 2px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.auto-replace-remove-btn:hover {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.auto-replace-remove-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
