<template>
  <div class="tree-view">
    <universal-filter-bar v-if="projectTree" />
    <!-- Opened tabs -->
    <div
      v-if="openedFilesInSidebar"
      class="opened-files"
    >
      <div class="title">
        <button
          type="button"
          class="tree-section-toggle"
          :aria-expanded="showOpenedFiles"
          aria-controls="opened-files-list"
          @click.stop="toggleOpenedFiles()"
        >
          <el-icon
            class="icon-arrow"
            :class="{ fold: !showOpenedFiles }"
            :size="12"
          >
            <ArrowRight />
          </el-icon>
          <span class="text-overflow">{{
            t('sideBar.tree.openedFiles')
          }}</span>
        </button>
        <button
          type="button"
          class="tree-action-button"
          :title="t('sideBar.tree.saveAll')"
          :aria-label="t('sideBar.tree.saveAll')"
          @click.stop="saveAll(false)"
        >
          <svg
            class="icon"
            aria-hidden="true"
          >
            <use xlink:href="#icon-save-all" />
          </svg>
        </button>
        <button
          type="button"
          class="tree-action-button"
          :title="t('sideBar.tree.closeAll')"
          :aria-label="t('sideBar.tree.closeAll')"
          @click.stop="saveAll(true)"
        >
          <svg
            class="icon"
            aria-hidden="true"
          >
            <use xlink:href="#icon-close-all" />
          </svg>
        </button>
      </div>
      <div
        v-show="showOpenedFiles"
        id="opened-files-list"
        class="opened-files-list"
      >
        <transition-group name="list">
          <opened-file
            v-for="tab of tabs"
            :key="tab.id"
            :file="tab"
          />
        </transition-group>
      </div>
    </div>

    <!-- Favorites section (hidden when empty) -->
    <div
      v-if="favoriteItems.length > 0"
      class="favorites-section"
      data-testid="sidebar-favorites-section"
    >
      <div class="title favorites-header">
        <button
          type="button"
          class="tree-section-toggle"
          :aria-expanded="!favoritesSectionCollapsed"
          aria-controls="sidebar-favorites-list"
          @click.stop="sidebarStateStore.toggleFavoritesSection()"
        >
          <el-icon
            class="icon-arrow"
            :class="{ fold: favoritesSectionCollapsed }"
            :size="12"
          >
            <ArrowRight />
          </el-icon>
          <span class="text-overflow">{{ t('sideBar.favorites.title') }}</span>
          <span class="favorites-count-pill">{{ favoriteItems.length }}</span>
        </button>
      </div>
      <div
        v-show="!favoritesSectionCollapsed"
        id="sidebar-favorites-list"
        class="favorites-list"
      >
        <div
          v-for="item in favoriteItems"
          :key="item.pathname"
          class="favorite-row"
          :class="{ current: currentFile?.pathname === item.pathname }"
          role="button"
          tabindex="0"
          :title="item.pathname"
          :aria-label="item.name"
          :aria-current="currentFile?.pathname === item.pathname ? 'page' : undefined"
          @click="openFavoriteFile(item.pathname)"
          @keydown="handleFavoriteKeydown($event, item.pathname)"
        >
          <file-icon :name="item.name" />
          <span class="favorite-row-name">{{ item.name }}</span>
          <button
            type="button"
            class="star-btn starred"
            data-testid="sidebar-favorite-unstar-btn"
            :aria-label="t('sideBar.favorites.remove')"
            :title="t('sideBar.favorites.remove')"
            aria-pressed="true"
            @click.stop="sidebarStateStore.setFavorite(item.pathname, false)"
            @keydown.stop
          >
            <svg
              viewBox="0 0 24 24"
              width="12"
              height="12"
              fill="currentColor"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          </button>
        </div>
      </div>
    </div>

    <!-- Project tree view -->
    <div
      v-if="projectTree"
      class="project-tree"
    >
      <div
        class="title"
        @contextmenu.prevent="handleRootContextMenu"
      >
        <button
          type="button"
          class="tree-section-toggle"
          :aria-expanded="showDirectories"
          aria-controls="project-tree-content"
          @click.stop="toggleDirectories()"
        >
          <el-icon
            class="icon-arrow"
            :class="{ fold: !showDirectories }"
            :size="12"
          >
            <ArrowRight />
          </el-icon>
          <span class="text-overflow">{{
            projectTree.name
          }}</span>
        </button>
        <div class="tree-title-actions">
          <button
            type="button"
            class="tree-action-button tree-hidden-toggle"
            :class="{ active: treeShowHiddenFiles }"
            :aria-pressed="treeShowHiddenFiles"
            :aria-label="treeShowHiddenFiles ? t('sideBar.tree.hideHiddenFiles') : t('sideBar.tree.showHiddenFiles')"
            :title="treeShowHiddenFiles ? t('sideBar.tree.hideHiddenFiles') : t('sideBar.tree.showHiddenFiles')"
            @click.stop="toggleHiddenFiles()"
          >
            <svg
              v-if="treeShowHiddenFiles"
              class="hidden-toggle-icon"
              viewBox="0 0 16 16"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4Z" />
              <circle
                cx="8"
                cy="8"
                r="1.8"
              />
            </svg>
            <svg
              v-else
              class="hidden-toggle-icon"
              viewBox="0 0 16 16"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M2.2 2.2 13.8 13.8" />
              <path d="M6.4 4.2A6.8 6.8 0 0 1 8 4c4.1 0 6.5 4 6.5 4a11.7 11.7 0 0 1-2.2 2.6" />
              <path d="M9.6 11.8A6.8 6.8 0 0 1 8 12c-4.1 0-6.5-4-6.5-4a11.7 11.7 0 0 1 2.7-3" />
            </svg>
          </button>
        </div>
      </div>
      <div
        v-show="showDirectories"
        id="project-tree-content"
        class="tree-wrapper"
      >
        <timeline-date-list v-if="viewMode === 'timeline'" />
        <virtualized-tree
          v-else-if="isVirtualizedTree"
          :project-tree="projectTree"
          :collapsed-paths="collapsedPaths"
          :expanded-paths="expandedPaths"
          @folder-toggle="handleFolderToggle"
        />
        <template v-else>
          <folder
            v-for="folder of projectTree.folders"
            :key="folder.id"
            :folder="folder"
            :depth="depth"
            :collapsed-paths="collapsedPaths"
            :expanded-paths="expandedPaths"
            @folder-toggle="handleFolderToggle"
          />
          <input
            v-show="createCacheDirname === projectTree.pathname"
            ref="input"
            v-model="createName"
            placeholder="Enter .md file name"
            type="text"
            class="new-input"
            :style="{ 'margin-left': `${depth * 5 + 15}px` }"
            @keypress.enter="handleInputEnter"
          >
          <file
            v-for="file of projectTree.files"
            :key="file.id"
            :file="file"
            :depth="depth"
          />
          <div
            v-if="
              projectTree.files.length === 0 &&
                projectTree.folders.length === 0 &&
                createCacheDirname !== projectTree.pathname
            "
            class="empty-project"
          >
            <span>{{ t('sideBar.tree.emptyProject') }}</span>
            <div class="centered-group">
              <button
                class="button-primary"
                @click.stop="createFile"
              >
                {{ t('sideBar.tree.createFile') }}
              </button>
            </div>
          </div>
        </template>
      </div>
    </div>
    <div
      v-else
      class="open-project"
    >
      <div class="centered-group empty-state-card">
        <svg
          class="empty-state-icon"
          viewBox="0 0 32 32"
          width="32"
          height="32"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M4.5 9.5A2.5 2.5 0 0 1 7 7h5.2l2.4 2.5H25a2.5 2.5 0 0 1 2.5 2.5v11.5A2.5 2.5 0 0 1 25 26H7a2.5 2.5 0 0 1-2.5-2.5V9.5Z" />
          <path d="M4.5 13h23" />
        </svg>
        <p class="empty-state-copy">
          {{ t('sideBar.tree.noFolderDescription') }}
        </p>
        <el-button
          text
          bg
          type="primary"
          @click="openFolder"
        >
          {{ t('sideBar.tree.openFolder') }}
        </el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, defineAsyncComponent, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useSidebarStateStore } from '@/store/sidebarState'
