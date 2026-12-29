<template>
  <div
    ref="rootRef"
    class="side-bar-toc"
    :class="[
      {
        'side-bar-toc-overflow': !wordWrapInToc,
        'side-bar-toc-wordwrap': wordWrapInToc,
        'side-bar-toc--pinned-right': pinnedRight,
        'is-reordering': dragState.isDragging,
        'toc-pointer-focus': isPointerFocus
      }
    ]"
    :data-outline-host="pinnedRight ? 'right' : 'left'"
    :aria-label="t('outlineNav.title')"
    @pointerdown.capture="handleOutlinePointerDown"
    @mousedown="handleOutlineMouseDown"
    @click.capture="handleOutlineClickCapture"
    @keydown.capture="handleOutlineKeydown"
    @focusout="handleOutlineFocusOut"
  >
    <div
      v-if="pinnedRight"
      class="toc-pinned-header"
      data-testid="right-outline-header"
    >
      <span class="toc-pinned-title">{{ t('outlineNav.title') }}</span>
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
        :aria-label="t('outlineNav.filterPlaceholder')"
        :placeholder="t('outlineNav.filterPlaceholder')"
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
          data-testid="toc-expand-all"
          :class="{ 'is-disabled': toolbarFoldState.allExpanded }"
          :aria-disabled="toolbarFoldState.allExpanded ? 'true' : undefined"
          :title="expandAllTooltip"
          :aria-label="expandAllTooltip"
          @click="expandAll"
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.45"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M4.5 6.5L8 3.5l3.5 3" />
            <path d="M4.5 9.5L8 12.5l3.5-3" />
          </svg>
        </button>
        <button
          type="button"
          class="toc-toolbar-button toc-toolbar-icon-button"
          data-testid="toc-collapse-all"
          :class="{ 'is-disabled': toolbarFoldState.allCollapsed }"
          :aria-disabled="toolbarFoldState.allCollapsed ? 'true' : undefined"
          :title="collapseAllTooltip"
          :aria-label="collapseAllTooltip"
          @click="collapseAll"
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.45"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M4.5 4.2L8 7.2l3.5-3" />
            <path d="M4.5 11.8L8 8.8l3.5 3" />
          </svg>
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
      :indent="12"
      @node-click="handleClick"
    >
      <template #default="{ data }">
        <span
          v-if="data.slug === activeTocSlug"
          class="toc-active-indicator"
          aria-hidden="true"
        />
        <button
          v-if="isNodeCollapsible(data)"
          type="button"
          class="toc-toggle-slot"
          :class="{
            'is-collapsed': isVisualCollapsed(data),
            'is-leaf-foldable': data.children.length === 0
          }"
          data-testid="toc-node-toggle"
          :title="nodeToggleTooltip(data)"
          :aria-label="nodeToggleTooltip(data)"
          :aria-expanded="!isVisualCollapsed(data)"
          @mousedown.prevent.stop
          @click.stop="toggleNodeCollapse(data)"
        >
          <span
            class="toc-toggle-chevron"
            aria-hidden="true"
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M4.5 2.5L8 6l-3.5 3.5" />
            </svg>
          </span>
        </button>
        <span
          v-else
          class="toc-toggle-placeholder"
          aria-hidden="true"
        >
          <span class="toc-empty-dot" />
        </span>
        <span
          class="el-tree-node__label"
          :class="[
            'toc-node-label',
            {
              'is-active': data.slug === activeTocSlug,
              'toc-node-label--empty': isEmptyTocLabel(data.label)
            }
          ]"
          :data-toc-key="data.key"
          :aria-current="data.slug === activeTocSlug ? 'location' : undefined"
          data-testid="toc-node-label"
          @contextmenu.prevent="openNodeContextMenu($event, data)"
        >
          {{ formatTocLabel(data.label) }}
        </span>
        <span
          v-if="outlineHeatmapEnabled"
          class="toc-heat-track"
          data-testid="toc-heat-track"
          aria-hidden="true"
        >
          <span
            class="toc-heat-fill"
            :style="{ width: `${tocHeatWidth(data.label)}%` }"
          />
        </span>
        <button
          v-if="isVisualCollapsed(data)"
          type="button"
          class="toc-folded-pill"
          :class="{ 'is-body-only': getDescendantCount(data.key) === 0 }"
          data-testid="toc-node-folded-pill"
          :title="nodePillTooltip(data)"
          :aria-label="nodePillTooltip(data)"
          @mousedown.prevent.stop
          @click.stop="setNodeCollapsed(data, false)"
        >
          {{ formatTocFoldedPill(getDescendantCount(data.key)) }}
        </button>
      </template>
    </el-tree>
    <toc-virtualized
      v-else-if="filteredToc.length"
      ref="virtualTreeRef"
      :nodes="filteredToc"
      :expanded-keys="expandedKeys"
      :active-toc-slug="activeTocSlug"
      :word-wrap="wordWrapInToc"
      :heading-collapse-by-slug="headingCollapseBySlug"
      :descendant-counts="descendantCountByKey"
      :source-code="Boolean(sourceCode)"
      :search-active="isSearchActive"
      :reorder-disabled="isReorderDisabled"
      :is-reordering="dragState.isDragging"
      :drag-source-key="dragState.sourceKey"
      :drop-target-key="dragState.dropStatus === 'noop' ? null : dragState.targetKey"
      :drop-position="dragState.dropStatus === 'valid' ? dragState.position : null"
      :drop-invalid="dragState.dropStatus === 'invalid'"
      :pointer-focus="isPointerFocus"
      :empty-heading-label="t('sideBar.toc.emptyHeading')"
      :editor-host="editorHost"
      @node-click="handleClick"
      @node-expand="onExpand"
      @node-collapse="onCollapse"
      @set-section-collapsed="({ slug, collapsed }) => setSectionCollapsed(slug, collapsed)"
      @node-contextmenu="({ event, data }) => openNodeContextMenu(event, data)"
      @keyboard-reorder="handleVirtualKeyboardReorder"
    />
    <div
      v-else
      class="toc-empty sb-nav-outline-empty"
      data-testid="toc-empty-state"
    >
      <template v-if="searchQuery">
        {{ t('sideBar.toc.noMatches') }}
      </template>
      <template v-else>
        <div class="sb-nav-outline-empty-title">
          {{ t('outlineNav.emptyTitle') }}
        </div>
        <p class="sb-nav-outline-empty-desc">
          {{ t('outlineNav.emptyDescription') }}
        </p>
      </template>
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
        v-if="contextMenuState.canFold"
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
      <div
        v-if="contextMenuState.canFold"
        class="toc-context-menu-divider"
      />
      <button
        type="button"
        class="toc-context-menu-item"
        data-testid="toc-context-promote-headings"
        :disabled="isReadOnlyDocument"
        @click="handleContextShiftHeadings('promote')"
      >
        {{ t('sideBar.toc.promoteAllHeadings') }}
      </button>
      <button
        type="button"
        class="toc-context-menu-item"
        data-testid="toc-context-demote-headings"
        :disabled="isReadOnlyDocument"
        @click="handleContextShiftHeadings('demote')"
      >
        {{ t('sideBar.toc.demoteAllHeadings') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useEditorStore } from '@/store/editor'
import { buildNavigationAnchor, useNavigationHistoryStore } from '@/store/navigationHistory'
import { isImeComposing } from '@/components/common/inputGuards'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { outlineHeatmapSignal } from '@/store/outlineStudioSignals'
import { deriveKeyedToc, type KeyedTocNode } from '@/util/tocKeys'
import {
  buildTocDescendantCounts,
  buildTocNodeMap,
  computeTocToolbarFoldState,
  computeUnifiedExpandedKeys,
  filterTocTree,
  formatTocFoldedPill,
  getExpandableTocKeys,
  isTocNodeCollapsible
} from '@/util/tocOutline'
import {
  computeEdgeAutoScrollVelocity,
  computeKeyboardMoveTarget,
  computeTocDropAction,
  findTocNodeKeyBySlug,
  flattenTocTree,
  isTocReorderDisabled,
  resolveBottomBlankDropTarget,
  TOC_DRAG_THRESHOLD_PX,
  type TocDropPosition
} from '@/util/tocReorder'
import { countTocRows } from '@/util/tocVirtualization'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import TocVirtualized from './tocVirtualized.vue'
import bus from '../../bus'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'

const props = withDefaults(
  defineProps<{
    pinnedRight?: boolean
    editorHost?: EditorHostPort | null
  }>(),
  { pinnedRight: false, editorHost: null }
)

const { t } = useI18n()

const editorStore = useEditorStore()
const navStore = useNavigationHistoryStore()
const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()

const toStoreTocItems = (items: readonly ReturnType<EditorHostPort['getTOC']>[number][]) =>
  items.map((item) => ({
    content: item.content,
    lvl: item.lvl,
    slug: item.slug,
    githubSlug: item.slug,
    blockIndex: item.blockIndex
  }))

let disposeHostOutline: (() => void) | null = null
const syncTocFromEditorHost = (host: EditorHostPort | null): void => {
  if (disposeHostOutline) {
    disposeHostOutline()
    disposeHostOutline = null
  }
  if (!host) return
  editorStore.UPDATE_TOC(toStoreTocItems(host.getTOC()), true)
  const maybeObservable = host as EditorHostPort & {
    onOutlineChange?: (listener: (entries: readonly ReturnType<EditorHostPort['getTOC']>[number][]) => void) => () => void
  }
  if (typeof maybeObservable.onOutlineChange === 'function') {
    disposeHostOutline = maybeObservable.onOutlineChange((entries) => {
      editorStore.UPDATE_TOC(toStoreTocItems(entries), false)
    })
  }
}

watch(
  () => props.editorHost,
  (host) => {
    syncTocFromEditorHost(host)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (disposeHostOutline) {
    disposeHostOutline()
    disposeHostOutline = null
  }
})
type OutlineStudioStore = ReturnType<typeof import('@/store/outlineStudio')['useOutlineStudioStore']>
const outlineHeatmapEnabled = computed(() => outlineHeatmapSignal.value)
const outlineStudioStoreRef = shallowRef<OutlineStudioStore | null>(null)
watch(outlineHeatmapEnabled, (enabled) => {
  if (!enabled || outlineStudioStoreRef.value) return
  import('@/store/outlineStudio')
    .then(({ useOutlineStudioStore }) => {
      outlineStudioStoreRef.value = useOutlineStudioStore()
    })
    .catch(() => undefined)
})
const tocHeatWidth = (label: unknown): number => {
  const store = outlineStudioStoreRef.value
  if (!store) return 12
  const title = typeof label === 'string' ? label.trim() : ''
  const hit = store.outlineParse.flatChapters.find((c) => c.title === title)
  if (!hit) return 12
  return store.chapterHeatmapPercentById[hit.id] ?? 12
}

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
const { wordWrapInToc, sourceCode } = storeToRefs(preferencesStore)

const rootRef = ref<HTMLElement | null>(null)
const isPointerFocus = ref(false)
const virtualTreeRef = ref<{
  revealAndFocusSlug: (slug: unknown, shouldFocus?: boolean) => boolean
  getScrollContainer: () => HTMLElement | null
} | null>(null)

const isEmptyTocLabel = (label: unknown): boolean =>
  typeof label !== 'string' || label.trim().length === 0

const formatTocLabel = (label: unknown): string => {
  if (typeof label === 'string' && label.trim().length > 0) return label
  return t('sideBar.toc.emptyHeading')
}

const isMac = typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
const toggleFoldShortcut = isMac ? '⌘⌥[' : 'Ctrl+['
const foldAllShortcut = isMac ? '⌘⌥⇧[' : 'Ctrl+Alt+Shift+['
const unfoldAllShortcut = isMac ? '⌘⌥⇧]' : 'Ctrl+Alt+Shift+]'

const isSectionCollapsed = (key: unknown): boolean =>
  typeof key === 'string' && Boolean(headingCollapseBySlug.value[key]?.collapsed)

const setSectionCollapsed = (slug: unknown, collapsed: boolean): void => {
  if (typeof slug !== 'string' || !slug) return
  bus.emit('view:set-heading-collapsed', { slug, collapsed })
}

const isReadOnlyDocument = computed(() =>
  Boolean(currentFile.value?.isReadOnly || currentFile.value?.isLocked)
)

const contextMenuState = ref<{
  slug: string
  collapsed: boolean
  canFold: boolean
  x: number
  y: number
} | null>(null)

const closeContextMenu = (): void => {
  contextMenuState.value = null
}

const openNodeContextMenu = (
  event: MouseEvent,
  data: { key?: unknown; slug?: unknown; children?: readonly unknown[] }
): void => {
  const canFold =
    !sourceCode.value &&
    typeof data.key === 'string' &&
    typeof data.slug === 'string' &&
    Boolean(data.slug) &&
    isNodeCollapsible(data)
  if (!canFold && toc.value.length === 0) {
    closeContextMenu()
    return
  }
  contextMenuState.value = {
    slug: typeof data.slug === 'string' ? data.slug : '',
    collapsed: typeof data.key === 'string' ? isSectionCollapsed(data.key) : false,
    canFold,
    x: event.clientX,
    y: event.clientY
  }
}

const handleContextFoldToggle = (): void => {
  const current = contextMenuState.value
  if (!current || !current.canFold) return
  setSectionCollapsed(current.slug, !current.collapsed)
  closeContextMenu()
}

const handleContextShiftHeadings = (direction: 'promote' | 'demote'): void => {
  if (isReadOnlyDocument.value) return
  bus.emit('editor:shift-headings', { direction, scope: 'document' })
  closeContextMenu()
}

const handleGlobalKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') closeContextMenu()
}

