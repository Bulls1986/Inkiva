<template>
  <div
    ref="overlayRootRef"
    class="code-run-overlay"
    data-testid="code-run-overlay"
  >
    <template
      v-for="item in visibleBlocks"
      :key="item.block.blockId"
    >
      <div
        class="code-run-trigger-anchor"
        :style="{
          top: `${item.triggerTopPx}px`,
          right: `${item.triggerRightPx}px`
        }"
      >
        <button
          v-if="item.record?.status === 'running'"
          type="button"
          class="code-run-btn is-running"
          :title="t('codeRun.stop')"
          :aria-label="t('codeRun.stop')"
          :data-testid="`code-run-stop-${item.block.blockId}`"
          @click.stop="emit('abort', item.block.blockId)"
        >
          <span
            class="code-run-pulse-dot"
            aria-hidden="true"
          />
          <span
            class="code-run-glyph"
            aria-hidden="true"
          >■</span>
          <span>{{ t('codeRun.stop') }}</span>
        </button>

        <button
          v-else
          type="button"
          class="code-run-btn"
          :class="{ 'is-disabled': !canRunLanguage(item.block.language) }"
          :disabled="!canRunLanguage(item.block.language)"
          :title="runButtonTitle(item.block.language)"
          :aria-label="runButtonTitle(item.block.language)"
          :data-testid="`code-run-btn-${item.block.blockId}`"
          @click.stop="emit('run', item.block)"
        >
          <span
            class="code-run-glyph"
            aria-hidden="true"
          >▶</span>
          <span>{{ t('codeRun.run') }}</span>
        </button>
      </div>

      <section
        v-if="item.record && item.record.status !== 'idle'"
        class="code-run-output-panel"
        :class="{ 'is-error': isErrorRecord(item.record) }"
        :style="{
          left: `${item.panelLeftPx}px`,
          top: `${item.panelTopPx}px`,
          width: `${item.panelWidthPx}px`
        }"
        :aria-label="t('codeRun.outputRegionLabel')"
        :data-testid="`code-run-output-${item.block.blockId}`"
      >
        <header class="code-run-output-header">
          <div class="code-run-output-status-group">
            <span
              class="code-run-status-pill"
              :class="statusPillClass(item.record)"
              data-testid="code-run-status-pill"
            >
              {{ statusPillText(item.record) }}
            </span>
            <span
              v-if="item.record.status !== 'running'"
              class="code-run-duration"
              data-testid="code-run-duration"
            >
              {{ item.record.durationMs }} ms
            </span>
            <span
              v-if="item.record.truncated"
              class="code-run-truncated-pill"
              data-testid="code-run-truncated-pill"
            >
              {{ t('codeRun.truncated') }}
            </span>
          </div>

          <div class="code-run-output-actions">
            <button
              type="button"
              class="code-run-ghost-btn"
              :disabled="item.record.status === 'running'"
              data-testid="code-run-copy-output"
              @click.stop="copyOutput(item.record)"
            >
              {{ copiedBlockId === item.block.blockId ? t('codeRun.copied') : t('codeRun.copyOutput') }}
            </button>
            <button
              type="button"
              class="code-run-ghost-btn"
              :disabled="item.record.status === 'running' || isReadOnly"
              data-testid="code-run-insert-output"
              @click.stop="emit('insert-output', item.block, item.record)"
            >
              {{ t('codeRun.insertOutput') }}
            </button>
            <button
              type="button"
              class="code-run-ghost-btn"
              :aria-expanded="!item.record.collapsed"
              data-testid="code-run-toggle-collapse"
              @click.stop="emit('toggle-collapse', item.block.blockId)"
            >
              {{ item.record.collapsed ? t('codeRun.expand') : t('codeRun.collapse') }}
            </button>
            <button
              type="button"
              class="code-run-ghost-btn"
              data-testid="code-run-clear-output"
              @click.stop="emit('clear', item.block.blockId)"
            >
              {{ t('codeRun.clear') }}
            </button>
          </div>
        </header>

        <div
          v-if="!item.record.collapsed"
          class="code-run-output-body"
          data-testid="code-run-output-body"
        >
          <pre
            v-if="item.record.stdout"
            class="code-run-stdout"
          >{{ item.record.stdout }}</pre>
          <pre
            v-if="item.record.stderr"
            class="code-run-stderr"
          >{{ item.record.stderr }}</pre>
          <p
            v-if="item.record.status !== 'running' && !item.record.stdout && !item.record.stderr"
            class="code-run-empty"
            data-testid="code-run-empty-output"
          >
            {{ t('codeRun.noOutput') }}
          </p>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatCodeExecutionOutputText } from '@shared/plugins/codeRun'