import { useViewMorphStore } from '@/store/viewMorph'
import Folder from './treeFolder.vue'
import File from './treeFile.vue'
import VirtualizedTree from './treeVirtualized.vue'
import OpenedFile from './treeOpenedTab.vue'
const UniversalFilterBar = defineAsyncComponent(() => import('../viewMorph/UniversalFilterBar.vue'))
const TimelineDateList = defineAsyncComponent(() => import('../viewMorph/TimelineDateList.vue'))
import bus from '../../bus'
import { showContextMenu } from '../../contextMenu/sideBar'
import { useI18n } from 'vue-i18n'
import { ArrowRight } from '@element-plus/icons-vue'
import { hasMoreThanTreeRows } from '@/util/treeVirtualization'
import type { TreeNode, TabDescriptor } from './types'
import { attachSidebarGlobalListeners } from './globalListeners'

const { t } = useI18n()

const props = defineProps<{
  // The project store seeds `projectTree` as `null` until a folder is
  // opened; the template renders the "open project" empty-state behind
  // `v-if="projectTree"`. Type the prop nullable to match runtime + the
  // template guard.
  projectTree: TreeNode | null
  openedFiles?: TabDescriptor[]
  tabs?: TabDescriptor[]
}>()

const depth = 0
// Persist the section collapse state (#2421). The tree is rendered under a
// v-if and is destroyed when the sidebar is closed, so local refs reset to
// expanded on re-open. Back them with localStorage (like the sidebar width)
// so the state survives a re-mount and app restart.
const SHOW_DIRECTORIES_KEY = 'side-bar-show-directories'
const SHOW_OPENED_FILES_KEY = 'side-bar-show-opened-files'
const readSectionExpanded = (key: string): boolean => localStorage.getItem(key) !== 'false'
const showDirectories = ref(readSectionExpanded(SHOW_DIRECTORIES_KEY))
const showOpenedFiles = ref(readSectionExpanded(SHOW_OPENED_FILES_KEY))
const createName = ref('')
const input = ref<HTMLInputElement | null>(null)
let removeGlobalListeners: (() => void) | null = null

