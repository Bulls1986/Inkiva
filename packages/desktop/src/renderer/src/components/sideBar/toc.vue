<template>
  <div
    class="side-bar-toc"
    :class="[
      {
        'side-bar-toc-overflow': !wordWrapInToc,
        'side-bar-toc-wordwrap': wordWrapInToc,
        'side-bar-toc--pinned-right': pinnedRight
      }
    ]"
    :data-outline-host="pinnedRight ? 'right' : 'left'"
  >
    <div
      v-if="pinnedRight"
      class="toc-pinned-header"
      data-testid="right-outline-header"
    >
      <span class="toc-pinned-title">{{ t('sideBar.toc.pinnedTitle') }}</span>
      <button
        type="button"
        class="toc-toolbar-button toc-pin-btn is-pinned"
        data-testid="right-outline-unpin-btn"
        :title="t('sideBar.toc.unpinRight')"
        :aria-label="t('sideBar.toc.unpinRight')"
        @click="togglePinOutlineRight"
      >
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M5 2h6l-1 4 2 2H4l2-2-1-4Z" />
          <path d="M8 8v6" />
        </svg>
      </button>
    </div>
    <div class="toc-toolbar">
      <el-input
        v-model="searchQuery"
        data-testid="toc-search"
        size="small"
        clearable
        :aria-label="t('sideBar.toc.search')"
        :placeholder="t('sideBar.toc.search')"
      />
      <div class="toc-toolbar-actions">
        <button
          v-if="!pinnedRight && canPinRight"
          type="button"
          class="toc-toolbar-button toc-pin-btn"
          data-testid="toc-pin-right-btn"
          :disabled="!canPinRight"
          :title="t('sideBar.toc.pinRight')"
          :aria-label="t('sideBar.toc.pinRight')"
          @click="togglePinOutlineRight"
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 2h6l-1 4 2 2H4l2-2-1-4Z" />
            <path d="M8 8v6" />
          </svg>
        </button>
        <button
          type="button"
          class="toc-toolbar-button toc-toolbar-icon-button"
          data-testid="toc-fold-all-sections"
          :title="t('sideBar.toc.foldAllSections', { shortcut: foldAllShortcut })"
          :aria-label="t('sideBar.toc.foldAllSections', { shortcut: foldAllShortcut })"
          @click="foldAllSectionsInEditor"
        >
          <svg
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
            <path d="M4 5l4 3 4-3" />
            <path d="M4 11l4-3 4 3" />
          </svg>
        </button>
        <button
          type="button"
          class="toc-toolbar-button toc-toolbar-icon-button"
          data-testid="toc-unfold-all-sections"
          :title="t('sideBar.toc.unfoldAllSections', { shortcut: unfoldAllShortcut })"
          :aria-label="t('sideBar.toc.unfoldAllSections', { shortcut: unfoldAllShortcut })"
          @click="unfoldAllSectionsInEditor"
        >
          <svg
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
            <path d="M4 7l4-3 4 3" />
            <path d="M4 9l4 3 4-3" />
          </svg>
        </button>
        <span
          class="toc-toolbar-divider"
          aria-hidden="true"
        />
        <button
          type="button"
          class="toc-toolbar-button"
          data-testid="toc-expand-all"
          :title="t('sideBar.toc.expandAll')"
          :aria-label="t('sideBar.toc.expandAll')"
          @click="expandAll"
        >
          +
        </button>
        <button
          type="button"
          class="toc-toolbar-button"
          data-testid="toc-collapse-all"
          :title="t('sideBar.toc.collapseAll')"
          :aria-label="t('sideBar.toc.collapseAll')"
          @click="collapseAll"
        >
          −
        </button>
      </div>
    </div>
    <el-tree
      v-if="filteredToc.length && !shouldVirtualize"
      ref="treeRef"
      :data="filteredToc"
      node-key="key"
      :default-expanded-keys="expandedKeys"
      :props="defaultProps"
      :expand-on-click-node="false"
      :indent="10"
      :icon="ArrowRight"
      @node-click="handleClick"
      @node-expand="onExpand"
      @node-collapse="onCollapse"
    >
      <template #default="{ data }">
        <div
          class="toc-node-row"
          @contextmenu.prevent="openNodeContextMenu($event, data)"
        >
          <span
            class="el-tree-node__label"
            :class="['toc-node-label', { 'is-active': data.slug === activeTocSlug }]"
            :aria-current="data.slug === activeTocSlug ? 'location' : undefined"
            data-testid="toc-node-label"
          >
            {{ data.label }}
          </span>
          <button
            v-if="isSectionCollapsed(data.key)"
            type="button"
            class="toc-node-folded-badge"
            data-testid="toc-node-folded-badge"
            :title="t('sideBar.toc.foldedInEditor', { shortcut: toggleFoldShortcut })"
            :aria-label="t('sideBar.toc.foldedInEditor', { shortcut: toggleFoldShortcut })"
            @mousedown.prevent.stop
            @click.stop="setSectionCollapsed(data.slug, false)"
          >
            <svg
              viewBox="0 0 16 16"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6 4l4 4-4 4" />
            </svg>
          </button>
          <button
            v-else-if="isSectionCollapsible(data.key)"
            type="button"
            class="toc-node-fold-btn"
            data-testid="toc-node-fold-btn"
            :title="t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })"
            :aria-label="t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })"
            @mousedown.prevent.stop
            @click.stop="setSectionCollapsed(data.slug, true)"
          >
            <svg
              viewBox="0 0 16 16"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M4 6l4 4 4-4" />
            </svg>
          </button>
        </div>
      </template>
    </el-tree>
    <toc-virtualized
      v-else-if="filteredToc.length"
      :nodes="filteredToc"
      :expanded-keys="expandedKeys"
      :active-toc-slug="activeTocSlug"
      :word-wrap="wordWrapInToc"
      :heading-collapse-by-slug="headingCollapseBySlug"
      @node-click="handleClick"
      @node-expand="onExpand"
      @node-collapse="onCollapse"
      @set-section-collapsed="({ slug, collapsed }) => setSectionCollapsed(slug, collapsed)"
      @node-contextmenu="({ event, data }) => openNodeContextMenu(event, data)"
    />
    <div
      v-else
      class="toc-empty"
    >
      {{ searchQuery ? t('sideBar.toc.noMatches') : t('sideBar.toc.empty') }}
    </div>
    <div
      v-if="contextMenuState"
      class="toc-context-menu"
      data-testid="toc-node-context-menu"
      :style="{ left: `${contextMenuState.x}px`, top: `${contextMenuState.y}px` }"
      @mousedown.stop
      @click.stop
    >
      <button
        type="button"
        class="toc-context-menu-item"
        data-testid="toc-context-fold-toggle"
        @click="handleContextFoldToggle"
      >
        {{
          contextMenuState.collapsed
            ? t('sideBar.toc.unfoldSectionInEditor', { shortcut: toggleFoldShortcut })
            : t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })
        }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { deriveKeyedToc, type KeyedTocNode } from '@/util/tocKeys'
