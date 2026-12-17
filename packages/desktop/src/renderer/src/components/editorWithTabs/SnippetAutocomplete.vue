<template>
  <div
    v-if="visible && candidates.length > 0"
    class="snippet-autocomplete"
    data-testid="snippet-autocomplete"
    role="listbox"
    :style="{ left: `${position.left}px`, top: `${position.top}px` }"
  >
    <button
      v-for="(item, index) in candidates"
      :key="item.id"
      :ref="(el) => setOptionRef(el as HTMLElement | null, index)"
      type="button"
      role="option"
      :aria-selected="index === activeIndex"
      class="snippet-autocomplete-row"
      :class="{ 'is-active': index === activeIndex }"
      :data-testid="`snippet-autocomplete-item-${index}`"
      @mousedown.prevent="emit('select', item)"
    >
      <span class="snippet-autocomplete-trigger">{{ item.trigger }}</span>
      <span class="snippet-autocomplete-preview">{{ formatPreview(item.template) }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { nextTick, watch } from 'vue'
import type { CustomSnippet } from '@shared/types/snippets'

const props = defineProps<{
  visible: boolean
  candidates: CustomSnippet[]
  activeIndex: number
  position: { left: number; top: number }
}>()

const emit = defineEmits<{
  (e: 'select', snippet: CustomSnippet): void
}>()

const optionRefs: Array<HTMLElement | null> = []

const setOptionRef = (el: HTMLElement | null, index: number): void => {
  optionRefs[index] = el
}

const formatPreview = (template: string): string =>
  template.replace(/\r?\n/g, ' ↵ ').trim()

watch(
  () => [props.visible, props.activeIndex] as const,
  ([visible, idx]) => {
    if (!visible) return
    nextTick(() => {
      optionRefs[idx]?.scrollIntoView?.({ block: 'nearest' })
    }).catch(() => undefined)
  }
)
</script>

<style scoped>
.snippet-autocomplete {
  position: fixed;
  width: min(300px, calc(100vw - 24px));
  max-height: 240px;
  overflow-y: auto;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating);
  padding: 4px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

.snippet-autocomplete-row {
  height: 28px;
  min-height: 28px;
  padding: 0 8px;
  gap: 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  text-align: left;
  cursor: pointer;
  width: 100%;
  box-sizing: border-box;
}

.snippet-autocomplete-row:hover {
  background: var(--surface-hover);
}

.snippet-autocomplete-row.is-active {
  background: var(--color-accent-soft);
}

.snippet-autocomplete-trigger {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

.snippet-autocomplete-preview {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