import type {
  CodeRunBlockRecord,
  CodeRunLanguage,
  ExecutableCodeBlock
} from '@shared/types/codeRun'
import { collectMountedBlockElements, resolveEditorBlocksRoot } from '@/services/git/gitGutterLayout'

interface VisibleExecutableBlock {
  block: ExecutableCodeBlock
  record: CodeRunBlockRecord | null
  triggerTopPx: number
  triggerRightPx: number
  panelLeftPx: number
  panelTopPx: number
  panelWidthPx: number
}

const props = defineProps<{
  wrapperEl: HTMLElement | null
  scrollContainerEl: HTMLElement | null
  blocks: readonly ExecutableCodeBlock[]
  recordsRevision: number
  isReadOnly: boolean
  isRuntimeAvailable: (lang: CodeRunLanguage) => boolean
  getRecord: (blockId: string) => CodeRunBlockRecord | null
}>()

const emit = defineEmits<{
  (e: 'run', block: ExecutableCodeBlock): void
  (e: 'abort', blockId: string): void
  (e: 'toggle-collapse', blockId: string): void
  (e: 'clear', blockId: string): void
  (e: 'insert-output', block: ExecutableCodeBlock, record: CodeRunBlockRecord): void
}>()

const { t } = useI18n()
const overlayRootRef = ref<HTMLElement | null>(null)
const visibleBlocks = ref<VisibleExecutableBlock[]>([])
const copiedBlockId = ref<string | null>(null)

let rafId: number | null = null
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null
let boundScrollEl: HTMLElement | null = null

function canRunLanguage (language: CodeRunLanguage): boolean {
  if (props.isReadOnly) return false
  return props.isRuntimeAvailable(language)
}

function runButtonTitle (language: CodeRunLanguage): string {
  if (props.isReadOnly) return t('codeRun.readOnlyDisabled')
  if (!props.isRuntimeAvailable(language)) {
    return t('codeRun.runtimeMissing', { runtime: language })
  }
  return t('codeRun.run')
}

function isErrorRecord (record: CodeRunBlockRecord): boolean {
  return (
    record.status === 'error' ||
    record.status === 'timeout' ||
    record.status === 'aborted' ||
    (record.exitCode !== null && record.exitCode !== 0)
  )
}

function statusPillClass (record: CodeRunBlockRecord): string {
  if (record.status === 'running') return 'is-running'
  if (record.status === 'success' && record.exitCode === 0) return 'is-success'
  return 'is-danger'
}

function statusPillText (record: CodeRunBlockRecord): string {
  if (record.status === 'running') return t('codeRun.running')
  if (record.status === 'timeout') return t('codeRun.timedOut')
  if (record.status === 'aborted') return t('codeRun.aborted')
  if (record.exitCode !== null) {
    return t('codeRun.exitCode', { code: record.exitCode })
  }
  return t('codeRun.failed')
}

async function copyOutput (record: CodeRunBlockRecord): Promise<void> {
  const text = formatCodeExecutionOutputText(
    {
      stdout: record.stdout,
      stderr: record.stderr,
      exitCode: record.exitCode,
      updatedAt: record.updatedAt
    },
    t('codeRun.noOutput')
  )
  try {
    await navigator.clipboard.writeText(text)
    copiedBlockId.value = record.blockId
    if (copiedTimer !== null) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedTimer = null
      copiedBlockId.value = null
    }, 1500)
  } catch {
    // Ignore clipboard rejection in restricted test environments.
  }
}

