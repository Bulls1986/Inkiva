<template>
  <div
    class="editor-tabs"
    data-testid="document-tabs"
  >
    <div
      ref="tabContainer"
      class="scrollable-tabs"
    >
      <ul
        ref="tabDropContainer"
        class="tabs-container"
        role="tablist"
        :aria-label="t('sideBar.tree.openedFiles')"
      >
        <li
          v-for="file of tabs"
          :key="file.id"
          :title="file.recoveredCopy ? t('editor.recoveredCopy.unlinked') : file.pathname"
          :class="{ active: currentFile?.id === file.id, unsaved: !file.isSaved, pinned: pinnedTabIds.includes(file.id), readonly: Boolean(file.isReadOnly), 'os-readonly': Boolean(file.isReadOnly && file.readOnlySource === 'os-readonly') }"
          :data-id="file.id"
          :data-tab-lifecycle="tabLifecycles[file.id] ?? 'cold'"
          :data-pinned="pinnedTabIds.includes(file.id)"
          :data-readonly="Boolean(file.isReadOnly)"
          :data-readonly-source="file.readOnlySource || 'none'"
          :data-save-state="editorStore.GET_TAB_SAVE_STATUS(file.id).kind"
          role="tab"
          :aria-selected="currentFile?.id === file.id"
          :tabindex="currentFile?.id === file.id ? 0 : -1"
          draggable="true"
          @click.stop="selectFile(file)"
          @keydown="handleTabKeydown($event, file)"
          @click.middle="closeTab(file.id)"
          @contextmenu.prevent="handleContextMenu($event, file)"
        >
          <span
            v-if="pinnedTabIds.includes(file.id)"
            class="pinned-indicator"
            :aria-label="t('contextMenu.tabs.pinned')"
          >
            <el-icon :size="12">
              <Paperclip />
            </el-icon>
          </span>
          <span
            v-if="file.isReadOnly"
            class="readonly-indicator"
            data-testid="tab-readonly-indicator"
            :title="file.readOnlySource === 'os-readonly' ? t('statusBar.osReadOnlyTabTooltip') : t('statusBar.readOnlyTabTooltip')"
            :aria-label="file.readOnlySource === 'os-readonly' ? t('statusBar.osReadOnlyTabTooltip') : t('statusBar.readOnlyTabTooltip')"
          >
            <el-icon :size="11">
              <Lock />
            </el-icon>
          </span>
          <span class="tab-filename">{{ tabName(file) }}</span>
          <span
            v-if="editorStore.GET_TAB_SAVE_STATUS(file.id).kind === 'error'"
            class="tab-save-error-indicator"
            :title="t('saveStatus.error')"
            :aria-label="t('saveStatus.error')"
          >⚠</span>
          <span
            v-else-if="editorStore.GET_TAB_SAVE_STATUS(file.id).kind === 'saving'"
            class="tab-saving-indicator"
            :title="t('saveStatus.saving')"
            aria-hidden="true"
          >↻</span>
          <span
            v-else-if="!file.pathname"
            class="tab-untitled-dot"
            :title="t('saveStatus.untitled')"
            aria-hidden="true"
          />
          <span
            v-else
            class="unsaved-dot"
          />
          <button
            type="button"
            class="close-icon"
            :aria-label="t('contextMenu.tabs.close') + ' ' + tabName(file)"
            @click.stop="removeFileInTab(file)"
          >
            <el-icon :size="12">
              <Close />
            </el-icon>
          </button>
        </li>
      </ul>
    </div>
    <div
      v-if="tabs.length > 0 && splitEditor"
      class="split-controls-capsule"
      data-testid="split-controls-capsule"
    >
      <button
        type="button"
        class="split-capsule-btn"
        :class="{ 'is-active': splitMode === 'wysiwyg-source' }"
        data-testid="split-mode-wysiwyg-source"
        :disabled="isWysiwygSourceDisabled"
        :aria-pressed="splitMode === 'wysiwyg-source'"
        @click.stop="setSplitMode('wysiwyg-source')"
      >
        {{ t('split.modeWysiwygSource') }}
      </button>
      <button
        type="button"
        class="split-capsule-btn"
        :class="{ 'is-active': splitMode === 'dual-document' }"
        data-testid="split-mode-dual-document"
        :aria-pressed="splitMode === 'dual-document'"
        @click.stop="setSplitMode('dual-document')"
      >
        {{ t('split.modeDualDocument') }}
      </button>
      <button
        v-if="splitMode === 'wysiwyg-source'"
        type="button"
        class="split-capsule-btn"
        :class="{ 'is-active': splitSyncScroll }"
        data-testid="split-sync-scroll-toggle"
        :aria-pressed="splitSyncScroll"
        :title="t('split.syncScroll')"
        @click.stop="toggleSyncScroll"
      >
        <el-icon :size="12">
          <Lock v-if="splitSyncScroll" />
          <Unlock v-else />
        </el-icon>
        <span>{{ t('split.syncScroll') }}</span>
      </button>
      <button
        type="button"
        class="split-capsule-close"
        data-testid="split-close-button"
        :aria-label="t('split.closeSplit')"
        :title="t('split.closeSplit')"
        @click.stop="closeSplit"
      >
        ×
      </button>
    </div>
    <button
      v-else-if="tabs.length > 0"
      type="button"
      class="split-open-icon-btn"
      data-testid="split-open-button"
      :title="t('split.openSplit')"
      :aria-label="t('split.openSplit')"
      @click.stop="openSplit"
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.4"
        aria-hidden="true"
      >
        <rect
          x="2"
          y="2.5"
          width="12"
          height="11"
          rx="1.8"
        />
        <line
          x1="8"
          y1="2.5"
          x2="8"
          y2="13.5"
        />
      </svg>
    </button>
    <button
      type="button"
      class="new-file"
      :aria-label="t('menu.file.newTab')"
      @click.stop="newFile()"
    >
      <el-icon :size="16">
        <Plus />
      </el-icon>
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useEditorStore } from '@/store/editor'
import { getRecoveredCopyName } from '@/store/help'
import { useGitStore } from '@/store/git'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { resolveActiveKernel } from '@/editor/kernelSwitch'
import { shouldUseDegradedLargeDocumentMode } from '@/util/largeDocumentMode'
import { storeToRefs } from 'pinia'
import autoScroll from 'dom-autoscroller'
import { setupTabDrag } from './tabDrag'
import { Plus, Close, Paperclip, Lock, Unlock } from '@element-plus/icons-vue'
import { showContextMenu } from '../../contextMenu/tabs'
import { useI18n } from 'vue-i18n'
import bus from '../../bus'
import type { IFileState } from '@shared/types/files'

