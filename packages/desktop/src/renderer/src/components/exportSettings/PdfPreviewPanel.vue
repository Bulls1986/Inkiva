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
      <button
        type="button"
        class="preview-jump-link"
        data-testid="pdf-jump-settings"
        @click="$emit('jumpToSettings')"
      >
        {{ t('exportSettings.viewSettings') }}
      </button>
    </div>

    <div
      ref="surfaceRef"
      class="preview-surface"
      :aria-busy="state.status === 'generating'"
    >
      <div
        v-show="showCanvas"
        class="preview-stage-frame"
      >
        <canvas
          ref="canvasRef"
          class="preview-canvas"
        />
      </div>
      <div
        v-if="!showCanvas"
        class="preview-placeholder"
      >
        {{ placeholderText }}
      </div>
    </div>

    <div
      v-if="showMissingBanner"
      class="preview-missing-banner"
      data-testid="pdf-preview-missing-banner"
      role="note"
      aria-live="polite"
    >
      <div class="preview-missing-summary">
        {{ missingBannerSummary }}
      </div>
      <div
        v-if="unknownMissingCount > 0"
        class="preview-missing-note"
        data-testid="pdf-preview-missing-pagination-note"
      >
        {{ t('exportSettings.preview.missingUnknownPaginationNote') }}
      </div>
      <ul
        v-if="missingItems.length > 0"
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
          <span class="preview-missing-name">{{ formatMissingItemLabel(item) }}</span>
          <span class="preview-missing-tag">{{ formatMissingItemBadge(item) }}</span>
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

defineEmits<{
  jumpToSettings: []
}>()

const { t } = useI18n()
const state = pdfPreviewSession.state
const canvasRef = ref<HTMLCanvasElement | null>(null)
const surfaceRef = ref<HTMLDivElement | null>(null)

const isBusy = computed(() => state.status === 'generating' || state.status === 'saving')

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
  if (state.status === 'generating') return t('exportSettings.preview.generating')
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
  if (resizeRaf !== null) cancelAnimationFrame(resizeRaf)
  resizeObserver?.disconnect()
  resizeObserver = null
  pdfPreviewSession.teardown()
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
  color: var(--text-tertiary, var(--editorColor50, #666));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.preview-jump-link {
  display: none;
  flex-shrink: 0;
  padding: 2px 8px;
  border: 1px solid var(--border-default, var(--borderColor, #d0d7de));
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
  background: var(--surface-chrome, var(--editorBgColor, #f5f5f5));
  border: 1px solid var(--border-subtle, var(--borderColor, #ddd));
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
  color: var(--text-tertiary, var(--editorColor50, #888));
  font-size: 13px;
  text-align: center;
  padding: 16px;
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

.preview-missing-summary {
  font-weight: 600;
  color: var(--color-warning-text, #9a4d0c);
}

.preview-missing-note {
  color: var(--text-secondary, #59636e);
  font-size: 11px;
}

.preview-missing-list {
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 84px;
  overflow-y: auto;
}

.preview-missing-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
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
  color: var(--text-secondary, #59636e);
  white-space: nowrap;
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
  border: 1px solid var(--border-default, var(--borderColor, #d0d7de));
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
