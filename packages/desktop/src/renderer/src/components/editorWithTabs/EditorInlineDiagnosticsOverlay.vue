<template>
  <div
    ref="overlayRootRef"
    class="editor-inline-diagnostics-overlay"
    data-testid="languagetool-diagnostics-overlay"
  >
    <button
      v-for="marker in visibleMarkers"
      :key="marker.key"
      type="button"
      class="lt-underline-hit"
      :class="[
        `lt-underline-hit--${marker.diagnostic.severity}`,
        { 'is-selected': selectedId === marker.diagnostic.id }
      ]"
      :style="{
        left: `${marker.leftPx}px`,
        top: `${marker.topPx}px`,
        width: `${marker.widthPx}px`,
        height: `${marker.heightPx}px`
      }"
      :title="marker.diagnostic.shortMessage || marker.diagnostic.message"
      :aria-label="marker.diagnostic.message"
      :data-lt-id="marker.diagnostic.id"
      @click.stop="togglePopover(marker)"
    >
      <span
        class="lt-wave-line"
        :class="`lt-wave-line--${marker.diagnostic.severity}`"
        aria-hidden="true"
      >&nbsp;</span>
    </button>

    <div
      v-if="activeMarker"
      ref="popoverRef"
      class="lt-suggestion-popover"
      :style="popoverStyle"
      role="dialog"
      :aria-label="activeMarker.diagnostic.categoryName"
      data-testid="languagetool-suggestion-popover"
      @click.stop
    >
      <div class="lt-popover-header">
        <span
          class="lt-category-pill"
          :class="`lt-category-pill--${activeMarker.diagnostic.severity}`"
        >
          {{ activeMarker.diagnostic.categoryName }}
        </span>
        <span class="lt-rule-id">{{ activeMarker.diagnostic.ruleId }}</span>
      </div>

      <p class="lt-popover-message">
        {{ activeMarker.diagnostic.message }}
      </p>

      <div
        v-if="activeMarker.diagnostic.replacements.length > 0"
        class="lt-replacements-list"
      >
        <button
          v-for="suggestion in activeMarker.diagnostic.replacements.slice(0, 5)"
          :key="suggestion"
          type="button"
          class="lt-replacement-chip"
          :data-testid="`lt-replacement-${suggestion}`"
          @click="handleReplace(activeMarker.diagnostic.id, suggestion)"
        >
          {{ suggestion || '␣' }}
        </button>
      </div>
      <div
        v-else
        class="lt-no-replacements"
      >
        {{ t('plugins.languagetool.noSuggestions') }}
      </div>

      <div class="lt-popover-footer">
        <button
          type="button"
          class="lt-ghost-btn"
          data-testid="lt-ignore-rule-btn"
          @click="handleIgnoreRule(activeMarker.diagnostic.ruleId)"
        >
          {{ t('plugins.languagetool.ignoreRule') }}
        </button>
        <button
          type="button"
          class="lt-ghost-btn"
          data-testid="lt-close-popover-btn"
          @click="closePopover"
        >
          {{ t('plugins.languagetool.close') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LanguagetoolDiagnostic } from '@shared/types/languagetool'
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
  diagnostic: LanguagetoolDiagnostic
  leftPx: number
  topPx: number
  widthPx: number
  heightPx: number
}

const props = defineProps<{
  wrapperEl: HTMLElement | null
  scrollContainerEl: HTMLElement | null
  markdown: string
  diagnostics: readonly LanguagetoolDiagnostic[]
  selectedId: string | null
}>()

const emit = defineEmits<{
  'select-diagnostic': [id: string | null]
  'apply-replacement': [payload: { diagnosticId: string; replacement: string }]
  'ignore-rule': [ruleId: string]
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
const sortedDiagnostics = computed(() => {
  const list = props.diagnostics
  for (let i = 1; i < list.length; i += 1) {
    if (list[i]!.startLine < list[i - 1]!.startLine) {
      return [...list].sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine)
    }
  }
  return list
})
const prefixMaxDiagnosticEndLines = computed(() =>
  buildPrefixMaxEndLines(sortedDiagnostics.value, (d) => d.endLine)
)

const activeMarker = computed<UnderlineGeometry | null>(() => {
  if (!props.selectedId) return null
  return visibleMarkers.value.find((m) => m.diagnostic.id === props.selectedId) ?? null
})

