<template>
  <div
    ref="viewport"
    class="tree-virtual-viewport"
    @scroll="handleScroll"
  >
    <div
      class="tree-virtual-spacer"
      :style="{ height: `${windowState.totalHeight}px` }"
    >
      <div
        class="tree-virtual-window"
        :style="{ transform: `translateY(${windowState.offsetTop}px)` }"
      >
        <template
          v-for="row in visibleRows"
          :key="row.key"
        >
          <div
            v-if="row.kind === 'folder'"
            class="side-bar-folder virtual-tree-row"
            :class="{ 'is-hidden-item': isHiddenTreeItem(row.node.pathname, projectTree.pathname) }"
            :data-path="row.node.pathname"
          >
            <div
              class="folder-name"
              :style="{ paddingLeft: `${row.depth * 6 + 10}px` }"
              role="button"
              tabindex="0"
              :title="row.node.pathname"
              :aria-label="row.node.name"
              :aria-expanded="!isFolderCollapsed(row.node)"
              @click="toggleFolder(row.node)"
              @keydown="handleFolderKeydown($event, row.node)"
              @contextmenu.prevent="handleContextMenu($event, row.node)"
            >
              <el-icon
                class="icon-arrow"
                :class="{ fold: isFolderCollapsed(row.node) }"
                :size="12"
              >
                <ArrowRight />
              </el-icon>
              <input
                v-if="renameCache === row.node.pathname"
                ref="renameInput"
                v-model="renameName"
                type="text"
                class="rename"
                @click.stop
                @keypress.enter="rename"
              >
              <span
                v-else
                class="text-overflow"
              >{{ row.node.name }}</span>
            </div>
          </div>
          <div
            v-else-if="row.kind === 'file'"
            class="side-bar-file virtual-tree-row"
            :class="{ 'is-hidden-item': isHiddenTreeItem(row.node.pathname, projectTree.pathname) }"
            :data-path="row.node.pathname"
            role="button"
            tabindex="0"
            :title="row.node.pathname"
            :aria-label="row.node.name"
            :aria-current="currentFile?.pathname === row.node.pathname ? 'page' : undefined"
            :aria-disabled="row.node.isMarkdown ? undefined : 'true'"
            :style="{
              paddingLeft: `${row.depth * 6 + 10}px`,
              opacity: row.node.isMarkdown ? 1 : 0.75
            }"
            @click="handleFileClick(row.node)"
            @keydown="handleFileKeydown($event, row.node)"
            @contextmenu.prevent="handleContextMenu($event, row.node)"
          >
            <file-icon :name="row.node.name" />
            <input
              v-if="renameCache === row.node.pathname"
              ref="renameInput"
              v-model="renameName"
              type="text"
              class="rename"
              @click.stop
              @keypress.enter="rename"
            >
            <span
              v-else
              class="tree-file-name"
            >{{ row.node.name }}</span>
            <button
              v-if="renameCache !== row.node.pathname"
              type="button"
              class="star-btn"
              :class="{ starred: sidebarStateStore.isFavorite(row.node.pathname) }"
              data-testid="sidebar-tree-star-btn"
              :aria-label="sidebarStateStore.isFavorite(row.node.pathname) ? t('sideBar.favorites.remove') : t('sideBar.favorites.add')"
              :title="sidebarStateStore.isFavorite(row.node.pathname) ? t('sideBar.favorites.remove') : t('sideBar.favorites.add')"
              :aria-pressed="sidebarStateStore.isFavorite(row.node.pathname)"
              @click.stop="toggleStar(row.node.pathname)"
              @keydown.stop
            >
              <svg
                viewBox="0 0 24 24"
                width="12"
                height="12"
                :fill="sidebarStateStore.isFavorite(row.node.pathname) ? 'currentColor' : 'none'"
                stroke="currentColor"
                :stroke-width="sidebarStateStore.isFavorite(row.node.pathname) ? '1.5' : '1.8'"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
            </button>
            <span
              v-if="gitStore.getFileBadge(row.node.pathname)"
              class="git-tree-badge"
              :class="gitStore.getFileBadge(row.node.pathname) === 'M' ? 'is-modified' : 'is-untracked'"
              :data-testid="`tree-git-badge-${gitStore.getFileBadge(row.node.pathname)}`"
              :aria-label="gitStore.getFileBadge(row.node.pathname) === 'M' ? t('git.badge.modified') : t('git.badge.untracked')"
              :title="gitStore.getFileBadge(row.node.pathname) === 'M' ? t('git.badge.modified') : t('git.badge.untracked')"
            >{{ gitStore.getFileBadge(row.node.pathname) }}</span>
          </div>
          <div
            v-else
            class="new-input-row"
            :style="{ paddingLeft: `${row.depth * 6 + 10}px` }"
          >
            <input
              ref="createInput"
              v-model="createName"
              type="text"
              class="new-input"
              placeholder="Enter .md file name"
              @keypress.enter="create"
            >
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { useSidebarStateStore } from '@/store/sidebarState'
import { useGitStore } from '@/store/git'
import { calculateVirtualWindow } from '@/util/virtualization'
import {
  createTreeRowModel,
  type VirtualTreeRow
} from '@/util/treeVirtualization'
import { ArrowRight } from '@element-plus/icons-vue'
import FileIcon from './icon.vue'
import bus from '../../bus'
import { isHiddenTreeItem } from './hiddenFiles'
import { showContextMenu } from '../../contextMenu/sideBar'
import type { TreeFileNode, TreeFolderNode, TreeNode } from './types'

