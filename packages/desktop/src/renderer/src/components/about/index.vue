<template>
  <InkModal
    :open="showAboutDialog"
    size="sm"
    :show-close="true"
    :aria-label="name"
    :close-aria-label="t('dialog.close')"
    data-testid="about-dialog"
    @update:open="handleOpenUpdate"
    @close="showAboutDialog = false"
  >
    <div class="about-content">
      <img
        class="about-logo"
        :src="InkivaLogo"
        :alt="name"
      >
      <h2 class="about-title">
        {{ name }}
      </h2>
      <p class="about-version">
        {{ store.appVersion }}
      </p>
      <p class="about-text">
        {{ copyright }}
      </p>
      <p class="about-text">
        {{ copyrightContributors }}
      </p>
    </div>
  </InkModal>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMainStore } from '@/store'
import bus from '../../bus'
import InkivaLogo from '../../assets/images/logo.png'
import InkModal from '@/components/common/InkModal.vue'

const { t } = useI18n()

const name = 'Inkiva'
const currentYear = new Date().getFullYear()
const copyrightYear = currentYear <= 2026 ? '2026' : `2026-${currentYear}`
const copyright = t('about.copyright', { year: copyrightYear })
const copyrightContributors = t('about.copyrightContributors')
const showAboutDialog = ref(false)

const store = useMainStore()

const handleOpenUpdate = (open: boolean): void => {
  showAboutDialog.value = open
}

const showDialog = () => {
  showAboutDialog.value = true
  bus.emit('editor-blur')
}

onMounted(() => {
  bus.on('aboutDialog', showDialog)
})

onBeforeUnmount(() => {
  bus.off('aboutDialog', showDialog)
})
</script>

<style scoped>
.about-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 4px 0 8px;
}

.about-logo {
  width: 72px;
  height: 72px;
  display: block;
}

.about-title {
  margin: 4px 0 0;
  font-size: var(--font-size-title);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.about-version {
  margin: 0 0 4px;
  font-size: var(--font-size-secondary);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.about-text {
  margin: 0;
  font-size: var(--font-size-shortcut);
  line-height: 1.5;
  color: var(--text-secondary);
}
</style>
