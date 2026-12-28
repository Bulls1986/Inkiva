<template>
  <InkModal
    :open="open"
    :size="isBatch ? 'md' : 'sm'"
    :close-aria-label="t('dialog.close')"
    data-testid="unsaved-close-modal"
    @close="emit('cancel')"
  >
    <template #header="{ titleId }">
      <div class="uc-header">
        <span
          class="uc-ico"
          :class="{ 'is-danger': hasSaveFailed }"
          aria-hidden="true"
        >
          !
        </span>
        <div class="uc-header-copy">
          <h2
            :id="titleId"
            class="uc-title"
          >
            {{ modalTitle }}
          </h2>
          <p
            v-if="singleFile"
            class="uc-desc"
          >
            {{
              singleFile.pathname
                ? t('closeUnsaved.boundSubtitle', { path: singleFile.pathname })
                : t('closeUnsaved.untitledSubtitle')
            }}
          </p>
        </div>
      </div>
    </template>

    <div class="uc-body">
      <div
        v-if="failedWarningText"
        class="uc-alert"
        role="alert"
        data-testid="unsaved-close-failed-alert"
      >
        {{ failedWarningText }}
      </div>

      <ul
        v-if="isBatch"
        class="uc-list"
        data-testid="unsaved-close-list"
      >
        <li
          v-for="item in files"
          :key="item.id"
          class="uc-list-item"
        >
          <label class="uc-item-label">
            <input
              v-model="selectedIds"
              type="checkbox"
              :value="item.id"
            >
            <span class="uc-item-name">{{ item.filename }}</span>
          </label>
          <span
            class="uc-badge"
            :class="item.saveFailed ? 'is-error' : item.isUntitled ? 'is-untitled' : 'is-dirty'"
          >
            {{
              item.saveFailed
                ? t('closeUnsaved.badgeError')
                : item.isUntitled
                  ? t('closeUnsaved.badgeUntitled')
                  : t('closeUnsaved.badgeDirty')
            }}
          </span>
        </li>
      </ul>
    </div>

    <template #footer>
      <div class="uc-footer">
        <button
          type="button"
          class="uc-btn is-danger"
          data-testid="unsaved-close-discard-btn"
          @click="emit('discard', isBatch ? selectedIds : undefined)"
        >
          {{ isBatch ? t('closeUnsaved.discardAll') : t('closeUnsaved.discard') }}
        </button>
        <div class="uc-footer-actions">
          <button
            type="button"
            class="uc-btn is-ghost"
            data-testid="unsaved-close-cancel-btn"
            @click="emit('cancel')"
          >
            {{ t('closeUnsaved.cancel') }}
          </button>
          <button
            type="button"
            class="uc-btn"
            data-testid="unsaved-close-retain-btn"
            :title="t('closeUnsaved.keepDraftTooltip')"
            @click="emit('retain', isBatch ? selectedIds : undefined)"
          >
            {{ isBatch ? t('closeUnsaved.keepDraftAll') : t('closeUnsaved.keepDraft') }}
          </button>
          <button
            ref="primaryBtnRef"
            type="button"
            class="uc-btn is-primary"
            autofocus
            data-testid="unsaved-close-save-btn"
            @click="emit('save', isBatch ? selectedIds : undefined)"
          >
            {{ primaryActionLabel }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import type { UnsavedCloseFileItem } from '@/store/saveStatus'

const props = defineProps<{
  open: boolean
  files: UnsavedCloseFileItem[]
}>()

const emit = defineEmits<{
  cancel: []
  save: [selectedIds?: string[]]
  retain: [selectedIds?: string[]]
  discard: [selectedIds?: string[]]
}>()

const { t } = useI18n()
const primaryBtnRef = ref<HTMLButtonElement | null>(null)
const selectedIds = ref<string[]>([])

const isBatch = computed(() => props.files.length > 1)
const singleFile = computed(() => (props.files.length === 1 ? props.files[0] : null))
const firstFailed = computed(() => props.files.find((item) => item.saveFailed) ?? null)
const hasSaveFailed = computed(() => Boolean(firstFailed.value))

const modalTitle = computed(() => {
  if (isBatch.value) {
    return t('closeUnsaved.batchTitle', { count: props.files.length })
  }
  return t('closeUnsaved.singleTitle', { name: singleFile.value?.filename ?? '' })
})

const failedWarningText = computed(() => {
  if (!firstFailed.value) return ''
  return t('closeUnsaved.failedWarning', {
    reason: firstFailed.value.failureSummary || t('closeUnsaved.badgeError')
  })
})

const primaryActionLabel = computed(() => {
  if (isBatch.value) return t('closeUnsaved.saveAll')
  if (singleFile.value?.saveFailed) return t('closeUnsaved.saveAsEllipsis')
  if (singleFile.value?.isUntitled) return t('closeUnsaved.saveEllipsis')
  return t('closeUnsaved.save')
})

watch(
  () => [props.open, props.files] as const,
  async ([isOpen, nextFiles]) => {
    if (!isOpen) return
    selectedIds.value = nextFiles.map((f) => f.id)
    await nextTick()
    primaryBtnRef.value?.focus()
  },
  { immediate: true }
)
</script>

<style scoped>
.uc-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.uc-header-copy {
  min-width: 0;
}

.uc-ico {
  width: 34px;
  height: 34px;
  border-radius: var(--radius-lg);
  flex-shrink: 0;
  font: 700 16px/1 var(--font-ui);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.uc-ico.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.uc-title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-emphasis, 600);
  color: var(--text-primary);
}

.uc-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.uc-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.uc-alert {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  border: 1px solid var(--color-danger);
  font-size: 12px;
  line-height: 1.45;
}

.uc-list {
  list-style: none;
  margin: 0;
  padding: 4px;
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
}

.uc-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
}

.uc-item-label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  cursor: pointer;
}

.uc-item-name {
  font-size: 12.5px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.uc-badge {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  white-space: nowrap;
  flex-shrink: 0;
}

.uc-badge.is-error {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.uc-badge.is-untitled {
  background: var(--surface-elevated);
  border: 1px dashed var(--border-default);
  color: var(--text-secondary);
}

.uc-badge.is-dirty {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.uc-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.uc-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.uc-btn {
  height: var(--control-height-sm, 30px);
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
}

.uc-btn:hover {
  background: var(--surface-hover);
}

.uc-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.uc-btn.is-primary:hover {
  background: var(--color-accent-solid-hover);
}

.uc-btn.is-danger {
  background: transparent;
  border-color: var(--color-danger);
  color: var(--color-danger-text);
}

.uc-btn.is-danger:hover {
  background: var(--color-danger-soft);
}

.uc-btn.is-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--text-secondary);
}

.uc-btn.is-ghost:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.uc-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
