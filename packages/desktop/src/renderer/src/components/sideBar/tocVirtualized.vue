<template>
  <div
    ref="viewport"
    class="el-tree toc-virtualized-tree"
    :class="{ 'is-reordering': isReordering }"
    :data-pointer-focus="pointerFocus ? 'true' : 'false'"
    role="tree"
    aria-label="Document outline"
    tabindex="0"
    :aria-activedescendant="keyboardTargetKey ? `toc-virtual-${keyboardTargetKey}` : undefined"
    @scroll="handleScroll"
    @keydown="handleKeydown"
  >
    <div
      class="toc-virtual-spacer"
      :style="{ height: `${windowState.totalHeight}px` }"
    >
      <div
        class="toc-virtual-window"
        :style="{ transform: `translateY(${windowState.offsetTop}px)` }"
      >
        <div
          v-for="row in visibleRows"
          :id="`toc-virtual-${row.key}`"
          :key="row.key"
          class="el-tree-node"
          :data-key="row.key"
          :data-focused="row.key === keyboardTargetKey"
          role="treeitem"
          :aria-level="row.depth + 1"
          :aria-expanded="canCollapseRow(row) ? !isRowVisualCollapsed(row) : undefined"
          :aria-current="row.slug === activeTocSlug ? 'location' : undefined"
          :aria-label="String(row.label)"
          tabindex="-1"
        >
          <div
            class="el-tree-node__content"
            :class="{
              'is-active': row.slug === activeTocSlug,
              'is-collapsed': isRowVisualCollapsed(row),
              'is-draggable': !reorderDisabled,
              'is-dragging': isReordering && dragSourceKey === row.key,
              'is-drop-before':
                isReordering && dropTargetKey === row.key && dropPosition === 'before' && !dropInvalid,
              'is-drop-after':
                isReordering && dropTargetKey === row.key && dropPosition === 'after' && !dropInvalid,
              'is-drop-invalid': isReordering && dropTargetKey === row.key && dropInvalid
            }"
            :data-toc-key="row.key"
            :style="{ paddingLeft: `${row.depth * 12 + 6}px` }"
            @mousedown.prevent
            @click="handleRowClick(row)"
            @contextmenu.prevent="emit('node-contextmenu', { event: $event, data: row })"
          >
            <span
              v-if="row.slug === activeTocSlug"
              class="toc-active-indicator"
              aria-hidden="true"
            />
            <button
              v-if="canCollapseRow(row)"
              type="button"
              tabindex="-1"
              class="toc-virtual-toggle toc-toggle-slot"
              :class="{
                'is-collapsed': isRowVisualCollapsed(row),
                'is-leaf-foldable': !row.hasChildren
              }"
              data-testid="toc-node-toggle"
              :title="toggleTooltip(row)"
              :aria-expanded="!isRowVisualCollapsed(row)"
              :aria-label="toggleTooltip(row)"
              @mousedown.prevent
              @click.stop="handleToggleClick(row.key)"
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
              class="el-tree-node__label toc-node-label"
              :class="{
                'is-active': row.slug === activeTocSlug,
                'toc-node-label--empty': isEmptyLabel(row.label)
              }"
              :aria-current="row.slug === activeTocSlug ? 'location' : undefined"
              data-testid="toc-node-label"
            >
              {{ formatLabel(row.label) }}
            </span>
            <button
              v-if="isRowVisualCollapsed(row)"
              type="button"
              tabindex="-1"
              class="toc-folded-pill"
              :class="{ 'is-body-only': getDescendantCount(row.key) === 0 }"
              data-testid="toc-node-folded-pill"
              :title="pillTooltip(row)"
              :aria-label="pillTooltip(row)"
              @mousedown.prevent.stop
              @click.stop="handlePillExpandClick(row.key)"
            >
              {{ formatTocFoldedPill(getDescendantCount(row.key)) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, onBeforeUnmount, watch } from 'vue'
import { calculateVirtualWindow } from '@/util/virtualization'
import { createTocRowModel, type VirtualTocRow } from '@/util/tocVirtualization'
import { formatTocFoldedPill } from '@/util/tocOutline'
import { deriveKeyedToc, type KeyedTocNode } from '@/util/tocKeys'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { isImeComposing } from '@/components/common/inputGuards'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const isMac = typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
const toggleFoldShortcut = isMac ? '⌘⌥[' : 'Ctrl+['

const props = withDefaults(
  defineProps<{
    nodes: readonly KeyedTocNode[]
    expandedKeys: readonly string[]
    activeTocSlug: unknown
    wordWrap: boolean
    headingCollapseBySlug?: Record<string, { collapsed: boolean; collapsible: boolean }>
    descendantCounts?: ReadonlyMap<string, number>
    sourceCode?: boolean
    searchActive?: boolean
    reorderDisabled?: boolean
    isReordering?: boolean
    dragSourceKey?: string | null
    dropTargetKey?: string | null
    dropPosition?: 'before' | 'after' | null
    dropInvalid?: boolean
    pointerFocus?: boolean
    emptyHeadingLabel?: string
    editorHost?: EditorHostPort | null
  }>(),
  {
    headingCollapseBySlug: () => ({}),
    descendantCounts: () => new Map(),
    sourceCode: false,
    searchActive: false,
    reorderDisabled: false,
    isReordering: false,
    dragSourceKey: null,
    dropTargetKey: null,
    dropPosition: null,
    dropInvalid: false,
    pointerFocus: false,
    emptyHeadingLabel: '(Untitled heading)',
    editorHost: null
  }
)

const emit = defineEmits<{
  (event: 'node-click', data: { slug: unknown; blockIndex?: number; label?: unknown }): void
  (event: 'node-expand', data: { key: string }): void
  (event: 'node-collapse', data: { key: string }): void
  (event: 'set-section-collapsed', data: { slug: string; collapsed: boolean }): void
  (event: 'node-contextmenu', data: { event: MouseEvent; data: { key?: unknown; slug?: unknown } }): void
  (event: 'keyboard-reorder', data: { key: string; slug: unknown; direction: 'up' | 'down' }): void
}>()

const isEmptyLabel = (label: unknown): boolean =>
  typeof label !== 'string' || label.trim().length === 0

const formatLabel = (label: unknown): string => {
  if (typeof label === 'string' && label.trim().length > 0) return label
  return props.emptyHeadingLabel
}

const isSectionCollapsed = (key: unknown): boolean =>
  typeof key === 'string' && Boolean(props.headingCollapseBySlug[key]?.collapsed)

const isSectionCollapsible = (key: unknown): boolean =>
  typeof key === 'string' && Boolean(props.headingCollapseBySlug[key]?.collapsible)

const canCollapseRow = (row: VirtualTocRow): boolean =>
  props.sourceCode ? row.hasChildren : (row.hasChildren || isSectionCollapsible(row.key))

const isRowCollapsed = (row: VirtualTocRow): boolean =>
  props.sourceCode ? !isExpanded(row.key) : isSectionCollapsed(row.key)

const isRowVisualCollapsed = (row: VirtualTocRow): boolean =>
  !props.searchActive && isRowCollapsed(row)

const getDescendantCount = (key: string): number =>
  props.descendantCounts.get(key) ?? 0

const toggleTooltip = (row: VirtualTocRow): string => {
  if (props.sourceCode) {
    return isRowVisualCollapsed(row) ? t('sideBar.toc.expandAll') : t('sideBar.toc.collapseAll')
  }
  return isRowVisualCollapsed(row)
    ? t('sideBar.toc.unfoldSectionInEditor', { shortcut: toggleFoldShortcut })
    : t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })
}

