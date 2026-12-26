<template>
  <InkModal
    :open="state.visible"
    size="sm"
    :close-aria-label="t('dialog.close')"
    data-testid="assets-rename-recovery-modal"
    @close="onClose"
  >
    <template #header="{ titleId }">
      <div class="rec-header">
        <span
          class="rec-ico"
          aria-hidden="true"
        >
          !
        </span>
        <div class="rec-header-copy">
          <h2
            :id="titleId"
            class="rec-title"
          >
            {{ t('editor.assetsRename.recoveryTitle') }}
          </h2>
          <p
            class="rec-desc"
            data-testid="assets-rename-recovery-body"
          >
            {{
              state.isVerifiedPreserved
                ? t('editor.assetsRename.recoveryBodyVerified')
                : t('editor.assetsRename.recoveryBodyUnverified')
            }}
          </p>
        </div>
      </div>
    </template>

    <div class="loc-cards">
      <div
        class="loc-row"
        data-testid="loc-row-doc"
      >
        <div class="loc-row__top">
          <span class="loc-row__label">{{ t('editor.assetsRename.recoveryDocLabel') }}</span>
          <div class="loc-row__right">
            <span
              class="loc-badge"
              :class="`is-${state.docStatus}`"
              data-testid="rec-doc-badge"
            >
              {{ statusLabel(state.docStatus) }}
            </span>
            <button
              v-if="state.actualDocPath"
              type="button"
              class="loc-reveal-mini"
              data-testid="rec-reveal-doc"
              :title="t('editor.assetsRename.recoveryRevealDoc')"
              :aria-label="t('editor.assetsRename.recoveryRevealDoc')"
              @click="revealPath(state.actualDocPath)"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"
                  stroke="currentColor"
                  stroke-width="1.3"
                />
              </svg>
            </button>
          </div>
        </div>
        <div
          class="loc-path"
          data-testid="rec-doc-path"
          :title="state.actualDocPath || t('editor.assetsRename.recoveryUnknownPath')"
        >
          {{ state.actualDocPath || t('editor.assetsRename.recoveryUnknownPath') }}
        </div>
      </div>

      <div
        v-if="state.assetsStatus !== 'none'"
        class="loc-row"
        data-testid="loc-row-assets"
      >
        <div class="loc-row__top">
          <span class="loc-row__label">{{ t('editor.assetsRename.recoveryAssetsLabel') }}</span>
          <div class="loc-row__right">
            <span
              class="loc-badge"
              :class="`is-${state.assetsStatus}`"
              data-testid="rec-assets-badge"
            >
              {{ statusLabel(state.assetsStatus) }}
            </span>
            <button
              v-if="state.actualAssetsDir"
              type="button"
              class="loc-reveal-mini"
              data-testid="rec-reveal-assets"
              :title="t('editor.assetsRename.recoveryRevealAssets')"
              :aria-label="t('editor.assetsRename.recoveryRevealAssets')"
              @click="revealPath(state.actualAssetsDir)"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"
                  stroke="currentColor"
                  stroke-width="1.3"
                />
              </svg>
            </button>
          </div>
        </div>
        <div
          class="loc-path"
          data-testid="rec-assets-path"
          :title="state.actualAssetsDir || t('editor.assetsRename.recoveryUnknownPath')"
        >
          {{ state.actualAssetsDir || t('editor.assetsRename.recoveryUnknownPath') }}
        </div>
      </div>
    </div>

    <div
      v-if="copiedText"
      class="copy-preview"
      data-testid="rec-copy-preview"
    >
      {{ copiedText }}
    </div>

    <template #footer>
      <div class="rec-footer">
        <button
          type="button"
          class="rec-btn is-g"
          data-testid="rec-got-it-btn"
          @click="onClose"
        >
          {{ t('editor.assetsRename.recoveryGotIt') }}
        </button>
        <div class="rec-footer-actions">
          <button
            type="button"
            class="rec-btn"
            :autofocus="!state.primaryRevealPath ? true : undefined"
            data-testid="rec-copy-btn"
            @click="onCopyLocations"
          >
            {{ copied ? t('editor.assetsRename.recoveryCopied') : t('editor.assetsRename.recoveryCopyLocations') }}
          </button>
          <button
            type="button"
            class="rec-btn is-p"
            :disabled="!state.primaryRevealPath"
            :autofocus="state.primaryRevealPath ? true : undefined"
            data-testid="rec-show-folder-btn"
            @click="revealPath(state.primaryRevealPath)"
          >
            {{ t('editor.assetsRename.recoveryShowInFolder') }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import {
  assetsRenameRecoveryState as state,
  closeAssetsRenameRecoveryModal,
  type AssetsRenamePathStatus
} from '@/services/assetsRenameRecovery'

const { t } = useI18n()
const copied = ref(false)
const copiedText = ref('')

watch(
  () => state.value.visible,
  (visible) => {
    if (!visible) {
      copied.value = false
      copiedText.value = ''
    }
  }
)

const statusLabel = (status: AssetsRenamePathStatus): string => {
  if (status === 'original') return t('editor.assetsRename.recoveryStatusOriginal')
  if (status === 'moved') return t('editor.assetsRename.recoveryStatusMoved')
  return t('editor.assetsRename.recoveryStatusUnknown')
}

const formatLocations = (): string => {
  const unknown = t('editor.assetsRename.recoveryUnknownPath')
  const lines = [
    `${t('editor.assetsRename.recoveryDocLabel')} (${statusLabel(state.value.docStatus)}): ${state.value.actualDocPath || unknown}`
  ]
  if (state.value.assetsStatus !== 'none') {
    lines.push(
      `${t('editor.assetsRename.recoveryAssetsLabel')} (${statusLabel(state.value.assetsStatus)}): ${state.value.actualAssetsDir || unknown}`
    )
  }
  return lines.join('\n')
}

const revealPath = (targetPath: string | null): void => {
  if (!targetPath) return
  window.electron?.shell?.showItemInFolder?.(targetPath)
}

const onCopyLocations = async (): Promise<void> => {
  const text = formatLocations()
  try {
    if (window.electron?.clipboard?.writeText) {
      await window.electron.clipboard.writeText(text)
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    }
  } catch {
    // Keep preview visible even if clipboard access is restricted.
  }
  copied.value = true
  copiedText.value = text
}

const onClose = (): void => {
  closeAssetsRenameRecoveryModal()
}
</script>

<style scoped>
.rec-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.rec-header-copy {
  min-width: 0;
}

.rec-ico {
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

.rec-title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.rec-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.loc-cards {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.loc-row {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.loc-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.loc-row__label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.loc-row__right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.loc-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  white-space: nowrap;
}

.loc-badge.is-original {
  background: var(--color-info-soft, var(--surface-hover));
  color: var(--color-info-text, var(--text-secondary));
}

.loc-badge.is-moved {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.loc-badge.is-unknown {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.loc-reveal-mini {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  color: var(--icon-secondary);
  cursor: pointer;
}

.loc-reveal-mini:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.loc-reveal-mini:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.loc-path {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  word-break: break-word;
}

.copy-preview {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.rec-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.rec-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rec-btn {
  height: var(--control-height-sm);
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

.rec-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.rec-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.rec-btn.is-p {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
}

.rec-btn.is-p:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.rec-btn.is-g {
  background: transparent;
  border-color: transparent;
  color: var(--text-secondary);
}

.rec-btn.is-g:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.rec-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

@media (max-width: 600px) {
  .rec-footer {
    flex-direction: column-reverse;
    align-items: stretch;
  }

  .rec-footer-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
