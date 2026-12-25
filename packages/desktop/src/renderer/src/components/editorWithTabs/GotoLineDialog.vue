<template>
  <div
    v-if="visible"
    class="goto-line-dialog"
    data-testid="goto-line-dialog"
    role="dialog"
    aria-modal="true"
    :aria-label="t('gotoLine.title')"
    @keydown.esc.stop="($event: KeyboardEvent) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); handleClose() } }"
  >
    <div class="goto-line-dialog__row">
      <input
        ref="inputRef"
        v-model="rawInput"
        type="text"
        class="goto-line-dialog__input"
        data-testid="goto-line-input"
        :placeholder="t('gotoLine.placeholder', { maxLine })"
        :aria-label="t('gotoLine.title')"
        autocomplete="off"
        @keydown.enter="($event: KeyboardEvent) => { if (!$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); handleSubmit() } }"
      >
      <button
        type="button"
        class="goto-line-dialog__btn"
        data-testid="goto-line-submit"
        @click="handleSubmit"
      >
        {{ t('gotoLine.go') }}
      </button>
    </div>
    <p
      v-if="errorMessage"
      class="goto-line-dialog__error"
      data-testid="goto-line-error"
      role="alert"
    >
      {{ errorMessage }}
    </p>
  </div>
</template>

<script lang="ts">
export interface ParsedLineColumn {
  line: number
  column: number
}

export function parseLineColumnInput (
  raw: string,
  maxLine: number
): { ok: true; value: ParsedLineColumn } | { ok: false; reason: 'empty' | 'format' | 'range' } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, reason: 'empty' }
  }
  const match = /^(\d+)(?::(\d+))?$/.exec(trimmed)
  if (!match) {
    return { ok: false, reason: 'format' }
  }
  const line = Number.parseInt(match[1], 10)
  const column = match[2] ? Number.parseInt(match[2], 10) : 1
  if (!Number.isFinite(line) || line < 1 || line > Math.max(1, maxLine) || column < 1) {
    return { ok: false, reason: 'range' }
  }
  return { ok: true, value: { line, column } }
}
</script>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  visible: boolean
  maxLine: number
}>()

const emit = defineEmits<{
  (e: 'jump', payload: ParsedLineColumn): void
  (e: 'close'): void
}>()

const { t } = useI18n()
const inputRef = ref<HTMLInputElement | null>(null)
const rawInput = ref('')
const errorMessage = ref<string | null>(null)

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      rawInput.value = ''
      errorMessage.value = null
      nextTick(() => {
        inputRef.value?.focus()
        inputRef.value?.select()
      }).catch(() => undefined)
    }
  },
  { immediate: true }
)

watch(rawInput, () => {
  errorMessage.value = null
})

function handleSubmit (): void {
  const parsed = parseLineColumnInput(rawInput.value, props.maxLine)
  if (!parsed.ok) {
    errorMessage.value =
      parsed.reason === 'range'
        ? t('gotoLine.outOfRange', { maxLine: Math.max(1, props.maxLine) })
        : t('gotoLine.invalidFormat')
    return
  }
  emit('jump', parsed.value)
  emit('close')
}

function handleClose (): void {
  emit('close')
}
</script>

<style scoped>
.goto-line-dialog {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: 280px;
  max-width: calc(100vw - 24px);
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--surface-elevated, var(--editorBgColor, #ffffff));
  color: var(--text-primary, #1f2937);
  border: 1px solid var(--border-default, rgba(128, 128, 128, 0.25));
  box-shadow: var(--elevation-floating, 0 8px 24px rgba(0, 0, 0, 0.16));
  z-index: var(--z-floating, 100);
}

.goto-line-dialog__row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.goto-line-dialog__input {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  border-radius: 5px;
  border: 1px solid var(--border-default, rgba(128, 128, 128, 0.3));
  background: transparent;
  color: inherit;
  outline: none;
}

.goto-line-dialog__input:focus-visible {
  border-color: var(--border-focus, var(--color-accent, #2563eb));
  box-shadow: var(--focus-ring, 0 0 0 2px rgba(37, 99, 235, 0.25));
}

.goto-line-dialog__btn {
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 5px;
  border: none;
  background: var(--color-accent-solid, #2563eb);
  color: var(--text-on-accent, #ffffff);
  cursor: pointer;
}

.goto-line-dialog__btn:hover {
  background: var(--color-accent-solid-hover, #1d4ed8);
}

.goto-line-dialog__btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px rgba(37, 99, 235, 0.25));
}

.goto-line-dialog__error {
  margin: 5px 0 0;
  font-size: 11px;
  color: var(--color-danger-text, #dc2626);
}
</style>