onMounted(() => {
  window.addEventListener('click', closeContextMenu)
  window.addEventListener('keydown', handleGlobalKeydown)
  nextTick(() => {
    syncElTreeRowClasses()
  })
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
const isSearchActive = computed(() => searchQuery.value.trim().length > 0)
const filteredToc = computed<KeyedTocNode[]>(() => filterTocTree(keyedToc.value, searchQuery.value))
const descendantCountByKey = computed(() => buildTocDescendantCounts(keyedToc.value))
const nodeByKey = computed(() => buildTocNodeMap(keyedToc.value))

// Source-mode fallback only: track outline-only collapsed keys when Muya body
// collapse is inactive. In WYSIWYG mode, headingCollapseBySlug is the sole truth.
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

const getDescendantCount = (key: unknown): number =>
  typeof key === 'string' ? (descendantCountByKey.value.get(key) ?? 0) : 0

const isNodeCollapsible = (data: { key?: unknown; children?: readonly unknown[] }): boolean => {
  if (typeof data.key !== 'string') return false
  return isTocNodeCollapsible(
    { key: data.key, children: Array.isArray(data.children) ? data.children : [] },
    { sourceCode: Boolean(sourceCode.value), headingCollapseBySlug: headingCollapseBySlug.value }
  )
}

const isNodeCollapsed = (key: unknown): boolean => {
  if (typeof key !== 'string') return false
  return sourceCode.value ? collapsedKeys.value.has(key) : isSectionCollapsed(key)
}

const isVisualCollapsed = (data: { key?: unknown }): boolean =>
  !isSearchActive.value && isNodeCollapsed(data.key)

const setNodeCollapsed = (
  data: { key?: unknown; slug?: unknown },
  collapsed: boolean
): void => {
  if (sourceCode.value) {
    if (typeof data.key !== 'string' || !data.key) return
    const next = new Set(collapsedKeys.value)
    if (collapsed) next.add(data.key)
    else next.delete(data.key)
    persistCollapsedKeys(next)
    return
  }
  setSectionCollapsed(data.slug, collapsed)
}

const toggleNodeCollapse = (data: { key?: unknown; slug?: unknown }): void => {
  setNodeCollapsed(data, !isVisualCollapsed(data))
}

const toolbarFoldState = computed(() =>
  computeTocToolbarFoldState(keyedToc.value, {
    sourceCode: Boolean(sourceCode.value),
    headingCollapseBySlug: headingCollapseBySlug.value,
    sourceCollapsedKeys: collapsedKeys.value
  })
)

const expandAllTooltip = computed(() =>
  sourceCode.value
    ? t('sideBar.toc.expandAll')
    : t('sideBar.toc.expandAllWithShortcut', { shortcut: unfoldAllShortcut })
)

const collapseAllTooltip = computed(() =>
  sourceCode.value
    ? t('sideBar.toc.collapseAll')
    : t('sideBar.toc.collapseAllWithShortcut', { shortcut: foldAllShortcut })
)

const nodeToggleTooltip = (data: { key?: unknown }): string => {
  const collapsed = isVisualCollapsed(data)
  if (sourceCode.value) {
    return collapsed ? t('sideBar.toc.expandAll') : t('sideBar.toc.collapseAll')
  }
  return collapsed
    ? t('sideBar.toc.unfoldSectionInEditor', { shortcut: toggleFoldShortcut })
    : t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })
}

