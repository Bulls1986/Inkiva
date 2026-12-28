<template>
  <div
    v-if="open"
    ref="popoverRef"
    class="ss-popover"
    role="dialog"
    aria-modal="false"
    :aria-label="statusTitle"
    data-testid="save-status-popover"
    tabindex="-1"
    @keydown.esc.stop.prevent="emit('close')"
  >
    <div class="ss-header">
      <span
        class="ss-icon"
        :class="`is-${visualTone}`"
        aria-hidden="true"
      >
        <span v-if="status.kind === 'error'">!</span>
        <span v-else-if="status.kind === 'saved'">✓</span>
        <span v-else-if="status.kind === 'saving'">↻</span>
        <span v-else-if="status.kind === 'untitled' || status.recoveredCopy">○</span>
        <span v-else>●</span>
      </span>
      <div class="ss-header-copy">
        <div class="ss-title">{{ statusTitle }}</div>
        <div
          v-if="status.kind === 'error' && status.failureSummary"
          class="ss-error-summary"
        >
          {{ status.failureSummary }}
        </div>
      </div>
      <button
        type="button"
        class="ss-close-btn"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @click="emit('close')"
      >
        ×
      </button>
    </div>

    <div class="ss-section">
      <div class="ss-row">
        <span class="ss-label">{{ t('saveStatus.locationLabel') }}</span>
        <div class="ss-value-row">
          <span
            v-if="pathname"
            class="ss-path"
            :title="pathname"
          >
            {{ truncatedPath }}
          </span>
          <span
            v-else
            class="ss-muted"
          >
            {{ t('saveStatus.locationUntitled') }}
          </span>
          <button
            v-if="pathname"
            type="button"
            class="ss-mini-btn"
            :title="copied ? t('saveStatus.copied') : t('saveStatus.copyPath')"
            :aria-label="copied ? t('saveStatus.copied') : t('saveStatus.copyPath')"
            @click="copyPath"
          >
            {{ copied ? t('saveStatus.copied') : t('saveStatus.copyPath') }}
          </button>
        </div>
      </div>

      <div class="ss-row">
        <span class="ss-label">{{ t('saveStatus.lastSavedLabel') }}</span>
        <span class="ss-value tabular-nums">{{ formattedLastSaved }}</span>
      </div>

      <div class="ss-autosave-note">
        <span>
          {{
            !pathname
              ? t('saveStatus.autoSaveUntitledNote')
              : autoSaveEnabled
                ? t('saveStatus.autoSaveOn')
                : t('saveStatus.autoSaveOff')
          }}
        </span>
        <button
          type="button"
          class="ss-link-btn"
          @click="emit('open-settings')"
        >
          {{ t('saveStatus.openSettings') }}
        </button>
      </div>
    </div>

    <div
      v-if="status.lastExternalReload"
      class="ss-section ss-reload-box"
    >
      <div class="ss-label">{{ t('saveStatus.recentReloadLabel') }}</div>
      <div class="ss-reload-actions">
        <button
          type="button"
          class="ss-link-btn"
          data-testid="save-status-view-reload-diff"
          @click="emit('view-reload-diff')"
        >
          {{ t('saveStatus.viewChanges') }}
        </button>
        <button
          type="button"
          class="ss-link-btn"
          data-testid="save-status-restore-reload"
          @click="emit('restore-reload')"
        >
          {{ t('saveStatus.restorePrevious') }}
        </button>
      </div>
    </div>

    <div class="ss-actions">
      <template v-if="status.kind === 'error'">
        <button
          type="button"
          class="ss-btn is-primary"
          data-testid="save-status-recover-btn"
          @click="emit('recover')"
        >
          {{ t('saveStatus.viewReasonAndRecover') }}
        </button>
        <button
          type="button"
          class="ss-btn"
          @click="emit('save-as')"
        >
          {{ t('saveStatus.saveAs') }}
        </button>
      </template>

      <template v-else-if="status.unlinked">
        <button
          type="button"
          class="ss-btn is-primary"
          @click="emit('save-now')"
        >
          {{ t('saveStatus.resaveToOriginal') }}
        </button>
        <button
          type="button"
          class="ss-btn"
          @click="emit('save-as')"
        >
          {{ t('saveStatus.saveAsNewFile') }}
        </button>
      </template>

      <template v-else-if="status.kind === 'untitled' || status.recoveredCopy">
        <button
          type="button"
          class="ss-btn is-primary"
          data-testid="save-status-save-disk-btn"
          @click="emit('save-as')"
        >
          {{ t('saveStatus.saveToDisk') }}
        </button>
        <button
          type="button"
          class="ss-btn"
          @click="emit('copy-content')"
        >
          {{ t('saveStatus.copyContent') }}
        </button>
      </template>

      <template v-else>
        <button
          type="button"
          class="ss-btn"
          :class="{ 'is-primary': status.kind === 'dirty' }"
          @click="emit('save-now')"
        >
          {{ t('saveStatus.saveNow') }}
        </button>
        <button
          type="button"
          class="ss-btn"
          @click="emit('reveal')"
        >
          {{ isMac ? t('saveStatus.revealInFinder') : t('saveStatus.revealInExplorer') }}
        </button>
        <button
          type="button"
          class="ss-btn"
          @click="emit('save-as')"
        >
          {{ t('saveStatus.saveAs') }}
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { truncateMiddlePath, type DerivedSaveStatus } from '@/store/saveStatus'

