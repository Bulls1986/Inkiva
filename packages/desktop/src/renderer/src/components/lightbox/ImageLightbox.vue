<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="overlayRef"
      class="inkiva-lightbox-overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="alt || t('lightbox.title')"
      tabindex="-1"
      data-testid="image-lightbox-overlay"
      @click="handleOverlayClick"
      @wheel.prevent="handleWheel"
      @keydown="handleKeydown"
    >
      <div
        class="inkiva-lightbox-stage"
        @click.self="close"
      >
        <div
          class="inkiva-lightbox-media-wrap"
          :class="{
            'is-diagram': isSvgDiagram,
            'is-diagram-light-backdrop': isLightBackdropDiagram
          }"
          :style="imageStyle"
          @click.stop
        >
          <img
            ref="imageRef"
            class="inkiva-lightbox-image"
            :class="{
              'is-diagram': isSvgDiagram,
              'is-zoomed': scale > 1 && !redactSession.activeTool.value,
              'is-dragging': isDragging
            }"
            :src="displaySrc"
            :alt="alt"
            :crossorigin="isLocalMediaDisplaySrc ? 'anonymous' : undefined"
            draggable="false"
            data-testid="image-lightbox-img"
            @load="syncOverlayCanvas"
            @mousedown="handleImageMouseDown"
            @click.stop
          >
          <canvas
            v-if="showRedactToolbar && (redactSession.activeTool.value || redactSession.commandCount.value > 0)"
            ref="redactCanvasRef"
            class="inkiva-lightbox-redact-canvas"
            :class="{ 'is-drawing': Boolean(redactSession.activeTool.value) }"
            data-testid="image-lightbox-redact-canvas"
            @mousedown="handleCanvasMouseDown"
            @click.stop
          />
        </div>
      </div>

      <div
        class="inkiva-lightbox-toolbar"
        data-testid="image-lightbox-toolbar"
        @click.stop
      >
        <button
          type="button"
          class="inkiva-lightbox-btn"
          :title="t('lightbox.zoomOut')"
          :aria-label="t('lightbox.zoomOut')"
          :disabled="scale <= MIN_ZOOM"
          data-testid="lightbox-zoom-out"
          @click="zoomOut"
        >
          −
        </button>

        <span
          class="inkiva-lightbox-percent"
          data-testid="lightbox-zoom-percent"
        >
          {{ zoomPercent }}%
        </span>

        <button
          type="button"
          class="inkiva-lightbox-btn"
          :title="t('lightbox.zoomIn')"
          :aria-label="t('lightbox.zoomIn')"
          :disabled="scale >= MAX_ZOOM"
          data-testid="lightbox-zoom-in"
          @click="zoomIn"
        >
          +
        </button>

        <span
          class="inkiva-lightbox-divider"
          aria-hidden="true"
        />

        <button
          type="button"
          class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
          :title="t('lightbox.actualSize')"
          :aria-label="t('lightbox.actualSize')"
          data-testid="lightbox-actual-size"
          @click="resetActualSize"
        >
          1:1
        </button>

        <button
          type="button"
          class="inkiva-lightbox-btn inkiva-lightbox-btn-text"
          :title="t('lightbox.fitScreen')"
          :aria-label="t('lightbox.fitScreen')"
          data-testid="lightbox-fit-screen"
          @click="fitToScreen"
        >
          {{ t('lightbox.fitScreen') }}
        </button>

        <template v-if="showRedactToolbar">
          <span
            class="inkiva-lightbox-divider"
            aria-hidden="true"
          />

          <ImageRedactToolbar
            :active-tool="redactSession.activeTool.value"
            :command-count="redactSession.commandCount.value"
            :can-undo="redactSession.canUndo.value"
            :can-edit="canRedactCurrentImage"
            :has-backup="Boolean(redactSession.backupToken.value)"
            :saving="redactSession.saving.value"
            :is-read-only="Boolean(isReadOnly)"
            @select-tool="handleSelectRedactTool"
            @undo="handleUndoRedact"
            @clear="handleClearRedact"
            @save="handleSaveRedact"
            @revert="handleRevertRedact"
          />
        </template>

        <span
          class="inkiva-lightbox-divider"
          aria-hidden="true"
        />

        <button
          type="button"
          class="inkiva-lightbox-btn"
          :title="t('lightbox.close')"
          :aria-label="t('lightbox.close')"
          data-testid="lightbox-close"
          @click="close"
        >
          ×
        </button>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Canvas2DLike } from '@shared/lightboxRedact'