const nodePillTooltip = (data: { key?: unknown }): string => {
  const count = getDescendantCount(data.key)
  if (count > 0) {
    return t('sideBar.toc.collapsedDescendantsPill', { count })
  }
  return t('sideBar.toc.collapsedBodyPill')
}

const expandedKeys = computed<string[]>(() =>
  computeUnifiedExpandedKeys(filteredToc.value, {
    searchQuery: searchQuery.value,
    sourceCode: Boolean(sourceCode.value),
    headingCollapseBySlug: headingCollapseBySlug.value,
    sourceCollapsedKeys: collapsedKeys.value
  })
)

const shouldVirtualize = computed(() =>
  countTocRows(filteredToc.value, new Set(expandedKeys.value)) > 300
)

watch(
  [filteredToc, expandedKeys],
  async ([, keys]) => {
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
    await nextTick()
    syncElTreeRowClasses()
  },
  { flush: 'post', immediate: true }
)

const expandAll = (): void => {
  if (toolbarFoldState.value.allExpanded) return
  if (sourceCode.value) {
    persistCollapsedKeys(new Set())
    return
  }
  bus.emit('view:unfold-all')
}

const collapseAll = (): void => {
  if (toolbarFoldState.value.allCollapsed) return
  if (sourceCode.value) {
    persistCollapsedKeys(new Set(getExpandableTocKeys(keyedToc.value)))
    return
  }
  bus.emit('view:fold-all')
}

