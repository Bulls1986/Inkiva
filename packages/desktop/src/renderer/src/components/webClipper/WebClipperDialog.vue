<template>
  <el-dialog
    v-model="visible"
    width="600px"
    :close-on-click-modal="!fetching"
    :close-on-press-escape="!fetching"
    :show-close="!fetching"
    class="web-clipper-dialog"
    @closed="handleClosed"
  >
    <template #header>
      <div class="web-clipper-header">
        <span class="web-clipper-title">{{ t('webClipper.title') }}</span>
        <span class="web-clipper-badge">ssrfGuard · BL-057</span>
      </div>
    </template>

    <div class="web-clipper-body">
      <div class="web-clipper-field">
        <label class="web-clipper-label" for="web-clipper-url-input">
          {{ t('webClipper.urlLabel') }}
        </label>
        <input
          id="web-clipper-url-input"
          v-model="urlInput"
          type="url"
          class="web-clipper-url-input"
          :disabled="fetching"
          :placeholder="'https://example.com/article'"
          @keydown.enter.prevent="submitClip(false)"
        />
        <p class="web-clipper-hint">{{ t('webClipper.urlHint') }}</p>
      </div>

      <div class="web-clipper-options-card">
        <label class="web-clipper-switch-row">
          <div class="web-clipper-switch-copy">
            <span class="web-clipper-switch-title">{{ t('webClipper.localizeImages') }}</span>
            <span class="web-clipper-switch-sub">{{ t('webClipper.localizeImagesSub') }}</span>
          </div>
          <input
            v-model="localizeImages"
            type="checkbox"
            class="web-clipper-switch-input"
            :disabled="fetching"
          />
        </label>
        <label class="web-clipper-switch-row">
          <div class="web-clipper-switch-copy">
            <span class="web-clipper-switch-title">{{ t('webClipper.includeFrontmatter') }}</span>
            <span class="web-clipper-switch-sub">{{ t('webClipper.includeFrontmatterSub') }}</span>
          </div>
          <input
            v-model="includeFrontmatter"
            type="checkbox"
            class="web-clipper-switch-input"
            :disabled="fetching"
          />
        </label>
      </div>

      <div v-if="fetching" class="web-clipper-alert is-info" role="status">
        <div class="web-clipper-progress-head">
          <strong>{{ t('webClipper.fetchingTitle') }}</strong>
          <span>15s timeout</span>
        </div>
        <div class="web-clipper-progress-track">
          <div class="web-clipper-progress-fill" />
        </div>
      </div>

      <div v-else-if="offlinePromptHost" class="web-clipper-alert is-warning" role="alert">
        <strong>{{ t('webClipper.offlineTitle') }}</strong>
        <p class="web-clipper-alert-copy">
          {{ t('webClipper.offlineGuard', { host: offlinePromptHost }) }}
        </p>
        <div class="web-clipper-alert-actions">
          <button
            type="button"
            class="web-clipper-btn is-primary"
            @click="submitClip(true)"
          >
            {{ t('webClipper.allowOnce') }}
          </button>
          <button
            type="button"
            class="web-clipper-btn"
            @click="offlinePromptHost = null"
          >
            {{ t('webClipper.cancel') }}
          </button>
        </div>
      </div>

      <div v-else-if="errorState" class="web-clipper-alert is-danger" role="alert">
        <strong>{{ t('webClipper.errorTitle', { code: errorState.code }) }}</strong>
        <p class="web-clipper-alert-copy">{{ errorState.message }}</p>
      </div>
    </div>

    <template #footer>
      <div class="web-clipper-footer">
        <span class="web-clipper-footer-note">{{ t('webClipper.footerNote') }}</span>
        <div class="web-clipper-footer-actions">
          <button
            v-if="fetching"
            type="button"
            class="web-clipper-btn"
            @click="cancelClip"
          >
            {{ t('webClipper.cancel') }}
          </button>
          <template v-else>
            <button
              type="button"
              class="web-clipper-btn"
              @click="visible = false"
            >
              {{ t('webClipper.cancel') }}
            </button>
            <button
              type="button"
              class="web-clipper-btn is-primary"
              :disabled="!urlInput.trim()"
              @click="submitClip(false)"
            >
              {{ t('webClipper.clipButton') }}
            </button>
          </template>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { WebClipperErrorCode } from '@shared/types/webClipper'
import bus from '@/bus'
import notice from '@/services/notification'
import { useEditorStore } from '@/store/editor'

const { t } = useI18n()
const editorStore = useEditorStore()

const visible = ref(false)
const fetching = ref(false)
const urlInput = ref('')
const localizeImages = ref(false)
const includeFrontmatter = ref(true)
const offlinePromptHost = ref<string | null>(null)
const errorState = ref<{ code: WebClipperErrorCode; message: string } | null>(null)
let activeClipNonce = 0