const pillTooltip = (row: VirtualTocRow): string => {
  const count = getDescendantCount(row.key)
  if (count > 0) {
    return t('sideBar.toc.collapsedDescendantsPill', { count })
  }
  return t('sideBar.toc.collapsedBodyPill')
}

const ROW_HEIGHT = 34
const DEFAULT_VIEWPORT_HEIGHT = 600
const viewport = ref<HTMLDivElement | null>(null)
const scrollTop = ref(0)
const viewportHeight = ref(DEFAULT_VIEWPORT_HEIGHT)

const expanded = computed(() => new Set(props.expandedKeys))
const hostNodes = ref<KeyedTocNode[]>([])
const syncFromEditorHost = (): KeyedTocNode[] => {
  if (!props.editorHost) {
    hostNodes.value = []
    return []
  }
  const tocItems = props.editorHost.getTOC()
  const keyed = deriveKeyedToc(
    tocItems.map((item) => ({
      label: item.content,
      slug: item.slug,
      githubSlug: item.slug,
      lvl: item.lvl,
      blockIndex: item.blockIndex,
      children: []
    }))
  )
  hostNodes.value = keyed
  return keyed
}
const effectiveNodes = computed<readonly KeyedTocNode[]>(() =>
  props.nodes.length > 0 ? props.nodes : hostNodes.value
)
const rowModel = computed(() => createTocRowModel(effectiveNodes.value, expanded.value))
const windowState = computed(() =>
  calculateVirtualWindow(
    rowModel.value.totalRows,
    ROW_HEIGHT,
    scrollTop.value,
    viewportHeight.value
  )
)
const visibleRows = computed<VirtualTocRow[]>(() =>
  rowModel.value.getRows(windowState.value.startIndex, windowState.value.endIndex)
)

