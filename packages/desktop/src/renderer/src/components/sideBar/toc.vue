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
        <span
          class="el-tree-node__label"
          :class="['toc-node-label', { 'is-active': data.slug === activeTocSlug }]"
          :aria-current="data.slug === activeTocSlug ? 'location' : undefined"
          data-testid="toc-node-label"
        >
          {{ data.label }}
        </span>
      </template>
    </el-tree>
    <toc-virtualized
      v-else-if="filteredToc.length"
      :nodes="filteredToc"
      :expanded-keys="expandedKeys"
      :active-toc-slug="activeTocSlug"
      :word-wrap="wordWrapInToc"
      @node-click="handleClick"
      @node-expand="onExpand"
      @node-collapse="onCollapse"
    />
    <div
      v-else
      class="toc-empty"
    >
      {{ searchQuery ? t('sideBar.toc.noMatches') : t('sideBar.toc.empty') }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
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

const { toc, activeTocSlug, currentFile } = storeToRefs(editorStore)
const { wordWrapInToc } = storeToRefs(preferencesStore)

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
  gap: 6px;
  margin: 10px 10px 8px 10px;
}

.side-bar-toc .toc-toolbar .el-input {
  min-width: 0;
  flex: 1;
}

.side-bar-toc .toc-toolbar-actions {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
}

.side-bar-toc .toc-toolbar-button {
  width: 24px;
  height: 24px;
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

.side-bar-toc .toc-node-label {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: var(--radius-sm);
  transition: background-color var(--motion-fast), color var(--motion-fast);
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