const open = (): void => {
  visible.value = true
  offlinePromptHost.value = null
  errorState.value = null
}

const cancelClip = (): void => {
  activeClipNonce += 1
  fetching.value = false
}

const submitClip = async (userConfirmedOfflineBypass: boolean): Promise<void> => {
  const rawUrl = urlInput.value.trim()
  if (!rawUrl || fetching.value) return

  activeClipNonce += 1
  const currentNonce = activeClipNonce
  fetching.value = true
  offlinePromptHost.value = null
  errorState.value = null

  const activePath = editorStore.currentFile?.pathname ?? null

  try {
    const res = await window.webClipper.clip({
      url: rawUrl,
      localizeImages: Boolean(localizeImages.value),
      includeFrontmatter: Boolean(includeFrontmatter.value),
      userConfirmedOfflineBypass: Boolean(userConfirmedOfflineBypass),
      documentPath: typeof activePath === 'string' && activePath.length > 0 ? activePath : null
    })

    if (currentNonce !== activeClipNonce) return

    if (res.ok && typeof res.markdown === 'string') {
      bus.emit('mt::new-untitled-tab', {
        selected: true,
        markdown: res.markdown
      })
      visible.value = false
      if (res.failedImages && res.failedImages.length > 0) {
        notice.notify({
          title: t('webClipper.partialImagesTitle'),
          type: 'warning',
          message: t('webClipper.partialImagesMessage', { count: res.failedImages.length })
        })
      }
      return
    }

    if (res.code === 'OFFLINE_GUARD_REQUIRED') {
      offlinePromptHost.value = res.host || rawUrl
      return
    }

    errorState.value = {
      code: res.code ?? 'UNKNOWN',
      message: res.message || t('webClipper.genericError')
    }
  } catch (err) {
    if (currentNonce !== activeClipNonce) return
    errorState.value = {
      code: 'UNKNOWN',
      message: err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (currentNonce === activeClipNonce) {
      fetching.value = false
    }
  }
}

const handleClosed = (): void => {
  if (!fetching.value) {
    offlinePromptHost.value = null
    errorState.value = null
  }
}

onMounted(() => {
  bus.on('open-web-clipper', open)
})

onBeforeUnmount(() => {
  bus.off('open-web-clipper', open)
})
</script>

<style scoped>
.web-clipper-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-right: 24px;
}

.web-clipper-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.web-clipper-badge {
  font-size: 11px;
  color: var(--text-tertiary);
}

.web-clipper-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text-primary);
}

.web-clipper-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.web-clipper-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.web-clipper-url-input {
  height: 32px;
  padding: 5px 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: var(--text-primary);
  background: var(--surface-editor);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
}

.web-clipper-url-input:focus {
  outline: 2px solid var(--color-accent-focus);
  border-color: var(--border-focus);
}

.web-clipper-hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
  line-height: 1.4;
}

.web-clipper-options-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px 13px;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.web-clipper-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
}

.web-clipper-switch-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.web-clipper-switch-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary);
}

.web-clipper-switch-sub {
  font-size: 11px;
  color: var(--text-tertiary);
}

.web-clipper-switch-input {
  accent-color: var(--color-accent-solid);
  cursor: pointer;
}

.web-clipper-alert {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.web-clipper-alert.is-info {
  background: var(--color-info-soft);
  border: 1px solid var(--color-info);
  color: var(--text-primary);
}

.web-clipper-alert.is-warning {
  background: var(--color-warning-soft);
  border: 1px solid var(--color-warning);
  color: var(--color-warning-text);
}

.web-clipper-alert.is-danger {
  background: var(--color-danger-soft);
  border: 1px solid var(--color-danger);
  color: var(--color-danger-text);
}

.web-clipper-alert-copy {
  margin: 0;
  line-height: 1.45;
  color: var(--text-secondary);
}

.web-clipper-alert-actions {
  display: flex;
  gap: 6px;
}

.web-clipper-progress-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.web-clipper-progress-track {
  height: 4px;
  border-radius: 999px;
  background: var(--surface-elevated);
  overflow: hidden;
}

.web-clipper-progress-fill {
  height: 100%;
  width: 45%;
  background: var(--color-info);
  animation: web-clipper-indeterminate 1.2s ease-in-out infinite;
}

@keyframes web-clipper-indeterminate {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(260%); }
}

.web-clipper-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.web-clipper-footer-note {
  font-size: 11px;
  color: var(--text-tertiary);
}

.web-clipper-footer-actions {
  display: flex;
  gap: 8px;
}

.web-clipper-btn {
  min-height: 28px;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 500;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color var(--motion-fast), border-color var(--motion-fast);
}

.web-clipper-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.web-clipper-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.web-clipper-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: #ffffff;
}

.web-clipper-btn.is-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
  border-color: var(--color-accent-solid-hover);
}
</style>
