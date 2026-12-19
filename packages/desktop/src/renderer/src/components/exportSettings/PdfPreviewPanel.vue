<template>
  <section
    class="pdf-preview-panel"
    :class="{ 'has-missing-banner': showMissingBanner }"
    data-testid="pdf-preview-panel"
  >
    <div class="preview-stage-bar">
      <span
        class="preview-stage-meta"
        data-testid="pdf-preview-stage-meta"
      >
        {{ stageMetaText }}
      </span>
      <div class="preview-stage-actions">
        <button
          type="button"
          class="preview-stage-refresh-btn"
          :data-testid="hasPreviewButton ? 'pdf-preview-regenerate' : 'pdf-preview-generate'"
          :data-primary="state.status === 'stale' ? 'true' : 'false'"
          :disabled="!canGenerate"
          @click="$emit('generatePreview')"
        >
          {{
            state.status === 'failed'
              ? t('exportSettings.retryPreview')
              : hasPreviewButton
                ? t('exportSettings.refreshPreview')
                : t('exportSettings.generatePreview')
          }}
        </button>
        <button
          type="button"
          class="preview-jump-link"
          data-testid="pdf-jump-settings"
          @click="$emit('jumpToSettings')"
        >
          {{ t('exportSettings.viewSettings') }}
        </button>
      </div>
    </div>

    <div
      ref="surfaceRef"
      class="preview-surface"
      :aria-busy="isGenerating"
    >
      <div
        v-show="showCanvas"
        class="preview-stage-frame"
      >
        <div class="preview-canvas-wrap">
          <canvas
            ref="canvasRef"
            class="preview-canvas"
          />
          <div
            v-if="activeHighlight && activeHighlight.pageNumber === state.currentPage"
            :key="activeHighlight.seq"
            class="preview-missing-highlight"
            data-testid="pdf-missing-highlight"
            :style="highlightStyle"
          />
        </div>
        <div
          v-if="isGenerating"
          class="preview-updating-pill"
          data-testid="pdf-preview-updating-pill"
        >
          {{ t('exportSettings.preview.generatingTitle') }}
        </div>
      </div>
      <div
        v-if="!showCanvas"
        class="preview-placeholder"
      >
        <div
          v-if="isGenerating"
          class="preview-skeleton-page"
          aria-hidden="true"
        >
          <span class="preview-skeleton-line is-title" />
          <span class="preview-skeleton-line" />
          <span class="preview-skeleton-line is-medium" />
          <span class="preview-skeleton-line" />
          <span class="preview-skeleton-line is-short" />
        </div>
        <span>{{ placeholderText }}</span>
      </div>
    </div>

    <div
      v-if="showMissingBanner"
      class="preview-missing-banner"
      data-testid="pdf-preview-missing-banner"
      role="note"
      aria-live="polite"
    >
      <div class="preview-missing-header">
        <div class="preview-missing-summary">
          {{ missingBannerSummary }}
        </div>
        <button
          v-if="missingItems.length > 0"
          type="button"
          class="preview-missing-toggle"
          data-testid="pdf-missing-toggle"
          :aria-expanded="isMissingListExpanded"
          @click="isMissingListExpanded = !isMissingListExpanded"
        >
          {{ isMissingListExpanded ? `${t('exportSettings.preview.collapseMissingList')} ▴` : `${t('exportSettings.preview.expandMissingList')} ▾` }}
        </button>
      </div>
      <div
        v-if="unknownMissingCount > 0"
        class="preview-missing-note"
        data-testid="pdf-preview-missing-pagination-note"
      >
        {{ t('exportSettings.preview.missingUnknownPaginationNote') }}
      </div>
      <ul
        v-if="missingItems.length > 0 && isMissingListExpanded"
        class="preview-missing-list"
        data-testid="pdf-preview-missing-list"
      >
        <li
          v-for="item in missingItems"
          :key="`${item.index}-${item.layoutKind}`"
          class="preview-missing-item"
          :class="{ 'is-known': item.knownSize, 'is-unknown': !item.knownSize }"
          data-testid="pdf-missing-image-item"
          :data-known-size="String(item.knownSize)"
          :data-layout-kind="item.layoutKind"
        >
          <div class="preview-missing-info">
            <span
              class="preview-missing-name"
              :title="formatMissingItemLabel(item)"
            >
              {{ formatMissingItemLabel(item) }}
            </span>
            <span class="preview-missing-tag">{{ formatMissingItemMeta(item) }}</span>
          </div>
          <div class="preview-missing-actions">
            <button
              type="button"
              class="preview-missing-action"
              data-testid="pdf-missing-locate-preview"
              :disabled="isBusy"
              @click="handleLocatePreview(item)"
            >
              {{ t('exportSettings.preview.locatePreview') }}
            </button>
            <button
              type="button"
              class="preview-missing-action"
              data-testid="pdf-missing-locate-editor"
              @click="$emit('locateEditor', item)"
            >
              {{ t('exportSettings.preview.locateEditor') }}
            </button>
          </div>
        </li>
      </ul>
    </div>

    <div class="preview-controls">
      <button
        type="button"
        class="preview-nav"
        data-testid="pdf-preview-previous"
        :disabled="state.pageCount <= 0 || state.currentPage <= 1 || isBusy"
        @click="goTo(state.currentPage - 1)"
      >
        {{ t('exportSettings.preview.previous') }}
      </button>
      <span class="preview-page-indicator">
        {{ pageIndicatorText }}
      </span>
      <button
        type="button"
        class="preview-nav"
        data-testid="pdf-preview-next"
        :disabled="state.pageCount <= 0 || state.currentPage >= state.pageCount || isBusy"
        @click="goTo(state.currentPage + 1)"
      >
        {{ t('exportSettings.preview.next') }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { pdfPreviewSession } from '@/services/pdfPreviewRuntime'
import type { PdfPreviewMissingImageSummary } from '@shared/types/pdfPreview'

const props = withDefaults(
  defineProps<{
    canGenerate?: boolean
    preparing?: boolean
    teardownOnUnmount?: boolean
  }>(),
  {
    canGenerate: true,
    preparing: false,
    teardownOnUnmount: true
  }
)

defineEmits<{
  jumpToSettings: []
  locateEditor: [item: PdfPreviewMissingImageSummary]
  generatePreview: []
}>()

const { t } = useI18n()
const state = pdfPreviewSession.state
const canvasRef = ref<HTMLCanvasElement | null>(null)
const surfaceRef = ref<HTMLDivElement | null>(null)
const isMissingListExpanded = ref(true)
let highlightTimer: ReturnType<typeof setTimeout> | null = null

const isGenerating = computed(() => props.preparing || state.status === 'generating')
const hasPreviewButton = computed(
  () => Boolean(state.previewId) || state.pageCount > 0
)
const isBusy = computed(() => isGenerating.value || state.status === 'saving')

const showCanvas = computed(
  () =>
    (state.status === 'ready' ||
      state.status === 'saving' ||
      state.status === 'saved' ||
      state.status === 'stale' ||
      state.status === 'failed' ||
      state.status === 'generating') &&
    state.pageCount > 0 &&
    pdfPreviewSession.getDocument() !== null
)

const isStaleOrOld = computed(
  () => state.pageCount > 0 && (state.status === 'stale' || state.status === 'failed')
)

const stageMetaText = computed(() => {
  if (!showCanvas.value) {
    return t('exportSettings.preview.pagePlaceholderEmpty')
  }
  const opts = state.lastPageOptions
  const sizeLabel =
    opts?.pageSize === 'custom' && opts.pageSizeWidth && opts.pageSizeHeight
      ? `${opts.pageSizeWidth}×${opts.pageSizeHeight} mm`
      : opts?.pageSize || 'A4'
  const orientationLabel = opts?.isLandscape
    ? t('exportSettings.page.landscape')
    : t('exportSettings.page.portrait')
  const base = `${sizeLabel} · ${orientationLabel}`
  return isStaleOrOld.value
    ? `${base} · ${t('exportSettings.preview.lastPreviewBadge')}`
    : base
})

const pageIndicatorText = computed(() =>
  state.pageCount > 0
    ? t('exportSettings.preview.pageOf', { current: state.currentPage, total: state.pageCount })
    : '— / —'
)

const placeholderText = computed(() => {
  if (isGenerating.value) return t('exportSettings.preview.generating')
  if (state.status === 'failed') return t('exportSettings.preview.pagePlaceholderFailed')
  return t('exportSettings.preview.pagePlaceholderEmpty')
})

const missingItems = computed(() => state.missingImages ?? [])

const effectiveMissingCount = computed(() =>
  Math.max(state.missingImageCount ?? 0, missingItems.value.length)
)

const unknownMissingCount = computed(
  () => missingItems.value.filter((item) => !item.knownSize).length
)

const showMissingBanner = computed(
  () => showCanvas.value && state.status !== 'generating' && effectiveMissingCount.value > 0
)

const missingBannerSummary = computed(() => {
  if (unknownMissingCount.value > 0) {
    return t('exportSettings.preview.missingImagesUnknownPagination', {
      count: effectiveMissingCount.value,
      unknownCount: unknownMissingCount.value
    })
  }
  if (missingItems.value.length > 0) {
    return t('exportSettings.preview.missingImagesKnownOnly', {
      count: effectiveMissingCount.value
    })
  }
  return t('exportSettings.preview.missingImagesSummary', {
    count: effectiveMissingCount.value
  })
})

const formatMissingItemLabel = (item: PdfPreviewMissingImageSummary): string =>
  item.displayName || item.alt || t('exportSettings.preview.missingUnnamedImage', { index: item.index + 1 })

const formatMissingItemBadge = (item: PdfPreviewMissingImageSummary): string =>
  item.knownSize
    ? t('exportSettings.preview.missingKnownSizeTag')
    : t('exportSettings.preview.missingUnknownSizeTag')

const formatMissingItemMeta = (item: PdfPreviewMissingImageSummary): string => {
  const pageLabel =
    item.pageNumber && item.pageNumber > 0
      ? t('exportSettings.preview.missingItemPage', { page: item.pageNumber })
      : t('exportSettings.preview.missingItemPageUnknown')
  return `${pageLabel} · ${formatMissingItemBadge(item)}`
}

const activeHighlight = computed(() => state.highlightedMissingImage)

const highlightStyle = computed(() => {
  const hl = activeHighlight.value
  if (!hl) return {}
  return {
    left: `${(hl.leftRatio * 100).toFixed(3)}%`,
    top: `${(hl.topRatio * 100).toFixed(3)}%`,
    width: `${(Math.max(0.06, hl.widthRatio) * 100).toFixed(3)}%`,
    height: `${(Math.max(0.035, hl.heightRatio) * 100).toFixed(3)}%`
  }
})

const handleLocatePreview = (item: PdfPreviewMissingImageSummary): void => {
  if (surfaceRef.value) {
    surfaceRef.value.scrollTop = 0
  }
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  pdfPreviewSession.locateMissingImage(item.index)
  highlightTimer = setTimeout(() => {
    highlightTimer = null
    pdfPreviewSession.clearHighlight()
  }, 1600)
}

const goTo = (page: number): void => {
  if (surfaceRef.value) {
    surfaceRef.value.scrollTop = 0
  }
  pdfPreviewSession.setPage(page)
}

const getAvailableStageSize = (): { availWidth: number; availHeight: number } => {
  const surface = surfaceRef.value
  // Subtract 24px stage padding (12px * 2) plus 2px canvas border/rounding margin
  const availWidth = surface && surface.clientWidth > 48 ? Math.floor(surface.clientWidth - 26) : 340
  const availHeight = surface && surface.clientHeight > 48 ? Math.floor(surface.clientHeight - 26) : 360
  return {
    availWidth: Math.max(120, availWidth),
    availHeight: Math.max(140, availHeight)
  }
}

const fitCanvasToStage = (): void => {
  const canvas = canvasRef.value
  if (!canvas || !showCanvas.value) return
  const renderedWidth = Number.parseFloat(canvas.style.width)
  const renderedHeight = Number.parseFloat(canvas.style.height)
  if (!Number.isFinite(renderedWidth) || !Number.isFinite(renderedHeight) || renderedWidth <= 0 || renderedHeight <= 0) {
    return
  }
  const { availWidth, availHeight } = getAvailableStageSize()
  const scale = Math.min(1, availWidth / renderedWidth, availHeight / renderedHeight)
  if (scale < 1) {
    canvas.style.width = `${Math.floor(renderedWidth * scale)}px`
    canvas.style.height = `${Math.floor(renderedHeight * scale)}px`
  }
}

const renderCurrentPage = async (): Promise<void> => {
  const canvas = canvasRef.value
  const document = pdfPreviewSession.getDocument()
  if (!canvas || !document || !document.renderPage || !showCanvas.value) return
  const { availWidth, availHeight } = getAvailableStageSize()
  try {
    await document.renderPage(state.currentPage, canvas, availWidth, availHeight)
    fitCanvasToStage()
  } catch {
    // A render task is canceled when the page changes or the preview is
    // released; the new state renders on the next tick.
  }
}

let resizeObserver: ResizeObserver | null = null
let resizeRaf: number | null = null

const scheduleRender = (): void => {
  fitCanvasToStage()
  if (resizeRaf !== null) cancelAnimationFrame(resizeRaf)
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = null
    renderCurrentPage().catch(() => {})
  })
}

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && surfaceRef.value) {
    resizeObserver = new ResizeObserver(() => {
      if (showCanvas.value) scheduleRender()
    })
    resizeObserver.observe(surfaceRef.value)
  }
})