const popoverStyle = computed<Record<string, string>>(() => {
  const marker = activeMarker.value
  if (!marker) return {} as Record<string, string>
  const maxWidth = Math.min(320, Math.max(200, wrapperSize.value.width - 24))
  const left = Math.max(12, Math.min(marker.leftPx, wrapperSize.value.width - maxWidth - 12))
  const preferBelow = marker.topPx + marker.heightPx + 170 < wrapperSize.value.height
  const top = preferBelow
    ? marker.topPx + marker.heightPx + 6
    : Math.max(12, marker.topPx - 148)
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${maxWidth}px`
  }
})

function findTextRangeInBlock (blockEl: HTMLElement, matchedText: string): DOMRect[] {
  if (!matchedText) return []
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

  const idx = combined.indexOf(matchedText)
  if (idx === -1) return []
  const matchEnd = idx + matchedText.length

  const startEntry = textNodes.find((n) => idx >= n.start && idx < n.end)
  const endEntry = textNodes.find((n) => matchEnd > n.start && matchEnd <= n.end)
  if (!startEntry || !endEntry) return []

  const range = document.createRange()
  range.setStart(startEntry.node, idx - startEntry.start)
  range.setEnd(endEntry.node, matchEnd - endEntry.start)
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
  return rects
}

function measureDiagnostics (): void {
  const wrapper = props.wrapperEl
  const scrollEl = props.scrollContainerEl
  if (!wrapper || !scrollEl || props.diagnostics.length === 0) {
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

  const orderedDiagnostics = sortedDiagnostics.value
  const { startIdx, endIdx } = sliceSortedLineRange(
    orderedDiagnostics,
    visibleWindow.minLine,
    visibleWindow.maxLine,
    (d) => d.startLine,
    (d) => d.endLine,
    prefixMaxDiagnosticEndLines.value
  )

  const nextMarkers: UnderlineGeometry[] = []
  for (let i = startIdx; i < endIdx; i += 1) {
    const diag = orderedDiagnostics[i]!
    if (diag.endLine < visibleWindow.minLine) continue
    const blockSpan = resolveBlockRange(blocks, diag.startLine, diag.endLine)
    if (!blockSpan) continue

    for (let idx = blockSpan.firstBlockIdx; idx <= blockSpan.lastBlockIdx; idx += 1) {
      if (!visibleWindow.visibleBlockRects.has(idx)) continue
      const blockEl = blockElements.get(idx)
      if (!blockEl) continue

      const clientRects = findTextRangeInBlock(blockEl, diag.matchedText)
      for (let rIdx = 0; rIdx < clientRects.length; rIdx += 1) {
        const rect = clientRects[rIdx]!
        if (rect.bottom < scrollRect.top || rect.top > scrollRect.bottom) continue
        nextMarkers.push({
          key: `${diag.id}-${idx}-${rIdx}`,
          diagnostic: diag,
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
    measureDiagnostics()
  })
}

function togglePopover (marker: UnderlineGeometry): void {
  const nextId = props.selectedId === marker.diagnostic.id ? null : marker.diagnostic.id
  emit('select-diagnostic', nextId)
  if (nextId) {
    nextTick(() => {
      popoverRef.value?.focus()
    }).catch(() => {})
  }
}

function closePopover (): void {
  emit('select-diagnostic', null)
}

function handleReplace (diagnosticId: string, replacement: string): void {
  emit('apply-replacement', { diagnosticId, replacement })
}

function handleIgnoreRule (ruleId: string): void {
  emit('ignore-rule', ruleId)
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
  () => [props.markdown, props.diagnostics],
  () => {
    scheduleMeasure()
  },
  { deep: true }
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
.editor-inline-diagnostics-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
}

.lt-underline-hit {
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

.lt-underline-hit:hover,
.lt-underline-hit.is-selected {
  background: var(--color-accent-soft);
}

.lt-wave-line {
  display: block;
  width: 100%;
  line-height: 1;
  font-size: 14px;
  color: transparent;
  user-select: none;
  text-decoration-skip-ink: none;
}

.lt-wave-line--error {
  text-decoration: underline wavy var(--color-danger);
  text-decoration-thickness: 1.5px;
}

.lt-wave-line--warning {
  text-decoration: underline wavy var(--color-warning);
  text-decoration-thickness: 1.5px;
}

.lt-suggestion-popover {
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

.lt-popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.lt-category-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
}

.lt-category-pill--error {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.lt-category-pill--warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.lt-rule-id {
  font-size: 11px;
  color: var(--text-tertiary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lt-popover-message {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--text-primary);
}

.lt-replacements-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.lt-replacement-chip {
  border: 1px solid transparent;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-radius: var(--radius-sm);
  padding: 3px 9px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--motion-fast);
}

.lt-replacement-chip:hover {
  background: var(--color-accent-selected);
}

.lt-no-replacements {
  font-size: 12px;
  color: var(--text-tertiary);
}

.lt-popover-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 6px;
}

.lt-ghost-btn {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--motion-fast), color var(--motion-fast);
}

.lt-ghost-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}
</style>