const projectStore = useProjectStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const sidebarStateStore = useSidebarStateStore()
const viewMorphStore = useViewMorphStore()
const { viewMode } = storeToRefs(viewMorphStore)

// Computed properties
const { createCache } = storeToRefs(projectStore)
const { clipboard } = storeToRefs(projectStore)
const { currentFile, tabs: storeTabs } = storeToRefs(editorStore)
const { openedFilesInSidebar, treeShowHiddenFiles } = storeToRefs(preferencesStore)
const {
  favorites,
  collapsedFolders: collapsedPaths,
  expandedFolders: expandedPaths,
  favoritesSectionCollapsed
} = storeToRefs(sidebarStateStore)

const isVirtualizedTree = computed(() =>
  props.projectTree !== null &&
  hasMoreThanTreeRows(props.projectTree, 300, collapsedPaths.value, expandedPaths.value)
)

const favoriteItems = computed(() =>
  favorites.value.map((pathname) => ({
    pathname,
    name: window.path?.basename ? window.path.basename(pathname) : (pathname.split(/[\\/]/).pop() ?? pathname)
  }))
)

// The createCache state is `{ dirname, type }` while an input is shown, and
// `{}` otherwise. Expose a typed accessor for the template so we don't have
// to thread `as any` through every comparison.
const createCacheDirname = computed<string | undefined>(() => {
  const cache = createCache.value as { dirname?: string }
  return cache.dirname
})

// Folder expansion is shared by the regular and virtualized renderers so a
// large branch can cross the virtualization threshold without losing state.
const handleFolderToggle = (pathname: string, collapsed: boolean): void => {
  sidebarStateStore.setFolderCollapsed(pathname, collapsed)
}

const openFavoriteFile = (pathname: string): void => {
  const openedTab = storeTabs.value.find((f) => window.fileUtils.isSamePathSync(f.pathname, pathname))
  if (openedTab) {
    if (currentFile.value?.pathname === openedTab.pathname) return
    editorStore.UPDATE_CURRENT_FILE(openedTab)
  } else {
    window.electron.ipcRenderer.send('mt::open-file', pathname, {})
  }
}

const handleFavoriteKeydown = (event: KeyboardEvent, pathname: string): void => {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  openFavoriteFile(pathname)
}

// Methods
const openFolder = (): void => {
  projectStore.ASK_FOR_OPEN_PROJECT()
}

const saveAll = (isClose: boolean): void => {
  editorStore.ASK_FOR_SAVE_ALL(isClose)
}

const createFile = (): void => {
  projectStore.CHANGE_ACTIVE_ITEM(props.projectTree)
  bus.emit('SIDEBAR::new', 'file')
}

const handleRootContextMenu = (event: MouseEvent): void => {
  projectStore.CHANGE_ACTIVE_ITEM(props.projectTree)
  showContextMenu(event, !!clipboard.value)
}

