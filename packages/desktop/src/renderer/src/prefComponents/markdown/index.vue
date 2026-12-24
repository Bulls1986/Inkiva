<template>
  <div class="pref-markdown">
    <h4>{{ t('preferences.markdown.title') }}</h4>
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.markdown.lists.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.markdown.lists.preferLooseListItem')"
          :bool="preferLooseListItem"
          :on-change="(value) => onSelectChange('preferLooseListItem', value)"
          :more="looseListDocUrl"
        />
        <cur-select
          :description="t('preferences.markdown.lists.bulletListMarker')"
          :value="bulletListMarker"
          :options="bulletListMarkerOptions"
          :on-change="(value) => onSelectChange('bulletListMarker', value)"
          :more="bulletListMarkerDocUrl"
        />
        <cur-select
          :description="t('preferences.markdown.lists.orderListDelimiter')"
          :value="orderListDelimiter"
          :options="orderListDelimiterOptions"
          :on-change="(value) => onSelectChange('orderListDelimiter', value)"
          :more="orderedListDocUrl"
        />
        <cur-select
          :description="t('preferences.markdown.lists.listIndentation.title')"
          :value="listIndentation"
          :options="getListIndentationOptions()"
          :on-change="(value) => onSelectChange('listIndentation', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.markdown.extensions.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.markdown.extensions.frontmatterType.title')"
          :value="frontmatterType"
          :options="getFrontmatterTypeOptions()"
          :on-change="(value) => onSelectChange('frontmatterType', value)"
        />
        <bool
          :description="t('preferences.markdown.extensions.superSubScript')"
          :bool="superSubScript"
          :on-change="(value) => onSelectChange('superSubScript', value)"
          :more="superSubScriptDocUrl"
        />
        <bool
          :description="t('preferences.markdown.extensions.footnote')"
          :notes="t('preferences.markdown.extensions.footnoteNotes')"
          :bool="footnote"
          :on-change="(value) => onSelectChange('footnote', value)"
          :more="footnoteDocUrl"
        />
        <bool
          :description="t('preferences.markdown.extensions.strictDoubleTildeStrikethrough')"
          :notes="t('preferences.markdown.extensions.strictDoubleTildeStrikethroughNotes')"
          :bool="strictDoubleTildeStrikethrough"
          :on-change="(value) => onSelectChange('strictDoubleTildeStrikethrough', value)"
          data-testid="pref-strict-double-tilde"
        />
        <div
          class="katex-macros-setting"
          data-testid="pref-katex-macros"
        >
          <div class="katex-macros-label">
            {{ t('preferences.markdown.extensions.katexMacrosTitle') }}
          </div>
          <div class="katex-macros-notes">
            {{ t('preferences.markdown.extensions.katexMacrosNotes') }}
          </div>
          <textarea
            v-model="katexMacrosDraft"
            class="katex-macros-textarea"
            data-testid="pref-katex-macros-input"
            rows="4"
            placeholder="{ &quot;\\R&quot;: &quot;\\mathbb{R}&quot; }"
            @blur="applyKatexMacrosDraft"
          />
          <div
            v-if="katexMacrosError"
            class="katex-macros-error"
            role="alert"
            data-testid="pref-katex-macros-error"
          >
            {{ katexMacrosError }}
          </div>
        </div>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.markdown.compatibility.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.markdown.compatibility.enableHtml')"
          :bool="isHtmlEnabled"
          :on-change="(value) => onSelectChange('isHtmlEnabled', value)"
        />
        <bool
          :description="t('preferences.markdown.compatibility.enableGitlab')"
          :bool="isGitlabCompatibilityEnabled"
          :on-change="(value) => onSelectChange('isGitlabCompatibilityEnabled', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.markdown.diagrams.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.markdown.diagrams.sequenceTheme.title')"
          :value="sequenceTheme"
          :options="getSequenceThemeOptions()"
          :on-change="(value) => onSelectChange('sequenceTheme', value)"
          :more="sequenceDiagramDocUrl"
        />
        <text-box
          :description="t('preferences.markdown.diagrams.plantumlServer.title')"
          :input="plantumlServer"
          :on-change="(value) => onSelectChange('plantumlServer', value)"
          :default-value="plantumlDefaultServerUrl"
        />
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import Compound from '../common/compound/index.vue'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import Bool from '../common/bool/index.vue'
import CurSelect from '../common/select/index.vue'
import TextBox from '../common/textBox/index.vue'
import {
  bulletListMarkerOptions,
  orderListDelimiterOptions,
  getListIndentationOptions,
  getFrontmatterTypeOptions,
  getSequenceThemeOptions
} from './config'
import { ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

const { t } = useI18n()
const looseListDocUrl = 'https://spec.commonmark.org/0.29/#loose'
const bulletListMarkerDocUrl = 'https://spec.commonmark.org/0.29/#bullet-list-marker'
const orderedListDocUrl = 'https://spec.commonmark.org/0.29/#ordered-list'
const superSubScriptDocUrl = 'https://pandoc.org/MANUAL.html#superscripts-and-subscripts'
const footnoteDocUrl = 'https://pandoc.org/MANUAL.html#footnotes'
const sequenceDiagramDocUrl = 'https://bramp.github.io/js-sequence-diagrams/'
const plantumlDefaultServerUrl = 'https://www.plantuml.com/plantuml'

const preferenceStore = usePreferencesStore()

const {
  preferLooseListItem,
  bulletListMarker,
  orderListDelimiter,
  listIndentation,
  frontmatterType,
  superSubScript,
  footnote,
  strictDoubleTildeStrikethrough,
  katexMacros,
  isHtmlEnabled,
  isGitlabCompatibilityEnabled,
  sequenceTheme,
  plantumlServer
} = storeToRefs(preferenceStore)

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })

const katexMacrosDraft = ref(JSON.stringify(katexMacros.value ?? {}, null, 2))
const katexMacrosError = ref('')

watch(
  katexMacros,
  (val) => {
    katexMacrosDraft.value = JSON.stringify(val ?? {}, null, 2)
    katexMacrosError.value = ''
  },
  { deep: true }
)

const applyKatexMacrosDraft = (): void => {
  const raw = katexMacrosDraft.value.trim()
  if (!raw) {
    katexMacrosError.value = ''
    onSelectChange('katexMacros', {})
    return
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      katexMacrosError.value = t('preferences.markdown.extensions.katexMacrosInvalid')
      return
    }
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      if (!k.startsWith('\\') || typeof v !== 'string') {
        katexMacrosError.value = t('preferences.markdown.extensions.katexMacrosInvalid')
        return
      }
      clean[k] = v
    }
    katexMacrosError.value = ''
    onSelectChange('katexMacros', clean)
  } catch {
    katexMacrosError.value = t('preferences.markdown.extensions.katexMacrosInvalid')
  }
}
</script>

<script lang="ts">
export default {
  name: 'Markdown'
}
</script>

<style scoped>
.pref-markdown {
}
.katex-macros-setting {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.katex-macros-label {
  font-size: 14px;
  color: var(--editorColor);
}
.katex-macros-notes {
  font-size: 12px;
  color: var(--text-secondary);
}
.katex-macros-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
  font-size: 12px;
  resize: vertical;
}
.katex-macros-textarea:focus-visible {
  outline: none;
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}
.katex-macros-error {
  font-size: 12px;
  color: var(--color-danger-text);
}
</style>
