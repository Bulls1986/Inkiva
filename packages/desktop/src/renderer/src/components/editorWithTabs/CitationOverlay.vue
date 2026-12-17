<template>
  <div class="citation-overlay-root">
    <!-- [@ Autocomplete Popover -->
    <div
      v-if="suggestVisible"
      class="cite-suggest-pop"
      data-testid="citation-autocomplete-popover"
      role="listbox"
      :style="{ left: `${suggestPosition.left}px`, top: `${suggestPosition.top}px` }"
    >
      <div class="cite-suggest-head">
        <span>
          {{
            suggestQuery
              ? t('citation.suggest.titleWithQuery', { query: suggestQuery })
              : t('citation.suggest.title')
          }}
        </span>
        <span class="cite-suggest-keys">↑↓ · Enter · Esc</span>
      </div>

      <div
        v-if="suggestCandidates.length > 0"
        class="cite-suggest-list"
      >
        <button
          v-for="(item, index) in suggestCandidates"
          :key="item.key"
          :ref="(el) => setOptionRef(el as HTMLElement | null, index)"
          type="button"
          role="option"
          :aria-selected="index === suggestActiveIndex"
          class="cite-item"
          :class="{ 'is-selected': index === suggestActiveIndex }"
          :data-testid="`citation-suggest-item-${index}`"
          @mousedown.prevent="selectCandidate(item)"
        >
          <div class="cite-item-top">
            <span class="cite-key">@{{ item.key }}</span>
            <span class="cite-meta">
              {{ formatEntryMeta(item) }}
            </span>
          </div>
          <div class="cite-title">
            {{ item.title || item.key }}
          </div>
        </button>
      </div>

      <div
        v-else
        class="cite-suggest-empty"
        data-testid="citation-suggest-empty"
      >
        {{ t('citation.suggest.empty') }}
      </div>
    </div>

    <!-- Hover [@key] Literature Card -->
    <div
      v-if="hoverCardEntry"
      class="cite-hover-card"
      data-testid="citation-hover-card"
      role="dialog"
      :style="{ left: `${hoverCardPosition.left}px`, top: `${hoverCardPosition.top}px` }"
      @mouseenter="cancelHideHoverCard"
      @mouseleave="scheduleHideHoverCard"
    >
      <div class="cite-card-badge">
        {{ formatHoverBadge(hoverCardEntry) }}
      </div>
      <div class="cite-card-title">
        {{ hoverCardEntry.title || hoverCardEntry.key }}
      </div>
      <div
        v-if="hoverCardEntry.authors.length > 0 || hoverCardEntry.year"
        class="cite-card-authors"
      >
        {{ formatHoverAuthors(hoverCardEntry) }}
      </div>
      <div class="cite-card-actions">
        <button
          type="button"
          class="cite-action-btn"
          data-testid="citation-copy-btn"
          @click="copyCitation(hoverCardEntry)"
        >
          {{ copiedKey === hoverCardEntry.key ? t('citation.card.copied') : t('citation.card.copy') }}
        </button>
        <button
          v-if="hoverCardEntry.doi"
          type="button"
          class="cite-action-btn"
          data-testid="citation-open-doi-btn"
          @click="openDoi(hoverCardEntry.doi)"
        >
          {{ t('citation.card.openDoi') }} ↗
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CitationEntry } from '@shared/citation/types'
import {
  CITATION_TOKEN_RE,
  detectCitationTrigger,
  type CitationTriggerContext
} from '@shared/citation/citationSearch'
import { useCitationStore } from '@/store/citation'

export interface CitationSelectionPayload {
  entry: CitationEntry
  replaceStartOffset: number
}

const props = defineProps<{
  editorElement: HTMLElement | null
  readOnly?: boolean
  sourceCode?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', payload: CitationSelectionPayload): void
}>()

const HOVER_DELAY_MS = 250
const HOVER_HIDE_DELAY_MS = 180

const { t } = useI18n()
const citationStore = useCitationStore()

const suggestVisible = ref(false)
const suggestQuery = ref('')
const suggestCandidates = ref<CitationEntry[]>([])
const suggestActiveIndex = ref(0)
const suggestPosition = ref({ left: 24, top: 24 })
let activeTrigger: CitationTriggerContext | null = null

const hoverCardEntry = ref<CitationEntry | null>(null)
const hoverCardPosition = ref({ left: 24, top: 24 })
const copiedKey = ref<string | null>(null)

let hoverOpenTimer: ReturnType<typeof setTimeout> | null = null
let hoverHideTimer: ReturnType<typeof setTimeout> | null = null
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null
let attachedEditorEl: HTMLElement | null = null
const optionRefs: Array<HTMLElement | null> = []