import type { LightboxRedactTool } from '@shared/types/lightboxRedact'
import ImageRedactToolbar from './ImageRedactToolbar.vue'
import {
  createLightboxRedactSession,
  isLocalEditableBitmapSrc,
  resolveCanvasMimeFromSrc,
  stripQueryAndFileProtocol
} from './lightboxRedactCanvas'
import {
  LIGHTBOX_MAX_ZOOM,
  LIGHTBOX_MIN_ZOOM,
  LIGHTBOX_STEP_ZOOM,
  LIGHTBOX_WHEEL_STEP,
  applyLightboxZoom,
  createInitialLightboxState
} from './lightboxState'

const MIN_ZOOM = LIGHTBOX_MIN_ZOOM
const MAX_ZOOM = LIGHTBOX_MAX_ZOOM
const STEP_ZOOM = LIGHTBOX_STEP_ZOOM
const WHEEL_STEP = LIGHTBOX_WHEEL_STEP

const props = defineProps<{
  visible: boolean
  src: string
  alt?: string
  isDiagram?: boolean
  diagramType?: string
  tabId?: string
  documentPath?: string | null
  isReadOnly?: boolean
  isEncryptedDocument?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'redacted'): void
}>()

const { t } = useI18n()

const overlayRef = ref<HTMLElement | null>(null)
const imageRef = ref<HTMLImageElement | null>(null)
const redactCanvasRef = ref<HTMLCanvasElement | null>(null)
const scale = ref(1)
const panX = ref(0)
const panY = ref(0)
const isDragging = ref(false)
const cacheBustVersion = ref(0)
const redactSession = createLightboxRedactSession()

const displaySrc = computed(() => {
  if (!cacheBustVersion.value || !props.src || /^(https?:|data:|blob:)/i.test(props.src)) {
    return props.src
  }
  const sep = props.src.includes('?') ? '&' : '?'
  return `${props.src}${sep}_redact=${cacheBustVersion.value}`
})

const isLocalMediaDisplaySrc = computed(() =>
  /^inkiva-media:\/\//i.test((displaySrc.value ?? '').trim())
)

const ADAPTIVE_DARK_DIAGRAM_TYPES = new Set(['mermaid', 'vega-lite'])

const isPlantumlSvgUrl = (raw: string): boolean => {
  const cleanPath = stripQueryAndFileProtocol(raw)
  return /\/plantuml\/svg(?:\/|$)/i.test(cleanPath)
}

const isSvgDiagram = computed(() => {
  if (props.isDiagram) return true
  const raw = (props.src ?? '').trim()
  if (!raw) return false
  if (/^data:image\/svg\+xml/i.test(raw)) return true
  const cleanPath = stripQueryAndFileProtocol(raw)
  if (/\.svg$/i.test(cleanPath)) return true
  return isPlantumlSvgUrl(raw)
})

const isLightBackdropDiagram = computed(() => {
  if (!isSvgDiagram.value) return false
  const normalizedType = (props.diagramType ?? '').trim().toLowerCase()
  if (ADAPTIVE_DARK_DIAGRAM_TYPES.has(normalizedType)) return false
  if (normalizedType) return true
  return isPlantumlSvgUrl((props.src ?? '').trim())
})

const showRedactToolbar = computed(
  () => !isSvgDiagram.value && isLocalEditableBitmapSrc(props.src)
)

const canRedactCurrentImage = computed(() =>
  redactSession.canEdit({
    src: props.src,
    isReadOnly: props.isReadOnly,
    isEncryptedDocument: props.isEncryptedDocument
  })
)

let redactStrokeStart: { x: number; y: number } | null = null

let dragStartX = 0
let dragStartY = 0
let dragOriginPanX = 0
let dragOriginPanY = 0

const zoomIn = () => {
  const next = applyLightboxZoom(
    { scale: scale.value, panX: panX.value, panY: panY.value },
    scale.value + STEP_ZOOM
  )
  scale.value = next.scale
}

const zoomOut = () => {
  const next = applyLightboxZoom(
    { scale: scale.value, panX: panX.value, panY: panY.value },
    scale.value - STEP_ZOOM
  )
  scale.value = next.scale
  panX.value = next.panX
  panY.value = next.panY
}

const resetActualSize = () => {
  const img = imageRef.value
  let targetScale = 1
  if (img && img.naturalWidth > 0 && img.clientWidth > 0) {
    targetScale = img.naturalWidth / img.clientWidth
  }
  const next = applyLightboxZoom(createInitialLightboxState(), targetScale)
  scale.value = next.scale
  panX.value = next.panX
  panY.value = next.panY
}

const fitToScreen = () => {
  const next = createInitialLightboxState()
  scale.value = next.scale
  panX.value = next.panX
  panY.value = next.panY
}

