<template>
  <div
    class="tags-tasks-panel"
    data-testid="sidebar-tags-tasks-panel"
  >
    <div class="sb-top">
      <div class="sb-top-row">
        <div
          class="sb-seg"
          role="tablist"
          :aria-label="t('sideBar.icons.tagsTasks')"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="activeSubTab === 'tags'"
            :class="{ active: activeSubTab === 'tags' }"
            data-testid="tags-tasks-tab-tags"
            @click="store.setActiveSubTab('tags')"
          >
            {{ t('sideBar.aggregate.tags') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeSubTab === 'tasks'"
            :class="{ active: activeSubTab === 'tasks' }"
            data-testid="tags-tasks-tab-tasks"
            @click="store.setActiveSubTab('tasks')"
          >
            {{ t('sideBar.aggregate.tasks') }}
          </button>
        </div>
        <button
          type="button"
          class="sb-refresh-btn"
          :title="t('sideBar.aggregate.refresh')"
          :aria-label="t('sideBar.aggregate.refresh')"
          :disabled="loading || !workspaceRoot"
          @click="refreshScan"
        >
          <svg
            viewBox="0 0 16 16"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6" />
            <path d="M13.5 2.5v2.8h-2.8" />
          </svg>
        </button>
      </div>

      <input
        v-model="filterQuery"
        type="text"
        class="sb-filter-input"
        :placeholder="t('sideBar.aggregate.filterPlaceholder')"
        :aria-label="t('sideBar.aggregate.filterPlaceholder')"
        data-testid="tags-tasks-filter-input"
      >

      <div
        v-if="activeSubTab === 'tasks'"
        class="task-filter-row"
      >
        <button
          type="button"
          class="pill-btn"
          :class="{ active: taskStatusFilter === 'open' }"
          data-testid="tags-tasks-filter-open"
          @click="store.setTaskStatusFilter('open')"
        >
          {{ t('sideBar.aggregate.openOnly') }}
        </button>
        <button
          type="button"
          class="pill-btn"
          :class="{ active: taskStatusFilter === 'all' }"
          data-testid="tags-tasks-filter-all"
          @click="store.setTaskStatusFilter('all')"
        >
          {{ t('sideBar.aggregate.allTasks') }}
        </button>
      </div>
    </div>

    <div
      v-if="truncated"
      class="cap-banner"
      role="status"
      data-testid="tags-tasks-cap-banner"
    >
      {{ t('sideBar.aggregate.scanCapNotice', { count: maxFiles }) }}
    </div>

    <div
      v-if="lastWritebackToast"
      class="writeback-toast"
      role="status"
      data-testid="tags-tasks-writeback-toast"
    >
      {{ t('sideBar.aggregate.writebackToast', { target: lastWritebackToast }) }}
    </div>

    <div
      v-if="error"
      class="error-banner"
      role="alert"
    >
      {{ error }}
    </div>

    <div
      v-if="!projectTree"
      class="empty-state"
    >
      <p>{{ t('sideBar.aggregate.noFolder') }}</p>
    </div>

    <div
      v-else
      class="sb-scroll"
    >
      <template v-if="activeSubTab === 'tags'">
        <div
          v-if="flattenedTagRows.length === 0"
          class="empty-state"
          data-testid="tags-tasks-empty"
        >
          <p>{{ t('sideBar.aggregate.emptyTags') }}</p>
        </div>
        <template v-else>
          <div
            v-for="row in flattenedTagRows"
            :key="row.node.fullTag"
            class="tag-node-group"
          >
            <button
              type="button"
              class="tag-row"
              :style="{ paddingLeft: `${row.node.depth * 14 + 8}px` }"
              :aria-expanded="row.hasChildren ? row.isExpanded : store.isOccurrencesExpanded(row.node.fullTag)"
              @click="handleTagNodeClick(row.node.fullTag, row.hasChildren, row.node.occurrences.length)"
            >
              <span class="tag-pill">#{{ row.node.segment }}</span>
              <span class="count-chip tabular-nums">{{ row.node.totalCount }}</span>
            </button>

            <div
              v-if="row.node.occurrences.length > 0 && (!row.hasChildren ? row.isExpanded : store.isOccurrencesExpanded(row.node.fullTag))"
              class="tag-occurrences"
            >
              <button
                v-for="(occ, idx) in row.node.occurrences"
                :key="`${occ.filePath}:${occ.line}:${idx}`"
                type="button"
                class="tag-occ-row"
                :style="{ paddingLeft: `${(row.node.depth + 1) * 14 + 10}px` }"
                :title="occ.relativePath"
                @click="store.openLocation(occ.filePath, occ.line)"
              >
                <span class="tag-occ-file">{{ occ.fileName }}</span>
                <span class="task-line tabular-nums">L{{ occ.line }}</span>
              </button>
            </div>
          </div>
        </template>
      </template>

      <template v-else>
        <div
          v-if="groupedTasks.length === 0"
          class="empty-state"
          data-testid="tags-tasks-empty"
        >
          <p>{{ t('sideBar.aggregate.emptyTasks') }}</p>
        </div>
        <div
          v-for="group in groupedTasks"
          v-else
          :key="group.filePath"
          class="task-group"
        >
          <div
            class="task-group-head"
            :title="group.relativePath"
          >
            <span class="task-group-name">{{ group.fileName }}</span>
            <span class="count-chip tabular-nums">{{ group.openCount }}/{{ group.totalCount }}</span>
          </div>
          <div
            v-for="task in group.items"
            :key="task.id"
            class="task-row"
            :class="{ done: task.checked }"
            data-testid="tags-tasks-task-row"
            role="button"
            tabindex="0"
            @click="store.openLocation(task.filePath, task.line)"
            @keydown.enter.prevent="store.openLocation(task.filePath, task.line)"
          >
            <input
              type="checkbox"
              class="task-checkbox"
              :checked="task.checked"
              :aria-label="task.text || task.fileName"
              @click.stop
              @change="store.toggleTask(task)"
            >
            <span class="task-text">{{ task.text }}</span>
            <span class="task-line tabular-nums">L{{ task.line }}</span>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { useProjectStore } from '@/store/project'
import { useLayoutStore } from '@/store/layout'
import { useTagsTasksStore } from '@/store/tagsTasks'

const { t } = useI18n()
const projectStore = useProjectStore()
const layoutStore = useLayoutStore()
const store = useTagsTasksStore()

const { projectTree } = storeToRefs(projectStore)
const { rightColumn, showSideBar } = storeToRefs(layoutStore)
const {
  workspaceRoot,
  activeSubTab,
  filterQuery,
  taskStatusFilter,
  loading,
  error,
  truncated,
  maxFiles,
  lastWritebackToast,
  flattenedTagRows,
  groupedTasks
} = storeToRefs(store)

let refreshTimer: ReturnType<typeof setTimeout> | null = null

const refreshScan = (): void => {
  store.scanWorkspace(projectTree.value?.pathname ?? null).catch(() => undefined)
}

const scheduleRefresh = (): void => {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer)
  }
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    if (showSideBar.value && rightColumn.value === 'tags-tasks') {
      refreshScan()
    }
  }, 250)
}