const handleClick = (data: { slug?: unknown; blockIndex?: unknown; label?: unknown }): void => {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  const sourceAnchor = buildNavigationAnchor(currentFile.value, {
    headingSlug: activeTocSlug.value ?? null
  })
  const blockIndex =
    typeof data.blockIndex === 'number' && Number.isInteger(data.blockIndex) && data.blockIndex >= 0
      ? data.blockIndex
      : 0
  const targetLabel =
    typeof data.label === 'string' && data.label.trim().length > 0
      ? data.label.trim()
      : t('outlineNav.title')
  if (sourceAnchor) {
    navStore.recordJump(sourceAnchor, targetLabel, {
      tabId: currentFile.value?.id ?? '',
      pathname: currentFile.value?.pathname ?? '',
      blockIndex,
      headingSlug: typeof data.slug === 'string' ? data.slug : null,
      line: blockIndex + 1
    })
  }
  if (
    props.editorHost &&
    typeof data.blockIndex === 'number' &&
    Number.isInteger(data.blockIndex) &&
    data.blockIndex >= 0
  ) {
    props.editorHost.surface.revealBlock(data.blockIndex, { viewportOffset: 24 })
  }
  // editor.vue builds a CSS selector with `#${slug}` — bail out if the
  // node has no slug (e.g. unsluggable headings) to avoid emitting
  // `undefined` / non-string payloads and producing `#undefined` selectors.
  if (typeof data.slug !== 'string' || data.slug.length === 0) return
  editorStore.UPDATE_ACTIVE_TOC(data.slug)
  bus.emit('scroll-to-header', data.slug)
}

const isReorderDisabled = computed(() =>
  isTocReorderDisabled({
    isReadOnly: Boolean(currentFile.value?.isReadOnly),
    isSourceCode: Boolean(sourceCode.value),
    searchQuery: searchQuery.value
  })
)

const allFlatNodes = computed(() => flattenTocTree(keyedToc.value))

const visibleFlatNodes = computed(() => {
  const expanded = new Set(expandedKeys.value)
  const visible: Array<{ key: string }> = []
  const walk = (nodes: KeyedTocNode[]): void => {
    for (const node of nodes) {
      visible.push({ key: node.key })
      if (node.children.length > 0 && expanded.has(node.key)) {
        walk(node.children)
      }
    }
  }
  walk(filteredToc.value)
  return visible
})

const dragState = reactive<{
  isDragging: boolean
  sourceKey: string | null
  targetKey: string | null
  position: TocDropPosition | null
  dropStatus: 'valid' | 'invalid' | 'noop' | null
}>({
  isDragging: false,
  sourceKey: null,
  targetKey: null,
  position: null,
  dropStatus: null
})

let pendingSourceKey: string | null = null
let pendingAction: {
  sourceBlockIndex: number
  targetBlockIndex: number
  position: TocDropPosition
} | null = null
let dragStartX = 0
let dragStartY = 0
let lastPointerX = 0
let lastPointerY = 0
let suppressNextClick = false
let autoScrollRaf: number | null = null
let autoScrollVelocity = 0
let pendingFocusRestore: { focus: boolean } | null = null

const resolveRowKeyFromElement = (contentEl: Element | null): string | null => {
  if (!contentEl) return null
  const labelKey = contentEl.querySelector('[data-toc-key]')?.getAttribute('data-toc-key')
  if (labelKey) return labelKey
  const directKey = contentEl.getAttribute('data-toc-key')
  if (directKey) return directKey
  return contentEl.closest('.el-tree-node')?.getAttribute('data-key') ?? null
}

const getActiveTreeContainer = (): HTMLElement | null => {
  if (shouldVirtualize.value) {
    return virtualTreeRef.value?.getScrollContainer() ?? null
  }
  return rootRef.value?.querySelector('.el-tree') ?? null
}

const getActiveScrollContainer = (): HTMLElement | null => {
  if (shouldVirtualize.value) {
    return virtualTreeRef.value?.getScrollContainer() ?? null
  }
  return rootRef.value
}

const stopEdgeAutoScroll = (): void => {
  autoScrollVelocity = 0
  if (autoScrollRaf !== null) {
    cancelAnimationFrame(autoScrollRaf)
    autoScrollRaf = null
  }
}

const stepEdgeAutoScroll = (): void => {
  if (!dragState.isDragging || autoScrollVelocity === 0) {
    autoScrollRaf = null
    return
  }
  const scrollEl = getActiveScrollContainer()
  if (scrollEl) {
    const prevTop = scrollEl.scrollTop
    scrollEl.scrollTop = prevTop + autoScrollVelocity
    if (scrollEl.scrollTop !== prevTop) {
      updateDropTargetFromPointer(lastPointerX, lastPointerY)
    }
  }
  autoScrollRaf = requestAnimationFrame(stepEdgeAutoScroll)
}