const editorStore = useEditorStore()
const gitStore = useGitStore()
const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()
const { t } = useI18n()

const { currentFile, tabs, tabLifecycle: tabLifecycles, pinnedTabIds, closedTabs } = storeToRefs(editorStore)
const { splitEditor, splitMode, splitSyncScroll } = storeToRefs(layoutStore)
const activeKernel = resolveActiveKernel()
const isWysiwygSourceDisabled = computed(() => {
  if (!splitEditor.value || !currentFile.value) return false
  return shouldUseDegradedLargeDocumentMode(currentFile.value.markdown, activeKernel)
})

const openSplit = (): void => {
  if (currentFile.value && shouldUseDegradedLargeDocumentMode(currentFile.value.markdown, activeKernel)) {
    layoutStore.SET_SPLIT_MODE('dual-document')
    return
  }
  if (preferencesStore.sourceCode) {
    if (currentFile.value) currentFile.value.sourceCodeMode = false
    preferencesStore.SET_MODE({ type: 'sourceCode', checked: false })
    preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: false })
  }
  layoutStore.SET_SPLIT_EDITOR(true)
}

const closeSplit = (): void => {
  layoutStore.SET_SPLIT_EDITOR(false)
}

const setSplitMode = (mode: 'wysiwyg-source' | 'dual-document'): void => {
  if (mode === 'wysiwyg-source') {
    if (isWysiwygSourceDisabled.value) return
    if (preferencesStore.sourceCode) {
      if (currentFile.value) currentFile.value.sourceCodeMode = false
      preferencesStore.SET_MODE({ type: 'sourceCode', checked: false })
      preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: false })
    }
  }
  layoutStore.SET_SPLIT_MODE(mode)
}

const toggleSyncScroll = (): void => {
  layoutStore.TOGGLE_SPLIT_SYNC_SCROLL()
}

interface AutoScroller {
  readonly down: boolean
  destroy: (forceCleanAnimation?: boolean) => void
}

const tabContainer = ref<HTMLElement | null>(null)
const tabDropContainer = ref<HTMLElement | null>(null)
let autoScroller: AutoScroller | null = null
let tabDrag: ReturnType<typeof setupTabDrag> | null = null

// Computed properties

