<template>
  <div
    ref="rootRef"
    class="side-bar-toc"
    :class="[
      {
        'side-bar-toc-overflow': !wordWrapInToc,
        'side-bar-toc-wordwrap': wordWrapInToc,
        'side-bar-toc--pinned-right': pinnedRight,
        'is-reordering': dragState.isDragging
      }
    ]"
    :data-outline-host="pinnedRight ? 'right' : 'left'"
    @mousedown="handleOutlineMouseDown"
    @click.capture="handleOutlineClickCapture"
    @keydown.capture="handleOutlineKeydown"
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
        <button
          type="button"
          class="toc-toolbar-button toc-toolbar-icon-button"
          data-testid="toc-corkboard-btn"
          :title="t('outlineStudio.corkboard.title')"
          :aria-label="t('outlineStudio.corkboard.title')"
          @click="bus.emit('outline-studio:toggle-corkboard')"
        >
          ▤
        </button>
        <button
          type="button"
          class="toc-toolbar-button toc-toolbar-icon-button"
          data-testid="toc-intelligence-btn"
          :title="t('outlineStudio.intelligence.title')"
          :aria-label="t('outlineStudio.intelligence.title')"
          @click="bus.emit('outline-studio:toggle-intelligence')"
        >
          ✦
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
      :reorder-disabled="isReorderDisabled"
      :is-reordering="dragState.isDragging"
      :drag-source-key="dragState.sourceKey"
      :drop-target-key="dragState.dropStatus === 'noop' ? null : dragState.targetKey"
      :drop-position="dragState.dropStatus === 'valid' ? dragState.position : null"
      :drop-invalid="dragState.dropStatus === 'invalid'"
      :empty-heading-label="t('sideBar.toc.emptyHeading')"
      @node-click="handleClick"
      @node-expand="onExpand"
      @node-collapse="onCollapse"
      @set-section-collapsed="({ slug, collapsed }) => setSectionCollapsed(slug, collapsed)"
      @node-contextmenu="({ event, data }) => openNodeContextMenu(event, data)"
      @keyboard-reorder="handleVirtualKeyboardReorder"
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
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { useOutlineStudioStore } from '@/store/outlineStudio'
import { deriveKeyedToc, type KeyedTocNode } from '@/util/tocKeys'
import { filterTocTree, getExpandableTocKeys } from '@/util/tocOutline'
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
const outlineStudioStore = useOutlineStudioStore()
const outlineHeatmapEnabled = computed(() => outlineStudioStore.heatmapEnabled)
const tocHeatWidth = (label: unknown): number => {
  const title = typeof label === 'string' ? label.trim() : ''
  const hit = outlineStudioStore.outlineParse.flatChapters.find((c) => c.title === title)
  if (!hit) return 12
  return outlineStudioStore.chapterHeatmapPercentById[hit.id] ?? 12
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
    await nextTick()
    syncElTreeRowClasses()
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
  if (suppressNextClick) {
    suppressNextClick = false
    return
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
      '.el-tree-node__expand-icon, .toc-virtual-toggle, .toc-node-folded-badge, .toc-node-fold-btn, .toc-context-menu, button, .toc-toolbar, .toc-pinned-header'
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

const handleOutlineKeydown = (event: KeyboardEvent): void => {
  if (shouldVirtualize.value) return
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return

  const target = event.target as HTMLElement | null
  if (target?.closest('.toc-toolbar, input, textarea')) return
  const activeEl = document.activeElement as HTMLElement | null
  if (!activeEl || !rootRef.value?.contains(activeEl)) return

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

const syncElTreeRowClasses = (): void => {
  if (shouldVirtualize.value) return
  const treeEl = rootRef.value?.querySelector('.el-tree')
  if (!treeEl) return
  const rows = treeEl.querySelectorAll('.el-tree-node__content')
  const draggable = !isReorderDisabled.value
  const activeDrag = dragState.isDragging

  for (const rowEl of rows) {
    const key = resolveRowKeyFromElement(rowEl)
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
    shouldVirtualize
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
  margin-left: auto;
  margin-right: 4px;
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
  flex: 1 0 auto;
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

.side-bar-toc .el-tree-node__content {
  position: relative;
}

.side-bar-toc .el-tree-node__content.is-draggable {
  cursor: grab;
}

.side-bar-toc.is-reordering,
.side-bar-toc.is-reordering .el-tree-node__content.is-draggable {
  cursor: grabbing;
  user-select: none;
}

.side-bar-toc .el-tree-node__content.is-draggable .el-tree-node__expand-icon,
.side-bar-toc .el-tree-node__content.is-draggable .toc-virtual-toggle,
.side-bar-toc .el-tree-node__content.is-draggable .toc-node-folded-badge,
.side-bar-toc .el-tree-node__content.is-draggable .toc-node-fold-btn {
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
