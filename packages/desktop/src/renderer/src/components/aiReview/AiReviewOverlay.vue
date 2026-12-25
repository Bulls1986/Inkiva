<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ProposalRecord } from '@inkiva/inkivaya'
import type { StagingStore } from '@/editor/ai/stagingStore'
import {
  useAiReviewState,
  type ActiveStreamSummary,
  type AiReviewHumanBridge
} from './useAiReviewState'

const props = withDefaults(
  defineProps<{
    store?: StagingStore
    humanBridge?: AiReviewHumanBridge
    docPath: string
    activeStreams?: readonly ActiveStreamSummary[]
    onAbortStream?: (streamId: string) => void
    verifyFingerprint?: (record: ProposalRecord) => boolean | Promise<boolean>
    currentDocFingerprint?: `sha256:${string}`
    onAccepted?: (record: ProposalRecord) => void
    refreshToken?: number
  }>(),
  {
    store: undefined,
    humanBridge: undefined,
    activeStreams: () => [],
    onAbortStream: undefined,
    verifyFingerprint: undefined,
    currentDocFingerprint: undefined,
    onAccepted: undefined,
    refreshToken: 0
  }
)

const { t, te } = useI18n()
const label = (key: string, fallback: string): string => (te(key) ? t(key) : fallback)
const formatCountLabel = (count: number): string =>
  te('aiReview.pendingCount')
    ? t('aiReview.pendingCount', { count })
    : `${count} 项待处理`

const activeStreamsRef = toRef(props, 'activeStreams')
const docPathRef = toRef(props, 'docPath')
const currentDocFingerprintRef = toRef(props, 'currentDocFingerprint')

const review = useAiReviewState({
  store: props.store,
  humanBridge: props.humanBridge,
  docPath: docPathRef,
  activeStreams: activeStreamsRef,
  onAbortStream: (streamId) => props.onAbortStream?.(streamId),
  verifyFingerprint: props.verifyFingerprint,
  currentDocFingerprint: currentDocFingerprintRef,
  onAccepted: props.onAccepted
})

watch(
  () => props.refreshToken,
  () => {
    review.refresh()
  }
)

const shouldRender = computed(
  () =>
    review.activeStreams.value.length > 0 ||
    review.visibleProposals.value.length > 0 ||
    review.staleAlert.value !== null ||
    review.errorMessage.value !== null
)

onMounted(() => {
  review.refresh()
})

onBeforeUnmount(() => {
  review.dispose()
})
</script>

<template>
  <section
    v-if="shouldRender"
    class="ai-review-overlay"
    data-testid="ai-review-overlay"
    role="region"
    :aria-label="label('aiReview.title', 'AI 变更审阅')"
  >
    <header class="ai-review-header">
      <span class="ai-review-title">{{ label('aiReview.title', 'AI 变更审阅') }}</span>
      <span class="ai-review-count">
        {{ formatCountLabel(review.visibleProposals.value.length) }}
      </span>
    </header>

    <div
      v-if="review.staleAlert.value"
      class="ai-review-alert"
      data-testid="ai-review-stale-alert"
      role="alert"
    >
      {{ review.staleAlert.value }}
    </div>

    <div
      v-if="review.errorMessage.value"
      class="ai-review-error"
      role="alert"
    >
      {{ review.errorMessage.value }}
    </div>

    <div
      v-for="stream in review.activeStreams.value"
      :key="stream.streamId"
      class="ai-review-card is-streaming"
      data-testid="ai-review-stream-card"
    >
      <div class="ai-review-card-top">
        <span class="ai-review-badge is-stream">{{ label('aiReview.streaming', '流式生成中') }}</span>
        <span class="ai-review-meta">{{ stream.byteLength }} B</span>
        <button
          type="button"
          class="ai-review-btn is-danger"
          data-testid="ai-review-abort-stream"
          @click="review.abortStream(stream.streamId)"
        >
          {{ label('aiReview.abort', '中止') }}
        </button>
      </div>
      <pre class="ai-review-preview">{{ stream.previewText }}</pre>
    </div>

    <article
      v-for="proposal in review.visibleProposals.value"
      :key="proposal.proposalId"
      class="ai-review-card"
      :class="{ 'is-stale': proposal.status === 'stale' }"
      data-testid="ai-review-proposal-card"
    >
      <div class="ai-review-card-top">
        <span
          class="ai-review-badge"
          :class="proposal.status === 'stale' ? 'is-stale' : 'is-pending'"
        >
          {{ proposal.status }}
        </span>
        <span
          v-if="proposal.degradedReason"
          class="ai-review-badge is-degraded"
          data-testid="ai-review-degraded-badge"
        >
          {{ proposal.degradedReason }}
        </span>
        <span class="ai-review-meta">{{ proposal.opKind }}</span>
      </div>

      <div class="ai-review-anchor">
        {{ proposal.anchorLabel }}
      </div>

      <pre class="ai-review-preview">{{ proposal.previewText }}</pre>

      <div class="ai-review-actions">
        <button
          type="button"
          class="ai-review-btn is-accept"
          data-testid="ai-review-accept"
          :disabled="proposal.status === 'stale' || review.busyProposalId.value === proposal.proposalId"
          @click="review.accept(proposal.proposalId)"
        >
          {{ label('aiReview.accept', '接受') }}
        </button>
        <button
          type="button"
          class="ai-review-btn"
          data-testid="ai-review-reject"
          :disabled="review.busyProposalId.value === proposal.proposalId"
          @click="review.reject(proposal.proposalId)"
        >
          {{ label('aiReview.reject', '拒绝') }}
        </button>
      </div>
    </article>
  </section>
</template>

<style scoped>
.ai-review-overlay {
  position: fixed;
  right: 20px;
  bottom: 40px;
  z-index: 40;
  width: min(340px, calc(100vw - 40px));
  max-height: 60vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
  font-size: 12px;
}

.ai-review-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ai-review-title {
  font-weight: 600;
}

.ai-review-count,
.ai-review-meta,
.ai-review-anchor {
  opacity: 0.72;
  font-size: 11px;
}

.ai-review-alert {
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
}

.ai-review-error {
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
}

.ai-review-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
}

.ai-review-card.is-stale {
  border-color: var(--color-warning-text);
}

.ai-review-card-top {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ai-review-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  background: var(--surface-subtle);
  color: var(--text-secondary);
}

.ai-review-badge.is-stream {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.ai-review-badge.is-stale,
.ai-review-badge.is-degraded {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.ai-review-preview {
  margin: 0;
  padding: 6px;
  border-radius: 6px;
  background: rgba(128, 128, 128, 0.08);
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--codeFontFamily, monospace);
  font-size: 11px;
  max-height: 120px;
  overflow-y: auto;
}

.ai-review-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.ai-review-btn {
  padding: 3px 10px;
  border-radius: 6px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 11px;
}

.ai-review-btn.is-accept {
  border-color: var(--color-success);
  color: var(--color-success-text);
  font-weight: 600;
}

.ai-review-btn.is-danger {
  margin-left: auto;
  border-color: var(--color-danger);
  color: var(--color-danger-text);
}

.ai-review-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