const zoomPercent = computed(() => Math.round(scale.value * 100))

const imageStyle = computed(() => ({
  transform: `translate3d(${panX.value}px, ${panY.value}px, 0) scale(${scale.value})`,
}))

const resetView = () => {
  const next = createInitialLightboxState()
  scale.value = next.scale
  panX.value = next.panX
  panY.value = next.panY
  isDragging.value = false
}

const close = () => {
  emit('close')
}

const handleOverlayClick = (event: MouseEvent) => {
  if (event.target === overlayRef.value) {
    close()
  }
}

const handleWheel = (event: WheelEvent) => {
  if (!props.visible) return
  const delta = event.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP
  const next = applyLightboxZoom(
    { scale: scale.value, panX: panX.value, panY: panY.value },
    scale.value + delta
  )
  scale.value = next.scale
  panX.value = next.panX
  panY.value = next.panY
}

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
  } else if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    zoomIn()
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault()
    zoomOut()
  } else if (event.key === '0') {
    event.preventDefault()
    resetActualSize()
  }
}

const handleWindowMouseMove = (event: MouseEvent) => {
  if (!isDragging.value) return
  panX.value = dragOriginPanX + (event.clientX - dragStartX)
  panY.value = dragOriginPanY + (event.clientY - dragStartY)
}

const stopDragging = () => {
  if (!isDragging.value) return
  isDragging.value = false
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', stopDragging)
}

const handleImageMouseDown = (event: MouseEvent) => {
  if (redactSession.activeTool.value) return
  if (scale.value <= 1 || event.button !== 0) return
  event.preventDefault()
  isDragging.value = true
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragOriginPanX = panX.value
  dragOriginPanY = panY.value
  window.addEventListener('mousemove', handleWindowMouseMove)
  window.addEventListener('mouseup', stopDragging)
}

const syncOverlayCanvas = () => {
  const img = imageRef.value
  const canvas = redactCanvasRef.value
  if (!img || !canvas) return
  const width = img.naturalWidth || img.clientWidth || 1
  const height = img.naturalHeight || img.clientHeight || 1
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, width, height)
  if (img.naturalWidth > 0 && redactSession.commandCount.value > 0) {
    ctx.drawImage(img, 0, 0, width, height)
    redactSession.renderOnCanvas(ctx as unknown as Canvas2DLike, width, height)
  }
}

const toCanvasPoint = (event: MouseEvent): { x: number; y: number } | null => {
  const canvas = redactCanvasRef.value
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height
  }
}

const finishCanvasStroke = (event: MouseEvent) => {
  window.removeEventListener('mouseup', finishCanvasStroke)
  const start = redactStrokeStart
  redactStrokeStart = null
  if (!start) return
  const end = toCanvasPoint(event)
  if (!end) return
  redactSession.addDragStroke({
    startX: start.x,
    startY: start.y,
    endX: end.x,
    endY: end.y
  })
  syncOverlayCanvas()
}

const handleCanvasMouseDown = (event: MouseEvent) => {
  if (!redactSession.activeTool.value || event.button !== 0) return
  event.preventDefault()
  redactStrokeStart = toCanvasPoint(event)
  if (redactStrokeStart) {
    window.addEventListener('mouseup', finishCanvasStroke)
  }
}

const handleSelectRedactTool = async (tool: LightboxRedactTool) => {
  redactSession.selectTool(tool)
  await nextTick()
  syncOverlayCanvas()
}

const handleUndoRedact = () => {
  redactSession.undo()
  syncOverlayCanvas()
}

const handleClearRedact = () => {
  redactSession.clear()
  syncOverlayCanvas()
}

const handleSaveRedact = async () => {
  const img = imageRef.value
  if (!img || !img.naturalWidth || !img.naturalHeight) return
  const offscreen = document.createElement('canvas')
  offscreen.width = img.naturalWidth
  offscreen.height = img.naturalHeight
  const ctx = offscreen.getContext('2d')
  if (!ctx) return
  ctx.drawImage(img, 0, 0, offscreen.width, offscreen.height)
  redactSession.renderOnCanvas(ctx as unknown as Canvas2DLike, offscreen.width, offscreen.height)

  const mimeType = resolveCanvasMimeFromSrc(props.src)
  const blob = await new Promise<Blob | null>((resolve) => {
    offscreen.toBlob((value) => resolve(value), mimeType, 0.94)
  })
  if (!blob) return
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const res = await redactSession.saveWriteback({
    tabId: props.tabId || 'active-tab',
    documentPath: props.documentPath ?? null,
    imageSrc: props.src,
    bytes,
    isReadOnly: props.isReadOnly,
    isEncryptedDocument: props.isEncryptedDocument
  })
  if (res.ok) {
    cacheBustVersion.value += 1
    emit('redacted')
    syncOverlayCanvas()
  }
}