const props = defineProps<{
  projectTree: TreeNode
  collapsedPaths?: ReadonlySet<string>
  expandedPaths?: ReadonlySet<string>
}>()

const emit = defineEmits<{
  (event: 'folder-toggle', pathname: string, collapsed: boolean): void
}>()

const ROW_HEIGHT = 30
const DEFAULT_VIEWPORT_HEIGHT = 600

interface CreateRow {
  kind: 'create'
  key: string
  depth: number
  pathname: string
}

type DisplayRow = VirtualTreeRow | CreateRow

const { t } = useI18n()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const sidebarStateStore = useSidebarStateStore()
const gitStore = useGitStore()
const { renameCache, createCache, activeItem, clipboard } = storeToRefs(projectStore)
const { currentFile, tabs } = storeToRefs(editorStore)

const viewport = ref<HTMLDivElement | null>(null)
const scrollTop = ref(0)
const viewportHeight = ref(DEFAULT_VIEWPORT_HEIGHT)
const renameName = ref('')
const createName = ref('')
const renameInput = ref<HTMLInputElement | null>(null)
const createInput = ref<HTMLInputElement | null>(null)

const isFolderCollapsed = (folder: TreeFolderNode): boolean =>
  (props.collapsedPaths?.has(folder.pathname) ?? false) ||
  (folder.isCollapsed === true && !(props.expandedPaths?.has(folder.pathname) ?? false))

