<template>
  <footer
    class="editor-statusbar"
    data-testid="editor-statusbar"
    role="contentinfo"
  >
    <div class="statusbar-left">
      <button
        v-if="sourceCode"
        type="button"
        class="statusbar-pill statusbar-source-exit"
        data-testid="statusbar-source-exit"
        :title="t('statusBar.sourceTooltip')"
        @click="exitSourceMode"
      >
        <span
          class="statusbar-source-dot"
          aria-hidden="true"
        />
        <span>{{ t('statusBar.sourceModeExit') }}</span>
      </button>
    </div>

    <div class="statusbar-right">
      <update-status-bar :inline="true" />

      <button
        v-if="wordCount"
        type="button"
        class="statusbar-item statusbar-word-count tabular-nums"
        data-testid="statusbar-word-count"
        :title="wordCountTooltip"
        @click="cycleCounterMode"
      >
        {{ formattedWordCount }}
      </button>

      <button
        v-if="currentFile"
        type="button"
        class="statusbar-item statusbar-eol tabular-nums"
        data-testid="statusbar-eol"
        :title="t('statusBar.lineEndingLabel', { eol: lineEndingLabel })"
        @click="toggleLineEnding"
      >
        {{ lineEndingLabel }}
      </button>

      <div
        class="statusbar-modes"
        role="group"
        :aria-label="t('menu.view.view')"
      >
        <button
          type="button"
          class="statusbar-mode-pill"
          :class="{ 'is-active': sourceCode }"
          data-testid="statusbar-mode-source"
          :aria-pressed="sourceCode"
          :title="t('statusBar.sourceTooltip')"
          @click="toggleViewMode('sourceCode')"
        >
          {{ t('statusBar.sourceLabel') }}
        </button>
        <button
          type="button"
          class="statusbar-mode-pill"
          :class="{ 'is-active': focus }"
          data-testid="statusbar-mode-focus"
          :disabled="sourceCode"
          :aria-pressed="focus"
          :title="t('statusBar.focusTooltip')"
          @click="toggleViewMode('focus')"
        >
          {{ t('statusBar.focusLabel') }}
        </button>
        <button
          type="button"
          class="statusbar-mode-pill"
          :class="{ 'is-active': typewriter }"
          data-testid="statusbar-mode-typewriter"
          :disabled="sourceCode"
          :aria-pressed="typewriter"
          :title="t('statusBar.typewriterTooltip')"
          @click="toggleViewMode('typewriter')"
        >
          {{ t('statusBar.typewriterLabel') }}
        </button>
      </div>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import UpdateStatusBar from '@/components/updater/UpdateStatusBar.vue'

type CounterMode = 'summary' | 'word' | 'character' | 'paragraph'

const { t } = useI18n()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const { currentFile } = storeToRefs(editorStore)
const { sourceCode, focus, typewriter } = storeToRefs(preferencesStore)

const counterMode = ref<CounterMode>('summary')
const COUNTER_MODES: readonly CounterMode[] = ['summary', 'word', 'character', 'paragraph']

const wordCount = computed(() => currentFile.value?.wordCount)

const lineEndingLabel = computed(() =>
  currentFile.value?.lineEnding === 'crlf' ? 'CRLF' : 'LF'
)

const formattedWordCount = computed(() => {
  const counts = wordCount.value
  if (!counts) return ''
  switch (counterMode.value) {
    case 'word':
      return `${counts.word} ${t('menu.counter.words')}`
    case 'character':
      return `${counts.character} ${t('menu.counter.characters')}`
    case 'paragraph':
      return `${counts.paragraph} ${t('menu.counter.paragraphs')}`
    default:
      return t('statusBar.wordCountSummary', {
        words: counts.word,
        chars: counts.character
      })
  }
})

const wordCountTooltip = computed(() => {
  const counts = wordCount.value
  if (!counts) return ''
  return `${t('menu.counter.words')}: ${counts.word} · ${t('menu.counter.characters')}: ${counts.character} · ${t('menu.counter.paragraphs')}: ${counts.paragraph}`
})

const cycleCounterMode = (): void => {
  const nextIndex = (COUNTER_MODES.indexOf(counterMode.value) + 1) % COUNTER_MODES.length
  counterMode.value = COUNTER_MODES[nextIndex] ?? 'summary'
}

const toggleLineEnding = (): void => {
  const nextEnding = currentFile.value?.lineEnding === 'crlf' ? 'lf' : 'crlf'
  bus.emit('mt::set-line-ending', nextEnding)
}

const toggleViewMode = (mode: 'sourceCode' | 'focus' | 'typewriter'): void => {
  if (mode !== 'sourceCode' && sourceCode.value) return
  bus.emit('view:toggle-view-entry', mode)
}

const exitSourceMode = (): void => {
  if (!sourceCode.value) return
  bus.emit('view:toggle-view-entry', 'sourceCode')
}
</script>

<style scoped>
.editor-statusbar {
  height: var(--status-bar-height);
  flex: 0 0 var(--status-bar-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  background: var(--surface-chrome);
  border-top: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-family: var(--font-family-ui);
  font-size: 12px;
  line-height: 1;
  box-sizing: border-box;
  user-select: none;
  z-index: var(--z-chrome);
}

.statusbar-left,
.statusbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.statusbar-right {
  margin-left: auto;
}

.statusbar-modes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.statusbar-item,
.statusbar-mode-pill,
.statusbar-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11.5px;
  font-weight: var(--font-weight-medium);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) ease,
    border-color var(--motion-fast) ease,
    color var(--motion-fast) ease;
}

.statusbar-item:hover:not(:disabled),
.statusbar-mode-pill:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.statusbar-item:focus-visible,
.statusbar-mode-pill:focus-visible,
.statusbar-pill:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.statusbar-mode-pill.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent-focus);
}

.statusbar-mode-pill:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.statusbar-source-exit {
  gap: 6px;
  border-radius: 99px;
  padding: 0 9px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent-focus);
}

.statusbar-source-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--color-accent);
}

.statusbar-source-exit:hover {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: #ffffff;
}

.statusbar-source-exit:hover .statusbar-source-dot {
  background: #ffffff;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}
</style>