const handleRevertRedact = async () => {
  const res = await redactSession.revertLastWriteback(props.tabId || 'active-tab')
  if (res?.ok) {
    cacheBustVersion.value += 1
    emit('redacted')
    syncOverlayCanvas()
  }
}

const handleWindowKeydown = (event: KeyboardEvent) => {
  if (props.visible && event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
  }
}

watch(
  () => props.visible,
  async (visible) => {
    if (visible) {
      resetView()
      window.addEventListener('keydown', handleWindowKeydown, true)
      await nextTick()
      overlayRef.value?.focus()
    } else {
      stopDragging()
      window.removeEventListener('keydown', handleWindowKeydown, true)
    }
  },
  { immediate: true }
)

watch(
  () => props.src,
  () => {
    redactSession.resetAll()
    cacheBustVersion.value = 0
    resetView()
  }
)

onBeforeUnmount(() => {
  stopDragging()
  window.removeEventListener('mouseup', finishCanvasStroke)
  window.removeEventListener('keydown', handleWindowKeydown, true)
})
</script>

<style scoped>
.inkiva-lightbox-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 2000);
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(15 18 24 / 78%);
  backdrop-filter: blur(4px);
  outline: none;
}

:global([data-theme='dark']) .inkiva-lightbox-overlay,
:global(:root[data-inkiva-appearance='dark']) .inkiva-lightbox-overlay,
:global(.dark) .inkiva-lightbox-overlay {
  background: rgb(0 0 0 / 84%);
}

.inkiva-lightbox-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px 24px 76px;
  box-sizing: border-box;
  overflow: hidden;
}

.inkiva-lightbox-media-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transform-origin: center center;
  transition: transform 80ms ease-out;
}

.inkiva-lightbox-media-wrap.is-diagram {
  background: var(--surface-editor, #ffffff);
  border: 1px solid var(--border-default, #dadde3);
  padding: 24px;
  border-radius: 12px;
  box-shadow: 0 20px 48px rgb(0 0 0 / 32%);
}

:global([data-theme='dark']) .inkiva-lightbox-media-wrap.is-diagram-light-backdrop,
:global(:root[data-inkiva-appearance='dark']) .inkiva-lightbox-media-wrap.is-diagram-light-backdrop,
:global(.dark) .inkiva-lightbox-media-wrap.is-diagram-light-backdrop {
  background: #ffffff;
  border-color: #dadde3;
}

.inkiva-lightbox-redact-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.inkiva-lightbox-redact-canvas.is-drawing {
  pointer-events: auto;
  cursor: crosshair;
}

.inkiva-lightbox-image {
  max-width: 90vw;
  max-height: 82vh;
  object-fit: contain;
  user-select: none;
  transform-origin: center center;
  transition: transform 80ms ease-out;
}

.inkiva-lightbox-image.is-diagram {
  display: block;
  max-width: calc(90vw - 48px);
  max-height: calc(82vh - 76px);
  width: auto;
  height: auto;
  object-fit: contain;
}

.inkiva-lightbox-image.is-zoomed {
  cursor: grab;
}

.inkiva-lightbox-image.is-dragging {
  cursor: grabbing;
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .inkiva-lightbox-media-wrap,
  .inkiva-lightbox-image {
    transition: none;
  }
}

.inkiva-lightbox-toolbar {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  max-width: calc(100vw - 24px);
  overflow-x: auto;
  scrollbar-width: none;
  height: 36px;
  padding: 4px 8px;
  gap: 4px;
  border-radius: 999px;
  background: rgb(27 29 33 / 90%);
  border: 1px solid rgb(255 255 255 / 14%);
  color: #e8ebf0;
  backdrop-filter: blur(8px);
  box-shadow: 0 8px 24px rgb(0 0 0 / 32%);
  user-select: none;
}

.inkiva-lightbox-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.inkiva-lightbox-btn:hover:not(:disabled) {
  background: rgb(255 255 255 / 14%);
}

.inkiva-lightbox-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px rgb(96 165 250 / 70%));
}

.inkiva-lightbox-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.inkiva-lightbox-btn-text {
  font-size: 12px;
  padding: 0 8px;
  white-space: nowrap;
}

.inkiva-lightbox-percent {
  flex-shrink: 0;
  min-width: 44px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.inkiva-lightbox-divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  background: rgb(255 255 255 / 18%);
  margin: 0 2px;
}
</style>
