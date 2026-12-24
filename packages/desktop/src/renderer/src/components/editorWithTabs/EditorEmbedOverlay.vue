<template>
  <div
    ref="overlayRootRef"
    class="editor-embed-overlay"
    data-testid="editor-embed-overlay"
  >
    <div
      v-for="item in visibleCards"
      :key="item.block.id"
      class="embed-card-anchor"
      :style="{
        left: `${item.leftPx}px`,
        top: `${item.topPx}px`,
        width: `${item.widthPx}px`
      }"
    >
      <div
        v-if="item.block.status === 'cycle' || item.block.status === 'max-depth'"
        class="embed-alert-bar is-danger"
        role="alert"
        :data-testid="`embed-alert-danger-${item.block.line}`"
      >
        <div class="embed-alert-left">
          <svg
            class="embed-alert-icon"
            viewBox="0 0 16 16"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path
              d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 3.25a.65.65 0 0 1 .65.65v3.2a.65.65 0 0 1-1.3 0V5.4a.65.65 0 0 1 .65-.65zm0 6.5a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5z"
              fill="currentColor"
            />
          </svg>
          <span class="embed-alert-text">
            {{
              item.block.status === 'cycle'
                ? t('embed.cycle', { chain: formatChain(item.block) })
                : t('embed.maxDepth', { max: 5 })
            }}
          </span>
        </div>
        <button
          type="button"
          class="embed-ghost-btn"
          data-testid="embed-reload-btn"
          @click="emit('reload')"
        >
          {{ t('embed.reload') }}
        </button>
      </div>

      <div
        v-else-if="item.block.status !== 'ok'"
        class="embed-alert-bar is-warning"
        role="status"
        :data-testid="`embed-alert-warning-${item.block.line}`"
      >
        <div class="embed-alert-left">
          <svg
            class="embed-alert-icon"
            viewBox="0 0 16 16"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path
              d="M7.14 2.45a1 1 0 0 1 1.72 0l5.45 9.25A1 1 0 0 1 13.45 13.2H2.55a1 1 0 0 1-.86-1.5l5.45-9.25zM8 5.6a.65.65 0 0 0-.65.65v2.7a.65.65 0 0 0 1.3 0v-2.7A.65.65 0 0 0 8 5.6zm0 5.6a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5z"
              fill="currentColor"
            />
          </svg>
          <span class="embed-alert-text">
            {{ warningMessage(item.block) }}
          </span>
        </div>
        <button
          type="button"
          class="embed-ghost-btn"
          data-testid="embed-reload-btn"
          @click="emit('reload')"
        >
          {{ t('embed.reload') }}
        </button>
      </div>

      <section
        v-else
        class="embed-inline-card"
        :aria-label="item.block.rawDestination"
        :data-testid="`embed-card-${item.block.line}`"
      >
        <header class="embed-card-header">
          <div class="embed-card-meta">
            <svg
              class="embed-header-icon"
              viewBox="0 0 16 16"
              width="14"
              height="14"
              aria-hidden="true"
            >
              <path
                d="M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm1.75 3.25v4.5h5.5v-4.5h-5.5z"
                fill="none"
                stroke="currentColor"
                stroke-width="1.25"
                stroke-linejoin="round"
              />
            </svg>
            <code
              class="embed-path"
              :title="item.block.rawDestination"
            >
              {{ item.block.rawDestination }}
            </code>
            <span class="embed-badge">{{ t('embed.badge') }}</span>
          </div>
          <div class="embed-card-actions">
            <button
              type="button"
              class="embed-open-btn"
              data-testid="embed-open-source"
              @click="emit('open-source', item.block)"
            >
              {{ t('embed.openSource') }} ↗
            </button>
            <button
              type="button"
              class="embed-collapse-btn"
              :aria-expanded="!isCollapsed(item.block.id)"
              :title="t('embed.toggleCollapse')"
              data-testid="embed-toggle-collapse"
              @click="emit('toggle-collapse', item.block.id)"
            >
              <svg
                viewBox="0 0 16 16"
                width="12"
                height="12"
                aria-hidden="true"
                :class="{ 'is-collapsed': isCollapsed(item.block.id) }"
              >
                <path
                  d="M4.5 6.25L8 9.75l3.5-3.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
        </header>

        <!-- eslint-disable vue/no-v-html -->
        <div
          v-if="!isCollapsed(item.block.id)"
          class="embed-card-body markdown-body"
          data-testid="embed-card-body"
          v-html="getSanitizedHtml(item.block)"
        />
        <!-- eslint-enable vue/no-v-html -->
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EmbedResolvedBlock } from '@shared/types/embed'
import { collectMountedBlockElements, resolveEditorBlocksRoot } from '@/services/git/gitGutterLayout'
import { indexTopLevelMarkdownBlocks } from '@/util/lineNavigation'
import markdownToHtml from '@/util/markdownToHtml'
import { usePreferencesStore } from '@/store/preferences'
import { EXPORT_DOMPURIFY_CONFIG, sanitize } from '@/util/dompurify'