const updateEdgeAutoScroll = (clientX: number, clientY: number): void => {
  const scrollEl = getActiveScrollContainer()
  if (!scrollEl) {
    stopEdgeAutoScroll()
    return
  }
  const rect = scrollEl.getBoundingClientRect()
  if (clientX < rect.left || clientX > rect.right) {
    stopEdgeAutoScroll()
    return
  }
  const velocity = computeEdgeAutoScrollVelocity(clientY, rect.top, rect.bottom)
  autoScrollVelocity = velocity
  if (velocity !== 0 && autoScrollRaf === null) {
    autoScrollRaf = requestAnimationFrame(stepEdgeAutoScroll)
  } else if (velocity === 0) {
    stopEdgeAutoScroll()
  }
}

const updateDropTargetFromPointer = (clientX: number, clientY: number): void => {
  const container = getActiveTreeContainer()
  if (!container || !dragState.sourceKey) {
    dragState.targetKey = null
    dragState.position = null
    dragState.dropStatus = null
    pendingAction = null
    return
  }

  const containerRect = container.getBoundingClientRect()
  if (
    clientX < containerRect.left ||
    clientX > containerRect.right ||
    clientY < containerRect.top ||
    clientY > containerRect.bottom
  ) {
    dragState.targetKey = null
    dragState.position = null
    dragState.dropStatus = null
    pendingAction = null
    return
  }

  const rows = Array.from(container.querySelectorAll('.el-tree-node__content'))
  let hitKey: string | null = null
  let hitPosition: TocDropPosition | null = null
  let lastBottom = -Infinity

  for (const rowEl of rows) {
    const rect = rowEl.getBoundingClientRect()
    if (rect.height <= 0) continue
    if (rect.bottom > lastBottom) lastBottom = rect.bottom
    if (clientY >= rect.top && clientY <= rect.bottom) {
      hitKey = resolveRowKeyFromElement(rowEl)
      hitPosition = clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      break
    }
  }

  if (!hitKey && clientY > lastBottom) {
    const bottomTarget = resolveBottomBlankDropTarget(visibleFlatNodes.value)
    if (bottomTarget) {
      hitKey = bottomTarget.targetKey
      hitPosition = bottomTarget.position
    }
  }

  if (!hitKey || !hitPosition) {
    dragState.targetKey = null
    dragState.position = null
    dragState.dropStatus = null
    pendingAction = null
    return
  }

  const action = computeTocDropAction(
    allFlatNodes.value,
    dragState.sourceKey,
    hitKey,
    hitPosition
  )

  dragState.targetKey = hitKey
  dragState.position = hitPosition

  if (!action.valid) {
    dragState.dropStatus = 'invalid'
    pendingAction = null
  } else if (action.isNoOp) {
    dragState.dropStatus = 'noop'
    pendingAction = null
  } else if (
    typeof action.sourceBlockIndex === 'number' &&
    typeof action.targetBlockIndex === 'number' &&
    action.position
  ) {
    dragState.dropStatus = 'valid'
    pendingAction = {
      sourceBlockIndex: action.sourceBlockIndex,
      targetBlockIndex: action.targetBlockIndex,
      position: action.position
    }
  } else {
    dragState.dropStatus = null
    pendingAction = null
  }
}

const performReorder = (
  action: {
    sourceBlockIndex: number
    targetBlockIndex: number
    position: TocDropPosition
  },
  restoreFocus: boolean
): void => {
  pendingFocusRestore = { focus: restoreFocus }
  bus.emit('toc:reorder-section', action)
}

const cancelDrag = (): void => {
  stopEdgeAutoScroll()
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', handleWindowMouseUp)
  window.removeEventListener('keydown', handleDragEscapeKeydown, true)
  window.removeEventListener('blur', handleWindowBlurCancel)
  window.removeEventListener('contextmenu', handleWindowContextCancel, true)

  pendingSourceKey = null
  pendingAction = null
  dragState.isDragging = false
  dragState.sourceKey = null
  dragState.targetKey = null
  dragState.position = null
  dragState.dropStatus = null
}

const handleDragEscapeKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    suppressNextClick = false
    cancelDrag()
  }
}

const handleWindowBlurCancel = (): void => {
  suppressNextClick = false
  cancelDrag()
}

const handleWindowContextCancel = (): void => {
  suppressNextClick = false
  cancelDrag()
}

const handleWindowMouseMove = (event: MouseEvent): void => {
  lastPointerX = event.clientX
  lastPointerY = event.clientY

  if (!dragState.isDragging) {
    if (!pendingSourceKey) return
    const distance = Math.hypot(event.clientX - dragStartX, event.clientY - dragStartY)
    if (distance <= TOC_DRAG_THRESHOLD_PX) return
    dragState.isDragging = true
    dragState.sourceKey = pendingSourceKey
    suppressNextClick = true
  }

  updateDropTargetFromPointer(event.clientX, event.clientY)
  updateEdgeAutoScroll(event.clientX, event.clientY)
}

const handleWindowMouseUp = (): void => {
  const shouldCommit = dragState.isDragging && dragState.dropStatus === 'valid' && pendingAction
  const committedAction = shouldCommit ? pendingAction : null

  cancelDrag()

  if (suppressNextClick) {
    requestAnimationFrame(() => {
      suppressNextClick = false
    })
  }

  if (committedAction) {
    performReorder(committedAction, false)
  }
}

const handleOutlineMouseDown = (event: MouseEvent): void => {
  if (isReorderDisabled.value || event.button !== 0) return
  const target = event.target as HTMLElement | null
  if (!target) return
  if (
    target.closest(
      '.toc-toggle-slot, .toc-folded-pill, .toc-virtual-toggle, .el-tree-node__expand-icon, .toc-context-menu, button, .toc-toolbar, .toc-pinned-header'
    )
  ) {
    return
  }

  const contentEl = target.closest('.el-tree-node__content')
  if (!contentEl) return
  const key = resolveRowKeyFromElement(contentEl)
  if (!key) return

  cancelDrag()
  pendingSourceKey = key
  dragStartX = event.clientX
  dragStartY = event.clientY
  lastPointerX = event.clientX
  lastPointerY = event.clientY

  window.addEventListener('mousemove', handleWindowMouseMove)
  window.addEventListener('mouseup', handleWindowMouseUp)
  window.addEventListener('keydown', handleDragEscapeKeydown, true)
  window.addEventListener('blur', handleWindowBlurCancel)
  window.addEventListener('contextmenu', handleWindowContextCancel, true)
}