const toggleOpenedFiles = (): void => {
  showOpenedFiles.value = !showOpenedFiles.value
  localStorage.setItem(SHOW_OPENED_FILES_KEY, String(showOpenedFiles.value))
}

const toggleDirectories = (): void => {
  showDirectories.value = !showDirectories.value
  localStorage.setItem(SHOW_DIRECTORIES_KEY, String(showDirectories.value))
}

const toggleHiddenFiles = (): void => {
  preferencesStore.SET_SINGLE_PREFERENCE({
    type: 'treeShowHiddenFiles',
    value: !treeShowHiddenFiles.value
  })
}

// From createFileOrDirectoryMixins
const handleInputFocus = (): void => {
  nextTick(() => {
    if (input.value) {
      input.value.focus()
      createName.value = ''
    }
  })
}

const handleInputEnter = (): void => {
  projectStore.CREATE_FILE_DIRECTORY(createName.value)
}

const handleDocumentClick = (event: Event): void => {
  const target = event.target as HTMLElement | null
  if (target && target.tagName !== 'INPUT') {
    projectStore.CHANGE_ACTIVE_ITEM({})
    projectStore.createCache = {}
    projectStore.renameCache = null
  }
}

const handleDocumentContextMenu = (event: Event): void => {
  const target = event.target as HTMLElement | null
  if (target && target.tagName !== 'INPUT') {
    projectStore.createCache = {}
    projectStore.renameCache = null
  }
}

const handleDocumentKeydown = (event: Event): void => {
  if ((event as KeyboardEvent).key === 'Escape') {
    projectStore.createCache = {}
    projectStore.renameCache = null
  }
}

const handleBeforeUnload = (): void => {
  sidebarStateStore.flushPendingSaveSync()
}

onMounted(() => {
  bus.on('SIDEBAR::show-new-input', handleInputFocus)
  bus.on('SIDEBAR::toggle-hidden-files', toggleHiddenFiles)
  window.addEventListener('beforeunload', handleBeforeUnload)
  removeGlobalListeners = attachSidebarGlobalListeners(document, {
    click: handleDocumentClick,
    contextmenu: handleDocumentContextMenu,
    keydown: handleDocumentKeydown
  })
})

onBeforeUnmount(() => {
  bus.off('SIDEBAR::show-new-input', handleInputFocus)
  bus.off('SIDEBAR::toggle-hidden-files', toggleHiddenFiles)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  removeGlobalListeners?.()
  removeGlobalListeners = null
})
</script>

<style scoped>
.list-item {
  display: inline-block;
  margin-right: 10px;
}

.list-enter-active,
.list-leave-active {
  transition: opacity var(--motion-normal), transform var(--motion-normal);
}
.list-enter, .list-leave-to
  /* .list-leave-active for below version 2.1.8 */ {
  opacity: 0;
  transform: translateX(-50px);
}
.tree-view {
  font-size: 14px;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  height: 100%;
}
.tree-view > .title {
  height: 35px;
  line-height: 35px;
  padding: 0 15px;
  display: flex;
  flex-shrink: 0;
  flex-direction: row-reverse;
}

.icon-arrow {
  margin-right: 5px;
  transition: transform var(--motion-normal);
  transform: rotate(90deg);
  color: var(--icon-secondary);
  cursor: pointer;
}

.icon-arrow.fold {
  transform: rotate(0);
}

.favorites-section {
  flex-shrink: 0;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-subtle);
}

.favorites-section > .title.favorites-header {
  height: 26px;
  line-height: 26px;
  font-size: 12px;
  padding-inline: 15px;
  display: flex;
  align-items: center;
}

.favorites-count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  margin-left: 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-tertiary);
  font-size: 11px;
  line-height: 1;
  flex: 0 0 auto;
}

.favorites-list {
  display: flex;
  flex-direction: column;
}

