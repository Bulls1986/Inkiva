<template>
  <div
    class="dh-backdrop"
    data-testid="delivery-hub-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('outlineStudio.delivery.title')"
    @click.self="studioStore.closeDeliveryHub()"
  >
    <div class="dh-card">
      <header class="dh-head">
        <div class="dh-head-left">
          <strong>{{ t('outlineStudio.delivery.title') }}</strong>
          <div class="dh-tabs">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              type="button"
              class="dh-tab"
              :class="{ 'is-active': deliveryTab === tab.key }"
              :data-testid="`delivery-tab-${tab.key}`"
              @click="studioStore.deliveryTab = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>
        <button
          type="button"
          class="dh-close"
          data-testid="delivery-close-btn"
          :aria-label="t('outlineStudio.common.close')"
          @click="studioStore.closeDeliveryHub()"
        >
          ×
        </button>
      </header>

      <div
        v-if="isEncrypted"
        class="dh-guard"
        data-testid="delivery-encrypted-guard"
      >
        {{ t('outlineStudio.guards.encryptedBlocked') }}
      </div>

      <div class="dh-body">
        <div class="dh-options">
          <!-- BL-098 Single-File Interactive Doc-Site options -->
          <div class="dh-box">
            <strong class="dh-box-title">{{ t('outlineStudio.delivery.interactiveSiteTitle') }}</strong>
            <label class="dh-chk">
              <input
                v-model="interactiveSiteOutline"
                type="checkbox"
                data-testid="delivery-site-outline-toggle"
              >
              <span>{{ t('outlineStudio.delivery.siteOutline') }}</span>
            </label>
            <label class="dh-chk">
              <input
                v-model="interactiveSiteSearch"
                type="checkbox"
                data-testid="delivery-site-search-toggle"
              >
              <span>{{ t('outlineStudio.delivery.siteSearch') }}</span>
            </label>
            <label class="dh-chk">
              <input
                v-model="interactiveSiteThemeToggle"
                type="checkbox"
                data-testid="delivery-site-theme-toggle"
              >
              <span>{{ t('outlineStudio.delivery.siteTheme') }}</span>
            </label>
          </div>

          <!-- BL-109 Zero-Code Print Typography Studio -->
          <div class="dh-box">
            <div class="dh-box-head">
              <strong class="dh-box-title">{{ t('outlineStudio.delivery.typographyTitle') }}</strong>
              <button
                type="button"
                class="dh-mini"
                data-testid="delivery-copy-css-btn"
                @click="handleCopyCss"
              >
                {{ copiedCss ? t('outlineStudio.common.copied') : t('outlineStudio.delivery.copyCss') }}
              </button>
            </div>
            <div class="dh-grid">
              <label class="dh-field">
                <span>{{ t('outlineStudio.delivery.fontLabel') }}</span>
                <select
                  v-model="printFontFamily"
                  class="dh-select"
                  data-testid="delivery-font-select"
                >
                  <option value="Georgia, serif">{{ t('outlineStudio.delivery.fontSerif') }}</option>
                  <option value="system-ui, sans-serif">{{ t('outlineStudio.delivery.fontSans') }}</option>
                </select>
              </label>
              <label class="dh-field">
                <span>{{ t('outlineStudio.delivery.marginLabel') }}</span>
                <select
                  v-model.number="printMarginPx"
                  class="dh-select"
                  data-testid="delivery-margin-select"
                >
                  <option :value="14">14 mm</option>
                  <option :value="22">22 mm</option>
                  <option :value="30">30 mm</option>
                </select>
              </label>
              <label class="dh-field">
                <span>{{ t('outlineStudio.delivery.sizeLabel', { pt: printFontSizePt }) }}</span>
                <input
                  v-model.number="printFontSizePt"
                  type="range"
                  min="9"
                  max="14"
                  data-testid="delivery-size-slider"
                >
              </label>
              <label class="dh-chk">
                <input
                  v-model="printShowCover"
                  type="checkbox"
                  data-testid="delivery-cover-toggle"
                >
                <span>{{ t('outlineStudio.delivery.showCover') }}</span>
              </label>
            </div>
          </div>
        </div>

        <div class="dh-preview-col">
          <span class="dh-preview-label">{{ t('outlineStudio.delivery.liveCssPreview') }}</span>
          <div
            class="dh-page-mock"
            :style="{
              fontFamily: printFontFamily,
              fontSize: `${printFontSizePt}px`,
              padding: `${printMarginPx}px`
            }"
            data-testid="delivery-live-preview"
          >
            <div class="dh-mock-title">{{ currentTitle }}</div>
            <div class="dh-mock-meta tabular-nums">
              {{
                t('outlineStudio.corkboard.summary', {
                  chapters: outlineParse.flatChapters.length,
                  words: outlineParse.totalWords,
                  minutes: outlineParse.totalReadingMinutes
                })
              }}
            </div>
          </div>
          <pre
            class="dh-css-pre"
            data-testid="delivery-compiled-css"
          >{{ compiledPrintCss }}</pre>
        </div>
      </div>

      <footer class="dh-foot">
        <span class="dh-offline-tag">
          {{ isOfflineMode ? t('outlineStudio.guards.offlineBadge') : t('outlineStudio.delivery.readyHint') }}
        </span>
        <div class="dh-foot-actions">
          <button
            type="button"
            class="dh-btn"
            @click="studioStore.closeDeliveryHub()"
          >
            {{ t('outlineStudio.common.close') }}
          </button>
          <button
            type="button"
            class="dh-btn is-primary"
            :disabled="isEncrypted"
            data-testid="delivery-start-btn"
            @click="studioStore.triggerDeliveryExport()"
          >
            {{ t('outlineStudio.delivery.startExport') }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOutlineStudioStore, type DeliveryHubTab } from '@/store/outlineStudio'

