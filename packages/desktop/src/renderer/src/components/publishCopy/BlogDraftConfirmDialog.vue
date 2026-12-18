<template>
  <el-dialog
    :model-value="true"
    width="min(420px, calc(100vw - 24px))"
    :close-on-click-modal="!pushingDraft"
    :close-on-press-escape="!pushingDraft"
    :show-close="!pushingDraft"
    class="blog-draft-confirm-dialog"
    data-testid="blog-draft-confirm-dialog"
    @close="publishCopyStore.closeDraftConfirmDialog()"
  >
    <template #header>
      <div class="bdcd-header">
        <span class="bdcd-title">{{ t('publishCopy.draftConfirmTitle') }}</span>
        <span
          class="bdcd-draft-only-badge"
          data-testid="blog-draft-only-badge"
        >
          {{ t('publishCopy.draftOnlyBadge') }}
        </span>
      </div>
    </template>

    <div class="bdcd-body">
      <div
        v-if="isOfflineMode"
        class="bdcd-alert is-warning"
        role="alert"
        data-testid="blog-draft-offline-banner"
      >
        {{ t('publishCopy.offlineModeBlocked') }}
      </div>

      <div class="bdcd-summary-card">
        <div class="bdcd-row">
          <span class="bdcd-label">{{ t('publishCopy.targetEndpointLabel') }}</span>
          <span
            class="bdcd-value is-mono"
            data-testid="blog-draft-target-url"
          >{{ blogEndpoint }}</span>
        </div>
        <div class="bdcd-row">
          <span class="bdcd-label">{{ t('publishCopy.documentTitleLabel') }}</span>
          <span
            class="bdcd-value"
            data-testid="blog-draft-doc-title"
          >{{ activeDocumentMeta.title }}</span>
        </div>
        <div class="bdcd-row">
          <span class="bdcd-label">{{ t('publishCopy.tagsSummaryLabel') }}</span>
          <span
            class="bdcd-value"
            data-testid="blog-draft-tags"
          >
            {{
              activeDocumentMeta.tags.length > 0
                ? activeDocumentMeta.tags.join(', ')
                : t('publishCopy.noTags')
            }}
          </span>
        </div>
      </div>

      <div
        v-if="lastDraftResult?.ok"
        class="bdcd-alert is-success"
        role="status"
        data-testid="blog-draft-success-banner"
      >
        <span>{{ t('publishCopy.draftPushSuccess') }}</span>
        <button
          v-if="isSafeExternalUrl(lastDraftResult.draftUrl)"
          type="button"
          class="bdcd-link-btn"
          data-testid="blog-draft-open-url-btn"
          @click="openDraftUrl(lastDraftResult.draftUrl!)"
        >
          {{ t('publishCopy.openDraftLink') }} ↗
        </button>
      </div>

      <div
        v-else-if="lastDraftResult && !lastDraftResult.ok"
        class="bdcd-alert is-danger"
        role="alert"
        data-testid="blog-draft-error-banner"
      >
        {{ lastDraftResult.error }}
      </div>
    </div>

    <template #footer>
      <div class="bdcd-footer">
        <button
          type="button"
          class="bdcd-btn is-ghost"
          :disabled="pushingDraft"
          data-testid="blog-draft-cancel-btn"
          @click="publishCopyStore.closeDraftConfirmDialog()"
        >
          {{ t('publishCopy.cancel') }}
        </button>
        <button
          type="button"
          class="bdcd-btn is-primary"
          :disabled="pushingDraft || isOfflineMode || !blogPluginEnabled || docBlocked"
          data-testid="blog-draft-confirm-btn"
          @click="handleConfirmPush"
        >
          {{ pushingDraft ? t('publishCopy.pushingDraft') : t('publishCopy.confirmDraft') }}
        </button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePublishCopyStore } from '@/store/publishCopy'

const { t } = useI18n()
const publishCopyStore = usePublishCopyStore()
const {
  pushingDraft,
  lastDraftResult,
  blogPluginEnabled,
  blogEndpoint,
  isOfflineMode,
  activeDocumentMeta
} = storeToRefs(publishCopyStore)

const docBlocked = computed(
  () =>
    !activeDocumentMeta.value.hasDocument ||
    activeDocumentMeta.value.isLockedEncrypted ||
    activeDocumentMeta.value.isEmpty
)

function isSafeExternalUrl (raw?: string): boolean {
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function openDraftUrl (url: string): void {
  if (!isSafeExternalUrl(url)) return
  window.electron?.shell?.openExternal?.(url)
}

async function handleConfirmPush (): Promise<void> {
  await publishCopyStore.confirmAndPushDraft()
}
</script>

<style scoped>
.bdcd-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bdcd-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.bdcd-draft-only-badge {
  align-self: flex-start;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11px;
  font-weight: 600;
}

.bdcd-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bdcd-summary-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
}

.bdcd-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bdcd-label {
  font-size: 11px;
  color: var(--text-tertiary);
}

.bdcd-value {
  font-size: 12px;
  color: var(--text-primary);
  word-break: break-all;
}

.bdcd-value.is-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.bdcd-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  line-height: 1.5;
}

.bdcd-alert.is-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.bdcd-alert.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.bdcd-alert.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.bdcd-link-btn {
  border: none;
  background: transparent;
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
  flex-shrink: 0;
}

.bdcd-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.bdcd-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.bdcd-btn.is-ghost {
  background: transparent;
  color: var(--text-secondary);
}

.bdcd-btn.is-primary {
  border-color: var(--color-accent-solid);
  background: var(--color-accent-solid);
  color: var(--capsule-text, #ffffff);
}

.bdcd-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
