<template>
  <div
    class="template-modal-backdrop"
    data-testid="template-picker-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('templates.dialogTitle')"
    @click.self="$emit('close')"
    @keydown.escape.prevent="$emit('close')"
  >
    <div class="template-modal-card">
      <header class="template-modal-header">
        <input
          ref="searchInputRef"
          v-model="query"
          type="text"
          class="template-search-input"
          :placeholder="t('templates.searchPlaceholder')"
          :aria-label="t('templates.searchPlaceholder')"
        />
        <input
          v-model="documentTitle"
          type="text"
          class="template-title-input"
          :placeholder="t('templates.titlePlaceholder')"
          :aria-label="t('templates.titlePlaceholder')"
        />
      </header>

      <div
        v-if="filteredTemplates.length === 0"
        class="template-empty-state"
      >
        <p>{{ t('templates.emptyHint') }}</p>
        <button
          type="button"
          class="template-btn"
          @click="openTemplatesDir"
        >
          {{ t('templates.openDir') }}
        </button>
      </div>

      <div
        v-else
        class="template-modal-body"
      >
        <ul
          class="template-list"
          role="listbox"
        >
          <li
            v-for="item of filteredTemplates"
            :key="item.fileName"
          >
            <button
              type="button"
              class="template-list-item"
              :class="{ 'is-active': selectedFileName === item.fileName }"
              @click="selectedFileName = item.fileName"
            >
              {{ item.name }}
            </button>
          </li>
        </ul>
        <div class="template-preview-pane">
          <div
            v-if="selectedVariables.length > 0"
            class="template-var-pills"
          >
            <span
              v-for="v of selectedVariables"
              :key="v"
              class="template-var-pill"
            >
              &#123;&#123;{{ v }}&#125;&#125;
            </span>
          </div>
          <pre class="template-preview-code">{{ expandedPreview }}</pre>
        </div>
      </div>

      <footer class="template-modal-footer">
        <button
          type="button"
          class="template-btn"
          @click="openTemplatesDir"
        >
          {{ t('templates.openDir') }}
        </button>
        <div class="template-footer-actions">
          <button
            type="button"
            class="template-btn"
            @click="$emit('close')"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            class="template-btn is-primary"
            :disabled="!selectedTemplate"
            data-testid="template-create-button"
            @click="handleCreate"
          >
            {{ t('templates.create') }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  expandTemplateVariables,
  extractTemplateVariables
} from '@shared/templates/templateVariables'
import type { LocalTemplateEntry } from '@shared/types/templates'

const emit = defineEmits<{
  close: []
  create: [payload: { title: string; markdown: string }]
}>()

const { t } = useI18n()
const searchInputRef = ref<HTMLInputElement | null>(null)
const templates = ref<LocalTemplateEntry[]>([])
const query = ref('')
const documentTitle = ref('')
const selectedFileName = ref('')

const filteredTemplates = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return templates.value
  return templates.value.filter(
    (item) =>
      item.name.toLowerCase().includes(q) || item.fileName.toLowerCase().includes(q)
  )
})

const selectedTemplate = computed(() => {
  return (
    filteredTemplates.value.find((item) => item.fileName === selectedFileName.value) ??
    filteredTemplates.value[0] ??
    null
  )
})

const selectedVariables = computed(() =>
  selectedTemplate.value ? extractTemplateVariables(selectedTemplate.value.content) : []
)

const expandedPreview = computed(() => {
  if (!selectedTemplate.value) return ''
  return expandTemplateVariables(selectedTemplate.value.content, {
    title: documentTitle.value.trim() || selectedTemplate.value.name
  })
})

interface TemplatesBridge {
  list?: () => Promise<LocalTemplateEntry[]>
  openDir?: () => Promise<string>
}

const getTemplatesBridge = (): TemplatesBridge | undefined =>
  window.templates as TemplatesBridge | undefined

const openTemplatesDir = async (): Promise<void> => {
  await getTemplatesBridge()?.openDir?.()
}

const handleCreate = (): void => {
  if (!selectedTemplate.value) return
  const title = documentTitle.value.trim() || selectedTemplate.value.name
  emit('create', {
    title,
    markdown: expandTemplateVariables(selectedTemplate.value.content, { title })
  })
}

onMounted(async () => {
  searchInputRef.value?.focus()
  try {
    const list = (await getTemplatesBridge()?.list?.()) ?? []
    templates.value = list
    if (list[0]) {
      selectedFileName.value = list[0].fileName
    }
  } catch {
    templates.value = []
  }
})
</script>

<style scoped>
.template-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 1000);
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 42%);
}

.template-modal-card {
  width: min(640px, 90vw);
  height: min(480px, 80vh);
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg, 10px);
  background: var(--surface-elevated);
  color: var(--text-primary, var(--editorColor));
  border: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
}

.template-modal-header {
  display: flex;
  gap: 8px;
  padding: 12px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.template-search-input,
.template-title-input {
  flex: 1 1 50%;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 4px);
  background: var(--surface-editor, var(--editorBgColor));
  color: var(--text-primary);
  font-size: 12px;
}

.template-search-input:focus-visible,
.template-title-input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.template-modal-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}

.template-list {
  flex: 0 0 220px;
  list-style: none;
  margin: 0;
  padding: 8px;
  overflow-y: auto;
  border-right: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.template-list-item {
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  font-size: 12px;
  cursor: pointer;
}

.template-list-item.is-active,
.template-list-item:hover {
  background: var(--color-accent-selected, var(--surface-hover));
  color: var(--color-accent-text, var(--text-primary));
}

.template-preview-pane {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 12px;
  overflow-y: auto;
}

.template-var-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.template-var-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-accent-selected, var(--surface-hover));
  color: var(--color-accent-text, var(--text-primary));
  font-family: var(--mu-code-font-family, monospace);
  font-size: 11px;
}

.template-preview-code {
  margin: 0;
  white-space: pre-wrap;
  font-family: var(--mu-code-font-family, monospace);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.template-empty-state {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--text-secondary);
  font-size: 13px;
}

.template-modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: var(--surface-chrome);
  border-top: 1px solid var(--border-subtle);
}

.template-footer-actions {
  display: flex;
  gap: 8px;
}

.template-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.template-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: #ffffff;
}

.template-btn.is-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.template-list-item:focus-visible,
.template-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.template-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 600px) {
  .template-modal-body {
    flex-direction: column;
  }

  .template-list {
    flex: 0 0 160px;
    border-right: 0;
    border-bottom: 1px solid var(--border-subtle);
  }
}
</style>