// Methods incorporated from tabsMixins
const tabName = (file: IFileState): string =>
  file.recoveredCopy ? getRecoveredCopyName(file.recoveredCopy) : file.filename

const selectFile = (file: IFileState) => {
  if (file.id !== currentFile.value?.id) {
    editorStore.UPDATE_CURRENT_FILE(file)
  }
}

const removeFileInTab = (file: IFileState) => {
  const { isSaved } = file
  if (isSaved) {
    editorStore.FORCE_CLOSE_TAB(file)
  } else {
    editorStore.CLOSE_UNSAVED_TAB(file)
  }
}

// Original methods
const newFile = () => {
  editorStore.NEW_UNTITLED_TAB({})
}

const handleTabKeydown = (event: KeyboardEvent, file: IFileState): void => {
  if (event.target !== event.currentTarget) return

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectFile(file)
    return
  }

  if (event.key === 'Delete') {
    event.preventDefault()
    removeFileInTab(file)
    return
  }

  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()

  const tabElements = Array.from(
    tabDropContainer.value?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []
  )
  const currentIndex = tabElements.indexOf(event.currentTarget as HTMLElement)
  if (currentIndex < 0 || tabElements.length < 2) return

  const direction = event.key === 'ArrowLeft' ? -1 : 1
  const nextIndex = (currentIndex + direction + tabElements.length) % tabElements.length
  tabElements[nextIndex]?.focus()
}

// Keep the active tab visible when the selection changes by something other
// than a direct click on a visible tab (keyboard cycle, switch-by-index, open
// from the sidebar): the strip has `overflow: hidden` and only scrolls on the
// wheel, so an off-screen tab would otherwise stay hidden (#3958).
const scrollActiveTabIntoView = () => {
  const container = tabContainer.value
  if (!container) return
  const activeTab = container.querySelector<HTMLElement>('li.active')
  if (!activeTab) return

  const containerRect = container.getBoundingClientRect()
  const tabRect = activeTab.getBoundingClientRect()
  if (tabRect.left < containerRect.left) {
    container.scrollLeft -= containerRect.left - tabRect.left
  } else if (tabRect.right > containerRect.right) {
    container.scrollLeft += tabRect.right - containerRect.right
  }
}

const handleTabScroll = (event: WheelEvent) => {
  // Use mouse wheel value first but prioritize X value more (e.g. touchpad input).
  let delta = event.deltaY
  if (event.deltaX !== 0) {
    delta = event.deltaX
  }

  const tabsEl = tabContainer.value
  if (!tabsEl) return
  const newLeft = Math.max(0, Math.min(tabsEl.scrollLeft + delta, tabsEl.scrollWidth))
  tabsEl.scrollLeft = newLeft
}

const closeTab = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab) {
    editorStore.CLOSE_TAB(tab)
  }
}

const closeOthers = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab) {
    editorStore.CLOSE_OTHER_TABS(tab)
  }
}

const closeRight = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab) {
    editorStore.CLOSE_RIGHT_TABS(tab)
  }
}

const togglePin = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab) {
    editorStore.TOGGLE_TAB_PIN(tab)
  }
}

const reopenClosed = () => {
  editorStore.REOPEN_CLOSED_TAB()
}

const closeSaved = () => {
  editorStore.CLOSE_SAVED_TABS()
}

const closeAll = () => {
  editorStore.CLOSE_ALL_TABS()
}

const changeMaxWidth = (width: unknown) => {
  layoutStore.CHANGE_SIDE_BAR_WIDTH(width as number)
}

const rename = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab && tab.pathname) {
    editorStore.RENAME_FILE(tab)
  }
}

const copyPath = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab && tab.pathname) {
    window.electron.clipboard.writeText(tab.pathname)
  }
}

const showInFolder = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab && tab.pathname) {
    window.electron.shell.showItemInFolder(tab.pathname)
  }
}

const compareWithFile = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (!tab) return
  import('@/services/compareFiles')
    .then(({ compareDocumentWithPickedFile }) =>
      compareDocumentWithPickedFile({
        pathname: tab.pathname || null,
        filename: tab.filename,
        markdown: tab.markdown
      })
    )
    .catch(() => undefined)
}

const compareWithHead = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (!tab || !tab.pathname) return
  if (currentFile.value?.id !== tab.id) {
    editorStore.UPDATE_CURRENT_FILE(tab)
  }
  gitStore.OPEN_VS_HEAD_DIFF().catch(() => undefined)
}