const setOptionRef = (el: HTMLElement | null, index: number): void => {
  optionRefs[index] = el
}

const formatEntryMeta = (entry: CitationEntry): string => {
  return [entry.authorSummary, entry.year].filter(Boolean).join(' · ')
}

const formatHoverBadge = (entry: CitationEntry): string => {
  const venueYear = [entry.venue, entry.year].filter(Boolean).join(' ')
  return [venueYear, `@${entry.key}`].filter(Boolean).join(' · ')
}

const formatHoverAuthors = (entry: CitationEntry): string => {
  return [entry.authors.join(', '), entry.year].filter(Boolean).join(' · ')
}

const closeAutocomplete = (): void => {
  suggestVisible.value = false
  suggestQuery.value = ''
  suggestCandidates.value = []
  suggestActiveIndex.value = 0
  activeTrigger = null
}

const selectCandidate = (entry: CitationEntry): void => {
  const trigger = activeTrigger
  closeAutocomplete()
  if (!trigger) return
  emit('select', {
    entry,
    replaceStartOffset: trigger.replaceStartOffset
  })
}

const handleSelectionChange = (changes: unknown): void => {
  if (!citationStore.enabled || props.readOnly || props.sourceCode || !citationStore.snapshot.sourcePath) {
    closeAutocomplete()
    return
  }

  const sel = changes as {
    start?: { block?: { text?: string }; offset?: number }
    end?: { offset?: number }
  } | null
  const text = sel?.start?.block?.text
  const startOffset = sel?.start?.offset
  const endOffset = sel?.end?.offset
  if (typeof text !== 'string' || typeof startOffset !== 'number' || startOffset !== endOffset) {
    closeAutocomplete()
    return
  }

  const trigger = detectCitationTrigger(text.slice(0, startOffset))
  if (!trigger) {
    closeAutocomplete()
    return
  }

  activeTrigger = trigger
  suggestQuery.value = trigger.query
  suggestCandidates.value = citationStore.search(trigger.query, 20)
  suggestActiveIndex.value = 0

  const domSel = window.getSelection?.()
  if (domSel && domSel.rangeCount > 0) {
    const rect = domSel.getRangeAt(0).getBoundingClientRect()
    if (rect && (rect.left > 0 || rect.bottom > 0)) {
      suggestPosition.value = {
        left: Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 436)),
        top: Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - 280))
      }
    }
  }

  suggestVisible.value = true
}

const handleKeydown = (event: KeyboardEvent): boolean => {
  if (!suggestVisible.value) return false
  const count = suggestCandidates.value.length

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeAutocomplete()
    return true
  }
  if (count === 0) return false

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    suggestActiveIndex.value = (suggestActiveIndex.value + 1) % count
    return true
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    suggestActiveIndex.value = (suggestActiveIndex.value - 1 + count) % count
    return true
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    event.stopPropagation()
    const chosen = suggestCandidates.value[suggestActiveIndex.value]
    if (chosen) selectCandidate(chosen)
    return true
  }
  return false
}

watch(
  () => [suggestVisible.value, suggestActiveIndex.value] as const,
  ([visible, idx]) => {
    if (!visible) return
    nextTick(() => {
      optionRefs[idx]?.scrollIntoView?.({ block: 'nearest' })
    }).catch(() => undefined)
  }
)

const clearHoverTimers = (): void => {
  if (hoverOpenTimer) {
    clearTimeout(hoverOpenTimer)
    hoverOpenTimer = null
  }
  if (hoverHideTimer) {
    clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
}

const cancelHideHoverCard = (): void => {
  if (hoverHideTimer) {
    clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
}

const scheduleHideHoverCard = (): void => {
  if (hoverOpenTimer) {
    clearTimeout(hoverOpenTimer)
    hoverOpenTimer = null
  }
  if (hoverHideTimer) clearTimeout(hoverHideTimer)
  hoverHideTimer = setTimeout(() => {
    hoverHideTimer = null
    hoverCardEntry.value = null
  }, HOVER_HIDE_DELAY_MS)
}

const findCitationAtPoint = (clientX: number, clientY: number): {
  entry: CitationEntry
  rect: DOMRect
} | null => {
  const caretDoc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  if (typeof caretDoc.caretRangeFromPoint !== 'function') return null
  const range = caretDoc.caretRangeFromPoint(clientX, clientY)
  if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return null
  const textNode = range.startContainer as Text
  const text = textNode.nodeValue ?? ''
  const offset = range.startOffset

  CITATION_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CITATION_TOKEN_RE.exec(text)) !== null) {
    const start = match.index
    const end = start + match[0].length
    if (offset >= start && offset <= end) {
      const entry = citationStore.getByKey(match[1])
      if (!entry) return null
      const tokenRange = document.createRange()
      tokenRange.setStart(textNode, start)
      tokenRange.setEnd(textNode, end)
      const rect = tokenRange.getBoundingClientRect()
      if (
        clientX >= rect.left - 4 &&
        clientX <= rect.right + 4 &&
        clientY >= rect.top - 4 &&
        clientY <= rect.bottom + 4
      ) {
        return { entry, rect }
      }
    }
  }
  return null
}

