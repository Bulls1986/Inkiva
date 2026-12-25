<template>
  <Teleport to="body">
    <div
      class="vm-modal-backdrop"
      data-testid="portable-bundle-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="t('viewMorph.portableBundleTitle')"
      @click.self="close"
      @keydown.esc.stop="($event) => { if (!$event.isComposing && $event.keyCode !== 229) close() }"
    >
      <div class="vm-modal-card">
        <header class="vm-modal-head">
          <div>
            <h3>{{ t('viewMorph.portableBundleTitle') }}</h3>
            <p class="vm-modal-sub">
              {{ t('viewMorph.portableBundleScope', { count: targetCount }) }}
            </p>
          </div>
          <button
            type="button"
            class="vm-modal-close"
            data-testid="portable-bundle-close-btn"
            :aria-label="t('common.close')"
            @click="close"
          >
            ×
          </button>
        </header>

        <div class="vm-modal-body">
          <div class="vm-format-group">
            <label class="vm-format-opt">
              <input
                v-model="format"
                type="radio"
                value="zip"
                data-testid="bundle-format-zip"
              >
              <span>{{ t('viewMorph.bundleFormatZip') }}</span>
            </label>
            <label class="vm-format-opt">
              <input
                v-model="format"
                type="radio"
                value="directory"
                data-testid="bundle-format-dir"
              >
              <span>{{ t('viewMorph.bundleFormatDir') }}</span>
            </label>
          </div>

          <div
            v-if="lastResult && lastResult.ok"
            class="vm-bundle-summary"
            data-testid="portable-bundle-result"
          >
            <div>
              <strong>{{ t('viewMorph.bundleReady') }}</strong>
              <span> · {{ lastResult.docCount }} docs / {{ lastResult.assetCount }} assets</span>
            </div>
            <div class="vm-bundle-meta">
              {{ t('viewMorph.bundleSkippedMeta', {
                remote: lastResult.skippedRemoteCount,
                encrypted: lastResult.skippedEncryptedCount,
                missing: lastResult.missingLinks.length
              }) }}
            </div>
            <div class="vm-bundle-path">
              {{ lastResult.outputPath }}
            </div>
            <button
              v-if="lastResult.outputPath"
              type="button"
              class="vm-modal-btn"
              @click="revealOutput"
            >
              {{ t('viewMorph.showInFolder') }}
            </button>
          </div>
        </div>

        <footer class="vm-modal-foot">
          <button
            type="button"
            class="vm-modal-btn"
            @click="close"
          >
            {{ t('common.close') }}
          </button>
          <button
            type="button"
            class="vm-modal-btn vm-modal-btn-primary"
            data-testid="portable-bundle-export-btn"
            :disabled="busy || targetCount === 0"
            @click="handleExport"
          >
            {{ t('viewMorph.exportBundleAction') }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { ExportPortableBundleResult, PortableBundleFormat } from '@shared/types/workspaceExt'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { selectedRelativePaths, filteredEntries } = storeToRefs(viewMorphStore)

const format = ref<PortableBundleFormat>('zip')
const busy = ref(false)
const lastResult = ref<ExportPortableBundleResult | null>(null)

const targetCount = computed(() =>
  selectedRelativePaths.value.length > 0
    ? selectedRelativePaths.value.length
    : filteredEntries.value.length
)

const close = (): void => {
  viewMorphStore.portableBundleOpen = false
}

const handleExport = async (): Promise<void> => {
  busy.value = true
  try {
    const res = await viewMorphStore.exportPortableBundle(format.value)
    if (!res.canceled) {
      lastResult.value = res
      if (!res.ok) {
        notice.notify({
          title: t('viewMorph.portableBundleTitle'),
          type: 'warning',
          message: res.message || 'Export failed'
        })
      }
    }
  } finally {
    busy.value = false
  }
}

const revealOutput = (): void => {
  if (lastResult.value?.outputPath) {
    window.electron?.shell?.showItemInFolder?.(lastResult.value.outputPath)
  }
}
</script>

<style scoped>
.vm-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 200);
  background: rgb(15 23 42 / 36%);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.vm-modal-card {
  width: min(480px, 95vw);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
}

.vm-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.vm-modal-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: var(--font-weight-emphasis);
}

.vm-modal-sub {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--text-secondary);
}

.vm-modal-close {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: 18px;
  cursor: pointer;
}

.vm-modal-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vm-format-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vm-format-opt {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  cursor: pointer;
}

.vm-bundle-summary {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-success-soft);
  color: var(--color-success-text);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.vm-bundle-meta,
.vm-bundle-path {
  font-size: 11px;
  color: var(--text-secondary);
  word-break: break-all;
}

.vm-modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--border-subtle);
}

.vm-modal-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}

.vm-modal-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.vm-modal-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.vm-modal-btn:focus-visible,
.vm-modal-close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