// Only user keyboard interaction materializes the full logical outline.
// Muya owns the editor viewport; this component scrolls its own TOC only.
const keyboardRows = computed(() => {
  const model = rowModel.value
  return model.getRows(0, model.totalRows)
})
const keyboardRowByKey = computed(() => {
  const map = new Map<string, VirtualTocRow>()
  for (const row of keyboardRows.value) {
    map.set(row.key, row)
  }
  return map
})
const focusedKey = ref<string | null>(null)
const indexOfKey = (key: string): number =>
  keyboardRows.value.findIndex((row) => row.key === key)
const keyboardTargetKey = computed(() => {
  if (focusedKey.value && indexOfKey(focusedKey.value) >= 0) {
    return focusedKey.value
  }
  return visibleRows.value[0]?.key ?? keyboardRows.value[0]?.key ?? null
})

const focusViewport = (): void => {
  viewport.value?.focus({ preventScroll: true })
}

const revealOutlineRow = (index: number): void => {
  const el = viewport.value
  if (!el || index < 0) return
  if (el.clientHeight > 0) viewportHeight.value = el.clientHeight
  const height = el.clientHeight || viewportHeight.value
  const top = index * ROW_HEIGHT
  const bottom = top + ROW_HEIGHT
  if (top < el.scrollTop) el.scrollTop = top
  else if (bottom > el.scrollTop + height) el.scrollTop = bottom - height
  scrollTop.value = el.scrollTop
}

// The tree is the stable focus owner; its virtual rows are DOM projections.
// Keep the logical active descendant even while a distant row is remounted.
// No deferred focus writer can steal focus from a newer editor/user action.
const focusRow = (index: number): void => {
  const row = keyboardRows.value[index]
  if (!row) return
  focusedKey.value = row.key
  focusViewport()
  revealOutlineRow(index)
}

const handleRowClick = (row: VirtualTocRow): void => {
  focusedKey.value = row.key
  focusViewport()
  emit('node-click', { slug: row.slug, blockIndex: row.blockIndex, label: row.label })
}

const setRowCollapsed = (row: VirtualTocRow, collapsed: boolean): void => {
  if (props.sourceCode) {
    if (collapsed && isExpanded(row.key)) {
      emit('node-collapse', { key: row.key })
    } else if (!collapsed && !isExpanded(row.key)) {
      emit('node-expand', { key: row.key })
    }
    return
  }
  if (typeof row.slug === 'string' && row.slug) {
    emit('set-section-collapsed', { slug: row.slug, collapsed })
  }
}

const handleToggleClick = (key: string): void => {
  focusedKey.value = key
  focusViewport()
  const row = keyboardRowByKey.value.get(key)
  if (row) {
    setRowCollapsed(row, !isRowVisualCollapsed(row))
  } else {
    toggle(key)
  }
}

const handlePillExpandClick = (key: string): void => {
  focusedKey.value = key
  focusViewport()
  const row = keyboardRowByKey.value.get(key)
  if (row) {
    setRowCollapsed(row, false)
  } else {
    emit('node-expand', { key })
  }
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (isImeComposing(event)) return
  const targetNode = event.target as Node | null
  if (event.target !== viewport.value && (!targetNode || !viewport.value?.contains(targetNode))) {
    return
  }
  const rows = keyboardRows.value
  if (rows.length === 0) return
  const rawIndex = indexOfKey(keyboardTargetKey.value ?? '')
  const index = rawIndex >= 0 ? rawIndex : 0
  const row = rows[index]
  if (!row) return
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      if (!props.reorderDisabled) {
        emit('keyboard-reorder', {
          key: row.key,
          slug: row.slug,
          direction: event.key === 'ArrowUp' ? 'up' : 'down'
        })
      }
      return
    }
  }

  let next: number | null = null

  if (event.key === 'ArrowDown') next = Math.min(index + 1, rows.length - 1)
  else if (event.key === 'ArrowUp') next = Math.max(0, index - 1)
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = rows.length - 1
  else if (event.key === 'ArrowLeft') {
    if (canCollapseRow(row) && !isRowVisualCollapsed(row)) {
      setRowCollapsed(row, true)
    } else {
      for (let i = index - 1; i >= 0; i--) {
        if (rows[i]!.depth < row.depth) {
          next = i
          break
        }
      }
    }
  } else if (event.key === 'ArrowRight') {
    if (canCollapseRow(row) && isRowVisualCollapsed(row)) {
      setRowCollapsed(row, false)
    } else if (rows[index + 1]?.depth > row.depth) {
      next = index + 1
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    emit('node-click', { slug: row.slug, blockIndex: row.blockIndex, label: row.label })
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    props.editorHost?.focus?.()
    return
  } else return

  event.preventDefault()
  event.stopPropagation()
  if (next !== null) focusRow(next)
}

