<template>
  <div
    class="vm-table-wrap"
    data-testid="view-morph-table"
  >
    <div
      v-if="selectedRelativePaths.length > 0"
      class="vm-batch-bar"
      data-testid="vm-batch-bar"
    >
      <span class="vm-batch-count">
        {{ t('viewMorph.batchSelectedCount', { count: selectedRelativePaths.length }) }}
      </span>
      <div class="vm-batch-actions">
        <button
          type="button"
          class="vm-btn"
          data-testid="batch-edit-field-btn"
          :disabled="isCurrentFileReadOnly"
          :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : undefined"
          @click="openBatchPopover('field')"
        >
          {{ t('viewMorph.batchEditField') }}
        </button>
        <button
          type="button"
          class="vm-btn"
          data-testid="batch-edit-tag-btn"
          :disabled="isCurrentFileReadOnly"
          :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : undefined"
          @click="openBatchPopover('tag')"
        >
          {{ t('viewMorph.batchEditTag') }}
        </button>
        <button
          type="button"
          class="vm-btn vm-btn-primary"
          data-testid="batch-generate-moc-btn"
          :disabled="isCurrentFileReadOnly"
          :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : undefined"
          @click="handleGenerateMoc"
        >
          {{ t('viewMorph.generateMoc') }}
        </button>
        <button
          type="button"
          class="vm-btn"
          data-testid="batch-refactor-open-btn"
          :disabled="isCurrentFileReadOnly"
          :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : undefined"
          @click="viewMorphStore.batchRefactorOpen = true"
        >
          {{ t('viewMorph.refactorAndMigrate') }}
        </button>
      </div>
    </div>

    <div
      v-if="batchPopoverMode"
      class="vm-inline-batch-editor"
      data-testid="vm-inline-batch-editor"
    >
      <template v-if="batchPopoverMode === 'field'">
        <input
          v-model="batchFieldKey"
          type="text"
          class="vm-input"
          :placeholder="t('viewMorph.fieldKeyPlaceholder')"
          :aria-label="t('viewMorph.fieldKeyPlaceholder')"
        >
        <input
          v-model="batchFieldValue"
          type="text"
          class="vm-input"
          :placeholder="t('viewMorph.fieldValuePlaceholder')"
          :aria-label="t('viewMorph.fieldValuePlaceholder')"
        >
        <button
          type="button"
          class="vm-btn vm-btn-primary"
          :disabled="!batchFieldKey.trim() || submitting"
          @click="applyBatchField"
        >
          {{ t('viewMorph.apply') }}
        </button>
      </template>
      <template v-else>
        <select
          v-model="batchTagOp"
          class="vm-select"
          :aria-label="t('viewMorph.tagOperationLabel')"
        >
          <option value="add-tag">
            {{ t('viewMorph.addTag') }}
          </option>
          <option value="remove-tag">
            {{ t('viewMorph.removeTag') }}
          </option>
        </select>
        <input
          v-model="batchTagName"
          type="text"
          class="vm-input"
          :placeholder="t('viewMorph.tagPlaceholder')"
          :aria-label="t('viewMorph.tagPlaceholder')"
        >
        <button
          type="button"
          class="vm-btn vm-btn-primary"
          :disabled="!batchTagName.trim() || submitting"
          @click="applyBatchTag"
        >
          {{ t('viewMorph.apply') }}
        </button>
      </template>
      <button
        type="button"
        class="vm-btn"
        @click="batchPopoverMode = null"
      >
        {{ t('common.cancel') }}
      </button>
    </div>

    <div
      v-if="tableRows.length === 0"
      class="vm-empty-state"
    >
      {{ t('viewMorph.noMatchingDocs') }}
    </div>

    <table
      v-else
      class="vm-data-table"
    >
      <thead>
        <tr>
          <th class="vm-col-chk">
            <input
              type="checkbox"
              data-testid="vm-table-select-all"
              :checked="allSelected"
              :aria-label="t('viewMorph.selectAllRows')"
              @change="viewMorphStore.toggleSelectAllRows()"
            >
          </th>
          <th>
            <button
              type="button"
              class="vm-sort-btn"
              @click="viewMorphStore.toggleSort('title')"
            >
              {{ t('viewMorph.columns.title') }} {{ sortMark('title') }}
            </button>
          </th>
          <th>
            <button
              type="button"
              class="vm-sort-btn"
              @click="viewMorphStore.toggleSort('status')"
            >
              {{ t('viewMorph.columns.status') }} {{ sortMark('status') }}
            </button>
          </th>
          <th>{{ t('viewMorph.columns.tags') }}</th>
          <th>
            <button
              type="button"
              class="vm-sort-btn"
              @click="viewMorphStore.toggleSort('todoOpen')"
            >
              {{ t('viewMorph.columns.todos') }} {{ sortMark('todoOpen') }}
            </button>
          </th>
          <th>
            <button
              type="button"
              class="vm-sort-btn"
              @click="viewMorphStore.toggleSort('mtimeMs')"
            >
              {{ t('viewMorph.columns.updated') }} {{ sortMark('mtimeMs') }}
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in tableRows"
          :key="row.relativePath"
          :class="{ selected: selectedSet.has(row.relativePath) }"
        >
          <td class="vm-col-chk">
            <input
              type="checkbox"
              :checked="selectedSet.has(row.relativePath)"
              :aria-label="row.title"
              @change="viewMorphStore.toggleSelectRow(row.relativePath)"
            >
          </td>
          <td>
            <button
              type="button"
              class="vm-doc-link"
              :title="row.relativePath"
              @click="openAndEdit(row.relativePath)"
            >
              {{ row.title }}
            </button>
            <div class="vm-doc-subpath">
              {{ row.relativePath }}
            </div>
          </td>
          <td>
            <select
              class="vm-status-select"
              :value="row.frontmatter.status ?? ''"
              :disabled="isCurrentFileReadOnly"
              :title="isCurrentFileReadOnly ? t('viewMorph.readOnlyTooltip') : t('viewMorph.columns.status')"
              :aria-label="`${row.title} ${t('viewMorph.columns.status')}`"
              @change="handleInlineStatusChange(row.relativePath, $event)"
            >
              <option value="">
                —
              </option>
              <option value="draft">
                draft
              </option>
              <option value="review">
                review
              </option>
              <option value="in-progress">
                in-progress
              </option>
              <option value="done">
                done
              </option>
              <option
                v-if="row.frontmatter.status && !['draft', 'review', 'in-progress', 'done'].includes(row.frontmatter.status)"
                :value="row.frontmatter.status"
              >
                {{ row.frontmatter.status }}
              </option>
            </select>
          </td>
          <td>
            <div class="vm-tags-cell">
              <span
                v-for="tag in row.tags.slice(0, 4)"
                :key="tag"
                class="vm-tag-pill"
              >
                #{{ tag }}
              </span>
              <span
                v-if="row.tags.length === 0"
                class="vm-muted"
              >—</span>
            </div>
          </td>
          <td class="vm-tabular">
            <span v-if="row.todoTotal > 0">{{ row.todoOpen }}/{{ row.todoTotal }}</span>
            <span
              v-else
              class="vm-muted"
            >—</span>
          </td>
          <td class="vm-tabular vm-muted">
            {{ formatShortDate(row.mtimeMs) }}
          </td>
        </tr>
      </tbody>
    </table>

    <div
      v-if="skippedEncryptedCount > 0"
      class="vm-encrypted-footer"
      data-testid="vm-encrypted-skipped-notice"
    >
      {{ t('viewMorph.encryptedSkippedHint', { count: skippedEncryptedCount }) }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const {
  tableRows,
  selectedRelativePaths,
  sortField,
  sortOrder,
  skippedEncryptedCount,
  isCurrentFileReadOnly
} = storeToRefs(viewMorphStore)

const batchPopoverMode = ref<'field' | 'tag' | null>(null)
const batchFieldKey = ref('status')
const batchFieldValue = ref('published')
const batchTagOp = ref<'add-tag' | 'remove-tag'>('add-tag')
const batchTagName = ref('')
const submitting = ref(false)

const selectedSet = computed(() => new Set(selectedRelativePaths.value))
const allSelected = computed(
  () => tableRows.value.length > 0 && tableRows.value.every((r) => selectedSet.value.has(r.relativePath))
)

const sortMark = (field: string): string => {
  if (sortField.value !== field) return ''
  return sortOrder.value === 'asc' ? '↑' : '↓'
}

const formatShortDate = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return new Date(ms).toISOString().slice(0, 10)
}