const handleContextMenu = (event: MouseEvent, tab: IFileState) => {
  if (tab.id) {
    showContextMenu(event, {
      id: tab.id,
      pathname: tab.pathname,
      pinned: pinnedTabIds.value.includes(tab.id),
      canReopenClosed: closedTabs.value.length > 0,
      canCompareWithHead: Boolean(gitStore.isGitRepo && tab.pathname)
    })
  }
}

watch(
  () => currentFile.value?.id,
  () => {
    nextTick(scrollActiveTabIntoView)
  }
)

onMounted(() => {
  bus.on('TABS::close-this', closeTab)
  bus.on('TABS::close-others', closeOthers)
  bus.on('TABS::close-right', closeRight)
  bus.on('TABS::toggle-pin', togglePin)
  bus.on('TABS::reopen-closed', reopenClosed)
  bus.on('TABS::close-saved', closeSaved)
  bus.on('TABS::close-all', closeAll)
  bus.on('TABS::rename', rename)
  bus.on('TABS::copy-path', copyPath)
  bus.on('TABS::show-in-folder', showInFolder)
  bus.on('TABS::compare-with-file', compareWithFile)
  bus.on('TABS::compare-with-head', compareWithHead)
  bus.on('EDITOR_TABS::change-max-width', changeMaxWidth)

  const tabsEl = tabContainer.value
  if (!tabsEl || !tabDropContainer.value) return

  // Allow to scroll through the tabs by mouse wheel or touchpad.
  tabsEl.addEventListener('wheel', handleTabScroll)

  // Allow tab drag and drop to reorder tabs without pulling the dragula bundle.
  tabDrag = setupTabDrag(
    tabDropContainer.value,
    (fromId, toId) => {
      editorStore.EXCHANGE_TABS_BY_ID({
        fromId,
        toId
      })
    },
    (draggingId) => {
      bus.emit('TABS::drag-state', { draggingId })
    }
  )

  // Scroll when dragging a tab to the beginning or end of the tab container.
  autoScroller = autoScroll([tabsEl], {
    margin: 20,
    maxSpeed: 6,
    scrollWhenOutside: false,
    autoScroll: () => {
      return autoScroller!.down && tabDrag?.isDragging()
    }
  })
})

onBeforeUnmount(() => {
  const tabsEl = tabContainer.value
  if (tabsEl) {
    tabsEl.removeEventListener('wheel', handleTabScroll)
  }

  if (autoScroller) {
    // Force destroy
    autoScroller.destroy(true)
  }
  if (tabDrag) {
    tabDrag.destroy()
  }

  // Remove event listeners
  bus.off('TABS::close-this', closeTab)
  bus.off('TABS::close-others', closeOthers)
  bus.off('TABS::close-right', closeRight)
  bus.off('TABS::toggle-pin', togglePin)
  bus.off('TABS::reopen-closed', reopenClosed)
  bus.off('TABS::close-saved', closeSaved)
  bus.off('TABS::close-all', closeAll)
  bus.off('TABS::rename', rename)
  bus.off('TABS::copy-path', copyPath)
  bus.off('TABS::show-in-folder', showInFolder)
  bus.off('TABS::compare-with-file', compareWithFile)
  bus.off('TABS::compare-with-head', compareWithHead)
  bus.off('EDITOR_TABS::change-max-width', changeMaxWidth)
})
</script>

<style scoped>
.close-icon {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin: 0 2px 0 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  cursor: pointer;
  color: var(--icon-secondary);
  transition: opacity var(--motion-fast) ease, color var(--motion-fast) ease, box-shadow var(--motion-fast) ease;
}

.close-icon:focus-visible {
  opacity: 1;
  pointer-events: auto;
  outline: none;
  box-shadow: var(--focus-ring);
}

.close-icon:hover {
  color: var(--icon-primary);
}

