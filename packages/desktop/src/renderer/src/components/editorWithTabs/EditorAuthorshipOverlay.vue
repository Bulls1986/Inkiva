<template>
  <div
    v-if="visibleMarkers.length > 0"
    class="authorship-gutter-overlay"
    data-testid="authorship-gutter-overlay"
    aria-hidden="true"
  >
    <div
      v-for="marker in visibleMarkers"
      :key="marker.id"
      class="authorship-lane-marker"
      :class="`is-${marker.changeType}`"
      :data-testid="`authorship-lane-${marker.changeType}`"
      :style="{
        left: `${marker.leftPx - 22}px`,
        top: `${marker.topPx}px`,
        height: `${marker.heightPx}px`
      }"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { DecorationGutterChangeType, Disposer, GutterDecoration } from '@shared/types/contracts'
import { sharedReadOnlyDecorations } from '@/services/editor/readOnlyDecorations'
import {
  collectMountedBlockElements,
  resolveBlockRange,
  resolveEditorBlocksRoot
} from '@/services/git/gitGutterLayout'
import { indexTopLevelMarkdownBlocks } from '@/util/lineNavigation'

interface AuthorshipLaneMarker {
  id: string
  changeType: DecorationGutterChangeType
  leftPx: number
  topPx: number
  heightPx: number
}

const props = defineProps<{
  wrapperEl: HTMLElement | null
  scrollContainerEl: HTMLElement | null
  documentId: string
  markdown: string
}>()

const visibleMarkers = ref<AuthorshipLaneMarker[]>([])
const decorations = shallowRef<GutterDecoration[]>([])

let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null
let boundScrollEl: HTMLElement | null = null
let portUnsubscribe: Disposer | null = null

const blockIndexModel = computed(() => indexTopLevelMarkdownBlocks(props.markdown))

const refreshDecorationsFromPort = (): void => {
  if (!props.documentId) {
    decorations.value = []
    return
  }
  decorations.value = sharedReadOnlyDecorations
    .getDecorations(props.documentId)
    .filter((d): d is GutterDecoration => d.kind === 'gutter' && d.lane === 'authorship')
}

const measureVisibleMarkers = (): void => {
  const wrapper = props.wrapperEl
  const scrollEl = props.scrollContainerEl
  const items = decorations.value
  if (!wrapper || !scrollEl || items.length === 0) {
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
  const minTop = scrollRect.top - wrapperRect.top
  const maxBottom = scrollRect.bottom - wrapperRect.top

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

  const nextMarkers: AuthorshipLaneMarker[] = []
  for (const dec of items) {
    const span = resolveBlockRange(blocks, dec.startLine, dec.endLine)
    if (!span) continue

    let firstRect: DOMRect | undefined
    let lastRect: DOMRect | undefined
    for (let idx = span.firstBlockIdx; idx <= span.lastBlockIdx; idx += 1) {
      const rect = rectByBlockIndex.get(idx)
      if (!rect) continue
      if (!firstRect) firstRect = rect
      lastRect = rect
    }
    if (!firstRect || !lastRect) continue

    const leftPx = firstRect.left - wrapperRect.left
    const rawTop = firstRect.top - wrapperRect.top + 2
    const rawBottom = lastRect.bottom - wrapperRect.top - 2
    const clampedTop = Math.max(minTop, rawTop)
    const clampedBottom = Math.min(maxBottom, rawBottom)
    if (clampedBottom <= minTop || clampedTop >= maxBottom) continue

    nextMarkers.push({
      id: dec.id,
      changeType: dec.changeType,
      leftPx,
      topPx: clampedTop,
      heightPx: Math.max(6, clampedBottom - clampedTop)
    })
  }

  visibleMarkers.value = nextMarkers
}

const scheduleMeasure = (): void => {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(() => {
    rafId = null
    measureVisibleMarkers()
  })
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
  () => [props.documentId, props.markdown],
  () => {
    refreshDecorationsFromPort()
    scheduleMeasure()
  },
  { immediate: true }
)

onMounted(() => {
  portUnsubscribe = sharedReadOnlyDecorations.onChange((changedDocId) => {
    if (changedDocId !== undefined && changedDocId !== props.documentId) return
    refreshDecorationsFromPort()
    scheduleMeasure()
  })
  refreshDecorationsFromPort()
  bindObservers()
})

onBeforeUnmount(() => {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
  if (portUnsubscribe) {
    portUnsubscribe()
    portUnsubscribe = null
  }
  if (boundScrollEl) {
    boundScrollEl.removeEventListener('scroll', scheduleMeasure)
    boundScrollEl = null
  }
  resizeObserver?.disconnect()
  resizeObserver = null
  mutationObserver?.disconnect()
  mutationObserver = null
})
</script>

<style scoped>
.authorship-gutter-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 1;
}

.authorship-lane-marker {
  position: absolute;
  width: 3px;
  border-radius: 2px;
  pointer-events: none;
  transition: opacity var(--motion-fast);
}

.authorship-lane-marker.is-human {
  background: var(--authorship-human-lane);
}

.authorship-lane-marker.is-ai {
  background: var(--authorship-ai-lane);
}

.authorship-lane-marker.is-agent {
  background: var(--authorship-agent-lane);
}
</style>