const onEditorMouseMove = (event: MouseEvent): void => {
  if (!citationStore.enabled || citationStore.entries.length === 0) return
  const hit = findCitationAtPoint(event.clientX, event.clientY)
  if (!hit) {
    if (hoverCardEntry.value) {
      scheduleHideHoverCard()
    } else if (hoverOpenTimer) {
      clearTimeout(hoverOpenTimer)
      hoverOpenTimer = null
    }
    return
  }

  cancelHideHoverCard()
  if (hoverCardEntry.value?.key === hit.entry.key) return

  if (hoverOpenTimer) clearTimeout(hoverOpenTimer)
  const { entry, rect } = hit
  hoverOpenTimer = setTimeout(() => {
    hoverOpenTimer = null
    hoverCardEntry.value = entry
    hoverCardPosition.value = {
      left: Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 416)),
      top: Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - 180))
    }
  }, HOVER_DELAY_MS)
}

const onEditorMouseLeave = (): void => {
  if (hoverCardEntry.value) {
    scheduleHideHoverCard()
  } else {
    clearHoverTimers()
  }
}

const detachHoverListeners = (): void => {
  if (!attachedEditorEl) return
  attachedEditorEl.removeEventListener('mousemove', onEditorMouseMove)
  attachedEditorEl.removeEventListener('mouseleave', onEditorMouseLeave)
  attachedEditorEl = null
  clearHoverTimers()
  hoverCardEntry.value = null
}

const syncHoverListeners = (): void => {
  detachHoverListeners()
  if (!props.editorElement || !citationStore.enabled || citationStore.entries.length === 0) {
    return
  }
  attachedEditorEl = props.editorElement
  attachedEditorEl.addEventListener('mousemove', onEditorMouseMove, { passive: true })
  attachedEditorEl.addEventListener('mouseleave', onEditorMouseLeave, { passive: true })
}

watch(
  [() => props.editorElement, () => citationStore.enabled, () => citationStore.entries.length],
  () => {
    syncHoverListeners()
  },
  { immediate: true }
)

const copyCitation = async (entry: CitationEntry): Promise<void> => {
  const text = entry.formattedCitation || entry.title || `@${entry.key}`
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = entry.key
    if (copiedResetTimer) clearTimeout(copiedResetTimer)
    copiedResetTimer = setTimeout(() => {
      copiedKey.value = null
      copiedResetTimer = null
    }, 1500)
  } catch {
    /* ignore clipboard failure */
  }
}

const openDoi = async (doi: string): Promise<void> => {
  if (!doi || !window.citation?.openDoi) return
  await window.citation.openDoi({ doi })
}

onBeforeUnmount(() => {
  detachHoverListeners()
  closeAutocomplete()
  if (copiedResetTimer) {
    clearTimeout(copiedResetTimer)
    copiedResetTimer = null
  }
})

defineExpose({
  handleSelectionChange,
  handleKeydown,
  closeAutocomplete
})
</script>

<style scoped>
.cite-suggest-pop {
  position: fixed;
  width: min(420px, calc(100vw - 24px));
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating);
  overflow: hidden;
}

.cite-suggest-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  font-size: 11px;
  color: var(--text-tertiary);
}

.cite-suggest-keys {
  font-variant-numeric: tabular-nums;
}

.cite-suggest-list {
  max-height: 288px;
  overflow-y: auto;
}

.cite-item {
  display: block;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-bottom: 1px solid var(--border-subtle);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background var(--motion-fast);
}

.cite-item:last-child {
  border-bottom: none;
}

.cite-item:hover,
.cite-item.is-selected {
  background: var(--color-accent-soft);
}

.cite-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cite-key {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-accent-text);
}

.cite-meta {
  font-size: 11px;
  color: var(--text-tertiary);
  white-space: nowrap;
}

.cite-title {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cite-suggest-empty {
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--text-tertiary);
}

.cite-hover-card {
  position: fixed;
  width: min(400px, calc(100vw - 24px));
  padding: 12px 14px;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating);
}

.cite-card-badge {
  display: inline-block;
  margin-bottom: 6px;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--color-important-soft);
  color: var(--color-important-text);
  font-size: 11px;
  font-weight: 600;
}

.cite-card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
}

.cite-card-authors {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.45;
}

.cite-card-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.cite-action-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.cite-action-btn:hover {
  background: var(--surface-hover);
}
</style>