import { filterTocTree, getExpandableTocKeys } from '@/util/tocOutline'
import { countTocRows } from '@/util/tocVirtualization'
import TocVirtualized from './tocVirtualized.vue'
import bus from '../../bus'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { ArrowRight } from '@element-plus/icons-vue'

const props = withDefaults(
  defineProps<{
    pinnedRight?: boolean
  }>(),
  { pinnedRight: false }
)

const { t } = useI18n()

const editorStore = useEditorStore()
const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()

const { dualLayout } = storeToRefs(layoutStore)
const canPinRight = computed(() => dualLayout.value.canPinRight)

const togglePinOutlineRight = (): void => {
  const nextPinned = !props.pinnedRight
  if (nextPinned && !canPinRight.value) return
  layoutStore.SET_LAYOUT({
    pinOutlineRight: nextPinned,
    ...(nextPinned && canPinRight.value && layoutStore.rightColumn === 'toc'
      ? { rightColumn: 'files' }
      : {}),
    ...(!nextPinned && !layoutStore.showSideBar ? { rightColumn: 'toc', showSideBar: true } : {})
  })
  layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
}

const defaultProps = {
  children: 'children',
  label: 'label'
}

const { toc, activeTocSlug, currentFile, headingCollapseBySlug } = storeToRefs(editorStore)
const { wordWrapInToc } = storeToRefs(preferencesStore)

const isMac = typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
const toggleFoldShortcut = isMac ? '⌘⌥[' : 'Ctrl+['
const foldAllShortcut = isMac ? '⌘⌥⇧[' : 'Ctrl+Alt+Shift+['
const unfoldAllShortcut = isMac ? '⌘⌥⇧]' : 'Ctrl+Alt+Shift+]'

const isSectionCollapsed = (key: unknown): boolean =>
  typeof key === 'string' && Boolean(headingCollapseBySlug.value[key]?.collapsed)

const isSectionCollapsible = (key: unknown): boolean =>
  typeof key === 'string' && Boolean(headingCollapseBySlug.value[key]?.collapsible)