const openBatchPopover = (mode: 'field' | 'tag'): void => {
  batchPopoverMode.value = batchPopoverMode.value === mode ? null : mode
}

const openAndEdit = (relativePath: string): void => {
  viewMorphStore.openDocumentByRelativePath(relativePath)
  viewMorphStore.returnToEditor()
}

const handleInlineStatusChange = async (relativePath: string, event: Event): Promise<void> => {
  const value = (event.target as HTMLSelectElement).value
  const res = await viewMorphStore.updateDocumentFrontmatter(relativePath, 'status', value)
  if (!res.ok) {
    notice.notify({
      title: t('viewMorph.modes.table'),
      type: 'warning',
      message: res.reason === 'read-only' ? t('viewMorph.readOnlyTooltip') : (res.reason ?? 'Failed')
    })
  }
}

const applyBatchField = async (): Promise<void> => {
  submitting.value = true
  try {
    const res = await viewMorphStore.batchUpdateSelectedFrontmatter({
      mode: 'set-field',
      key: batchFieldKey.value.trim(),
      value: batchFieldValue.value
    })
    batchPopoverMode.value = null
    notice.notify({
      title: t('viewMorph.batchEditField'),
      type: res.ok ? 'primary' : 'warning',
      message: t('viewMorph.batchUpdateSummary', {
        modified: res.modifiedFiles.length,
        skipped: res.skippedEncryption.length + res.skippedReadOnly.length
      })
    })
  } finally {
    submitting.value = false
  }
}