interface VisibleEmbedCard {
  block: EmbedResolvedBlock
  leftPx: number
  topPx: number
  widthPx: number
}

const preferencesStore = usePreferencesStore()

const props = defineProps<{
  wrapperEl: HTMLElement | null
  scrollContainerEl: HTMLElement | null
  markdown: string
  blocks: EmbedResolvedBlock[]
  collapsedMap?: Record<string, boolean>
}>()

const emit = defineEmits<{
  (e: 'open-source', block: EmbedResolvedBlock): void
  (e: 'toggle-collapse', blockId: string): void
  (e: 'reload'): void
}>()

const { t } = useI18n()
const overlayRootRef = ref<HTMLElement | null>(null)
const visibleCards = ref<VisibleEmbedCard[]>([])
const renderedHtmlByKey = ref<Record<string, string>>({})

let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null
let boundScrollEl: HTMLElement | null = null

const blockIndexModel = computed(() => indexTopLevelMarkdownBlocks(props.markdown))

const isCollapsed = (blockId: string): boolean => Boolean(props.collapsedMap?.[blockId])

const formatChain = (block: EmbedResolvedBlock): string => {
  if (Array.isArray(block.cycleChain) && block.cycleChain.length > 0) {
    return block.cycleChain.join(' → ')
  }
  return block.targetPath
}

const warningMessage = (block: EmbedResolvedBlock): string => {
  if (block.status === 'outside-workspace') {
    return t('embed.outsideWorkspace', { path: block.rawDestination })
  }
  if (block.status === 'too-large') {
    return t('embed.tooLarge', { path: block.rawDestination })
  }
  return t('embed.missing', { path: block.rawDestination })
}

const renderCacheKey = (block: EmbedResolvedBlock): string =>
  `${block.id}:${block.expandedMarkdown.length}:${block.expandedMarkdown.slice(0, 64)}`

const escapePlainText = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

const getSanitizedHtml = (block: EmbedResolvedBlock): string => {
  const key = renderCacheKey(block)
  if (renderedHtmlByKey.value[key]) {
    return renderedHtmlByKey.value[key]
  }
  return `<pre class="embed-fallback-pre">${escapePlainText(block.expandedMarkdown)}</pre>`
}

watch(
  () => props.blocks,
  async (blocks) => {
    for (const block of blocks) {
      if (block.status !== 'ok') continue
      const key = renderCacheKey(block)
      if (renderedHtmlByKey.value[key]) continue
      try {
        const rawHtml = await markdownToHtml(block.expandedMarkdown, {
          strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough
        })
        const cleanHtml = sanitize(rawHtml, EXPORT_DOMPURIFY_CONFIG)
        renderedHtmlByKey.value = {
          ...renderedHtmlByKey.value,
          [key]: cleanHtml
        }
      } catch {
        // Keep safe escaped plain fallback when markdownHtml chunk is unavailable.
      }
    }
  },
  { immediate: true }
)

