<template>
  <section
    v-if="updaterStore.isCardVisible && updaterStore.cardVariant"
    class="update-card"
    :class="{
      'is-error': updaterStore.cardVariant === 'error',
      'has-tabbar': showTabBar && hasCurrentFile
    }"
    role="status"
    aria-live="polite"
    :aria-label="cardTitle"
    :data-update-state="updaterStore.cardVariant"
  >
    <div class="uc-header">
      <div class="uc-title-row">
        <span
          class="uc-icon"
          :class="{
            'is-accent': updaterStore.cardVariant === 'downloading' || updaterStore.cardVariant === 'macos-available',
            'is-success': updaterStore.cardVariant === 'ready',
            'is-danger': updaterStore.cardVariant === 'error'
          }"
          aria-hidden="true"
        >
          <svg
            v-if="updaterStore.cardVariant === 'downloading'"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M8 2.5v7.5" />
            <path d="M5 7.5 8 10.5l3-3" />
            <path d="M3 13h10" />
          </svg>
          <svg
            v-else-if="updaterStore.cardVariant === 'ready'"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle
              cx="8"
              cy="8"
              r="6"
            />
            <path d="m5.5 8.2 1.8 1.8 3.4-3.6" />
          </svg>
          <svg
            v-else-if="updaterStore.cardVariant === 'macos-available'"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M8 2 9.4 6.6 14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4Z" />
          </svg>
          <svg
            v-else
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M8 2.4 14 13H2Z" />
            <path d="M8 6.4v3" />
            <circle
              cx="8"
              cy="11.2"
              r="0.6"
              fill="currentColor"
              stroke="none"
            />
          </svg>
        </span>
        <div class="uc-title tabular-nums">
          {{ cardTitle }}
        </div>
      </div>

      <button
        type="button"
        class="uc-close"
        :title="t('update.closeCard')"
        :aria-label="t('update.closeCard')"
        @click="updaterStore.collapseCard()"
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        >
          <path d="M4.5 4.5 11.5 11.5" />
          <path d="M11.5 4.5 4.5 11.5" />
        </svg>
      </button>
    </div>

    <div
      v-if="updaterStore.cardVariant === 'downloading'"
      class="uc-body"
    >
      <div
        class="uc-progress-track"
        role="progressbar"
        :aria-valuenow="updaterStore.roundedPercent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          class="uc-progress-fill"
          :style="{ width: `${updaterStore.roundedPercent}%` }"
        />
      </div>
      <div class="uc-meta tabular-nums">
        {{ downloadingMetaText }}
      </div>
    </div>

    <p
      v-else-if="updaterStore.cardVariant === 'ready'"
      class="uc-desc"
    >
      {{ t('update.readyDesc') }}
    </p>

    <p
      v-else-if="updaterStore.cardVariant === 'macos-available'"
      class="uc-desc"
    >
      {{ t('update.macosDesc') }}
    </p>

    <p
      v-else
      class="uc-desc uc-error-detail"
      :title="errorDescription"
    >
      {{ errorDescription }}
    </p>

    <div class="uc-actions">
      <template v-if="updaterStore.cardVariant === 'downloading'">
        <button
          type="button"
          class="uc-btn uc-btn-secondary"
          @click="updaterStore.collapseCard()"
        >
          {{ t('update.backgroundContinue') }}
        </button>
        <button
          type="button"
          class="uc-btn uc-btn-ghost-danger"
          @click="updaterStore.cancelDownload()"
        >
          {{ t('update.cancelDownload') }}
        </button>
        <button
          v-if="hasReleaseUrl"
          type="button"
          class="uc-link-btn"
          @click="updaterStore.openReleasePage()"
        >
          <span>{{ t('update.openRelease') }}</span>
          <span aria-hidden="true">↗</span>
        </button>
      </template>

      <template v-else-if="updaterStore.cardVariant === 'ready'">
        <button
          type="button"
          class="uc-btn uc-btn-secondary"
          @click="updaterStore.collapseCard()"
        >
          {{ t('update.later') }}
        </button>
        <button
          type="button"
          class="uc-btn uc-btn-primary"
          @click="updaterStore.restartToUpdate()"
        >
          {{ t('update.restartNow') }}
        </button>
      </template>

      <template v-else-if="updaterStore.cardVariant === 'macos-available'">
        <button
          type="button"
          class="uc-btn uc-btn-secondary"
          @click="updaterStore.collapseCard()"
        >
          {{ t('update.later') }}
        </button>
        <button
          type="button"
          class="uc-btn uc-btn-primary"
          @click="updaterStore.openReleasePage()"
        >
          <span>{{ t('update.openRelease') }}</span>
          <span aria-hidden="true">↗</span>
        </button>
      </template>

      <template v-else>
        <button
          v-if="hasReleaseUrl"
          type="button"
          class="uc-btn uc-btn-secondary"
          @click="updaterStore.openReleasePage()"
        >
          {{ t('update.manualDownloadLink') }}
        </button>
        <button
          type="button"
          class="uc-btn uc-btn-primary"
          @click="updaterStore.retry()"
        >
          {{ updaterStore.isCheckError ? t('update.retryCheck') : t('update.retryDownload') }}
        </button>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { useUpdaterStore } from '@/store/updater'