// Editor heading notifications are asynchronous. They may reveal the active
// outline row only when the user is NOT navigating this tree by keyboard;
// otherwise a delayed editor update can scroll the virtual window away from
// its aria-activedescendant before End/Enter completes.
watch(() => props.activeTocSlug, (slug) => {
  if (document.activeElement === viewport.value) return
  if (typeof slug !== 'string') return
  const index = keyboardRows.value.findIndex((row) => row.slug === slug)
  if (index >= 0) revealOutlineRow(index)
}, { flush: 'post' })

const isExpanded = (key: string): boolean => expanded.value.has(key)

const toggle = (key: string): void => {
  if (isExpanded(key)) {
    emit('node-collapse', { key })
  } else {
    emit('node-expand', { key })
  }
}

const handleScroll = (event: Event): void => {
  scrollTop.value = (event.currentTarget as HTMLElement).scrollTop
}

const updateViewportHeight = (): void => {
  const height = viewport.value?.clientHeight ?? 0
  if (height > 0) viewportHeight.value = height
}

onMounted(() => {
  updateViewportHeight()
  window.addEventListener('resize', updateViewportHeight)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateViewportHeight)
})

const revealAndFocusSlug = (slug: unknown, shouldFocus = true): boolean => {
  if (typeof slug !== 'string' || !slug) return false
  const index = keyboardRows.value.findIndex((row) => row.slug === slug)
  if (index < 0) return false
  if (shouldFocus) {
    focusRow(index)
  } else {
    revealOutlineRow(index)
  }
  return true
}

defineExpose({
  revealAndFocusSlug,
  syncFromEditorHost,
  getScrollContainer: () => viewport.value
})
</script>

<style scoped>
.toc-virtualized-tree {
  min-height: 0;
  height: 100%;
  overflow: auto;
  background: transparent;
  color: var(--text-secondary);
  contain: strict;
}

.toc-virtual-window {
  position: absolute;
  inset-inline: 0;
  top: 0;
}

.toc-virtual-spacer {
  position: relative;
  min-height: 1px;
}

.toc-virtualized-tree:focus,
.toc-virtualized-tree:focus-visible {
  outline: none;
}

.toc-virtualized-tree .el-tree-node {
  height: 34px;
  margin-top: 0;
}

.toc-virtualized-tree:not([data-pointer-focus='true']):focus .el-tree-node[data-focused="true"] > .el-tree-node__content,
.toc-virtualized-tree:not([data-pointer-focus='true']):focus-visible .el-tree-node[data-focused="true"] > .el-tree-node__content {
  outline: none;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border-focus) 55%, transparent);
}

@media (forced-colors: active) {
  .toc-virtualized-tree:not([data-pointer-focus='true']):focus .el-tree-node[data-focused="true"] > .el-tree-node__content,
  .toc-virtualized-tree:not([data-pointer-focus='true']):focus-visible .el-tree-node[data-focused="true"] > .el-tree-node__content {
    outline: 1px solid Highlight;
    outline-offset: -1px;
  }
}

.toc-virtualized-tree .el-tree-node__content {
  position: relative;
  display: flex;
  align-items: center;
  height: 34px;
  padding-right: 8px;
  border-radius: var(--radius-sm);
}

.toc-virtualized-tree .el-tree-node__content:not(.is-draggable) {
  cursor: pointer;
}

.toc-virtualized-tree .el-tree-node__content:hover {
  background: var(--surface-hover);
}

.toc-virtualized-tree .toc-node-label {
  flex: 1;
  min-width: 0;
}

.toc-virtualized-tree .toc-active-indicator {
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 3px;
  border-radius: 2px;
  background: var(--color-accent);
  pointer-events: none;
}

.toc-virtualized-tree .el-tree-node__content.is-active {
  background: var(--color-accent-soft);
  color: var(--text-primary);
}

.toc-virtualized-tree .toc-node-label.is-active {
  color: var(--text-primary);
  font-weight: 600;
}
</style>
