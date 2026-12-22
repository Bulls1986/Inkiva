<template>
  <div
    ref="overlayRootRef"
    class="style-linter-overlay"
    data-testid="style-linter-overlay"
  >
    <button
      v-for="marker in visibleMarkers"
      :key="marker.key"
      type="button"
      class="sl-underline-hit"
      :class="{ 'is-selected': selectedId === marker.issue.id }"
      :style="{
        left: `${marker.leftPx}px`,
        top: `${marker.topPx}px`,
        width: `${marker.widthPx}px`,
        height: `${marker.heightPx}px`
      }"
      :title="marker.issue.message"
      :aria-label="marker.issue.message"
      :data-sl-id="marker.issue.id"
      @click.stop="togglePopover(marker)"
    >
      <span
        class="sl-dashed-line"
        :class="`sl-dashed-line--${marker.issue.category || 'ai-ism'}`"
        aria-hidden="true"
      >&nbsp;</span>
    </button>

    <div
      v-if="activeMarker"
      ref="popoverRef"
      class="sl-suggestion-popover"
      :style="popoverStyle"
      role="dialog"
      tabindex="-1"
      :aria-label="categoryLabel(activeMarker.issue)"
      data-testid="style-linter-popover"
      @click.stop
    >
      <div class="sl-popover-header">
        <span
          class="sl-category-pill"
          :class="`sl-category-pill--${activeMarker.issue.category || 'ai-ism'}`"
        >
          {{ categoryLabel(activeMarker.issue) }}
        </span>
        <span class="sl-line-tag tabular-nums">L{{ activeMarker.issue.line }}</span>
      </div>

      <p class="sl-popover-message">
        {{ activeMarker.issue.message }}
      </p>

      <p
        v-if="activeMarker.issue.suggestion"
        class="sl-popover-suggestion"
      >
        {{ activeMarker.issue.suggestion }}
      </p>

      <div class="sl-popover-footer">
        <button
          v-if="activeMarker.issue.ignoreKey"
          type="button"
          class="sl-ghost-btn"
          data-testid="style-linter-ignore-btn"
          @click="handleIgnore(activeMarker.issue.ignoreKey)"
        >
          {{ t('styleLinter.ignoreItem') }}
        </button>
        <button
          type="button"
          class="sl-ghost-btn"
          data-testid="style-linter-close-popover-btn"
          @click="closePopover"
        >
          {{ t('styleLinter.close') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PreflightIssue } from '@shared/types/preflight'
import { indexTopLevelMarkdownBlocks } from '@/util/lineNavigation'
import {
  buildPrefixMaxEndLines,
  collectMountedBlockElements,
  collectVisibleBlockLineWindow,
  resolveBlockRange,
  resolveEditorBlocksRoot,
  sliceSortedLineRange
} from '@/services/git/gitGutterLayout'

interface UnderlineGeometry {
  key: string
  issue: PreflightIssue
  leftPx: number
  topPx: number
  widthPx: number
  heightPx: number
}

const props = defineProps<{
  wrapperEl: HTMLElement | null
  scrollContainerEl: HTMLElement | null
  markdown: string
  issues: readonly PreflightIssue[]
  selectedId: string | null
}>()

const emit = defineEmits<{
  'select-issue': [id: string | null]
  'ignore-item': [ignoreKey: string]
}>()

const { t } = useI18n()

const overlayRootRef = ref<HTMLElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const visibleMarkers = ref<UnderlineGeometry[]>([])
const wrapperSize = ref({ width: 800, height: 600 })

let rafId: number | null = null
let boundScrollEl: HTMLElement | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null

const blockIndexModel = computed(() => indexTopLevelMarkdownBlocks(props.markdown))
const sortedIssues = computed(() => {
  const list = props.issues
  for (let i = 1; i < list.length; i += 1) {
    const currLine = list[i]!.startLine ?? list[i]!.line
    const prevLine = list[i - 1]!.startLine ?? list[i - 1]!.line
    if (currLine < prevLine) {
      return [...list].sort((a, b) => (a.startLine ?? a.line) - (b.startLine ?? b.line))
    }
  }
  return list
})
const prefixMaxIssueEndLines = computed(() =>
  buildPrefixMaxEndLines(sortedIssues.value, (issue) => issue.endLine ?? issue.line)
)

const activeMarker = computed<UnderlineGeometry | null>(() => {
  if (!props.selectedId) return null
  return visibleMarkers.value.find((m) => m.issue.id === props.selectedId) ?? null
})

const popoverStyle = computed<Record<string, string>>(() => {
  const marker = activeMarker.value
  if (!marker) return {} as Record<string, string>
  const maxWidth = Math.min(300, Math.max(200, wrapperSize.value.width - 24))
  const left = Math.max(12, Math.min(marker.leftPx, wrapperSize.value.width - maxWidth - 12))
  const preferBelow = marker.topPx + marker.heightPx + 160 < wrapperSize.value.height
  const top = preferBelow
    ? marker.topPx + marker.heightPx + 6
    : Math.max(12, marker.topPx - 140)
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${maxWidth}px`
  }
})

function categoryLabel (issue: PreflightIssue): string {
  if (issue.category === 'long-sentence') return t('styleLinter.categories.longSentence')
  if (issue.category === 'repetition') return t('styleLinter.categories.repetition')
  return t('styleLinter.categories.aiIsm')
}

function findTextRangeInBlock (blockEl: HTMLElement, matchedText: string): DOMRect[] {
  if (!matchedText) return []
  const needle = matchedText.slice(0, 64)
  const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT)
  const textNodes: Array<{ node: Text; start: number; end: number }> = []
  let combined = ''
  let current = walker.nextNode()
  while (current) {
    const node = current as Text
    const content = node.textContent ?? ''
    if (content.length > 0) {
      const start = combined.length
      combined += content
      textNodes.push({ node, start, end: combined.length })
    }
    current = walker.nextNode()
  }

  const idx = combined.indexOf(needle)
  if (idx === -1) return []
  const matchEnd = idx + needle.length

  const startEntry = textNodes.find((n) => idx >= n.start && idx < n.end)
  const endEntry = textNodes.find((n) => matchEnd > n.start && matchEnd <= n.end)
  if (!startEntry || !endEntry) return []

  const range = document.createRange()
  range.setStart(startEntry.node, idx - startEntry.start)
  range.setEnd(endEntry.node, matchEnd - endEntry.start)
  return Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
}

function measureIssues (): void {
  const wrapper = props.wrapperEl
  const scrollEl = props.scrollContainerEl
  if (!wrapper || !scrollEl || props.issues.length === 0) {
    visibleMarkers.value = []
    return
  }

  const blocksRoot = resolveEditorBlocksRoot(scrollEl)
  if (!blocksRoot) {
    visibleMarkers.value = []
    return
  }

  const wrapperRect = wrapper.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  wrapperSize.value = { width: wrapperRect.width, height: wrapperRect.height }

  const blocks = blockIndexModel.value.blocks
  const blockElements = collectMountedBlockElements(blocksRoot, blocks)
  const visibleTop = scrollRect.top - 24
  const visibleBottom = scrollRect.bottom + 24
  const visibleWindow = collectVisibleBlockLineWindow(blockElements, blocks, visibleTop, visibleBottom)
  if (!visibleWindow) {
    visibleMarkers.value = []
    return
  }

  const orderedIssues = sortedIssues.value
  const { startIdx, endIdx } = sliceSortedLineRange(
    orderedIssues,
    visibleWindow.minLine,
    visibleWindow.maxLine,
    (issue) => issue.startLine ?? issue.line,
    (issue) => issue.endLine ?? issue.line,
    prefixMaxIssueEndLines.value
  )

  const nextMarkers: UnderlineGeometry[] = []
  for (let i = startIdx; i < endIdx; i += 1) {
    const issue = orderedIssues[i]!
    const issueEndLine = issue.endLine ?? issue.line
    if (issueEndLine < visibleWindow.minLine) continue
    const needle = issue.matchedText || issue.target || ''
    if (!needle) continue
    const blockSpan = resolveBlockRange(
      blocks,
      issue.startLine ?? issue.line,
      issueEndLine
    )
    if (!blockSpan) continue

    for (let idx = blockSpan.firstBlockIdx; idx <= blockSpan.lastBlockIdx; idx += 1) {
      if (!visibleWindow.visibleBlockRects.has(idx)) continue
      const blockEl = blockElements.get(idx)
      if (!blockEl) continue

      const clientRects = findTextRangeInBlock(blockEl, needle)
      for (let rIdx = 0; rIdx < clientRects.length; rIdx += 1) {
        const rect = clientRects[rIdx]
        if (rect.bottom < scrollRect.top || rect.top > scrollRect.bottom) continue
        nextMarkers.push({
          key: `${issue.id}-${idx}-${rIdx}`,
          issue,
          leftPx: rect.left - wrapperRect.left,
          topPx: rect.top - wrapperRect.top,
          widthPx: Math.max(8, rect.width),
          heightPx: Math.max(14, rect.height + 2)
        })
      }
    }
  }

  visibleMarkers.value = nextMarkers
}

function scheduleMeasure (): void {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(() => {
    rafId = null
    measureIssues()
  })
}

function togglePopover (marker: UnderlineGeometry): void {
  const nextId = props.selectedId === marker.issue.id ? null : marker.issue.id
  emit('select-issue', nextId)
  if (nextId) {
    nextTick(() => {
      popoverRef.value?.focus()
    }).catch(() => {})
  }
}

function closePopover (): void {
  emit('select-issue', null)
}

function handleIgnore (ignoreKey: string): void {
  emit('ignore-item', ignoreKey)
}

function handleDocumentPointerDown (event: PointerEvent): void {
  if (!props.selectedId) return
  const target = event.target as Node | null
  if (!target) return
  if (popoverRef.value?.contains(target)) return
  if (overlayRootRef.value?.contains(target)) return
  closePopover()
}

function handleDocumentKeydown (event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.selectedId) {
    closePopover()
  }
}

function bindObservers (): void {
  if (boundScrollEl) {
    boundScrollEl.removeEventListener('scroll', scheduleMeasure)
    boundScrollEl = null
  }
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()

  const scrollEl = props.scrollContainerEl
  if (scrollEl) {
    boundScrollEl = scrollEl
    scrollEl.addEventListener('scroll', scheduleMeasure, { passive: true })

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure)
      resizeObserver.observe(scrollEl)
      if (props.wrapperEl) resizeObserver.observe(props.wrapperEl)
    }

    const blocksRoot = resolveEditorBlocksRoot(scrollEl)
    if (blocksRoot && typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(scheduleMeasure)
      mutationObserver.observe(blocksRoot, {
        childList: true,
        subtree: true,
        characterData: true
      })
    }
  }
}

watch(
  () => [props.wrapperEl, props.scrollContainerEl],
  () => {
    bindObservers()
    scheduleMeasure()
  },
  { immediate: true }
)

watch(
  () => [props.markdown, props.issues],
  () => {
    scheduleMeasure()
  },
  { deep: false }
)

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerDown)
  document.addEventListener('keydown', handleDocumentKeydown)
  scheduleMeasure()
})

onBeforeUnmount(() => {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
  if (boundScrollEl) {
    boundScrollEl.removeEventListener('scroll', scheduleMeasure)
    boundScrollEl = null
  }
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
  document.removeEventListener('keydown', handleDocumentKeydown)
})
</script>

<style scoped>
.style-linter-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
}

.sl-underline-hit {
  position: absolute;
  padding: 0;
  margin: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
  display: flex;
  align-items: flex-end;
  border-radius: var(--radius-sm);
}

.sl-underline-hit:hover,
.sl-underline-hit.is-selected {
  background: var(--color-accent-soft);
}

.sl-dashed-line {
  display: block;
  width: 100%;
  line-height: 1;
  font-size: 14px;
  color: transparent;
  user-select: none;
  text-decoration-skip-ink: none;
}

.sl-dashed-line--long-sentence {
  text-decoration: underline dashed var(--color-info);
  text-decoration-thickness: 1.5px;
}

.sl-dashed-line--repetition {
  text-decoration: underline dashed var(--color-warning);
  text-decoration-thickness: 1.5px;
}

.sl-dashed-line--ai-ism {
  text-decoration: underline dashed var(--color-important);
  text-decoration-thickness: 1.5px;
}

.sl-suggestion-popover {
  position: absolute;
  pointer-events: auto;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sl-popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sl-category-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
}

.sl-category-pill--long-sentence {
  background: var(--color-info-soft);
  color: var(--color-info-text);
}

.sl-category-pill--repetition {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.sl-category-pill--ai-ism {
  background: var(--color-important-soft);
  color: var(--color-important-text);
}

.sl-line-tag {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.sl-popover-message {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--text-primary);
}

.sl-popover-suggestion {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.sl-popover-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 6px;
}

.sl-ghost-btn {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--motion-fast), color var(--motion-fast);
}

.sl-ghost-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

@media (prefers-reduced-motion: reduce) {
  .sl-ghost-btn {
    transition: none;
  }
}
</style>
