<template>
  <div class="pref-markdown">
    <h4>{{ t('preferences.markdown.title') }}</h4>
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.markdown.extensions.title') }}
        </h6>
      </template>
      <template #children>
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
          {{ t('preferences.markdown.diagrams.title') }}
        </h6>
      </template>
      <template #children>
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
import TextBox from '../common/textBox/index.vue'
import { ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

const { t } = useI18n()
const plantumlDefaultServerUrl = 'https://www.plantuml.com/plantuml'

const preferenceStore = usePreferencesStore()

const {
  strictDoubleTildeStrikethrough,
  katexMacros,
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
