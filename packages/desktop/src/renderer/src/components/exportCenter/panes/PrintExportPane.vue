<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('exportCenter.print.title') }}</h3>
        <p>{{ t('exportCenter.print.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-stack">
      <div class="ec-meter-card ec-print-card">
        <div>
          <div style="font-weight: 600; color: var(--text-primary);">
            {{ t('exportCenter.print.defaultPrinterTitle') }}
          </div>
          <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">
            {{ t('exportCenter.print.defaultPrinterDesc') }}
          </div>
        </div>
        <span class="ec-pill ec-pill--info">{{ paperSummary }}</span>
      </div>

      <div class="ec-switch-row">
        <div>
          <div class="ec-switch-title">
            {{ t('exportCenter.print.headerFooterTitle') }}
          </div>
          <div class="ec-switch-sub">
            {{ t('exportCenter.print.headerFooterSub') }}
          </div>
        </div>
        <button
          type="button"
          class="ec-switch"
          :class="{ 'is-on': printHeaderFooter }"
          role="switch"
          :aria-checked="printHeaderFooter"
          @click="printHeaderFooter = !printHeaderFooter"
        />
      </div>

      <div
        v-if="printHeaderFooter"
        class="ec-field"
      >
        <label
          class="ec-field-label"
          for="ec-print-footer-text"
        >
          {{ t('exportSettings.headerFooter.mainFooterText') }}
        </label>
        <input
          id="ec-print-footer-text"
          v-model="footerCenterText"
          type="text"
          class="ec-input"
          data-testid="ec-print-footer-text"
        >
      </div>

      <div class="ec-switch-row">
        <div>
          <div class="ec-switch-title">
            {{ t('exportCenter.print.avoidSplitTitle') }}
          </div>
          <div class="ec-switch-sub">
            {{ t('exportCenter.print.avoidSplitSub') }}
          </div>
        </div>
        <button
          type="button"
          class="ec-switch"
          :class="{ 'is-on': avoidPageBreakInside }"
          role="switch"
          :aria-checked="avoidPageBreakInside"
          @click="avoidPageBreakInside = !avoidPageBreakInside"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { loadExportSettings } from '@/components/exportSettings/persistence'
import type { ExportCenterFooterContext } from '../types'

const emit = defineEmits<{
  'close-modal': []
}>()

const { t } = useI18n()
const printHeaderFooter = ref(true)
const footerCenterText = ref('{{page}} / {{pages}}')
const avoidPageBreakInside = ref(true)
const savedPageSize = ref('A4')
const savedLandscape = ref(false)

onMounted(() => {
  const saved = loadExportSettings()
  if (typeof saved.pageSize === 'string') savedPageSize.value = saved.pageSize
  if (typeof saved.isLandscape === 'boolean') savedLandscape.value = saved.isLandscape
  if (typeof saved.avoidPageBreakInside === 'boolean') {
    avoidPageBreakInside.value = saved.avoidPageBreakInside
  }
  if (typeof saved.footerTextCenter === 'string' && saved.footerTextCenter.length > 0) {
    footerCenterText.value = saved.footerTextCenter
  }
})

const paperSummary = computed(
  () =>
    `${savedPageSize.value} · ${
      savedLandscape.value ? t('exportSettings.page.landscape') : t('exportSettings.page.portrait')
    }`
)

const executePrimary = (): void => {
  const saved = loadExportSettings()
  emit('close-modal')
  bus.emit('export', {
    ...saved,
    theme: saved.theme === 'default' ? null : saved.theme,
    type: 'print',
    avoidPageBreakInside: avoidPageBreakInside.value,
    ...(printHeaderFooter.value
      ? {
          footer: {
            type: 1,
            left: '',
            center: footerCenterText.value || '{{page}} / {{pages}}',
            right: ''
          }
        }
      : { header: undefined, footer: undefined })
  })
}

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText: t('exportCenter.print.footerHint'),
  primaryLabel: t('exportCenter.formats.print.action'),
  primaryDisabled: false
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-print-card {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
</style>