const { t } = useI18n()
const updaterStore = useUpdaterStore()
const editorStore = useEditorStore()
const layoutStore = useLayoutStore()
const { showTabBar } = storeToRefs(layoutStore)
const { currentFile } = storeToRefs(editorStore)
const hasCurrentFile = computed(() => currentFile.value?.markdown !== undefined)

const latestVersion = computed(() => updaterStore.status.latestVersion ?? '')

const cardTitle = computed(() => {
  switch (updaterStore.cardVariant) {
    case 'downloading':
      return t('update.downloadingTitle', {
        version: latestVersion.value,
        percent: updaterStore.roundedPercent
      })
    case 'ready':
      return t('update.readyTitle', { version: latestVersion.value })
    case 'macos-available':
      return t('update.macosTitle', { version: latestVersion.value })
    case 'error':
      return updaterStore.isCheckError ? t('update.errorCheckTitle') : t('update.errorTitle')
    default:
      return ''
  }
})

const downloadingMetaText = computed(() => {
  if (updaterStore.byteProgressText) {
    return t('update.downloadingMeta', { bytes: updaterStore.byteProgressText })
  }
  return t('update.downloading')
})

const errorDescription = computed(() => {
  const detail = updaterStore.status.errorMessage?.trim()
  return detail || t('update.errorFallbackDesc')
})

const hasReleaseUrl = computed(() => Boolean(updaterStore.status.releaseUrl))
</script>

<style scoped>
.update-card {
  position: fixed;
  top: calc(var(--titleBarHeight, 38px) + 12px);
  right: 16px;
  width: 344px;
  max-width: calc(100vw - 32px);
  padding: 14px 16px;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-update-card);
  color: var(--text-primary);
  font-family: var(--font-family-ui);
  box-sizing: border-box;
  overflow: hidden;
}

.update-card.has-tabbar {
  top: calc(var(--titleBarHeight, 38px) + var(--workspace-header-height, 38px) + 12px);
}

.update-card.is-error {
  border-left: 3px solid var(--color-danger);
}

.uc-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.uc-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.uc-icon {
  width: 16px;
  height: 16px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.uc-icon svg {
  width: 15px;
  height: 15px;
}

.uc-icon.is-accent {
  color: var(--color-accent);
}

.uc-icon.is-success {
  color: var(--color-success-text);
}

.uc-icon.is-danger {
  color: var(--color-danger-text);
}

.uc-title {
  font-size: var(--font-ui-md);
  line-height: 1.4;
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
  word-break: break-word;
}

.uc-close {
  width: 24px;
  height: 24px;
  padding: 0;
  margin: -2px -4px 0 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.uc-close svg {
  width: 14px;
  height: 14px;
}

.uc-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.uc-close:focus-visible,
.uc-btn:focus-visible,
.uc-link-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.uc-body {
  margin-top: 10px;
}

.uc-progress-track {
  width: 100%;
  height: 6px;
  border-radius: 99px;
  background: var(--border-subtle);
  overflow: hidden;
}

.uc-progress-fill {
  height: 100%;
  border-radius: 99px;
  background: var(--color-accent-solid);
  transition: width 200ms linear;
}

@media (prefers-reduced-motion: reduce) {
  .uc-progress-fill {
    transition: none;
  }
}

.uc-meta,
.uc-desc {
  margin: 8px 0 0;
  font-size: var(--font-ui-sm);
  line-height: 1.5;
  color: var(--text-secondary);
}

.uc-error-detail {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
}

.uc-actions {
  margin-top: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.uc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 11px;
  border-radius: var(--radius-md);
  font-size: var(--font-ui-sm);
  font-weight: var(--font-weight-medium);
  font-family: inherit;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--motion-fast), border-color var(--motion-fast), color var(--motion-fast);
}

.uc-btn-primary {
  border: 1px solid transparent;
  background: var(--color-accent-solid);
  color: #ffffff;
}

.uc-btn-primary:hover {
  background: var(--color-accent-solid-hover);
}

.uc-btn-primary:active {
  background: var(--color-accent-solid-active);
}

.uc-btn-secondary {
  border: 1px solid var(--border-default);
  background: var(--surface-hover);
  color: var(--text-primary);
}

.uc-btn-secondary:hover {
  border-color: var(--text-tertiary);
}

.uc-btn-ghost-danger {
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-danger-text);
}

.uc-btn-ghost-danger:hover {
  background: var(--color-danger-soft);
}

.uc-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-accent);
  font-size: var(--font-ui-sm);
  font-family: inherit;
  cursor: pointer;
  margin-left: auto;
}

.uc-link-btn:hover {
  text-decoration: underline;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}
</style>
