<template>
  <div
    class="vm-kanban-wrap"
    data-testid="view-morph-kanban"
  >
    <div class="vm-kanban-toolbar">
      <label class="vm-kanban-group-label">
        <span>{{ t('viewMorph.groupBy') }}</span>
        <select
          v-model="kanbanGroupField"
          class="vm-kanban-select"
          data-testid="kanban-group-select"
        >
          <option value="status">status</option>
          <option value="priority">priority</option>
          <option value="owner">owner</option>
        </select>
      </label>
      <span
        v-if="isCurrentFileReadOnly"
        class="vm-readonly-pill"
      >
        {{ t('viewMorph.readOnlyTooltip') }}
      </span>
    </div>

    <div class="vm-kanban-grid">
      <section
        v-for="col in kanbanColumns"
        :key="col.key"
        class="vm-kanban-col"
        :class="{ 'is-drop-target': dragOverColumn === col.key }"
        :data-testid="`kanban-col-${col.key}`"
        @dragover.prevent="handleDragOver(col.key)"
        @dragleave="dragOverColumn === col.key && (dragOverColumn = null)"
        @drop.prevent="handleDrop(col.key)"
      >
        <header class="vm-kanban-col-head">
          <span class="vm-kanban-col-title">{{ col.key }}</span>
          <span class="vm-kanban-col-count">{{ col.items.length }}</span>
        </header>

        <div class="vm-kanban-cards">
          <article
            v-for="item in col.items"
            :key="item.relativePath"
            class="vm-kanban-card"
            :draggable="!isCurrentFileReadOnly"
            :data-testid="`kanban-card-${item.relativePath}`"
            @dragstart="handleDragStart(item.relativePath)"
            @dragend="draggingPath = null; dragOverColumn = null"
          >
            <button
              type="button"
              class="vm-kanban-card-title"
              :title="item.relativePath"
              @click="openCard(item.relativePath)"
            >
              {{ item.title }}
            </button>
            <div class="vm-kanban-card-path">
              {{ item.relativePath }}
            </div>
            <div class="vm-kanban-card-meta">
              <span
                v-if="item.todoTotal > 0"
                class="vm-kanban-todo-chip"
              >
                ☑ {{ item.todoTotal - item.todoOpen }}/{{ item.todoTotal }}
              </span>
              <span
                v-for="tag in item.tags.slice(0, 2)"
                :key="tag"
                class="vm-kanban-tag-chip"
              >
                #{{ tag }}
              </span>
            </div>
            <div class="vm-kanban-card-move">
              <select
                class="vm-kanban-move-select"
                :value="col.key"
                :disabled="isCurrentFileReadOnly"
                :aria-label="`${item.title} ${kanbanGroupField}`"
                @change="handleSelectMove(item.relativePath, $event)"
              >
                <option
                  v-for="opt in kanbanColumns"
                  :key="opt.key"
                  :value="opt.key"
                >
                  {{ opt.key }}
                </option>
              </select>
            </div>
          </article>

          <div
            v-if="col.items.length === 0"
            class="vm-kanban-col-empty"
          >
            {{ t('viewMorph.emptyColumn') }}
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { kanbanColumns, kanbanGroupField, isCurrentFileReadOnly } = storeToRefs(viewMorphStore)

const draggingPath = ref<string | null>(null)
const dragOverColumn = ref<string | null>(null)

const handleDragStart = (relativePath: string): void => {
  if (isCurrentFileReadOnly.value) return
  draggingPath.value = relativePath
}

const handleDragOver = (colKey: string): void => {
  if (isCurrentFileReadOnly.value || !draggingPath.value) return
  dragOverColumn.value = colKey
}

const moveCardToColumn = async (relativePath: string, targetColKey: string): Promise<void> => {
  const nextVal = targetColKey === 'uncategorized' ? '' : targetColKey
  const res = await viewMorphStore.updateDocumentFrontmatter(
    relativePath,
    kanbanGroupField.value,
    nextVal
  )
  if (!res.ok) {
    notice.notify({
      title: t('viewMorph.modes.kanban'),
      type: 'warning',
      message: res.reason === 'read-only' ? t('viewMorph.readOnlyTooltip') : (res.reason ?? 'Failed')
    })
  }
}

const handleDrop = async (colKey: string): Promise<void> => {
  const path = draggingPath.value
  draggingPath.value = null
  dragOverColumn.value = null
  if (!path || isCurrentFileReadOnly.value) return
  await moveCardToColumn(path, colKey)
}

const handleSelectMove = async (relativePath: string, event: Event): Promise<void> => {
  const targetKey = (event.target as HTMLSelectElement).value
  await moveCardToColumn(relativePath, targetKey)
}

const openCard = (relativePath: string): void => {
  viewMorphStore.openDocumentByRelativePath(relativePath)
  viewMorphStore.returnToEditor()
}
</script>

<style scoped>
.vm-kanban-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
}

.vm-kanban-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.vm-kanban-group-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}

.vm-kanban-select,
.vm-kanban-move-select {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
}

.vm-readonly-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
}

.vm-kanban-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
  align-items: start;
}

.vm-kanban-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  min-height: 160px;
  transition: border-color var(--motion-fast), background-color var(--motion-fast);
}

.vm-kanban-col.is-drop-target {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.vm-kanban-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-subtle);
}

.vm-kanban-col-title {
  font-size: 12px;
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.vm-kanban-col-count {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.vm-kanban-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vm-kanban-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  cursor: grab;
}

.vm-kanban-card-title {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  font-weight: var(--font-weight-medium);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.vm-kanban-card-title:hover {
  color: var(--color-accent-text);
  text-decoration: underline;
}

.vm-kanban-card-path {
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vm-kanban-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.vm-kanban-todo-chip {
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.vm-kanban-tag-chip {
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--tag-pill-bg);
  color: var(--tag-pill-text);
  font-size: 10px;
}

.vm-kanban-card-move {
  display: flex;
  justify-content: flex-end;
}

.vm-kanban-col-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: 11px;
  color: var(--text-tertiary);
}

.vm-kanban-card-title:focus-visible,
.vm-kanban-select:focus-visible,
.vm-kanban-move-select:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
