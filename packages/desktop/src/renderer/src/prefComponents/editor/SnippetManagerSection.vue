<template>
  <compound>
    <template #head>
      <h6 class="title">
        {{ t('preferences.editor.snippets.title') }}
      </h6>
    </template>
    <template #children>
      <div
        class="snippet-manager"
        data-testid="snippet-manager"
      >
        <div class="snippet-toolbar">
          <input
            v-model="searchQuery"
            type="search"
            class="snippet-search-input"
            data-testid="snippet-search-input"
            :placeholder="t('preferences.editor.snippets.searchPlaceholder')"
            :aria-label="t('preferences.editor.snippets.searchPlaceholder')"
          >
          <button
            type="button"
            class="snippet-primary-btn"
            data-testid="snippet-new-btn"
            @click="startCreate"
          >
            {{ t('preferences.editor.snippets.newButton') }}
          </button>
        </div>

        <div class="snippet-vars-row">
          <span class="snippet-vars-label">{{ t('preferences.editor.snippets.variablesHint') }}</span>
          <code class="snippet-var-chip">{{ DATE_PLACEHOLDER }}</code>
          <code class="snippet-var-chip">{{ TIME_PLACEHOLDER }}</code>
          <code class="snippet-var-chip">$0</code>
        </div>

        <div
          v-if="formOpen"
          class="snippet-editor-card"
          data-testid="snippet-editor-form"
        >
          <div class="snippet-form-row">
            <label
              class="snippet-field-label"
              for="snippet-trigger-input"
            >
              {{ t('preferences.editor.snippets.triggerLabel') }}
            </label>
            <input
              id="snippet-trigger-input"
              v-model="draftTrigger"
              type="text"
              class="snippet-input snippet-mono"
              data-testid="snippet-trigger-input"
              :placeholder="t('preferences.editor.snippets.triggerPlaceholder')"
            >
            <p
              v-if="triggerErrorMessage"
              class="snippet-error-text"
              role="alert"
            >
              {{ triggerErrorMessage }}
            </p>
          </div>

          <div class="snippet-form-row">
            <label
              class="snippet-field-label"
              for="snippet-desc-input"
            >
              {{ t('preferences.editor.snippets.descriptionLabel') }}
            </label>
            <input
              id="snippet-desc-input"
              v-model="draftDescription"
              type="text"
              class="snippet-input"
              data-testid="snippet-desc-input"
              :placeholder="t('preferences.editor.snippets.descriptionPlaceholder')"
            >
          </div>

          <div class="snippet-form-row">
            <div class="snippet-template-header">
              <label
                class="snippet-field-label"
                for="snippet-template-input"
              >
                {{ t('preferences.editor.snippets.templateLabel') }}
              </label>
              <div class="snippet-insert-chips">
                <button
                  type="button"
                  class="snippet-chip-btn"
                  @click="insertToken(DATE_PLACEHOLDER)"
                >
                  + {{ DATE_PLACEHOLDER }}
                </button>
                <button
                  type="button"
                  class="snippet-chip-btn"
                  @click="insertToken(TIME_PLACEHOLDER)"
                >
                  + {{ TIME_PLACEHOLDER }}
                </button>
                <button
                  type="button"
                  class="snippet-chip-btn"
                  @click="insertToken('$0')"
                >
                  + $0
                </button>
              </div>
            </div>
            <textarea
              id="snippet-template-input"
              ref="templateInputRef"
              v-model="draftTemplate"
              rows="4"
              class="snippet-textarea snippet-mono"
              data-testid="snippet-template-input"
              :placeholder="t('preferences.editor.snippets.templatePlaceholder')"
            />
          </div>

          <div class="snippet-preview-box">
            <span class="snippet-field-label">{{ t('preferences.editor.snippets.previewLabel') }}</span>
            <pre class="snippet-preview-content">{{ expandedPreview.text || '—' }}</pre>
          </div>

          <div class="snippet-form-actions">
            <button
              type="button"
              class="snippet-ghost-btn"
              data-testid="snippet-cancel-btn"
              @click="cancelForm"
            >
              {{ t('preferences.editor.snippets.cancel') }}
            </button>
            <button
              type="button"
              class="snippet-primary-btn"
              data-testid="snippet-save-btn"
              :disabled="!canSave"
              @click="saveDraft"
            >
              {{ t('preferences.editor.snippets.save') }}
            </button>
          </div>
        </div>

        <div
          v-if="snippets.length === 0"
          class="snippet-empty-state"
          data-testid="snippet-empty"
        >
          <p class="snippet-empty-text">
            {{ t('preferences.editor.snippets.empty') }}
          </p>
          <button
            type="button"
            class="snippet-ghost-btn"
            data-testid="snippet-import-examples-btn"
            @click="importExamples"
          >
            {{ t('preferences.editor.snippets.importExamples') }}
          </button>
        </div>

        <div
          v-else
          class="snippet-table-wrap"
        >
          <table class="snippet-table">
            <thead>
              <tr>
                <th>{{ t('preferences.editor.snippets.colTrigger') }}</th>
                <th>{{ t('preferences.editor.snippets.colTemplate') }}</th>
                <th class="col-actions">
                  {{ t('preferences.editor.snippets.colActions') }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in filteredSnippets"
                :key="item.id"
                :data-testid="`snippet-row-${item.id}`"
              >
                <td class="col-trigger">
                  <code class="snippet-trigger-badge">{{ item.trigger }}</code>
                </td>
                <td
                  class="col-template"
                  :title="item.template"
                >
                  <span class="snippet-template-preview">{{ singleLinePreview(item.template) }}</span>
                </td>
                <td class="col-actions">
                  <button
                    type="button"
                    class="snippet-row-btn"
                    :data-testid="`snippet-edit-${item.id}`"
                    @click="startEdit(item)"
                  >
                    {{ t('preferences.editor.snippets.edit') }}
                  </button>
                  <button
                    type="button"
                    class="snippet-row-btn is-danger"
                    :data-testid="`snippet-delete-${item.id}`"
                    @click="removeSnippet(item.id)"
                  >
                    {{ t('preferences.editor.snippets.delete') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </compound>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import {
  EXAMPLE_CUSTOM_SNIPPETS,
  expandSnippetTemplate,
  normalizeCustomSnippets,
  validateSnippetTrigger
} from '@shared/snippets/snippetEngine'
import type { CustomSnippet } from '@shared/types/snippets'

const { t } = useI18n()
const DATE_PLACEHOLDER = '{{date}}'
const TIME_PLACEHOLDER = '{{time}}'
const preferenceStore = usePreferencesStore()
const { customSnippets } = storeToRefs(preferenceStore)

const searchQuery = ref('')
const formOpen = ref(false)
const editingId = ref<string | null>(null)
const draftTrigger = ref('')
const draftDescription = ref('')
const draftTemplate = ref('')
const templateInputRef = ref<HTMLTextAreaElement | null>(null)

const snippets = computed(() => normalizeCustomSnippets(customSnippets.value))

const filteredSnippets = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return snippets.value
  return snippets.value.filter(
    (item) =>
      item.trigger.toLowerCase().includes(q) ||
      item.template.toLowerCase().includes(q) ||
      (item.description ?? '').toLowerCase().includes(q)
  )
})

const triggerError = computed(() => {
  if (!formOpen.value) return null
  return validateSnippetTrigger(draftTrigger.value, snippets.value, editingId.value ?? undefined)
})

const triggerErrorMessage = computed(() => {
  const err = triggerError.value
  if (!err) return ''
  if (err === 'empty') return ''
  return t(`preferences.editor.snippets.errors.${err}`)
})

const canSave = computed(
  () =>
    draftTrigger.value.trim().length > 0 &&
    triggerError.value === null &&
    draftTemplate.value.length > 0
)

const expandedPreview = computed(() => expandSnippetTemplate(draftTemplate.value))

const singleLinePreview = (template: string): string =>
  template.replace(/\r?\n/g, ' ↵ ').trim()

const persistSnippets = async (next: CustomSnippet[]): Promise<void> => {
  await preferenceStore.SET_SINGLE_PREFERENCE({
    type: 'customSnippets',
    value: normalizeCustomSnippets(next)
  })
}

const startCreate = (): void => {
  editingId.value = null
  draftTrigger.value = ''
  draftDescription.value = ''
  draftTemplate.value = ''
  formOpen.value = true
}

const startEdit = (item: CustomSnippet): void => {
  editingId.value = item.id
  draftTrigger.value = item.trigger
  draftDescription.value = item.description ?? ''
  draftTemplate.value = item.template
  formOpen.value = true
}

const cancelForm = (): void => {
  formOpen.value = false
  editingId.value = null
}

const insertToken = (token: string): void => {
  const el = templateInputRef.value
  if (!el) {
    draftTemplate.value += token
    return
  }
  const start = el.selectionStart ?? draftTemplate.value.length
  const end = el.selectionEnd ?? start
  draftTemplate.value =
    draftTemplate.value.slice(0, start) + token + draftTemplate.value.slice(end)
  const nextCaret = start + token.length
  nextTick(() => {
    el.focus()
    el.setSelectionRange(nextCaret, nextCaret)
  }).catch(() => undefined)
}

const saveDraft = async (): Promise<void> => {
  if (!canSave.value) return
  const entry: CustomSnippet = {
    id: editingId.value ?? `snip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    trigger: draftTrigger.value.trim(),
    template: draftTemplate.value,
    description: draftDescription.value.trim()
  }
  const next = editingId.value
    ? snippets.value.map((item) => (item.id === editingId.value ? entry : item))
    : [...snippets.value, entry]
  await persistSnippets(next)
  cancelForm()
}

const removeSnippet = async (id: string): Promise<void> => {
  await persistSnippets(snippets.value.filter((item) => item.id !== id))
}

const importExamples = async (): Promise<void> => {
  await persistSnippets(EXAMPLE_CUSTOM_SNIPPETS)
}
</script>

<style scoped>
.snippet-manager {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: var(--font-size-secondary);
  color: var(--text-primary);
}

.snippet-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.snippet-search-input,
.snippet-input,
.snippet-textarea {
  box-sizing: border-box;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: var(--font-size-secondary);
  padding: 6px 10px;
}

.snippet-search-input {
  flex: 1;
  min-width: 0;
}

.snippet-search-input:focus-visible,
.snippet-input:focus-visible,
.snippet-textarea:focus-visible {
  outline: none;
  border-color: var(--border-focus);
}

.snippet-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
}

.snippet-vars-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--text-tertiary);
  font-size: 12px;
}

.snippet-var-chip,
.snippet-chip-btn {
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
}

.snippet-chip-btn {
  cursor: pointer;
}

.snippet-chip-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.snippet-primary-btn {
  padding: 6px 12px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.snippet-primary-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.snippet-primary-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.snippet-ghost-btn {
  padding: 5px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.snippet-ghost-btn:hover {
  background: var(--surface-hover);
}

.snippet-editor-card {
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.snippet-form-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.snippet-template-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.snippet-insert-chips {
  display: flex;
  align-items: center;
  gap: 4px;
}

.snippet-field-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.snippet-error-text {
  margin: 0;
  font-size: 12px;
  color: var(--color-danger-text);
}

.snippet-preview-box {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.snippet-preview-content {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  color: var(--text-primary);
}

.snippet-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.snippet-empty-state {
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
  padding: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
}

.snippet-empty-text {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
}

.snippet-table-wrap {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.snippet-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.snippet-table th,
.snippet-table td {
  padding: 8px 10px;
  text-align: left;
  border-bottom: 1px solid var(--border-subtle);
  font-size: 12px;
}

.snippet-table th {
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-weight: 500;
}

.snippet-table tbody tr:last-child td {
  border-bottom: none;
}

.col-trigger {
  width: 120px;
}

.col-actions {
  width: 120px;
  text-align: right;
  white-space: nowrap;
}

.snippet-trigger-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

.snippet-template-preview {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.snippet-row-btn {
  padding: 3px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.snippet-row-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.snippet-row-btn.is-danger:hover {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}
</style>