const handleOutlineClickCapture = (event: MouseEvent): void => {
  if (!suppressNextClick) return
  event.preventDefault()
  event.stopPropagation()
  suppressNextClick = false
}

const handleVirtualKeyboardReorder = (payload: {
  key: string
  slug: unknown
  direction: 'up' | 'down'
}): void => {
  if (isReorderDisabled.value) return
  const action = computeKeyboardMoveTarget(allFlatNodes.value, payload.key, payload.direction)
  if (!action) return
  performReorder(
    {
      sourceBlockIndex: action.sourceBlockIndex,
      targetBlockIndex: action.targetBlockIndex,
      position: action.position
    },
    true
  )
}

const handleOutlinePointerDown = (): void => {
  isPointerFocus.value = true
}

const handleOutlineFocusOut = (event: FocusEvent): void => {
  const nextTarget = event.relatedTarget as Node | null
  if (!nextTarget || !rootRef.value?.contains(nextTarget)) {
    isPointerFocus.value = false
  }
}

const isKeyboardFocusTrigger = (event: KeyboardEvent): boolean => {
  if (event.metaKey || event.ctrlKey) return false
  return (
    event.key === 'Tab' ||
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.key === 'Home' ||
    event.key === 'End' ||
    event.key === 'Enter' ||
    event.key === ' '
  )
}

const handleOutlineKeydown = (event: KeyboardEvent): void => {
  if (isImeComposing(event)) return
  if (event.key === 'Escape' && !contextMenuState.value && !dragState.isDragging) {
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea') && searchQuery.value) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    props.editorHost?.focus?.()
    bus.emit('editor-focus')
    return
  }
  const target = event.target as HTMLElement | null
  const isInsideTextInput = Boolean(target?.closest('input, textarea'))
  if (event.key === 'Tab' || (!isInsideTextInput && isKeyboardFocusTrigger(event))) {
    isPointerFocus.value = false
  }

  if (shouldVirtualize.value) return

  if (target?.closest('.toc-toolbar, input, textarea')) return
  const activeEl = document.activeElement as HTMLElement | null
  if (!activeEl || !rootRef.value?.contains(activeEl)) return

  if (
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
  ) {
    const focusedNode = activeEl.closest('.el-tree-node')
    const currentKey =
      focusedNode?.getAttribute('data-key') ??
      focusedNode?.querySelector('[data-toc-key]')?.getAttribute('data-toc-key') ??
      null
    const node = currentKey ? nodeByKey.value.get(currentKey) : undefined
    if (node && isNodeCollapsible(node)) {
      const collapsed = isVisualCollapsed(node)
      if (event.key === 'ArrowLeft' && !collapsed) {
        event.preventDefault()
        event.stopPropagation()
        setNodeCollapsed(node, true)
        return
      }
      if (event.key === 'ArrowRight' && collapsed) {
        event.preventDefault()
        event.stopPropagation()
        setNodeCollapsed(node, false)
        return
      }
    }
    return
  }

  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return

  event.preventDefault()
  event.stopPropagation()
  if (isReorderDisabled.value) return

  const focusedNode = activeEl.closest('.el-tree-node')
  const currentKey =
    focusedNode?.getAttribute('data-key') ??
    focusedNode?.querySelector('[data-toc-key]')?.getAttribute('data-toc-key') ??
    findTocNodeKeyBySlug(filteredToc.value, activeTocSlug.value)

  if (!currentKey) return
  const action = computeKeyboardMoveTarget(
    allFlatNodes.value,
    currentKey,
    event.key === 'ArrowUp' ? 'up' : 'down'
  )
  if (!action) return

  performReorder(
    {
      sourceBlockIndex: action.sourceBlockIndex,
      targetBlockIndex: action.targetBlockIndex,
      position: action.position
    },
    true
  )
}

const activeNodeKey = computed(() =>
  findTocNodeKeyBySlug(filteredToc.value, activeTocSlug.value)
)

const syncElTreeRowClasses = (): void => {
  if (shouldVirtualize.value) return
  const treeEl = rootRef.value?.querySelector('.el-tree')
  if (!treeEl) return
  const rows = treeEl.querySelectorAll('.el-tree-node__content')
  const draggable = !isReorderDisabled.value
  const activeDrag = dragState.isDragging
  const currentActiveKey = activeNodeKey.value

  for (const rowEl of rows) {
    const key = resolveRowKeyFromElement(rowEl)
    rowEl.classList.toggle('is-active', Boolean(key && currentActiveKey && key === currentActiveKey))
    rowEl.classList.toggle('is-collapsed', Boolean(key && isVisualCollapsed({ key })))
    rowEl.classList.toggle('is-draggable', draggable)
    rowEl.classList.toggle('is-dragging', Boolean(activeDrag && key && key === dragState.sourceKey))
    rowEl.classList.toggle(
      'is-drop-before',
      Boolean(
        activeDrag &&
          key &&
          key === dragState.targetKey &&
          dragState.position === 'before' &&
          dragState.dropStatus !== 'invalid' &&
          dragState.dropStatus !== 'noop'
      )
    )
    rowEl.classList.toggle(
      'is-drop-after',
      Boolean(
        activeDrag &&
          key &&
          key === dragState.targetKey &&
          dragState.position === 'after' &&
          dragState.dropStatus !== 'invalid' &&
          dragState.dropStatus !== 'noop'
      )
    )
    rowEl.classList.toggle(
      'is-drop-invalid',
      Boolean(activeDrag && key && key === dragState.targetKey && dragState.dropStatus === 'invalid')
    )
  }
}

