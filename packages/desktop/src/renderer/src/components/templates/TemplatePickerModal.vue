<template>
  <InkModal
    :open="true"
    size="lg"
    :flush-body="true"
    :title="t('templates.dialogTitle')"
    :close-aria-label="t('common.cancel')"
    data-testid="template-picker-modal"
    @update:open="handleOpenUpdate"
    @close="$emit('close')"
  >
    <div class="template-modal-shell">
      <div class="template-modal-controls">
        <input
          ref="searchInputRef"
          v-model="query"
          type="text"
          class="template-search-input"
          autofocus
          :placeholder="t('templates.searchPlaceholder')"
          :aria-label="t('templates.searchPlaceholder')"
        >
        <input
          v-model="documentTitle"
          type="text"
          class="template-title-input"
          :placeholder="t('templates.titlePlaceholder')"
          :aria-label="t('templates.titlePlaceholder')"
        >
      </div>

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
    </div>

    <template #footer>
      <div class="template-footer-row">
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
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  expandTemplateVariables,
  extractTemplateVariables
} from '@shared/templates/templateVariables'
import type { LocalTemplateEntry } from '@shared/types/templates'
import InkModal from '@/components/common/InkModal.vue'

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

const handleOpenUpdate = (open: boolean): void => {
  if (!open) emit('close')
}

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
.template-modal-shell {
  width: 100%;
  height: min(440px, 68vh);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.template-modal-controls {
  display: flex;
  gap: 8px;
  padding: 12px 20px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.template-search-input,
.template-title-input {
  flex: 1 1 50%;
  height: var(--control-height-md);
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
}

.template-search-input:focus-visible,
.template-title-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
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
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  font-size: 12px;
  cursor: pointer;
}

.template-list-item:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.template-list-item.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
  font-weight: 500;
}

.template-preview-pane {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 16px 20px;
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
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-family: var(--font-mono);
  font-size: 11px;
}

.template-preview-code {
  margin: 0;
  white-space: pre-wrap;
  font-family: var(--font-mono);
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
  padding: 20px;
  color: var(--text-secondary);
  font-size: 13px;
}

.template-footer-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.template-footer-actions {
  display: flex;
  gap: 8px;
}

.template-btn {
  height: var(--control-height-sm);
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.template-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.template-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.template-btn.is-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
  border-color: var(--color-accent-solid-hover);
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