const setSectionCollapsed = (slug: unknown, collapsed: boolean): void => {
  if (typeof slug !== 'string' || !slug) return
  bus.emit('view:set-heading-collapsed', { slug, collapsed })
}

const foldAllSectionsInEditor = (): void => {
  bus.emit('view:fold-all')
}

const unfoldAllSectionsInEditor = (): void => {
  bus.emit('view:unfold-all')
}

const contextMenuState = ref<{ slug: string; collapsed: boolean; x: number; y: number } | null>(null)

const closeContextMenu = (): void => {
  contextMenuState.value = null
}

const openNodeContextMenu = (event: MouseEvent, data: { key?: unknown; slug?: unknown }): void => {
  if (
    typeof data.key !== 'string' ||
    typeof data.slug !== 'string' ||
    !data.slug ||
    !isSectionCollapsible(data.key)
  ) {
    closeContextMenu()
    return
  }
  contextMenuState.value = {
    slug: data.slug,
    collapsed: isSectionCollapsed(data.key),
    x: event.clientX,
    y: event.clientY
  }
}

const handleContextFoldToggle = (): void => {
  const current = contextMenuState.value
  if (!current) return
  setSectionCollapsed(current.slug, !current.collapsed)
  closeContextMenu()
}

const handleGlobalKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') closeContextMenu()
}

onMounted(() => {
  window.addEventListener('click', closeContextMenu)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('click', closeContextMenu)
  window.removeEventListener('keydown', handleGlobalKeydown)
})

const searchQuery = ref('')
type TocTreeNode = {
  expand: () => void
  collapse: () => void
}

type TocTree = {
  getNode?: (key: string) => TocTreeNode | null
}

const treeRef = ref<TocTree | null>(null)

// Stable per-node key so el-tree preserves the user's expand/collapse state
// across content edits (#3028) and tab switches (#3791). See deriveKeyedToc.
const keyedToc = computed<KeyedTocNode[]>(() => deriveKeyedToc(toc.value))
const filteredToc = computed<KeyedTocNode[]>(() => filterTocTree(keyedToc.value, searchQuery.value))

// Track which headings the user collapsed, by stable key (#3028). Headings are
// expanded by default; a collapse is remembered here.
const collapsedKeys = ref<Set<string>>(new Set())

const persistCollapsedKeys = (keys: Set<string>): void => {
  collapsedKeys.value = keys
  editorStore.SET_TOC_COLLAPSED_KEYS([...keys])
}

watch(
  () => currentFile.value?.id,
  () => {
    collapsedKeys.value = new Set(currentFile.value?.tocCollapsedKeys ?? [])
  },
  { immediate: true }
)

const onCollapse = (data: { key?: string }): void => {
  if (!data.key) return
  persistCollapsedKeys(new Set(collapsedKeys.value).add(data.key))
}

const onExpand = (data: { key?: string }): void => {
  if (!data.key) return
  const next = new Set(collapsedKeys.value)
  next.delete(data.key)
  persistCollapsedKeys(next)
}

// The set el-tree should have expanded: every node that is neither collapsed
// nor inside a collapsed ancestor. On each content edit el-tree rebuilds and
// re-applies these keys, so binding the *correct* set makes it paint the right
// state directly — instead of expanding everything and then collapsing, which
// flickered.
const expandedKeys = computed<string[]>(() => {
  if (searchQuery.value.trim()) return getExpandableTocKeys(filteredToc.value)

  const keys: string[] = []
  const walk = (nodes: KeyedTocNode[], hiddenByAncestor: boolean): void => {
    for (const node of nodes) {
      const collapsed = hiddenByAncestor || collapsedKeys.value.has(node.key)
      if (!collapsed) keys.push(node.key)
      walk(node.children, collapsed)
    }
  }
  walk(filteredToc.value, false)
  return keys
})

const shouldVirtualize = computed(() =>
  countTocRows(filteredToc.value, new Set(expandedKeys.value)) > 300
)

watch(
  expandedKeys,
  async (keys) => {
    await nextTick()
    const tree = treeRef.value
    if (!tree?.getNode) return

    const expanded = new Set(keys)
    for (const key of getExpandableTocKeys(filteredToc.value)) {
      const node = tree.getNode(key)
      if (!node) continue
      if (expanded.has(key)) node.expand()
      else node.collapse()
    }
  },
  { flush: 'post' }
)

const expandAll = (): void => {
  persistCollapsedKeys(new Set())
}

const collapseAll = (): void => {
  const topLevelKeys = new Set(keyedToc.value.map((node) => node.key))
  persistCollapsedKeys(
    new Set(getExpandableTocKeys(keyedToc.value).filter((key) => !topLevelKeys.has(key)))
  )
}