const applyBatchTag = async (): Promise<void> => {
  submitting.value = true
  try {
    const res = await viewMorphStore.batchUpdateSelectedFrontmatter({
      mode: batchTagOp.value,
      tag: batchTagName.value.trim()
    })
    batchPopoverMode.value = null
    notice.notify({
      title: t('viewMorph.batchEditTag'),
      type: res.ok ? 'primary' : 'warning',
      message: t('viewMorph.batchUpdateSummary', {
        modified: res.modifiedFiles.length,
        skipped: res.skippedEncryption.length + res.skippedReadOnly.length
      })
    })
  } finally {
    submitting.value = false
  }
}

const handleGenerateMoc = async (): Promise<void> => {
  const res = await viewMorphStore.generateMocFromFiltered()
  if (res.ok && res.relativePath) {
    notice.notify({
      title: t('viewMorph.generateMoc'),
      type: 'primary',
      message: t('viewMorph.mocGeneratedMessage', { path: res.relativePath, count: res.linkCount })
    })
  } else {
    notice.notify({
      title: t('viewMorph.generateMoc'),
      type: 'warning',
      message: res.message || t('viewMorph.readOnlyTooltip')
    })
  }
}
</script>

<style scoped>
.vm-table-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vm-batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-accent-soft);
  background: var(--color-accent-soft);
}

.vm-batch-count {
  font-size: 12px;
  font-weight: var(--font-weight-medium);
  color: var(--color-accent-text);
}

.vm-batch-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.vm-inline-batch-editor {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-chrome);
}

.vm-input,
.vm-select {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  font-family: inherit;
}

.vm-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}

.vm-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.vm-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.vm-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.vm-btn-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.vm-empty-state {
  padding: 36px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-tertiary);
  border: 1px dashed var(--border-subtle);
  border-radius: var(--radius-md);
}

.vm-data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  color: var(--text-primary);
}

.vm-data-table th,
.vm-data-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
  vertical-align: middle;
}

.vm-data-table th {
  color: var(--text-tertiary);
  font-weight: var(--font-weight-medium);
  background: var(--surface-chrome);
}

.vm-data-table tr:hover td {
  background: var(--surface-hover);
}

.vm-data-table tr.selected td {
  background: var(--surface-selected);
}

.vm-col-chk {
  width: 32px;
}

.vm-sort-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.vm-doc-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  font-weight: var(--font-weight-medium);
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}

.vm-doc-link:hover {
  color: var(--color-accent-text);
  text-decoration: underline;
}

.vm-doc-subpath {
  font-size: 11px;
  color: var(--text-tertiary);
}

.vm-status-select {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
}

.vm-tags-cell {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.vm-tag-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--tag-pill-bg);
  color: var(--tag-pill-text);
  font-size: 11px;
}

.vm-tabular {
  font-variant-numeric: tabular-nums;
}

.vm-muted {
  color: var(--text-tertiary);
}

.vm-encrypted-footer {
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
}

.vm-btn:focus-visible,
.vm-sort-btn:focus-visible,
.vm-doc-link:focus-visible,
.vm-status-select:focus-visible,
.vm-input:focus-visible,
.vm-select:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
