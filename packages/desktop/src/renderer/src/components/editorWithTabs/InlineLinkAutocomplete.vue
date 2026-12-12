<template>
  <div
    v-if="visible && candidates.length > 0"
    class="inline-link-autocomplete"
    data-testid="inline-link-autocomplete"
    role="listbox"
    :style="{ left: `${position.left}px`, top: `${position.top}px` }"
  >
    <button
      v-for="(item, index) in candidates"
      :key="item.id"
      type="button"
      role="option"
      :aria-selected="index === activeIndex"
      class="inline-link-row"
      :class="{ 'is-active': index === activeIndex }"
      :data-testid="`inline-link-item-${index}`"
      @mousedown.prevent="emit('select', item)"
    >
      <span class="inline-link-kind">{{ kindBadge(item.kind) }}</span>
      <span class="inline-link-label">{{ item.label }}</span>
      <span class="inline-link-detail">{{ item.detail }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import type { InlineLinkCandidate, InlineLinkMode } from '@/services/inlineLinkAutocomplete'

defineProps<{
  visible: boolean
  candidates: InlineLinkCandidate[]
  activeIndex: number
  position: { left: number; top: number }
}>()

const emit = defineEmits<{
  (e: 'select', candidate: InlineLinkCandidate): void
}>()

const kindBadge = (kind: InlineLinkMode): string => {
  if (kind === 'image') return 'IMG'
  if (kind === 'heading') return '#'
  return 'MD'
}
</script>

<style scoped>
.inline-link-autocomplete {
  position: fixed;
  width: 340px;
  max-height: 260px;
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

.inline-link-row {
  height: 32px;
  min-height: 32px;
  padding: 0 10px;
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

.inline-link-row:hover,
.inline-link-row.is-active {
  background: var(--surface-hover);
}

.inline-link-kind {
  flex: none;
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
  color: var(--color-accent-text);
  font-size: 10px;
  font-weight: 600;
}

.inline-link-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 500;
}

.inline-link-detail {
  flex: none;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--text-secondary);
}
</style>