.editor-tabs {
  position: relative;
  display: flex;
  flex-direction: row;
  width: 100%;
  min-width: 0;
  height: var(--documentTabsHeight);
  user-select: none;
  box-shadow: none;
  overflow: hidden;
  background: var(--surface-chrome);
  &:hover > .new-file {
    opacity: 1 !important;
  }
}
.scrollable-tabs {
  flex: 1 1 auto;
  min-width: 0;
  height: var(--documentTabsHeight);
  overflow: hidden;
}
.tabs-container {
  min-width: min-content;
  list-style: none;
  margin: 0;
  padding: 0 0 0 16px;
  height: var(--documentTabsHeight);
  position: relative;
  display: flex;
  flex-direction: row;
  overflow-y: hidden;
  z-index: 2;
  &::-webkit-scrollbar:horizontal {
    display: none;
  }
  & > li {
    transition: background-color var(--motion-fast) ease, color var(--motion-fast) ease;
    position: relative;
    padding: 0 8px;
    background: var(--surface-chrome);
    /* Align the active tab underline directly with sidebar rail tokens. */
    &::after {
      content: '';
      position: absolute;
      right: 8px;
      bottom: 0;
      left: 8px;
      height: 2px;
      border-radius: 1px;
      pointer-events: none;
      opacity: 0;
      background: var(--color-accent);
      transition: opacity var(--motion-fast) ease;
    }
    color: var(--text-secondary);
    font-size: var(--font-size-secondary);
    line-height: var(--documentTabsHeight);
    height: var(--documentTabsHeight);
    max-width: 280px;
    display: flex;
    align-items: center;
    &[aria-grabbed='true'] {
      color: var(--text-tertiary) !important;
    }
    & > .close-icon {
      opacity: 0;
      pointer-events: none;
    }
    &:focus-visible {
      outline: none;
      box-shadow: var(--focus-ring);
    }
    &:hover {
      background: var(--surface-hover);
    }
    &:hover > .close-icon {
      opacity: 1;
      pointer-events: auto;
    }
    &:hover > .unsaved-dot {
      display: none;
    }
    & > span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-right: 3px;
    }
    & > .pinned-indicator {
      display: inline-flex;
      align-items: center;
      flex: 0 0 auto;
      margin-right: 3px;
      color: var(--icon-secondary);
    }
    & > .readonly-indicator {
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
      margin-right: 4px;
      color: var(--color-accent-text);
    }
    &.os-readonly > .readonly-indicator {
      color: var(--color-warning-text);
    }
    & > .tab-filename {
      min-width: 0;
    }
    & > .unsaved-dot {
      display: none;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--color-accent);
      flex-shrink: 0;
    }
  }
  & > li.unsaved:not(.active) {
    & > .close-icon {
      opacity: 0;
      pointer-events: none;
    }
    & > .unsaved-dot {
      display: block;
    }
    &:hover > .close-icon {
      opacity: 1;
      pointer-events: auto;
    }
    &:hover > .unsaved-dot {
      display: none;
    }
  }
  & > li.active {
    background: var(--surface-editor);
    color: var(--color-accent);
    &::after {
      opacity: 1;
    }
    font-weight: 500;
    z-index: 3;
    & > .close-icon {
      opacity: 0.7;
    }
    & > .unsaved-dot {
      display: none;
    }
  }
}
.editor-tabs > .new-file,
.editor-tabs > .split-open-icon-btn {
  appearance: none;
  flex: 0 0 var(--documentTabsHeight);
  width: var(--documentTabsHeight);
  height: var(--documentTabsHeight);
  border: 0;
  border-right: none;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--icon-secondary);
  font: inherit;
  /* The reference keeps a quiet but discoverable affordance visible. */
  opacity: 1;
  &.always-visible {
    opacity: 1;
  }
  &:focus-visible {
    outline: none;
    opacity: 1;
    box-shadow: var(--focus-ring);
  }
}

.editor-tabs > .new-file:hover,
.editor-tabs > .split-open-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
  transition: background-color var(--motion-fast) ease, color var(--motion-fast) ease;
}

.editor-tabs > .new-file:hover > svg {
  fill: var(--color-accent);
}

.editor-tabs > .split-open-icon-btn:hover > svg {
  color: var(--color-accent);
}

.tab-dragging {
  opacity: 0.8;
  cursor: grabbing;
}

.tab-drop-before {
  border-left-color: var(--color-accent);
  opacity: 0.2;
}

.split-controls-capsule {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  align-self: center;
  gap: 2px;
  height: 26px;
  padding: 2px;
  margin-right: 6px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
}

.split-capsule-btn,
.split-capsule-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 20px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--motion-fast) ease, color var(--motion-fast) ease;
}

.split-capsule-btn:hover,
.split-capsule-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.split-capsule-btn.is-active {
  background: var(--color-accent-selected);
  color: var(--color-accent-text);
  font-weight: 600;
}

.split-capsule-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tab-save-error-indicator {
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
  color: var(--color-danger-text);
  margin-left: 4px;
}

.tab-saving-indicator {
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
  color: var(--text-secondary);
  margin-left: 4px;
}

.tab-untitled-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  border: 1px dashed var(--text-secondary);
  margin-left: 6px;
}

.split-capsule-btn:focus-visible,
.split-capsule-close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