watch(
  () => [state.status, state.currentPage, state.pageCount, state.previewId],
  async () => {
    await nextTick()
    await renderCurrentPage()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  if (resizeRaf !== null) cancelAnimationFrame(resizeRaf)
  resizeObserver?.disconnect()
  resizeObserver = null
  if (props.teardownOnUnmount) {
    pdfPreviewSession.teardown()
  }
})
</script>

<style scoped>
.pdf-preview-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.preview-stage-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
}

.preview-stage-meta {
  font-size: 12px;
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.preview-stage-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.preview-stage-refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm, 4px);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--motion-fast, 120ms) ease,
    border-color var(--motion-fast, 120ms) ease,
    color var(--motion-fast, 120ms) ease;
}

.preview-stage-refresh-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
  border-color: var(--border-default);
}

.preview-stage-refresh-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.preview-stage-refresh-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.preview-jump-link {
  display: none;
  flex-shrink: 0;
  padding: 2px 8px;
  border: 1px solid var(--border-default);
  border-radius: 4px;
  background: transparent;
  color: var(--color-accent, #0b63e5);
  font-size: 12px;
  cursor: pointer;
}

.preview-jump-link:focus-visible {
  outline: 2px solid var(--color-accent, #0b63e5);
  outline-offset: 2px;
}

.preview-surface {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 300px;
  overflow: hidden;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  padding: 12px;
  box-sizing: border-box;
}

.pdf-preview-panel.has-missing-banner .preview-surface {
  min-height: 0;
}

.preview-stage-frame {
  position: absolute;
  inset: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.preview-updating-pill {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  color: var(--text-secondary);
  font-size: 11px;
  pointer-events: none;
}

.preview-canvas-wrap {
  position: relative;
  display: inline-block;
  line-height: 0;
  max-width: 100%;
  max-height: 100%;
}

.preview-missing-highlight {
  position: absolute;
  pointer-events: none;
  box-sizing: border-box;
  border: 2px solid var(--color-warning);
  box-shadow: 0 0 0 4px var(--color-warning-soft);
  border-radius: var(--radius-sm, 4px);
  animation: preview-missing-pulse 1.6s ease-out forwards;
}

@keyframes preview-missing-pulse {
  0% {
    opacity: 1;
    transform: scale(0.98);
  }
  20% {
    opacity: 1;
    transform: scale(1);
  }
  80% {
    opacity: 0.95;
  }
  100% {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .preview-missing-highlight {
    animation: none;
  }
}

.preview-canvas {
  display: block;
  box-sizing: border-box;
  max-width: 100%;
  max-height: 100%;
  border: 1px solid rgb(15 23 42 / 8%);
  box-shadow: 0 2px 10px rgb(15 23 42 / 10%);
  background: #fff;
}

:global(:root[data-inkiva-appearance='dark']) .preview-canvas {
  border-color: rgb(255 255 255 / 8%);
  box-shadow: 0 2px 12px rgb(0 0 0 / 36%);
}

.preview-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: var(--text-tertiary);
  font-size: 13px;
  text-align: center;
  padding: 16px;
}

.preview-skeleton-page {
  width: 124px;
  padding: 14px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.preview-skeleton-line {
  display: block;
  height: 6px;
  width: 100%;
  border-radius: 3px;
  background: var(--surface-hover);
  animation: preview-skeleton-pulse 1.2s ease-in-out infinite;
}

.preview-skeleton-line.is-title {
  width: 62%;
  height: 8px;
}

.preview-skeleton-line.is-medium {
  width: 82%;
}

.preview-skeleton-line.is-short {
  width: 54%;
}

@keyframes preview-skeleton-pulse {
  0%, 100% {
    opacity: 0.5;
  }
  50% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .preview-skeleton-line {
    animation: none;
  }
}

.preview-missing-banner {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle, #e7e9ed);
  background: var(--color-warning-soft, rgb(183 121 31 / 10%));
  color: var(--text-primary, #1f2329);
  font-size: 12px;
  line-height: 1.4;
  flex-shrink: 0;
}

.preview-missing-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.preview-missing-summary {
  font-weight: 600;
  color: var(--color-warning-text, #9a4d0c);
}

.preview-missing-toggle {
  flex-shrink: 0;
  border: 0;
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--color-warning-text, #9a4d0c);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.preview-missing-toggle:hover {
  background: var(--surface-hover);
}

.preview-missing-toggle:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.preview-missing-note {
  color: var(--text-secondary, #59636e);
  font-size: 11px;
}

.preview-missing-list {
  margin: 2px 0 0;
  padding: 6px 0 0;
  border-top: 1px solid var(--border-subtle);
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 140px;
  overflow-y: auto;
}

.preview-missing-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.preview-missing-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.preview-missing-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary, #1f2329);
}

.preview-missing-tag {
  flex-shrink: 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary, #59636e);
  white-space: nowrap;
}

.preview-missing-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.preview-missing-action {
  height: 22px;
  padding: 0 7px;
  border-radius: var(--radius-sm, 4px);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    color var(--motion-fast, 120ms),
    border-color var(--motion-fast, 120ms),
    background-color var(--motion-fast, 120ms);
}

.preview-missing-action:hover:not(:disabled) {
  border-color: var(--color-accent);
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.preview-missing-action:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.preview-missing-action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.preview-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-shrink: 0;
  padding-top: 2px;
}

.preview-nav {
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: 6px;
  background: var(--surface-editor, #fff);
  color: var(--text-primary, #1f2329);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}

.preview-nav:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.preview-nav:focus-visible {
  outline: 2px solid var(--color-accent, #0b63e5);
  outline-offset: 2px;
}

.preview-page-indicator {
  min-width: 88px;
  text-align: center;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary, #4b5563);
}

@media (max-width: 760px) {
  .preview-stage-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.preview-stage-refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm, 4px);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--motion-fast, 120ms) ease,
    border-color var(--motion-fast, 120ms) ease,
    color var(--motion-fast, 120ms) ease;
}

.preview-stage-refresh-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
  border-color: var(--border-default);
}

.preview-stage-refresh-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.preview-stage-refresh-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.preview-jump-link {
    display: inline-flex;
    align-items: center;
  }

  .preview-surface {
    min-height: 200px;
    height: clamp(200px, 40vh, 320px);
    flex: 0 0 auto;
  }
}

@media (max-width: 480px) {
  .preview-missing-item {
    flex-wrap: wrap;
    row-gap: 2px;
  }

  .preview-missing-name {
    flex: 1 1 100%;
  }
}

@media (max-width: 420px) {
  .preview-controls {
    gap: 6px;
  }

  .preview-nav {
    padding: 0 8px;
  }

  .preview-page-indicator {
    min-width: 72px;
  }
}
</style>