const findBlockIndexForLine = (line: number): number | null => {
  const blocks = blockIndexModel.value.blocks
  for (const item of blocks) {
    if (line >= item.startLine && line <= item.endLine) {
      return item.blockIndex
    }
  }
  return null
}

const measureVisibleCards = (): void => {
  const wrapper = props.wrapperEl
  const scrollEl = props.scrollContainerEl
  if (!wrapper || !scrollEl || props.blocks.length === 0) {
    visibleCards.value = []
    return
  }

  const blocksRoot = resolveEditorBlocksRoot(scrollEl)
  if (!blocksRoot) {
    visibleCards.value = []
    return
  }

  const wrapperRect = wrapper.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  const blockElements = collectMountedBlockElements(blocksRoot, blockIndexModel.value.blocks)
  const visibleTop = scrollRect.top - 48
  const visibleBottom = scrollRect.bottom + 48

  const next: VisibleEmbedCard[] = []
  for (const embedBlock of props.blocks) {
    const blockIndex = findBlockIndexForLine(embedBlock.line)
    if (blockIndex === null) continue
    const el = blockElements.get(blockIndex)
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (rect.bottom < visibleTop || rect.top > visibleBottom) continue

    const leftPx = Math.max(12, Math.round(rect.left - wrapperRect.left))
    const topPx = Math.max(8, Math.round(rect.bottom - wrapperRect.top + 4))
    const widthPx = Math.max(240, Math.min(Math.round(rect.width), Math.round(wrapperRect.width - 24)))
    next.push({
      block: embedBlock,
      leftPx,
      topPx,
      widthPx
    })
  }
  visibleCards.value = next
}

const scheduleMeasure = (): void => {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(() => {
    rafId = null
    measureVisibleCards()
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
  () => [props.blocks, props.markdown, props.collapsedMap],
  () => scheduleMeasure(),
  { deep: false }
)

onMounted(() => {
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
})
</script>

<style scoped>
.editor-embed-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: var(--z-chrome);
  overflow: hidden;
}

.embed-card-anchor {
  position: absolute;
  pointer-events: auto;
  margin: 12px 0;
}

.embed-inline-card {
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--markdown-accent-muted);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
}

.embed-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 28px;
  padding: 0 10px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.embed-card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.embed-header-icon {
  color: var(--icon-secondary);
  flex-shrink: 0;
}

.embed-path {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.embed-badge {
  font-size: 10px;
  line-height: 1.3;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.embed-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.embed-open-btn,
.embed-ghost-btn,
.embed-collapse-btn {
  border: none;
  background: transparent;
  border-radius: var(--radius-sm);
  font-size: 12px;
  cursor: pointer;
}

.embed-open-btn {
  height: 22px;
  padding: 0 6px;
  color: var(--color-accent-text);
}

.embed-open-btn:hover,
.embed-ghost-btn:hover,
.embed-collapse-btn:hover {
  background: var(--surface-hover);
}

.embed-collapse-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  color: var(--icon-secondary);
}

.embed-collapse-btn svg {
  transition: transform 0.14s ease;
}

.embed-collapse-btn svg.is-collapsed {
  transform: rotate(-90deg);
}

.embed-card-body {
  padding: 10px 14px;
  max-height: 260px;
  overflow-y: auto;
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.55;
  user-select: text;
}

.embed-fallback-pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.embed-alert-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  padding: 4px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  font-size: 12px;
}

.embed-alert-bar.is-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.embed-alert-bar.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.embed-alert-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.embed-alert-icon {
  flex-shrink: 0;
}

.embed-alert-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.embed-ghost-btn {
  height: 24px;
  padding: 0 8px;
  color: inherit;
  flex-shrink: 0;
}

@media (prefers-reduced-motion: reduce) {
  .embed-collapse-btn svg {
    transition: none;
  }
}
</style>