const handleTagNodeClick = (fullTag: string, hasChildren: boolean, directCount: number): void => {
  if (hasChildren) {
    const target = flattenedTagRows.value.find((row) => row.node.fullTag === fullTag)?.node
    if (target) store.toggleTagExpanded(target)
    if (directCount > 0) {
      store.toggleOccurrencesExpanded(fullTag)
    }
    return
  }
  store.toggleOccurrencesExpanded(fullTag)
}

const handleTreeChanged = (): void => {
  scheduleRefresh()
}

watch(
  () => projectTree.value?.pathname ?? null,
  (pathname) => {
    if (showSideBar.value && rightColumn.value === 'tags-tasks') {
      store.scanWorkspace(pathname).catch(() => undefined)
    } else if (!pathname) {
      store.scanWorkspace(null).catch(() => undefined)
    }
  },
  { immediate: true }
)

onMounted(() => {
  refreshScan()
  bus.on('project-tree-changed', handleTreeChanged)
})

onBeforeUnmount(() => {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer)
    refreshTimer = null
  }
  bus.off('project-tree-changed', handleTreeChanged)
})
</script>

<style scoped>
.tags-tasks-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--text-secondary);
}

.sb-top {
  padding: 10px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sb-top-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sb-seg {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  background: var(--surface-hover);
  padding: 2px;
  border-radius: var(--radius-sm);
}

.sb-seg button {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 3px;
  cursor: pointer;
}

.sb-seg button.active {
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
}

.sb-refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  cursor: pointer;
}

.sb-refresh-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.sb-refresh-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.sb-filter-input {
  box-sizing: border-box;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
}

.sb-filter-input:focus {
  border-color: var(--border-focus);
  outline: none;
}

.task-filter-row {
  display: flex;
  gap: 4px;
}

.pill-btn {
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  cursor: pointer;
}

.pill-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pill-btn.active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
}

.cap-banner {
  padding: 7px 10px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
  line-height: 1.4;
  border-bottom: 1px solid var(--border-subtle);
}

.writeback-toast {
  padding: 6px 10px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-size: 11px;
  border-bottom: 1px solid var(--border-subtle);
}

.error-banner {
  padding: 6px 10px;
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
  border-bottom: 1px solid var(--border-subtle);
}

.sb-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
}

.tag-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 28px;
  padding-right: 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
}

.tag-row:hover {
  background: var(--surface-hover);
}

.tag-pill {
  font-size: 12px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--tag-pill-bg);
  color: var(--tag-pill-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.count-chip {
  font-size: 11px;
  color: var(--text-tertiary);
  margin-left: 8px;
  flex-shrink: 0;
}

.tag-occ-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 24px;
  padding-right: 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
  text-align: left;
}

.tag-occ-row:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.tag-occ-file {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-group-head {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-tertiary);
  padding: 6px 8px 3px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.task-group-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  color: var(--text-secondary);
}

.task-row:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.task-checkbox {
  margin-top: 2px;
  flex: 0 0 auto;
  cursor: pointer;
}

.task-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.task-row.done .task-text {
  text-decoration: line-through;
  color: var(--text-tertiary);
}

.task-line {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10.5px;
  color: var(--text-tertiary);
  margin-left: auto;
  flex-shrink: 0;
}

.empty-state {
  padding: 28px 14px;
  text-align: center;
  font-size: 12px;
  color: var(--text-tertiary);
}
</style>