watch(
  [
    () => dragState.isDragging,
    () => dragState.sourceKey,
    () => dragState.targetKey,
    () => dragState.position,
    () => dragState.dropStatus,
    isReorderDisabled,
    filteredToc,
    expandedKeys,
    shouldVirtualize,
    activeNodeKey,
    headingCollapseBySlug,
    isSearchActive
  ],
  () => {
    syncElTreeRowClasses()
  },
  { flush: 'post', immediate: true }
)

watch(
  keyedToc,
  async () => {
    const restore = pendingFocusRestore
    if (!restore) return
    pendingFocusRestore = null
    await nextTick()

    const targetSlug = activeTocSlug.value
    if (typeof targetSlug !== 'string' || !targetSlug) return

    if (shouldVirtualize.value) {
      virtualTreeRef.value?.revealAndFocusSlug(targetSlug, restore.focus)
      return
    }

    const newKey = findTocNodeKeyBySlug(filteredToc.value, targetSlug)
    if (!newKey) return
    const labelEl = rootRef.value?.querySelector(`[data-toc-key="${CSS.escape(newKey)}"]`)
    const treeNodeEl = labelEl?.closest('.el-tree-node') as HTMLElement | null
    if (!treeNodeEl) return
    treeNodeEl.scrollIntoView({ block: 'nearest' })
    if (restore.focus) {
      treeNodeEl.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)

watch(
  activeNodeKey,
  async (nextKey) => {
    if (!nextKey || shouldVirtualize.value) return
    await nextTick()
    if (document.activeElement && rootRef.value?.contains(document.activeElement)) return
    const el = rootRef.value?.querySelector(`[data-toc-key="${CSS.escape(nextKey)}"]`) as HTMLElement | null
    el?.scrollIntoView?.({ block: 'nearest' })
  },
  { flush: 'post' }
)

onBeforeUnmount(() => {
  cancelDrag()
})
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
  gap: 2px;
}

.side-bar-toc .toc-toolbar-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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
  font-size: 16px;
  line-height: 1;
  transition: background-color var(--motion-fast), color var(--motion-fast), opacity var(--motion-fast);
}

.side-bar-toc .toc-toolbar-button:hover:not([aria-disabled='true']):not(:disabled) {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.side-bar-toc .toc-toolbar-button:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border-focus) 55%, transparent);
}

.side-bar-toc.toc-pointer-focus .toc-toolbar-button:focus,
.side-bar-toc.toc-pointer-focus .toc-toolbar-button:focus-visible {
  outline: none;
  box-shadow: none;
}

.side-bar-toc .toc-toolbar-button[aria-disabled='true'],
.side-bar-toc .toc-toolbar-button:disabled {
  opacity: 0.36;
  cursor: default;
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

.side-bar-toc .el-tree-node__expand-icon {
  display: none;
}

.side-bar-toc .toc-active-indicator {
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 3px;
  border-radius: 2px;
  background: var(--color-accent);
  pointer-events: none;
}

.side-bar-toc .sb-nav-outline-empty {
  padding: 20px 18px;
  opacity: 1;
}

.side-bar-toc .sb-nav-outline-empty-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.side-bar-toc .sb-nav-outline-empty-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-secondary);
}

.side-bar-toc .toc-toggle-slot {
  width: 18px;
  height: 24px;
  flex: 0 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-right: 2px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  color: var(--icon-secondary);
  background: transparent;
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast), opacity var(--motion-fast);
}

.side-bar-toc .el-tree:not(.toc-virtualized-tree) .toc-toggle-slot,
.side-bar-toc .el-tree:not(.toc-virtualized-tree) .toc-toggle-placeholder {
  margin-left: 6px;
}

.side-bar-toc .toc-toggle-slot:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.side-bar-toc:not(.toc-pointer-focus) .toc-toggle-slot:focus-visible,
.side-bar-toc:not(.toc-pointer-focus) .toc-folded-pill:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border-focus) 55%, transparent);
}

.side-bar-toc.toc-pointer-focus .toc-toggle-slot:focus,
.side-bar-toc.toc-pointer-focus .toc-toggle-slot:focus-visible,
.side-bar-toc.toc-pointer-focus .toc-folded-pill:focus,
.side-bar-toc.toc-pointer-focus .toc-folded-pill:focus-visible {
  outline: none;
  box-shadow: none;
}

.side-bar-toc .toc-toggle-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform var(--motion-normal) cubic-bezier(0.2, 0, 0, 1);
  transform: rotate(90deg);
}

.side-bar-toc .toc-toggle-slot.is-collapsed {
  color: var(--color-accent);
  opacity: 1;
}

.side-bar-toc .toc-toggle-slot.is-collapsed .toc-toggle-chevron {
  transform: rotate(0deg);
}

.side-bar-toc .toc-toggle-slot.is-leaf-foldable:not(.is-collapsed) {
  opacity: var(--heading-fold-resting-opacity, 0.36);
}

.side-bar-toc .el-tree-node__content:hover .toc-toggle-slot.is-leaf-foldable:not(.is-collapsed),
.side-bar-toc .el-tree-node__content:focus-within .toc-toggle-slot.is-leaf-foldable:not(.is-collapsed),
.side-bar-toc .toc-toggle-slot.is-leaf-foldable:not(.is-collapsed):hover {
  opacity: var(--heading-fold-hover-opacity, 0.9);
}

.side-bar-toc .toc-toggle-placeholder {
  width: 18px;
  height: 24px;
  flex: 0 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-right: 2px;
  pointer-events: none;
}

.side-bar-toc .toc-empty-dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--icon-secondary);
  opacity: 0.35;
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