const { t } = useI18n()
const studioStore = useOutlineStudioStore()
const {
  deliveryTab,
  printFontFamily,
  printMarginPx,
  printFontSizePt,
  printShowCover,
  interactiveSiteOutline,
  interactiveSiteSearch,
  interactiveSiteThemeToggle,
  compiledPrintCss,
  outlineParse,
  isEncrypted,
  isOfflineMode,
  currentPathname
} = storeToRefs(studioStore)

const copiedCss = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined

const currentTitle = computed(() =>
  currentPathname.value?.split(/[/\\]/).pop() ?? t('outlineStudio.delivery.untitled')
)

const tabs = computed<Array<{ key: DeliveryHubTab; label: string }>>(() => [
  { key: 'article', label: t('outlineStudio.delivery.tabs.article') },
  { key: 'book', label: t('outlineStudio.delivery.tabs.book') },
  { key: 'slides', label: t('outlineStudio.delivery.tabs.slides') }
])

const handleCopyCss = async (): Promise<void> => {
  await studioStore.copyCompiledPrintCss()
  copiedCss.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copiedCss.value = false
  }, 1800)
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    studioStore.closeDeliveryHub()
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
.dh-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  background: var(--overlay-backdrop, rgba(0, 0, 0, 0.42));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.dh-card {
  width: min(760px, 95vw);
  max-height: 86vh;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
  overflow: hidden;
}

.dh-head {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dh-head-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dh-tabs {
  display: inline-flex;
  gap: 4px;
}

.dh-tab {
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.dh-tab.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.dh-close {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 16px;
}

.dh-guard {
  margin: 8px 14px 0;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  border: 1px solid var(--color-warning);
  color: var(--color-warning-text);
}

.dh-body {
  padding: 12px 14px;
  overflow-y: auto;
  display: grid;
  grid-template-columns: 1fr 256px;
  gap: 12px;
}

.dh-options {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dh-box {
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dh-box-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dh-box-title {
  font-size: 11.5px;
}

.dh-chk {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  cursor: pointer;
}

.dh-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.dh-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11px;
}

.dh-select {
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-primary);
}

.dh-mini {
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.dh-preview-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dh-preview-label {
  font-size: 11px;
  color: var(--text-secondary);
}

.dh-page-mock {
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  min-height: 110px;
}

.dh-mock-title {
  font-weight: 700;
  margin-bottom: 4px;
}

.dh-mock-meta {
  font-size: 10.5px;
  color: var(--text-secondary);
}

.dh-css-pre {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  font-family: var(--font-family-mono);
  font-size: 10px;
  overflow: auto;
  max-height: 120px;
}

.dh-foot {
  padding: 10px 14px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dh-offline-tag {
  font-size: 11px;
  color: var(--text-secondary);
}

.dh-foot-actions {
  display: flex;
  gap: 8px;
}

.dh-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  cursor: pointer;
}

.dh-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--capsule-text, #ffffff);
}

.dh-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