const props = defineProps<{
  open: boolean
  status: DerivedSaveStatus
  pathname: string
  filename: string
  autoSaveEnabled: boolean
  isMac: boolean
}>()

const emit = defineEmits<{
  close: []
  recover: []
  'save-now': []
  'save-as': []
  reveal: []
  'copy-content': []
  'open-settings': []
  'view-reload-diff': []
  'restore-reload': []
}>()

const { t } = useI18n()
const popoverRef = ref<HTMLElement | null>(null)
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const visualTone = computed(() => {
  if (props.status.kind === 'error') return 'danger'
  if (props.status.unlinked || props.status.kind === 'dirty') return 'warning'
  if (props.status.kind === 'saved') return 'success'
  return 'neutral'
})

const statusTitle = computed(() => {
  if (props.status.recoveredCopy) return t('saveStatus.popoverTitleRecoveredCopy')
  if (props.status.unlinked) return t('saveStatus.popoverTitleUnlinked')
  switch (props.status.kind) {
    case 'error':
      return t('saveStatus.popoverTitleError')
    case 'saving':
      return t('saveStatus.popoverTitleSaving')
    case 'untitled':
      return t('saveStatus.popoverTitleUntitled')
    case 'dirty':
      return t('saveStatus.popoverTitleDirty')
    default:
      return t('saveStatus.popoverTitleSaved')
  }
})

const truncatedPath = computed(() => truncateMiddlePath(props.pathname, 46))

const formattedLastSaved = computed(() => {
  if (!props.status.lastSavedAt) return t('saveStatus.neverSaved')
  try {
    return new Date(props.status.lastSavedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  } catch {
    return t('saveStatus.neverSaved')
  }
})

const copyPath = async (): Promise<void> => {
  if (!props.pathname) return
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(props.pathname)
    } else if (window.electron?.clipboard?.writeText) {
      window.electron.clipboard.writeText(props.pathname)
    }
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
      copiedTimer = null
    }, 1500)
  } catch {
    // ignore clipboard errors
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return
    await nextTick()
    popoverRef.value?.focus()
  }
)

onBeforeUnmount(() => {
  if (copiedTimer) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
})
</script>

<style scoped>
.ss-popover {
  position: absolute;
  left: 8px;
  bottom: calc(100% + 8px);
  width: min(340px, calc(100vw - 24px));
  padding: 12px;
  border-radius: var(--radius-lg);
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-lg, 0 12px 32px rgba(0, 0, 0, 0.16));
  color: var(--text-primary);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ss-popover:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring), var(--shadow-lg, 0 12px 32px rgba(0, 0, 0, 0.16));
}

.ss-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.ss-icon {
  width: 24px;
  height: 24px;
  border-radius: var(--radius-md);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
  background: var(--surface-chrome);
  color: var(--text-secondary);
}

.ss-icon.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.ss-icon.is-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.ss-icon.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.ss-header-copy {
  flex: 1;
  min-width: 0;
}

.ss-title {
  font-size: 13px;
  font-weight: var(--font-weight-emphasis, 600);
  line-height: 1.35;
}

.ss-error-summary {
  margin-top: 2px;
  font-size: 12px;
  color: var(--color-danger-text);
  overflow-wrap: anywhere;
}

.ss-close-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ss-close-btn:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.ss-close-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ss-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}

.ss-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ss-label {
  font-size: 11px;
  color: var(--text-tertiary, var(--text-secondary));
}

.ss-value-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ss-path {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  min-width: 0;
}

.ss-muted {
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.ss-value {
  font-size: 12px;
  color: var(--text-primary);
}

.ss-autosave-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-secondary);
}

.ss-reload-box {
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 8px;
}

.ss-reload-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ss-mini-btn,
.ss-link-btn {
  border: none;
  background: transparent;
  color: var(--color-accent-text, var(--color-accent));
  font-size: 11.5px;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--radius-sm);
  white-space: nowrap;
  min-height: 24px;
}

.ss-mini-btn:hover,
.ss-link-btn:hover {
  background: var(--surface-hover);
}

.ss-mini-btn:focus-visible,
.ss-link-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ss-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}

.ss-btn {
  height: var(--control-height-sm, 28px);
  padding: 0 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.ss-btn:hover {
  background: var(--surface-hover);
}

.ss-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.ss-btn.is-primary:hover {
  background: var(--color-accent-solid-hover);
}

.ss-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