.favorite-row {
  display: flex;
  align-items: center;
  height: 28px;
  margin-inline: 6px;
  padding: 0 18px 0 10px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  cursor: default;
  user-select: none;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.favorite-row:hover {
  background: var(--surface-hover);
}

.favorite-row.current {
  background: var(--color-accent-soft);
  color: var(--text-primary);
}

.favorite-row:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.favorite-row-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.favorite-row .star-btn {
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
  color: var(--favorite-star);
  cursor: pointer;
}

.favorite-row .star-btn:hover {
  background: var(--surface-elevated);
}

.favorite-row .star-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.opened-files > .title,
.project-tree > .title {
  height: 30px;
  line-height: 30px;
  font-size: 14px;
}

.opened-files .title {
  padding-right: 15px;
  display: flex;
  align-items: center;
  gap: 2px;
}

.tree-section-toggle {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  padding: 0;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.tree-section-toggle:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.tree-section-toggle > .text-overflow {
  flex: 1;
  min-width: 0;
}

.tree-action-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  margin-left: 2px;
  padding: 0;
  opacity: 0;
  pointer-events: none;
  color: var(--icon-secondary);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.tree-action-button:focus-visible {
  opacity: 1;
  pointer-events: auto;
  outline: none;
  box-shadow: var(--focus-ring);
}

.tree-action-button:hover {
  opacity: 1;
  pointer-events: auto;
  color: var(--icon-primary);
}

.opened-files .title:hover > .tree-action-button {
  opacity: 1;
  pointer-events: auto;
}

.tree-action-button > svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
.opened-files {
  display: flex;
  flex-direction: column;
}
.default-cursor {
  cursor: pointer;
}
.opened-files .opened-files-list {
  max-height: 112px;
  overflow: auto;
  flex: 1;
}

.opened-files .opened-files-list::-webkit-scrollbar:vertical {
  width: 8px;
}

.project-tree {
  display: flex;
  flex-direction: column;
  overflow: auto;
  flex: 1;
}

.project-tree > .title {
  padding-right: 8px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.tree-title-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.tree-hidden-toggle {
  position: relative;
  opacity: 1;
  pointer-events: auto;
  width: 24px;
  height: 24px;
  margin-left: 0;
  color: var(--icon-secondary);
  background: transparent;
  border-radius: var(--radius-sm);
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.tree-hidden-toggle::after {
  content: '';
  position: absolute;
  inset: -2px;
}

.tree-hidden-toggle:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.tree-hidden-toggle:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.tree-hidden-toggle.active {
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.tree-hidden-toggle:disabled {
  opacity: 0.45;
  color: var(--icon-disabled);
  cursor: not-allowed;
}

.tree-hidden-toggle > .hidden-toggle-icon {
  width: 14px;
  height: 14px;
  fill: none;
}

.project-tree > .tree-wrapper {
  overflow: auto;
  flex: 1;
}

.project-tree > .tree-wrapper::-webkit-scrollbar:vertical {
  width: 8px;
}
.open-project {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: 32px 16px;
  text-align: center;
}

.open-project .centered-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  max-width: 240px;
}

.empty-state-icon {
  color: var(--icon-disabled);
  opacity: 0.85;
  flex-shrink: 0;
}

.empty-state-copy {
  margin: 10px 0 14px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-secondary);
}

.open-project .el-button {
  height: 30px;
  padding: 0 14px;
  border-radius: var(--radius-md);
  font-size: 12px;
}
.open-project .el-button.is-text.is-has-bg,
.empty-project .el-button.is-text.is-has-bg {
  background-color: var(--color-accent-solid);
  color: #ffffff;
  border-color: transparent;
  box-shadow: none;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}
.open-project .el-button.is-text.is-has-bg:hover,
.open-project .el-button.is-text.is-has-bg:focus-visible,
.empty-project .el-button.is-text.is-has-bg:hover,
.empty-project .el-button.is-text.is-has-bg:focus-visible {
  background-color: var(--color-accent-solid-hover);
  color: #ffffff;
}
.open-project .el-button.is-text.is-has-bg:active,
.empty-project .el-button.is-text.is-has-bg:active {
  background-color: var(--color-accent-solid-active);
  color: #ffffff;
}
.new-input {
  height: 22px;
  margin: 5px 0;
  padding: 0 6px;
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  width: calc(100% - 20px);
  border-radius: var(--radius-sm);
  transition: border-color var(--motion-fast), background-color var(--motion-fast);
}

.new-input:focus {
  border-color: var(--border-focus);
}

.new-input:focus-visible {
  outline: 2px solid var(--color-accent-focus);
  outline-offset: 1px;
}
.tree-wrapper {
  position: relative;
}
.empty-project {
  font-size: 14px;
  display: flex;
  flex-direction: column;
  padding-top: 40px;
  align-items: center;
  color: var(--text-secondary);
  & button {
    margin-top: 10px;
  }
}

.empty-project > a {
  color: var(--color-accent);
  text-align: center;
  margin-top: 15px;
  text-decoration: none;
}
.bold {
  font-weight: 600;
}
</style>
