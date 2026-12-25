<template>
  <div
    ref="overlayRootRef"
    class="git-gutter-overlay"
    data-testid="git-gutter-overlay"
  >
    <template
      v-for="marker in visibleMarkers"
      :key="marker.hunk.id"
    >
      <button
        v-if="marker.hunk.type === 'del'"
        type="button"
        class="git-gutter-del-hit"
        :class="{ active: selectedHunkId === marker.hunk.id }"
        :data-testid="`git-gutter-del-${marker.hunk.id}`"
        :style="{
          left: `${marker.leftPx - 17}px`,
          top: `${marker.topPx - 7}px`
        }"
        :aria-label="markerAriaLabel(marker.hunk)"
        :title="markerAriaLabel(marker.hunk)"
        @click.stop="toggleHunkPopover(marker)"
      >
        <span
          class="git-gutter-del-marker"
          aria-hidden="true"
        />
      </button>

      <button
        v-else
        type="button"
        class="git-gutter-hit"
        :class="{ active: selectedHunkId === marker.hunk.id }"
        :data-testid="`git-gutter-bar-${marker.hunk.id}`"
        :style="{
          left: `${marker.leftPx - 17}px`,
          top: `${marker.topPx}px`,
          height: `${marker.heightPx}px`
        }"
        :aria-label="markerAriaLabel(marker.hunk)"
        :title="markerAriaLabel(marker.hunk)"
        @click.stop="toggleHunkPopover(marker)"
      >
        <span
          class="git-gutter-bar"
          :class="marker.hunk.type"
          aria-hidden="true"
        />
      </button>
    </template>

    <section
      v-if="activeHunk && popoverPosition"
      ref="popoverRef"
      class="hunk-popover"
      data-testid="git-hunk-popover"
      role="dialog"
      :aria-label="markerAriaLabel(activeHunk)"
      :style="{
        left: `${popoverPosition.left}px`,
        top: `${popoverPosition.top}px`
      }"
      @keydown.esc.stop="($event) => { if (!$event.isComposing && $event.keyCode !== 229) closePopover() }"
    >
      <header class="hunk-pop-head">
        <div class="hunk-meta">
          <span
            class="hunk-tag"
            :class="activeHunk.type"
          >
            {{ hunkTypeLabel(activeHunk.type) }}
          </span>
          <span class="hunk-range">{{ formatHunkRange(activeHunk) }}</span>
        </div>
        <div class="hunk-actions">
          <button
            ref="revertButtonRef"
            type="button"
            class="hunk-btn hunk-btn--danger"
            data-testid="git-hunk-revert"
            :disabled="isReadOnly"
            @click="emit('revert-hunk', activeHunk.id)"
          >
            {{ t('git.hunk.revert') }}
          </button>
          <button
            type="button"
            class="hunk-btn hunk-btn--ghost"
            data-testid="git-hunk-full-diff"
            @click="emit('open-full-diff')"
          >
            {{ t('git.hunk.fullDiff') }}
          </button>
          <button
            type="button"
            class="hunk-btn hunk-btn--close"
            data-testid="git-hunk-close"
            :aria-label="t('common.close')"
            @click="closePopover"
          >
            ✕
          </button>
        </div>
      </header>

      <div
        class="hunk-diff-body"
        data-testid="git-hunk-diff-body"
      >
        <div
          v-for="row in activeHunk.rows"
          :key="row.id"
          class="diff-line"
          :class="row.type"
        >
          <span
            class="diff-line-sign"
            aria-hidden="true"
          >{{ row.type === 'del' ? '-' : '+' }}</span>
          <span class="diff-line-text">{{ row.text || ' ' }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { GitGutterChangeType, GitGutterHunk } from '@/services/git/gitGutterDiff'
import {
  collectMountedBlockElements,
  computeVisibleGutterMarkers,
  resolveEditorBlocksRoot,
  type GutterMarkerGeometry
} from '@/services/git/gitGutterLayout'
import { indexTopLevelMarkdownBlocks } from '@/util/lineNavigation'

const props = defineProps<{
  wrapperEl: HTMLElement | null
  scrollContainerEl: HTMLElement | null
  markdown: string
  hunks: readonly GitGutterHunk[]
  selectedHunkId: string | null
  isReadOnly: boolean
}>()

const emit = defineEmits<{
  'select-hunk': [hunkId: string | null]
  'revert-hunk': [hunkId: string]
  'open-full-diff': []
}>()

const { t } = useI18n()

const overlayRootRef = ref<HTMLElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const revertButtonRef = ref<HTMLButtonElement | null>(null)
const visibleMarkers = ref<GutterMarkerGeometry[]>([])
const wrapperSize = ref({ width: 800, height: 600 })

let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null
let boundScrollEl: HTMLElement | null = null

const blockIndexModel = computed(() => indexTopLevelMarkdownBlocks(props.markdown))

const activeHunk = computed<GitGutterHunk | null>(
  () => props.hunks.find((h) => h.id === props.selectedHunkId) ?? null
)

const activeMarker = computed<GutterMarkerGeometry | null>(
  () => visibleMarkers.value.find((m) => m.hunk.id === props.selectedHunkId) ?? null
)

const popoverPosition = computed(() => {
  const marker = activeMarker.value
  if (!marker) return null
  const popWidth = Math.min(480, Math.max(260, wrapperSize.value.width - 32))
  const left = Math.max(
    12,
    Math.min(marker.leftPx, wrapperSize.value.width - popWidth - 16)
  )
  const preferredTop =
    marker.hunk.type === 'del'
      ? marker.topPx + 12
      : marker.topPx + Math.min(marker.heightPx, 36) + 6
  const top = Math.max(8, Math.min(preferredTop, wrapperSize.value.height - 230))
  return { left, top }
})

const hunkTypeLabel = (type: GitGutterChangeType): string => {
  if (type === 'add') return t('git.gutter.added')
  if (type === 'del') return t('git.gutter.deleted')
  return t('git.gutter.modified')
}

const formatHunkRange = (hunk: GitGutterHunk): string => {
  if (hunk.type === 'del') {
    const start = hunk.oldStartLine ?? hunk.anchorLine
    const end = hunk.oldEndLine ?? start
    return start === end ? `L${start} · HEAD` : `L${start}–L${end} · HEAD`
  }
  return hunk.newStartLine === hunk.newEndLine
    ? `L${hunk.newStartLine} · HEAD`
    : `L${hunk.newStartLine}–L${hunk.newEndLine} · HEAD`
}

const markerAriaLabel = (hunk: GitGutterHunk): string =>
  `${hunkTypeLabel(hunk.type)} (${formatHunkRange(hunk)})`

const measureVisibleMarkers = (): void => {
  const wrapper = props.wrapperEl
  const scrollEl = props.scrollContainerEl
  if (!wrapper || !scrollEl || props.hunks.length === 0) {
    visibleMarkers.value = []
    return
  }

  const blocksRoot = resolveEditorBlocksRoot(scrollEl)
  if (!blocksRoot) {
    visibleMarkers.value = []
    return
  }

  // Single-pass DOM geometry batch read inside rAF to prevent forced reflows.
  const wrapperRect = wrapper.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  wrapperSize.value = { width: wrapperRect.width, height: wrapperRect.height }

  const blocks = blockIndexModel.value.blocks
  const blockElements = collectMountedBlockElements(blocksRoot, blocks)
  const rectByBlockIndex = new Map<number, DOMRect>()
  const visibleTop = scrollRect.top - 24
  const visibleBottom = scrollRect.bottom + 24
  for (const [blockIdx, el] of blockElements) {
    const rect = el.getBoundingClientRect()
    if (rect.bottom >= visibleTop && rect.top <= visibleBottom) {
      rectByBlockIndex.set(blockIdx, rect)
    }
  }

  visibleMarkers.value = computeVisibleGutterMarkers({
    hunks: props.hunks,
    blocks,
    rectByBlockIndex,
    wrapperRect,
    scrollRect
  })
}

const scheduleMeasure = (): void => {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(() => {
    rafId = null
    measureVisibleMarkers()
  })
}

const toggleHunkPopover = (marker: GutterMarkerGeometry): void => {
  const nextId = props.selectedHunkId === marker.hunk.id ? null : marker.hunk.id
  emit('select-hunk', nextId)
  if (nextId !== null) {
    nextTick(() => {
      revertButtonRef.value?.focus()
    }).catch(() => undefined)
  }
}

const closePopover = (): void => {
  emit('select-hunk', null)
}

const handleDocumentPointerDown = (event: PointerEvent): void => {
  if (!props.selectedHunkId) return
  const target = event.target as Node | null
  if (!target) return
  if (popoverRef.value?.contains(target)) return
  if (overlayRootRef.value?.contains(target)) return
  closePopover()
}

const handleDocumentKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape' && props.selectedHunkId) {
    closePopover()
  }
}

