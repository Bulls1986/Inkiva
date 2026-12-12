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
        <img
          ref="imageRef"
          class="inkiva-lightbox-image"
          :class="{ 'is-zoomed': scale > 1, 'is-dragging': isDragging }"
          :src="src"
          :alt="alt"
          :style="imageStyle"
          draggable="false"
          data-testid="image-lightbox-img"
          @mousedown="handleImageMouseDown"
          @click.stop
        >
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
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()

const overlayRef = ref<HTMLElement | null>(null)
const imageRef = ref<HTMLImageElement | null>(null)
const scale = ref(1)
const panX = ref(0)
const panY = ref(0)
const isDragging = ref(false)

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
    resetView()
  }
)

onBeforeUnmount(() => {
  stopDragging()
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
:global(.dark) .inkiva-lightbox-overlay {
  background: rgb(0 0 0 / 84%);
}

.inkiva-lightbox-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.inkiva-lightbox-image {
  max-width: 90vw;
  max-height: 82vh;
  object-fit: contain;
  user-select: none;
  transform-origin: center center;
  transition: transform 80ms ease-out;
}

.inkiva-lightbox-image.is-zoomed {
  cursor: grab;
}

.inkiva-lightbox-image.is-dragging {
  cursor: grabbing;
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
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
  height: 36px;
  padding: 4px 8px;
  gap: 4px;
  border-radius: 999px;
  background: rgb(27 29 33 / 90%);
  border: 1px solid rgb(255 255 255 / 14%);
  color: #e8ebf0;
  user-select: none;
}

.inkiva-lightbox-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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
  min-width: 44px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.inkiva-lightbox-divider {
  width: 1px;
  height: 16px;
  background: rgb(255 255 255 / 18%);
  margin: 0 2px;
}
</style>
