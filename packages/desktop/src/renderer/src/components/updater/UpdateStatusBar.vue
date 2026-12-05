<template>
  <button
    v-if="props.inline && updaterStore.hasStatusPill && updaterStore.cardVariant"
    type="button"
    class="statusbar-update-pill tabular-nums"
    :class="{
      'is-ready': updaterStore.cardVariant === 'ready',
      'is-error': updaterStore.cardVariant === 'error',
      'is-downloading': updaterStore.cardVariant === 'downloading',
      'is-available': updaterStore.cardVariant === 'macos-available'
    }"
    @click="updaterStore.reopenCard()"
  >
    <span
      v-if="updaterStore.cardVariant === 'downloading'"
      class="pill-arrow"
      aria-hidden="true"
    >↓</span>
    <span
      v-else-if="updaterStore.cardVariant !== 'error'"
      class="pill-dot"
      aria-hidden="true"
    />
    <span>{{ pillLabel }}</span>
  </button>
  <footer
    v-else-if="!props.inline && updaterStore.hasStatusPill && updaterStore.cardVariant"
    class="updater-statusbar"
    role="contentinfo"
  >
    <div class="updater-statusbar-spacer" />
    <button
      type="button"
      class="statusbar-update-pill tabular-nums"
      :class="{
        'is-ready': updaterStore.cardVariant === 'ready',
        'is-error': updaterStore.cardVariant === 'error',
        'is-downloading': updaterStore.cardVariant === 'downloading',
        'is-available': updaterStore.cardVariant === 'macos-available'
      }"
      @click="updaterStore.reopenCard()"
    >
      <span
        v-if="updaterStore.cardVariant === 'downloading'"
        class="pill-arrow"
        aria-hidden="true"
      >↓</span>
      <span
        v-else-if="updaterStore.cardVariant !== 'error'"
        class="pill-dot"
        aria-hidden="true"
      />
      <span>{{ pillLabel }}</span>
    </button>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUpdaterStore } from '@/store/updater'

const props = withDefaults(
  defineProps<{
    inline?: boolean
  }>(),
  {
    inline: false
  }
)

const { t } = useI18n()
const updaterStore = useUpdaterStore()

const pillLabel = computed(() => {
  switch (updaterStore.cardVariant) {
    case 'downloading':
      return t('update.pillDownloading', { percent: updaterStore.roundedPercent })
    case 'ready':
      return t('update.pillReady')
    case 'macos-available':
      return t('update.pillAvailable', { version: updaterStore.status.latestVersion ?? '' })
    case 'error':
      return t('update.pillError')
    default:
      return ''
  }
})
</script>

<style scoped>
.updater-statusbar {
  height: var(--status-bar-height, 26px);
  flex: 0 0 var(--status-bar-height, 26px);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 0 12px;
  background: var(--surface-chrome);
  border-top: 1px solid var(--border-subtle);
  font-family: var(--font-family-ui);
  box-sizing: border-box;
  z-index: var(--z-chrome);
}

.updater-statusbar-spacer {
  flex: 1 1 auto;
}

.statusbar-update-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 99px;
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-ui-sm);
  font-family: inherit;
  font-weight: var(--font-weight-medium);
  line-height: 1;
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.statusbar-update-pill:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.statusbar-update-pill:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.statusbar-update-pill.is-downloading,
.statusbar-update-pill.is-available {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.statusbar-update-pill.is-ready {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.statusbar-update-pill.is-error {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 99px;
  background: currentColor;
  flex: none;
}

.pill-arrow {
  font-size: 11px;
  line-height: 1;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}
</style>