const bindObservers = (): void => {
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
      mutationObserver.observe(blocksRoot, { childList: true })
    }
  }

  scheduleMeasure()
}

watch(
  () => [props.wrapperEl, props.scrollContainerEl],
  () => bindObservers(),
  { immediate: true }
)

watch(
  () => [props.hunks, props.markdown],
  () => scheduleMeasure(),
  { deep: false }
)

onMounted(() => {
  window.addEventListener('pointerdown', handleDocumentPointerDown, true)
  window.addEventListener('keydown', handleDocumentKeydown, true)
  bindObservers()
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
  resizeObserver = null
  mutationObserver?.disconnect()
  mutationObserver = null
  window.removeEventListener('pointerdown', handleDocumentPointerDown, true)
  window.removeEventListener('keydown', handleDocumentKeydown, true)
})
</script>

<style scoped>
.git-gutter-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 2;
}

.git-gutter-hit {
  position: absolute;
  width: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
  display: flex;
  justify-content: center;
}

.git-gutter-hit:focus-visible,
.git-gutter-del-hit:focus-visible,
.hunk-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.git-gutter-bar {
  width: 2px;
  height: 100%;
  border-radius: 2px;
  opacity: 0.72;
  transition: width var(--motion-fast), opacity var(--motion-fast);
}

