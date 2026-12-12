<template>
  <div
    v-if="visibleBadges.length > 0"
    class="review-annotation-overlay"
    data-testid="review-annotation-overlay"
    aria-hidden="false"
  >
    <div class="review-overlay-rail">
      <button
        v-for="item in visibleBadges"
        :key="item.id"
        type="button"
        class="review-overlay-badge"
        :class="[
          `is-${kindOf(item)}`,
          { 'is-selected': selectedAnnotationId === item.id, 'is-orphaned': item.anchorState === 'orphaned' }
        ]"
        :title="`${lineLabel(item)} · ${item.comment}`"
        :data-testid="`review-overlay-badge-${item.id}`"
        @click="handleSelect(item)"
      >
        <span class="review-overlay-line">{{ lineLabel(item) }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import {
  formatAnnotationLineLabel,
  parseAnnotationKind,
  useReviewAnnotationsStore,
  type ReviewAnnotationKind
} from '@/store/reviewAnnotations'
import type { ReviewAnnotation } from '@shared/types/reviewAnnotation'

const store = useReviewAnnotationsStore()
const { annotations, selectedAnnotationId, activePathname } = storeToRefs(store)

const visibleBadges = computed(() => {
  if (!activePathname.value) return []
  return annotations.value.filter((item) => item.status === 'open')
})

const kindOf = (item: ReviewAnnotation): ReviewAnnotationKind =>
  parseAnnotationKind(item.comment).kind

const lineLabel = (item: ReviewAnnotation): string => formatAnnotationLineLabel(item)

const handleSelect = (item: ReviewAnnotation): void => {
  store.openPanel()
  store.jumpToAnnotation(item)
}
</script>

<style scoped>
.review-annotation-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
  display: flex;
  justify-content: flex-end;
  padding: 56px 14px 36px 0;
  box-sizing: border-box;
}

.review-overlay-rail {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  max-height: 100%;
  overflow: hidden;
}

.review-overlay-badge {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  cursor: pointer;
  opacity: 0.88;
  transition: opacity 0.15s ease, transform 0.15s ease, border-color 0.15s ease;
}

.review-overlay-badge:hover,
.review-overlay-badge.is-selected {
  opacity: 1;
  border-color: var(--color-accent-solid);
  transform: translateX(-2px);
}

.review-overlay-badge.is-edit {
  color: var(--color-accent-text);
  background: var(--color-info-soft);
}

.review-overlay-badge.is-delete {
  color: var(--color-danger-text);
  background: var(--color-danger-soft);
}

.review-overlay-badge.is-question {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
}

.review-overlay-badge.is-orphaned {
  border-style: dashed;
}

button:focus-visible,
input:focus-visible,
textarea:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