.side-bar-toc .toc-folded-pill {
  flex: 0 0 auto;
  margin-left: 6px;
  height: 16px;
  min-width: 18px;
  padding: 0 5px;
  border-radius: 8px;
  border: 0;
  background: var(--toc-folded-badge-bg, var(--color-accent-soft));
  color: var(--color-accent-text, var(--toc-folded-badge-color, var(--color-accent)));
  font-family: var(--font-ui);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.side-bar-toc .toc-folded-pill:hover {
  background: var(--color-accent-selected, var(--toc-folded-badge-bg));
}

.side-bar-toc .toc-folded-pill.is-body-only {
  letter-spacing: 0.5px;
  font-weight: 700;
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

.side-bar-toc .toc-context-menu-item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.side-bar-toc .toc-context-menu-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.side-bar-toc .toc-context-menu-divider {
  height: 1px;
  margin: 4px 2px;
  background: var(--border-subtle, var(--border-default));
}

.side-bar-toc .el-tree-node__content.is-active {
  background: var(--color-accent-soft);
  color: var(--text-primary);
}

.side-bar-toc .toc-node-label.is-active {
  color: var(--text-primary);
  font-weight: 600;
}

.side-bar-toc-wordwrap .toc-node-label {
  overflow: visible;
  overflow-wrap: anywhere;
  white-space: normal;
}

.side-bar-toc .el-tree-node {
  margin-top: 2px;
}

.side-bar-toc .el-tree:not(.toc-virtualized-tree) {
  flex: 1 0 auto;
  background: transparent;
  color: var(--text-secondary);
}

.side-bar-toc .el-tree.toc-virtualized-tree {
  flex: 1 1 0;
  min-height: 0;
  height: auto;
  background: transparent;
  color: var(--text-secondary);
}

.side-bar-toc .el-tree-node:focus,
.side-bar-toc .el-tree-node:focus-visible {
  outline: none;
}

.side-bar-toc:not(.toc-pointer-focus) .el-tree-node:focus > .el-tree-node__content:not(.is-active),
.side-bar-toc:not(.toc-pointer-focus) .el-tree-node:focus-visible > .el-tree-node__content:not(.is-active) {
  background-color: var(--surface-hover);
}

.side-bar-toc .el-tree-node__content:hover {
  background: var(--surface-hover);
}

.side-bar-toc .el-tree-node__content.is-active:hover {
  background: var(--color-accent-selected, var(--color-accent-soft));
}

.side-bar-toc:not(.toc-pointer-focus) .el-tree-node:focus > .el-tree-node__content,
.side-bar-toc:not(.toc-pointer-focus) .el-tree-node:focus-visible > .el-tree-node__content,
.side-bar-toc:not(.toc-pointer-focus) .el-tree-node__content:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border-focus) 55%, transparent);
}

.side-bar-toc.toc-pointer-focus .el-tree-node__content:focus,
.side-bar-toc.toc-pointer-focus .el-tree-node__content:focus-visible {
  outline: none;
  box-shadow: none;
}

@media (forced-colors: active) {
  .side-bar-toc:not(.toc-pointer-focus) .el-tree-node:focus > .el-tree-node__content,
  .side-bar-toc:not(.toc-pointer-focus) .el-tree-node:focus-visible > .el-tree-node__content,
  .side-bar-toc:not(.toc-pointer-focus) .el-tree-node__content:focus-visible {
    outline: 1px solid Highlight;
    outline-offset: -1px;
  }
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

.side-bar-toc .el-tree-node__content {
  position: relative;
  min-height: 28px;
  margin: 0 6px 1px;
  padding-right: 8px;
  border-radius: 5px;
}

.side-bar-toc:not(.side-bar-toc-wordwrap) .el-tree:not(.toc-virtualized-tree) .el-tree-node__content {
  height: 28px;
}

.side-bar-toc .toc-virtualized-tree .el-tree-node__content {
  margin: 0 6px;
}

.side-bar-toc-wordwrap .el-tree-node__content {
  white-space: normal;
  height: auto;
  min-height: 28px;
}

.side-bar-toc .el-tree-node__content.is-draggable {
  cursor: grab;
}

.side-bar-toc.is-reordering,
.side-bar-toc.is-reordering .el-tree-node__content.is-draggable {
  cursor: grabbing;
  user-select: none;
}

.side-bar-toc .el-tree-node__content.is-draggable .toc-toggle-slot,
.side-bar-toc .el-tree-node__content.is-draggable .toc-folded-pill,
.side-bar-toc .el-tree-node__content.is-draggable .toc-virtual-toggle {
  cursor: pointer;
}

.side-bar-toc .el-tree-node__content.is-dragging {
  opacity: 0.4;
  background: var(--surface-hover);
  transition: opacity var(--motion-fast);
}

.side-bar-toc.is-reordering .el-tree-node__content.is-drop-invalid,
.side-bar-toc.is-reordering .el-tree-node__content.is-draggable.is-drop-invalid {
  cursor: not-allowed;
}

.side-bar-toc .el-tree-node__content.is-drop-before::before,
.side-bar-toc .el-tree-node__content.is-drop-after::before {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  height: 2px;
  border-radius: 1px;
  background: var(--color-accent);
  pointer-events: none;
  z-index: 2;
}

.side-bar-toc .el-tree-node__content.is-drop-before::before {
  top: 0;
}

.side-bar-toc .el-tree-node__content.is-drop-after::before {
  bottom: 0;
}

.side-bar-toc .el-tree-node__content.is-drop-before::after,
.side-bar-toc .el-tree-node__content.is-drop-after::after {
  content: '';
  position: absolute;
  left: 5px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
  pointer-events: none;
  z-index: 2;
}

.side-bar-toc .el-tree-node__content.is-drop-before::after {
  top: -2px;
}

.side-bar-toc .el-tree-node__content.is-drop-after::after {
  bottom: -2px;
}

.side-bar-toc .toc-node-label--empty {
  color: var(--text-tertiary);
  font-style: italic;
  min-height: 20px;
}
.toc-heat-track {
  width: 28px;
  height: 4px;
  margin-left: 6px;
  border-radius: 2px;
  background: var(--surface-hover);
  overflow: hidden;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
}
.toc-heat-fill {
  height: 100%;
  background: var(--color-accent);
}
</style>
