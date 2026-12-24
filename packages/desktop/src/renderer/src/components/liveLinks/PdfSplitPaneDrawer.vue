<template>
  <aside
    class="pdf-split-drawer"
    data-testid="pdf-split-pane"
    role="dialog"
    :aria-label="t('liveLinks.pdfSplit.title')"
  >
    <header class="pdf-head">
      <span
        class="pdf-filename"
        :title="session?.normalizedPath || session?.rawHref"
      >
        {{ session?.label || t('liveLinks.pdfSplit.title') }}
      </span>
      <div class="pdf-head-actions">
        <span
          v-if="session && !session.error"
          class="pdf-page-pill tabular-nums"
          data-testid="pdf-split-page-pill"
        >
          {{ t('liveLinks.pdfSplit.pageShort', { page: session.pageNumber }) }}
        </span>
        <button
          type="button"
          class="pdf-icon-btn"
          data-testid="pdf-split-close-btn"
          :title="t('liveLinks.common.close')"
          :aria-label="t('liveLinks.common.close')"
          @click="liveStore.closePdfSplit()"
        >
          ×
        </button>
      </div>
    </header>

    <div
      v-if="session?.error"
      class="pdf-error-box"
      data-testid="pdf-split-error"
      role="alert"
    >
      {{ session.error }}
    </div>

    <div
      v-else-if="session"
      class="pdf-body"
    >
      <div class="pdf-toolbar">
        <button
          type="button"
          class="pdf-nav-btn"
          :disabled="session.pageNumber <= 1"
          data-testid="pdf-split-prev-page"
          :aria-label="t('liveLinks.pdfSplit.prevPage')"
          :title="t('liveLinks.pdfSplit.prevPage')"
          @click="liveStore.setPdfPage(session.pageNumber - 1)"
        >
          ←
        </button>
        <input
          type="number"
          min="1"
          class="pdf-page-input tabular-nums"
          :value="session.pageNumber"
          :aria-label="t('liveLinks.pdfSplit.pageInputLabel')"
          data-testid="pdf-split-page-input"
          @change="onPageInput"
        >
        <button
          type="button"
          class="pdf-nav-btn"
          data-testid="pdf-split-next-page"
          :aria-label="t('liveLinks.pdfSplit.nextPage')"
          :title="t('liveLinks.pdfSplit.nextPage')"
          @click="liveStore.setPdfPage(session.pageNumber + 1)"
        >
          →
        </button>
      </div>

      <div class="pdf-viewer-frame">
        <embed
          v-if="session.fileUrl"
          :src="session.fileUrl"
          type="application/pdf"
          class="pdf-embed"
          data-testid="pdf-split-embed"
        >
        <div
          v-else
          class="pdf-fallback-card"
          data-testid="pdf-split-fallback"
        >
          <div class="pdf-fallback-meta">
            {{ t('liveLinks.pdfSplit.nativeBadge', { page: session.pageNumber }) }}
          </div>
          <code class="pdf-fallback-path">{{ session.normalizedPath }}#page={{ session.pageNumber }}</code>
        </div>
      </div>

      <button
        type="button"
        class="pdf-copy-btn"
        data-testid="pdf-split-copy-ref-btn"
        @click="handleCopyCitation"
      >
        {{
          copied
            ? t('liveLinks.common.copied')
            : t('liveLinks.pdfSplit.copyPageRef', { page: session.pageNumber })
        }}
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useLiveLinksStore } from '@/store/liveLinks'

const { t } = useI18n()
const liveStore = useLiveLinksStore()
const { pdfSplitSession: session } = storeToRefs(liveStore)

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined

const onPageInput = (event: Event): void => {
  const target = event.target as HTMLInputElement | null
  const val = Number.parseInt(target?.value ?? '1', 10)
  if (Number.isFinite(val) && val >= 1) {
    liveStore.setPdfPage(val)
  }
}

const handleCopyCitation = async (): Promise<void> => {
  await liveStore.copyPdfCitation()
  copied.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copied.value = false
  }, 1800)
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    liveStore.closePdfSplit()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<style scoped>
.pdf-split-drawer {
  position: fixed;
  top: var(--title-bar-height, 32px);
  right: 0;
  bottom: var(--status-bar-height, 26px);
  z-index: var(--z-floating);
  width: min(380px, calc(100vw - 24px));
  background: var(--surface-chrome);
  border-left: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
}

.pdf-head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pdf-filename {
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 600;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pdf-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pdf-page-pill {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 10.5px;
  font-weight: 600;
}

.pdf-icon-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 15px;
}

.pdf-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pdf-error-box {
  margin: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  border: 1px solid var(--color-warning);
  color: var(--color-warning-text);
}

.pdf-body {
  flex: 1;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.pdf-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pdf-nav-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  cursor: pointer;
}

.pdf-nav-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pdf-page-input {
  width: 68px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  text-align: center;
}

.pdf-viewer-frame {
  flex: 1;
  min-height: 240px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  overflow: hidden;
  display: flex;
}

.pdf-embed {
  width: 100%;
  height: 100%;
  border: none;
}

.pdf-fallback-card {
  width: 100%;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  justify-content: center;
  align-items: flex-start;
}

.pdf-fallback-meta {
  font-size: 11px;
  color: var(--text-secondary);
}

.pdf-fallback-path {
  font-family: var(--font-family-mono);
  font-size: 11px;
  color: var(--color-accent-text);
  word-break: break-all;
}

.pdf-copy-btn {
  height: 30px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  cursor: pointer;
}

.pdf-copy-btn:hover {
  background: var(--surface-hover);
}
</style>
