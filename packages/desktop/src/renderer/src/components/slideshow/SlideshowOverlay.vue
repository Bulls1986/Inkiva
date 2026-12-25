<template>
  <div
    ref="overlayRef"
    class="slideshow-overlay"
    :class="{ 'controls-idle': controlsIdle }"
    data-testid="slideshow-overlay"
    role="dialog"
    aria-modal="true"
    :aria-label="t('slideshow.ariaLabel')"
    tabindex="0"
    @keydown="handleKeydown"
    @pointermove="bumpActivity"
  >
    <div class="slideshow-stage">
      <article
        class="slideshow-slide markdown-body"
        data-testid="slideshow-slide-content"
        v-html="slideHtml"
      />
    </div>

    <aside
      v-if="showOutline"
      class="slideshow-outline"
      data-testid="slideshow-outline"
      :aria-label="t('slideshow.outlineTitle')"
    >
      <div class="slideshow-outline-header">
        <span>{{ t('slideshow.outlineTitle') }}</span>
        <button
          type="button"
          class="slideshow-btn"
          :aria-label="t('common.close')"
          :title="t('common.close')"
          @click="showOutline = false"
        >
          ×
        </button>
      </div>
      <ul class="slideshow-outline-list">
        <li
          v-for="slide of slides"
          :key="slide.index"
        >
          <button
            type="button"
            class="slideshow-outline-item"
            :class="{ 'is-active': slide.index === currentIndex }"
            @click="jumpToSlide(slide.index)"
          >
            <span class="slideshow-outline-num">{{ slide.index + 1 }}</span>
            <span class="slideshow-outline-title">{{ slide.title }}</span>
          </button>
        </li>
      </ul>
    </aside>

    <div
      class="slideshow-hud"
      data-testid="slideshow-hud"
    >
      <div
        class="slideshow-progress-track"
        aria-hidden="true"
      >
        <div
          class="slideshow-progress-bar"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>
      <div class="slideshow-controls">
        <button
          type="button"
          class="slideshow-btn"
          :disabled="currentIndex <= 0"
          :title="t('slideshow.prev')"
          @click="goPrev"
        >
          ←
        </button>
        <span
          class="slideshow-counter"
          data-testid="slideshow-counter"
        >
          {{ currentIndex + 1 }} / {{ slides.length }}
        </span>
        <button
          type="button"
          class="slideshow-btn"
          :disabled="currentIndex >= slides.length - 1"
          :title="t('slideshow.next')"
          @click="goNext"
        >
          →
        </button>
        <button
          type="button"
          class="slideshow-btn"
          :title="t('slideshow.jump')"
          @click="showOutline = !showOutline"
        >
          G
        </button>
        <button
          type="button"
          class="slideshow-btn"
          :title="t('slideshow.fullscreen')"
          @click="toggleFullscreen"
        >
          F
        </button>
        <button
          type="button"
          class="slideshow-btn"
          data-testid="slideshow-exit"
          :title="t('slideshow.exit')"
          @click="emitClose"
        >
          Esc
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getHeadlessMarkdownRenderer } from '@/util/headlessMarkdownRenderer'
import { EXPORT_DOMPURIFY_CONFIG, sanitize } from '@/util/dompurify'
import { resolveLocalImageSrc } from '@/util/resolveImageSrc'
import { toLocalMediaUrl } from '@shared/media/localMediaUrl'
import { normalizeApplicationTheme } from 'common/theme'
import { usePreferencesStore } from '@/store/preferences'
import {
  clampSlideIndex,
  splitMarkdownSlides,
  type SlideItem
} from '@/services/slideshow/slideshowSplitter'

const props = withDefaults(
  defineProps<{
    markdown: string
    cursorLine?: number
    pathname?: string
  }>(),
  {
    cursorLine: undefined,
    pathname: ''
  }
)

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()
const preferencesStore = usePreferencesStore()

const overlayRef = ref<HTMLDivElement | null>(null)
const slides = ref<SlideItem[]>([])
const currentIndex = ref(0)
const slideHtml = ref('')
const showOutline = ref(false)
const controlsIdle = ref(false)
let idleTimer: ReturnType<typeof setTimeout> | null = null
let renderGeneration = 0

const progressPercent = computed(() => {
  if (slides.value.length <= 1) return 100
  return Math.round(((currentIndex.value + 1) / slides.value.length) * 100)
})

const bumpActivity = (): void => {
  controlsIdle.value = false
  if (idleTimer !== null) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    controlsIdle.value = true
  }, 2500)
}

const rewriteLocalImages = (value: string, pathname: string): string => {
  if (!pathname) return value
  const dirname = window.path.dirname(pathname)
  return value.replace(
    /(<img\b[^>]*?\ssrc=")(?!https?:|data:|inkiva-media:)([^"]+)(")/gi,
    (_match, prefix: string, src: string, suffix: string) =>
      `${prefix}${toLocalMediaUrl(resolveLocalImageSrc(src, dirname))}${suffix}`
  )
}