function measureVisibleBlocks (): void {
  const wrapper = props.wrapperEl
  const scrollEl = props.scrollContainerEl
  if (!wrapper || !scrollEl || props.blocks.length === 0) {
    visibleBlocks.value = []
    return
  }

  const blocksRoot = resolveEditorBlocksRoot(scrollEl)
  if (!blocksRoot) {
    visibleBlocks.value = []
    return
  }

  const wrapperRect = wrapper.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  const blockElements = collectMountedBlockElements(blocksRoot, props.blocks)
  const visibleTop = scrollRect.top - 48
  const visibleBottom = scrollRect.bottom + 48

  const next: VisibleExecutableBlock[] = []
  for (const block of props.blocks) {
    const el = blockElements.get(block.blockIndex)
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (rect.bottom < visibleTop || rect.top > visibleBottom) continue

    const record = props.getRecord(block.blockId)
    const triggerTopPx = Math.max(4, Math.round(rect.top - wrapperRect.top + 5))
    const triggerRightPx = Math.max(72, Math.round(wrapperRect.right - rect.right + 68))
    const panelLeftPx = Math.max(12, Math.round(rect.left - wrapperRect.left))
    const panelTopPx = Math.max(8, Math.round(rect.bottom - wrapperRect.top + 4))
    const panelWidthPx = Math.max(
      240,
      Math.min(Math.round(rect.width), Math.round(wrapperRect.width - 24))
    )

    next.push({
      block,
      record,
      triggerTopPx,
      triggerRightPx,
      panelLeftPx,
      panelTopPx,
      panelWidthPx
    })
  }
  visibleBlocks.value = next
}

function scheduleMeasure (): void {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(() => {
    rafId = null
    measureVisibleBlocks()
  })
}

function bindObservers (): void {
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
  () => [props.blocks, props.recordsRevision, props.isReadOnly],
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
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
    copiedTimer = null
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
.code-run-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: var(--z-chrome);
  overflow: hidden;
}

.code-run-trigger-anchor {
  position: absolute;
  pointer-events: auto;
}

.code-run-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--motion-fast), color var(--motion-fast);
}

.code-run-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--color-accent-text);
}

.code-run-btn.is-running {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  border-color: transparent;
}

.code-run-btn.is-disabled,
.code-run-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.code-run-glyph {
  font-size: 9px;
  line-height: 1;
}

.code-run-pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--color-danger-text);
  animation: code-run-pulse 1.2s ease-in-out infinite;
}

@keyframes code-run-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

.code-run-output-panel {
  position: absolute;
  pointer-events: auto;
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--markdown-accent-muted);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
}

.code-run-output-panel.is-error {
  border-left-color: var(--color-danger);
}

.code-run-output-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 26px;
  padding: 0 8px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.code-run-output-status-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.code-run-status-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.code-run-status-pill.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.code-run-status-pill.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.code-run-status-pill.is-running {
  background: var(--color-info-soft);
  color: var(--color-info-text);
}

.code-run-duration {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
  white-space: nowrap;
}

.code-run-truncated-pill {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  white-space: nowrap;
}

.code-run-output-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.code-run-ghost-btn {
  height: 20px;
  padding: 0 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.code-run-ghost-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.code-run-ghost-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.code-run-output-body {
  max-height: 220px;
  overflow-y: auto;
  padding: 8px 12px;
  background: var(--surface-editor);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  user-select: text;
}

.code-run-stdout,
.code-run-stderr {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}

.code-run-stdout {
  color: var(--text-primary);
}

.code-run-stderr {
  color: var(--color-danger-text);
  margin-top: 4px;
}

.code-run-empty {
  margin: 0;
  color: var(--text-tertiary);
  font-style: italic;
}

@media (prefers-reduced-motion: reduce) {
  .code-run-pulse-dot {
    animation: none;
  }
  .code-run-btn {
    transition: none;
  }
}
</style>
