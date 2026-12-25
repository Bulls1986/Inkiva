<template>
  <section
    class="word-goal-popover"
    data-testid="word-goal-popover"
    role="dialog"
    :aria-label="t('wordGoal.title')"
    @keydown.esc.stop="($event) => { if (!$event.isComposing && $event.keyCode !== 229) emit('close') }"
  >
    <header class="wg-head">
      <strong class="wg-title">{{ t('wordGoal.title') }}</strong>
      <button
        type="button"
        class="wg-close"
        :aria-label="t('common.close')"
        @click="emit('close')"
      >
        ×
      </button>
    </header>

    <div class="wg-body">
      <div
        v-if="wordCount || tokenLabel || lineEnding"
        class="wg-stats-card"
        data-testid="word-goal-stats-details"
      >
        <div
          v-if="wordCount"
          class="wg-stats-grid tabular-nums"
        >
          <div class="wg-stat-item">
            <span class="wg-stat-label">{{ t('menu.counter.words') }}</span>
            <strong class="wg-stat-value">{{ wordCount.word.toLocaleString() }}</strong>
          </div>
          <div class="wg-stat-item">
            <span class="wg-stat-label">{{ t('menu.counter.characters') }}</span>
            <strong class="wg-stat-value">{{ wordCount.character.toLocaleString() }}</strong>
          </div>
          <div class="wg-stat-item">
            <span class="wg-stat-label">{{ t('menu.counter.paragraphs') }}</span>
            <strong class="wg-stat-value">{{ wordCount.paragraph.toLocaleString() }}</strong>
          </div>
        </div>
        <div class="wg-meta-row">
          <button
            v-if="tokenLabel"
            type="button"
            class="wg-meta-chip tabular-nums"
            data-testid="word-goal-token-copy"
            :title="t('statusBar.tokenTooltip')"
            @click="emit('copyTokenRef')"
          >
            {{ copiedPathRef ? t('statusBar.tokenCopied') : tokenLabel }}
          </button>
          <button
            v-if="lineEnding"
            type="button"
            class="wg-meta-chip tabular-nums"
            data-testid="word-goal-eol-toggle"
            :title="t('statusBar.lineEndingLabel', { eol: lineEnding })"
            @click="emit('toggleEol')"
          >
            {{ lineEnding }}
          </button>
        </div>
      </div>

      <div class="wg-input-row">
        <input
          ref="inputRef"
          v-model="targetInput"
          type="number"
          min="1"
          step="100"
          class="wg-number-input tabular-nums"
          :placeholder="t('wordGoal.placeholder')"
          :aria-label="t('wordGoal.title')"
          data-testid="word-goal-target-input"
          @keydown.enter="($event) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); handleSave() } }"
        >
      </div>

      <div
        class="wg-unit-switch"
        role="radiogroup"
        :aria-label="t('wordGoal.unitLabel')"
      >
        <button
          type="button"
          class="wg-unit-btn"
          :class="{ 'is-active': selectedUnit === 'words' }"
          :aria-pressed="selectedUnit === 'words'"
          data-testid="word-goal-unit-words"
          @click="selectedUnit = 'words'"
        >
          {{ t('wordGoal.unitWords') }}
        </button>
        <button
          type="button"
          class="wg-unit-btn"
          :class="{ 'is-active': selectedUnit === 'chars' }"
          :aria-pressed="selectedUnit === 'chars'"
          data-testid="word-goal-unit-chars"
          @click="selectedUnit = 'chars'"
        >
          {{ t('wordGoal.unitChars') }}
        </button>
      </div>

      <div class="wg-presets">
        <button
          v-for="preset in presets"
          :key="preset"
          type="button"
          class="wg-preset-chip tabular-nums"
          :class="{ 'is-active': Number(targetInput) === preset }"
          :data-testid="`word-goal-preset-${preset}`"
          @click="applyPreset(preset)"
        >
          {{ preset.toLocaleString() }}
        </button>
      </div>
    </div>

    <footer class="wg-footer">
      <button
        type="button"
        class="wg-clear-btn"
        :disabled="!hasExistingGoal"
        data-testid="word-goal-clear-btn"
        @click="handleClear"
      >
        {{ t('wordGoal.clear') }}
      </button>
      <button
        type="button"
        class="wg-save-btn"
        :disabled="!isValidTarget"
        data-testid="word-goal-save-btn"
        @click="handleSave"
      >
        {{ t('wordGoal.save') }}
      </button>
    </footer>

    <p class="wg-sidecar-note">
      {{ t('wordGoal.sidecarNote') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { WORD_GOAL_PRESETS, normalizeWordGoalTarget } from '@shared/wordGoal/wordGoalEngine'
import type { WordGoalRecord, WordGoalSaveInput, WordGoalUnit } from '@shared/types/wordGoal'

const props = withDefaults(
  defineProps<{
    currentGoal: WordGoalRecord | null
    wordCount?: { word: number; character: number; paragraph: number } | null
    tokenLabel?: string
    lineEnding?: string
    copiedPathRef?: boolean
  }>(),
  {
    wordCount: null,
    tokenLabel: '',
    lineEnding: '',
    copiedPathRef: false
  }
)

const emit = defineEmits<{
  (e: 'save', payload: WordGoalSaveInput): void
  (e: 'clear'): void
  (e: 'close'): void
  (e: 'copyTokenRef'): void
  (e: 'toggleEol'): void
}>()

const { t } = useI18n()
const presets = WORD_GOAL_PRESETS

const inputRef = ref<HTMLInputElement | null>(null)
const targetInput = ref<string>(props.currentGoal ? String(props.currentGoal.target) : '')
const selectedUnit = ref<WordGoalUnit>(props.currentGoal?.unit ?? 'words')

const hasExistingGoal = computed(() => Boolean(props.currentGoal))
const isValidTarget = computed(() => normalizeWordGoalTarget(targetInput.value) !== null)

watch(
  () => props.currentGoal,
  (nextGoal) => {
    targetInput.value = nextGoal ? String(nextGoal.target) : ''
    selectedUnit.value = nextGoal?.unit ?? 'words'
  }
)

onMounted(async () => {
  await nextTick()
  inputRef.value?.focus()
})

const applyPreset = (value: number): void => {
  targetInput.value = String(value)
}

const handleSave = (): void => {
  const normalized = normalizeWordGoalTarget(targetInput.value)
  if (normalized === null) return
  emit('save', {
    target: normalized,
    unit: selectedUnit.value
  })
}

const handleClear = (): void => {
  emit('clear')
}
</script>

<style scoped>
.word-goal-popover {
  position: absolute;
  right: 12px;
  bottom: calc(100% + 8px);
  width: 240px;
  z-index: var(--z-floating);
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wg-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.wg-close {
  border: 0;
  background: transparent;
  color: var(--text-tertiary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  padding: 2px;
}

.wg-close:hover {
  color: var(--text-primary);
}

.wg-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wg-stats-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
}

.wg-stats-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.wg-stat-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.wg-stat-label {
  font-size: 10.5px;
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wg-stat-value {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.wg-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}

.wg-meta-chip {
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.wg-meta-chip:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.wg-meta-chip:focus-visible,
.wg-close:focus-visible,
.wg-unit-btn:focus-visible,
.wg-preset-chip:focus-visible,
.wg-clear-btn:focus-visible,
.wg-save-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.wg-number-input {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  box-sizing: border-box;
  outline: none;
}

.wg-number-input:focus-visible {
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}

.wg-unit-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 2px;
  background: var(--surface-chrome);
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
}

.wg-unit-btn {
  height: 22px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.wg-unit-btn.is-active {
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-none);
}

.wg-presets {
  display: flex;
  gap: 6px;
}

.wg-preset-chip {
  flex: 1;
  height: 22px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.wg-preset-chip:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.wg-preset-chip.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.wg-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
}

.wg-clear-btn,
.wg-save-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.wg-clear-btn {
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-danger-text);
}

.wg-clear-btn:hover:not(:disabled) {
  background: var(--color-danger-soft);
}

.wg-clear-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.wg-save-btn {
  border: 0;
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.wg-save-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.wg-save-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.wg-sidecar-note {
  margin: 0;
  font-size: 10.5px;
  color: var(--text-tertiary);
}
</style>