const treeModel = computed(() =>
  createTreeRowModel(
    props.projectTree,
    props.collapsedPaths ?? new Set<string>(),
    props.expandedPaths ?? new Set<string>()
  )
)
const createPath = computed<string | undefined>(() => {
  const cache = createCache.value as { dirname?: string }
  return cache.dirname
})
const createRowIndex = computed<number | undefined>(() => {
  const pathname = createPath.value
  if (!pathname) return undefined
  const index = treeModel.value.findRowIndex(pathname)
  if (index === undefined) return undefined
  const row = treeModel.value.getRows(index, index + 1)[0]
  return row?.kind === 'folder' && !isFolderCollapsed(row.node) ? index + 1 : undefined
})
const createRowDepth = computed(() => {
  const index = createRowIndex.value
  if (index === undefined) return 0
  const row = treeModel.value.getRows(index - 1, index)[0]
  return row?.kind === 'folder' ? row.depth + 1 : 0
})
const totalRows = computed(() =>
  treeModel.value.totalRows + (createRowIndex.value === undefined ? 0 : 1)
)
const windowState = computed(() =>
  calculateVirtualWindow(
    totalRows.value,
    ROW_HEIGHT,
    scrollTop.value,
    viewportHeight.value
  )
)
const visibleRows = computed<DisplayRow[]>(() => {
  const currentWindow = windowState.value
  const insertion = createRowIndex.value
  const baseStart =
    insertion !== undefined && insertion < currentWindow.startIndex
      ? currentWindow.startIndex - 1
      : currentWindow.startIndex
  const baseEnd =
    insertion !== undefined && insertion < currentWindow.endIndex
      ? currentWindow.endIndex - 1
      : currentWindow.endIndex
  const baseRows = treeModel.value.getRows(baseStart, baseEnd)
  const result: DisplayRow[] = []
  let baseOffset = 0

  for (
    let displayIndex = currentWindow.startIndex;
    displayIndex < currentWindow.endIndex;
    displayIndex += 1
  ) {
    if (displayIndex === insertion) {
      result.push({
        kind: 'create',
        key: 'create:' + (createPath.value ?? ''),
        depth: createRowDepth.value,
        pathname: createPath.value ?? ''
      })
      continue
    }

    const row = baseRows[baseOffset]
    if (row) result.push(row)
    baseOffset += 1
  }

  return result
})

const updateViewportHeight = (): void => {
  const height = viewport.value?.clientHeight ?? 0
  if (height > 0) viewportHeight.value = height
}

const handleScroll = (event: Event): void => {
  scrollTop.value = (event.currentTarget as HTMLElement).scrollTop
}

const toggleFolder = (folder: TreeFolderNode): void => {
  emit('folder-toggle', folder.pathname, !isFolderCollapsed(folder))
}

const handleFolderKeydown = (event: KeyboardEvent, folder: TreeFolderNode): void => {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  toggleFolder(folder)
}

const handleFileClick = (file: TreeFileNode): void => {
  if (!file.isMarkdown) return
  const openedTab = tabs.value.find((tab) => window.fileUtils.isSamePathSync(tab.pathname, file.pathname))
  if (openedTab) {
    if (currentFile.value?.pathname === openedTab.pathname) return
    editorStore.UPDATE_CURRENT_FILE(openedTab)
  } else {
    window.electron.ipcRenderer.send('mt::open-file', file.pathname, {})
  }
}

const handleFileKeydown = (event: KeyboardEvent, file: TreeFileNode): void => {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  handleFileClick(file)
}

const handleContextMenu = (event: MouseEvent, node: TreeFolderNode | TreeFileNode): void => {
  projectStore.CHANGE_ACTIVE_ITEM(node)
  showContextMenu(event, !!clipboard.value, {
    isFile: Boolean(node.isFile),
    isFavorite: node.isFile ? sidebarStateStore.isFavorite(node.pathname) : false,
    isMarkdown: Boolean(node.isMarkdown)
  })
}

const toggleStar = (pathname: string): void => {
  sidebarStateStore.toggleFavorite(pathname)
}

const focusRenameInput = (): void => {
  nextTick(() => {
    const element = renameInput.value
    if (element) {
      element.focus()
      renameName.value = String(activeItem.value?.name ?? '')
    }
  })
}

const rename = (): void => {
  if (renameName.value) projectStore.RENAME_IN_SIDEBAR(renameName.value)
}

const focusCreateInput = (): void => {
  const dirname = (createCache.value as { dirname?: string }).dirname
  if (!dirname) return
  const folderIndex = treeModel.value.findRowIndex(dirname)
  const folder = folderIndex === undefined
    ? undefined
    : treeModel.value.getRows(folderIndex, folderIndex + 1)[0]
  if (folder?.kind === 'folder' && isFolderCollapsed(folder.node)) toggleFolder(folder.node)
  nextTick(() => createInput.value?.focus())
}

