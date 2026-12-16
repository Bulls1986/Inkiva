<template>
  <div
    ref="viewport"
    class="el-tree toc-virtualized-tree"
    :class="{ 'is-reordering': isReordering }"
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
          :aria-expanded="row.hasChildren ? isExpanded(row.key) : undefined"
          :aria-current="row.slug === activeTocSlug ? 'location' : undefined"
          :aria-label="String(row.label)"
          tabindex="-1"
        >
          <div
            class="el-tree-node__content"
            :class="{
              'is-draggable': !reorderDisabled,
              'is-dragging': isReordering && dragSourceKey === row.key,
              'is-drop-before':
                isReordering && dropTargetKey === row.key && dropPosition === 'before' && !dropInvalid,
              'is-drop-after':
                isReordering && dropTargetKey === row.key && dropPosition === 'after' && !dropInvalid,
              'is-drop-invalid': isReordering && dropTargetKey === row.key && dropInvalid
            }"
            :data-toc-key="row.key"
            :style="{ paddingLeft: `${row.depth * 10 + 8}px` }"
            @mousedown.prevent
            @click="handleRowClick(row)"
            @contextmenu.prevent="emit('node-contextmenu', { event: $event, data: row })"
          >
            <button
              v-if="row.hasChildren"
              type="button"
              tabindex="-1"
              class="toc-virtual-toggle"
              :aria-expanded="isExpanded(row.key)"
              :aria-label="isExpanded(row.key) ? 'Collapse heading' : 'Expand heading'"
              @mousedown.prevent
              @click.stop="handleToggleClick(row.key)"
            >
              <el-icon
                :size="12"
                :class="{ fold: !isExpanded(row.key) }"
              >
                <ArrowRight />
              </el-icon>
            </button>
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
              v-if="isSectionCollapsed(row.key)"
              type="button"
              class="toc-node-folded-badge"
              data-testid="toc-node-folded-badge"
              :title="t('sideBar.toc.foldedInEditor', { shortcut: toggleFoldShortcut })"
              :aria-label="t('sideBar.toc.foldedInEditor', { shortcut: toggleFoldShortcut })"
              @mousedown.prevent.stop
              @click.stop="emit('set-section-collapsed', { slug: String(row.slug), collapsed: false })"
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
              v-else-if="isSectionCollapsible(row.key)"
              type="button"
              class="toc-node-fold-btn"
              data-testid="toc-node-fold-btn"
              :title="t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })"
              :aria-label="t('sideBar.toc.foldSectionInEditor', { shortcut: toggleFoldShortcut })"
              @mousedown.prevent.stop
              @click.stop="emit('set-section-collapsed', { slug: String(row.slug), collapsed: true })"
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
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, onBeforeUnmount, watch } from 'vue'
import { calculateVirtualWindow } from '@/util/virtualization'
import { createTocRowModel, type VirtualTocRow } from '@/util/tocVirtualization'
import type { KeyedTocNode } from '@/util/tocKeys'
import { ArrowRight } from '@element-plus/icons-vue'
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
    reorderDisabled?: boolean
    isReordering?: boolean
    dragSourceKey?: string | null
    dropTargetKey?: string | null
    dropPosition?: 'before' | 'after' | null
    dropInvalid?: boolean
    emptyHeadingLabel?: string
  }>(),
  {
    headingCollapseBySlug: () => ({}),
    reorderDisabled: false,
    isReordering: false,
    dragSourceKey: null,
    dropTargetKey: null,
    dropPosition: null,
    dropInvalid: false,
    emptyHeadingLabel: '(Untitled heading)'
  }
)

const emit = defineEmits<{
  (event: 'node-click', data: { slug: unknown }): void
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

const ROW_HEIGHT = 34
const DEFAULT_VIEWPORT_HEIGHT = 600
const viewport = ref<HTMLDivElement | null>(null)
const scrollTop = ref(0)
const viewportHeight = ref(DEFAULT_VIEWPORT_HEIGHT)

const expanded = computed(() => new Set(props.expandedKeys))
const rowModel = computed(() => createTocRowModel(props.nodes, expanded.value))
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
  emit('node-click', { slug: row.slug })
}

const handleToggleClick = (key: string): void => {
  focusedKey.value = key
  focusViewport()
  toggle(key)
}

const handleKeydown = (event: KeyboardEvent): void => {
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
    if (row.hasChildren && isExpanded(row.key)) toggle(row.key)
    else {
      for (let i = index - 1; i >= 0; i--) {
        if (rows[i]!.depth < row.depth) {
          next = i
          break
        }
      }
    }
  } else if (event.key === 'ArrowRight') {
    if (row.hasChildren && !isExpanded(row.key)) toggle(row.key)
    else if (rows[index + 1]?.depth > row.depth) next = index + 1
  } else if (event.key === 'Enter' || event.key === ' ') {
    emit('node-click', { slug: row.slug })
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

.toc-virtualized-tree .el-tree-node {
  height: 34px;
  margin-top: 0;
}

.toc-virtualized-tree:focus-visible .el-tree-node[data-focused="true"] > .el-tree-node__content {
  outline: 2px solid var(--color-accent-focus);
  outline-offset: -2px;
}

.toc-virtualized-tree .el-tree-node__content {
  height: 34px;
}

.toc-virtualized-tree .el-tree-node__content:not(.is-draggable) {
  cursor: pointer;
}

.toc-virtualized-tree .el-tree-node__content:hover {
  background: var(--surface-hover);
}

.toc-virtual-toggle {
  display: inline-flex;
  flex: 0 0 20px;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 24px;
  padding: 0;
  border: 0;
  color: var(--icon-secondary);
  background: transparent;
  cursor: pointer;
}

.toc-virtual-toggle .el-icon {
  transition: transform var(--motion-normal);
  transform: rotate(90deg);
}

.toc-virtual-toggle .el-icon.fold {
  transform: rotate(0);
}

.toc-virtualized-tree .toc-node-label {
  flex: 1;
  min-width: 0;
}
</style>