const handleClick = (data: { slug?: unknown }): void => {
  // editor.vue builds a CSS selector with `#${slug}` — bail out if the
  // node has no slug (e.g. unsluggable headings) to avoid emitting
  // `undefined` / non-string payloads and producing `#undefined` selectors.
  if (typeof data.slug !== 'string' || data.slug.length === 0) return
  editorStore.UPDATE_ACTIVE_TOC(data.slug)
  bus.emit('scroll-to-header', data.slug)
}
</script>

<style>
.side-bar-toc {
  height: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
}

.side-bar-toc .toc-pinned-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: var(--workspace-header-height);
  padding: 0 12px;
  border-bottom: 1px solid var(--border-subtle);
  flex: 0 0 auto;
}

.side-bar-toc .toc-pinned-title {
  font-size: var(--font-ui-sm);
  font-weight: 650;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side-bar-toc .toc-pin-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.side-bar-toc .toc-pin-btn.is-pinned {
  color: var(--color-accent);
}

.side-bar-toc .toc-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 10px 8px 8px 8px;
  overflow: hidden;
}

.side-bar-toc .toc-toolbar .el-input {
  min-width: 0;
  flex: 1 1 0;
}

.side-bar-toc .toc-toolbar-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 1px;
}

.side-bar-toc .toc-toolbar-divider {
  width: 1px;
  height: 14px;
  margin: 0 2px;
  background: var(--border-default);
}

.side-bar-toc .toc-toolbar-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.side-bar-toc .toc-toolbar-button {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  color: var(--icon-secondary);
  background: transparent;
  cursor: pointer;
  font-size: 17px;
  line-height: 1;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.side-bar-toc .toc-toolbar-button:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.side-bar-toc .toc-empty {
  padding: 20px 25px;
  color: var(--text-secondary);
  opacity: 0.7;
  font-size: 13px;
}

.side-bar-toc .toc-node-row {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  padding-right: 4px;
}

.side-bar-toc .toc-node-label {
  display: block;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: var(--radius-sm);
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.side-bar-toc .toc-node-folded-badge,
.side-bar-toc .toc-node-fold-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast), opacity var(--motion-fast);
}

.side-bar-toc .toc-node-folded-badge {
  color: var(--toc-folded-badge-color, var(--color-accent));
  background: var(--toc-folded-badge-bg, var(--color-accent-soft));
}

.side-bar-toc .toc-node-fold-btn {
  color: var(--icon-secondary);
  background: transparent;
  opacity: 0;
}

.side-bar-toc .el-tree-node__content:hover .toc-node-fold-btn,
.side-bar-toc .toc-node-fold-btn:focus-visible {
  opacity: 1;
}

.side-bar-toc .toc-node-fold-btn:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.side-bar-toc .toc-context-menu {
  position: fixed;
  z-index: var(--z-floating, 100);
  min-width: 180px;
  padding: 4px;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--elevation-floating);
}

.side-bar-toc .toc-context-menu-item {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-ui-sm);
  text-align: left;
  cursor: pointer;
}

.side-bar-toc .toc-context-menu-item:hover {
  background: var(--surface-hover);
}

.side-bar-toc .toc-node-label.is-active {
  color: var(--text-primary);
  background: var(--color-accent-soft);
  font-weight: 600;
}

.side-bar-toc-wordwrap .toc-node-label {
  overflow: visible;
  overflow-wrap: anywhere;
  white-space: normal;
}

.side-bar-toc .el-tree-node {
  margin-top: 8px;
}

.side-bar-toc .el-tree {
  background: transparent;
  color: var(--text-secondary);
}

.side-bar-toc .el-tree-node:focus > .el-tree-node__content {
  background-color: var(--surface-hover);
}

.side-bar-toc .el-tree-node__content:hover {
  background: var(--surface-hover);
}

.side-bar-toc .el-tree-node:focus-visible > .el-tree-node__content,
.side-bar-toc .el-tree-node__content:focus-visible {
  outline: 2px solid var(--color-accent-focus);
  outline-offset: -2px;
}

.side-bar-toc > li {
  font-size: 14px;
  margin-bottom: 15px;
  cursor: pointer;
}
.side-bar-toc-overflow {
  overflow: auto;
}
.side-bar-toc-wordwrap {
  overflow-x: hidden;
  overflow-y: auto;
}

.side-bar-toc-wordwrap .el-tree-node__content {
  white-space: normal;
  height: auto;
  min-height: 26px;
}
</style>