const create = (): void => {
  projectStore.CREATE_FILE_DIRECTORY(createName.value)
}

onMounted(() => {
  updateViewportHeight()
  window.addEventListener('resize', updateViewportHeight)
  bus.on('SIDEBAR::show-rename-input', focusRenameInput)
  bus.on('SIDEBAR::show-new-input', focusCreateInput)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateViewportHeight)
  bus.off('SIDEBAR::show-rename-input', focusRenameInput)
  bus.off('SIDEBAR::show-new-input', focusCreateInput)
})

watch(
  () => props.projectTree,
  () => {
    scrollTop.value = 0
    viewport.value?.scrollTo({ top: 0 })
  }
)
</script>

<style scoped>
.tree-virtual-viewport {
  min-height: 0;
  height: 100%;
  overflow: auto;
  contain: strict;
}

.tree-virtual-spacer {
  position: relative;
  width: 100%;
}

.tree-virtual-window {
  position: absolute;
  inset-inline: 0;
  top: 0;
  will-change: transform;
}

.virtual-tree-row {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  height: 30px;
  margin-inline: 6px;
  padding-right: 10px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  user-select: none;
}

.virtual-tree-row.side-bar-file {
  display: flex;
  align-items: center;
  padding-right: 18px;
}

.virtual-tree-row.side-bar-folder {
  display: block;
  padding-right: 0;
}

.tree-file-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-tree-badge {
  flex: 0 0 16px;
  width: 16px;
  margin-left: 4px;
  text-align: center;
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  font-weight: 600;
}

.git-tree-badge.is-modified {
  color: var(--git-badge-m);
}

.git-tree-badge.is-untracked {
  color: var(--git-badge-u);
}

.virtual-tree-row .folder-name {
  display: flex;
  align-items: center;
  height: 30px;
  padding-right: 15px;
  cursor: default;
}

.virtual-tree-row .icon-arrow {
  flex: 0 0 auto;
  margin-right: 5px;
  color: var(--icon-secondary);
  transition: transform var(--motion-normal);
  transform: rotate(90deg);
}

.virtual-tree-row .icon-arrow.fold {
  transform: rotate(0);
}

.virtual-tree-row:hover {
  background: var(--surface-hover);
}

.virtual-tree-row:focus-visible,
.virtual-tree-row .folder-name:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.virtual-tree-row > .tree-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.virtual-tree-row .star-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  margin-left: 4px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--motion-fast), color var(--motion-fast), background-color var(--motion-fast);
}

.virtual-tree-row.side-bar-file:hover .star-btn,
.virtual-tree-row.side-bar-file:focus-within .star-btn,
.virtual-tree-row .star-btn:focus-visible {
  opacity: 1;
}

.virtual-tree-row .star-btn:hover {
  background: var(--surface-elevated);
  color: var(--favorite-star);
}

.virtual-tree-row .star-btn.starred {
  opacity: 1;
  color: var(--favorite-star);
}

.virtual-tree-row .star-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.virtual-tree-row .file-icon {
  flex: 0 0 auto;
}

.virtual-tree-row.is-hidden-item {
  color: var(--tree-hidden-item-text);
}

.virtual-tree-row.is-hidden-item .icon-arrow,
.virtual-tree-row.is-hidden-item :deep(.file-icon) {
  color: var(--tree-hidden-item-icon);
}

.new-input-row {
  height: 30px;
  box-sizing: border-box;
}

.new-input-row .new-input {
  box-sizing: border-box;
  width: calc(100% - 20px);
  height: 24px;
  margin: 3px 6px;
  padding: 0 6px;
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  border-radius: var(--radius-sm);
}
</style>