const renderCurrentSlide = async (): Promise<void> => {
  const generation = ++renderGeneration
  const slide = slides.value[currentIndex.value]
  if (!slide) {
    slideHtml.value = ''
    return
  }
  const rendered = await getHeadlessMarkdownRenderer().renderFragment(slide.markdown, {
    fallbackImageCaptionToAlt: preferencesStore.fallbackImageCaptionToAlt,
    strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough,
    appearance: normalizeApplicationTheme(
      document.documentElement?.getAttribute('data-inkiva-appearance') ?? preferencesStore.theme
    )
  })
  if (generation !== renderGeneration) return
  slideHtml.value = sanitize(
    rewriteLocalImages(rendered, props.pathname),
    EXPORT_DOMPURIFY_CONFIG
  )
}

const goTo = (nextIndex: number): void => {
  currentIndex.value = clampSlideIndex(nextIndex, slides.value.length)
  bumpActivity()
}

const goPrev = (): void => goTo(currentIndex.value - 1)
const goNext = (): void => goTo(currentIndex.value + 1)

const jumpToSlide = (index: number): void => {
  goTo(index)
  showOutline.value = false
}

const emitClose = (): void => {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => undefined)
  }
  emit('close')
}

const toggleFullscreen = (): void => {
  bumpActivity()
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => undefined)
  } else {
    overlayRef.value?.requestFullscreen?.().catch(() => undefined)
  }
}

const handleKeydown = (event: KeyboardEvent): void => {
  bumpActivity()
  switch (event.key) {
    case 'ArrowRight':
    case 'PageDown':
    case ' ':
      event.preventDefault()
      goNext()
      break
    case 'ArrowLeft':
    case 'PageUp':
      event.preventDefault()
      goPrev()
      break
    case 'Home':
      event.preventDefault()
      goTo(0)
      break
    case 'End':
      event.preventDefault()
      goTo(slides.value.length - 1)
      break
    case 'Escape':
      event.preventDefault()
      if (showOutline.value) {
        showOutline.value = false
      } else {
        emitClose()
      }
      break
    case 'f':
    case 'F':
      event.preventDefault()
      toggleFullscreen()
      break
    case 'g':
    case 'G':
      event.preventDefault()
      showOutline.value = !showOutline.value
      break
  }
}

watch(
  () => [props.markdown, props.cursorLine] as const,
  ([nextMd, nextCursorLine]) => {
    const parsed = splitMarkdownSlides(nextMd, nextCursorLine)
    slides.value = parsed.slides
    currentIndex.value = parsed.initialSlideIndex
    renderCurrentSlide().catch(() => undefined)
  },
  { immediate: true }
)

watch(currentIndex, () => {
  renderCurrentSlide().catch(() => undefined)
})

onMounted(() => {
  overlayRef.value?.focus()
  bumpActivity()
})

onBeforeUnmount(() => {
  if (idleTimer !== null) clearTimeout(idleTimer)
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => undefined)
  }
})
</script>

<style scoped>
.slideshow-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 1000);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--surface-editor, var(--editorBgColor));
  color: var(--text-primary, var(--editorColor));
  outline: none;
}

.slideshow-stage {
  width: min(920px, 88vw);
  max-height: 82vh;
  overflow-y: auto;
  padding: clamp(24px, 4vw, 48px);
}

.slideshow-slide {
  font-size: clamp(16px, 1.35vw, 22px);
  line-height: 1.65;
}

.slideshow-hud {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 280px;
  padding: 8px 12px;
  border-radius: var(--radius-lg, 10px);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  transition: opacity var(--motion-slow, 240ms) ease;
}

.slideshow-overlay.controls-idle .slideshow-hud {
  opacity: 0.12;
}

.slideshow-hud:hover,
.slideshow-hud:focus-within {
  opacity: 1 !important;
}

.slideshow-progress-track {
  height: 3px;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;
}

.slideshow-progress-bar {
  height: 100%;
  background: var(--color-accent);
  transition: width var(--motion-normal, 180ms) ease;
}

.slideshow-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.slideshow-counter {
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--text-secondary);
  min-width: 56px;
  text-align: center;
}

.slideshow-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.slideshow-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.slideshow-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.slideshow-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.slideshow-outline {
  position: fixed;
  right: 24px;
  bottom: 84px;
  width: 260px;
  max-height: 55vh;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-md, 8px);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
}

.slideshow-outline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  border-bottom: 1px solid var(--border-subtle);
}

.slideshow-outline-list {
  list-style: none;
  margin: 0;
  padding: 6px;
  overflow-y: auto;
}

.slideshow-outline-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
}

.slideshow-outline-item.is-active {
  background: var(--color-accent-selected);
  color: var(--color-accent-text);
}

.slideshow-outline-item:hover:not(.is-active) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.slideshow-outline-item:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.slideshow-outline-num {
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  opacity: 0.7;
}

.slideshow-outline-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
</style>