.git-gutter-hit:hover .git-gutter-bar,
.git-gutter-hit.active .git-gutter-bar {
  width: 3px;
  opacity: 1;
}

.git-gutter-bar.add {
  background: var(--git-gutter-add);
}

.git-gutter-bar.mod {
  background: var(--git-gutter-mod);
}

.git-gutter-del-hit {
  position: absolute;
  width: 12px;
  height: 14px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
}

.git-gutter-del-marker {
  width: 0;
  height: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 6px solid var(--git-gutter-del);
  opacity: 0.85;
  transition: transform var(--motion-fast), opacity var(--motion-fast);
}

.git-gutter-del-hit:hover .git-gutter-del-marker,
.git-gutter-del-hit.active .git-gutter-del-marker {
  transform: scale(1.2);
  opacity: 1;
}

.hunk-popover {
  position: absolute;
  width: min(480px, calc(100% - 24px));
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating);
  pointer-events: auto;
  overflow: hidden;
  font-family: var(--font-family-ui);
}

.hunk-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.hunk-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  min-width: 0;
}

.hunk-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  white-space: nowrap;
}

.hunk-tag.mod {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.hunk-tag.add {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.hunk-tag.del {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.hunk-range {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hunk-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.hunk-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.hunk-btn--danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.hunk-btn--danger:hover:not(:disabled) {
  filter: brightness(0.95);
}

.hunk-btn--danger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.hunk-btn--ghost {
  background: transparent;
  color: var(--text-secondary);
}

.hunk-btn--ghost:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.hunk-btn--close {
  width: 26px;
  padding: 0;
  background: transparent;
  color: var(--text-secondary);
}

.hunk-btn--close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.hunk-diff-body {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 1.55;
  padding: 6px 0;
  max-height: 180px;
  overflow-y: auto;
}

.diff-line {
  display: flex;
  gap: 8px;
  padding: 2px 12px;
  white-space: pre-wrap;
  word-break: break-word;
}

.diff-line.del {
  background: var(--diff-del-bg);
  color: var(--diff-del-accent);
}

.diff-line.add {
  background: var(--diff-add-bg);
  color: var(--diff-add-accent);
}

.diff-line-sign {
  flex: 0 0 auto;
  user-select: none;
  font-weight: 600;
}

.diff-line-text {
  flex: 1 1 auto;
  min-width: 0;
}
</style>
