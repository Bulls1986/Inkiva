<template>
  <div
    ref="fileEl"
    :title="file.pathname"
    class="side-bar-file"
    role="button"
    tabindex="0"
    :aria-label="file.name"
    :aria-current="currentFile?.pathname === file.pathname ? 'page' : undefined"
    :aria-disabled="file.isMarkdown ? undefined : 'true'"
    :style="{ 'padding-left': `${depth * 6 + 10}px`, opacity: file.isMarkdown ? 1 : 0.75 }"
    :class="[
      {
        current: currentFile?.pathname === file.pathname,
        active: file.id === activeItem.id,
        'is-hidden-item': isHiddenFile
      }
    ]"
    @click="handleFileClick"
    @keydown="handleFileKeydown"
  >
    <file-icon :name="file.name" />
    <input
      v-if="renameCache === file.pathname"
      ref="renameInput"
      v-model="newName"
      type="text"
      class="rename"
      @click.stop="noop"
      @keypress.enter="rename"
    >
    <span
      v-else
      class="tree-file-name"
    >{{ file.name }}</span>
    <button
      v-if="renameCache !== file.pathname"
      type="button"
      class="star-btn"
      :class="{ starred: isStarred }"
      data-testid="sidebar-tree-star-btn"
      :aria-label="isStarred ? t('sideBar.favorites.remove') : t('sideBar.favorites.add')"
      :title="isStarred ? t('sideBar.favorites.remove') : t('sideBar.favorites.add')"
      :aria-pressed="isStarred"
      @click.stop="toggleStar"
      @keydown.stop
    >
      <svg
        viewBox="0 0 24 24"
        width="12"
        height="12"
        :fill="isStarred ? 'currentColor' : 'none'"
        stroke="currentColor"
        :stroke-width="isStarred ? '1.5' : '1.8'"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    </button>
    <span
      v-if="gitBadge"
      class="git-tree-badge"
      :class="gitBadge === 'M' ? 'is-modified' : 'is-untracked'"
      :data-testid="`tree-git-badge-${gitBadge}`"
      :aria-label="gitBadge === 'M' ? t('git.badge.modified') : t('git.badge.untracked')"
      :title="gitBadge === 'M' ? t('git.badge.modified') : t('git.badge.untracked')"
    >{{ gitBadge }}</span>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { useSidebarStateStore } from '@/store/sidebarState'
import { useGitStore } from '@/store/git'
import FileIcon from './icon.vue'
import { showContextMenu } from '../../contextMenu/sideBar'
import bus from '../../bus'
import type { TreeFileNode } from './types'
import { isHiddenTreeItem } from './hiddenFiles'

const props = defineProps<{
  file: TreeFileNode
  depth: number
}>()

const { t } = useI18n()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const sidebarStateStore = useSidebarStateStore()
const gitStore = useGitStore()

const newName = ref('')
const fileEl = ref<HTMLDivElement | null>(null)
const renameInput = ref<HTMLInputElement | null>(null)

const { renameCache } = storeToRefs(projectStore)
const { activeItem } = storeToRefs(projectStore)
const { clipboard } = storeToRefs(projectStore)
const { projectTree } = storeToRefs(projectStore)
const { currentFile, tabs } = storeToRefs(editorStore)

const isHiddenFile = computed<boolean>(() =>
  isHiddenTreeItem(props.file.pathname, projectTree.value?.pathname)
)
const isStarred = computed<boolean>(() => sidebarStateStore.isFavorite(props.file.pathname))

const toggleStar = (): void => {
  sidebarStateStore.toggleFavorite(props.file.pathname)
}

const gitBadge = computed(() => gitStore.getFileBadge(props.file.pathname))

// from fileMixins
const handleFileClick = (): void => {
  const { isMarkdown, pathname } = props.file
  if (!isMarkdown) return
  const openedTab = tabs.value.find((f) => window.fileUtils.isSamePathSync(f.pathname, pathname))
  if (openedTab) {
    if (currentFile.value?.pathname === openedTab.pathname) {
      return
    }
    editorStore.UPDATE_CURRENT_FILE(openedTab)
  } else {
    window.electron.ipcRenderer.send('mt::open-file', pathname, {})
  }
}

const handleFileKeydown = (event: KeyboardEvent): void => {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  handleFileClick()
}

const noop = (): void => {}

const focusRenameInput = (): void => {
  nextTick(() => {
    if (renameInput.value) {
      renameInput.value.focus()
      newName.value = props.file.name
    }
  })
}

const rename = (): void => {
  if (newName.value) {
    projectStore.RENAME_IN_SIDEBAR(newName.value)
  }
}

onMounted(() => {
  if (fileEl.value) {
    fileEl.value.addEventListener('contextmenu', (event) => {
      event.preventDefault()
      projectStore.CHANGE_ACTIVE_ITEM(props.file)
      showContextMenu(event, !!clipboard.value, {
        isFile: true,
        isFavorite: isStarred.value,
        isMarkdown: Boolean(props.file.isMarkdown)
      })
    })
  }

  bus.on('SIDEBAR::show-rename-input', focusRenameInput)
})
</script>

<style scoped>
.side-bar-file {
  display: flex;
  position: relative;
  align-items: center;
  cursor: default;
  user-select: none;
  height: 30px;
  box-sizing: border-box;
  margin-inline: 6px;
  padding-right: 18px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  transition: background-color var(--motion-fast), color var(--motion-fast);
  &:hover {
    background: var(--surface-hover);
  }
  & > .tree-file-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.star-btn {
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

.side-bar-file:hover .star-btn,
.side-bar-file:focus-within .star-btn,
.star-btn:focus-visible {
  opacity: 1;
}

.star-btn:hover {
  background: var(--surface-elevated);
  color: var(--favorite-star);
}

.star-btn.starred {
  opacity: 1;
  color: var(--favorite-star);
}

.star-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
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

.side-bar-file:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.side-bar-file.current {
  background: var(--color-accent-soft);
  color: var(--text-primary);
}

.side-bar-file.current > .tree-file-name {
  color: var(--text-primary);
}

.side-bar-file.active > .tree-file-name {
  color: var(--text-primary);
}

.side-bar-file.is-hidden-item {
  color: var(--tree-hidden-item-text);
}

.side-bar-file.is-hidden-item :deep(.file-icon) {
  color: var(--tree-hidden-item-icon);
}

.side-bar-file.is-hidden-item.current > .tree-file-name,
.side-bar-file.is-hidden-item.active > .tree-file-name {
  color: var(--color-accent-text);
}
input.rename {
  height: 22px;
  margin: 5px 0;
  padding: 0 8px;
  color: var(--text-primary);
  border: 1px solid var(--border-focus);
  background: var(--surface-editor);
  width: 100%;
  border-radius: var(--radius-sm);
}

input.rename:focus-visible {
  outline: 2px solid var(--color-accent-focus);
  outline-offset: 1px;
}
</style>
