<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('exportCenter.formats.png.name') }}</h3>
        <p>{{ t('exportCenter.png.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-two-col">
      <div class="ec-stack">
        <div class="ec-field">
          <span class="ec-field-label">{{ t('imageExport.widthLabel') }}</span>
          <div
            class="ec-segmented"
            role="radiogroup"
            :aria-label="t('imageExport.widthLabel')"
          >
            <button
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': widthPreset === 860 }"
              :aria-checked="widthPreset === 860"
              data-testid="long-png-width-860"
              @click="widthPreset = 860"
            >
              {{ t('imageExport.widthDesktop') }}
            </button>
            <button
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': widthPreset === 430 }"
              :aria-checked="widthPreset === 430"
              data-testid="long-png-width-430"
              @click="widthPreset = 430"
            >
              {{ t('imageExport.widthMobile') }}
            </button>
          </div>
        </div>

        <div class="ec-field">
          <span class="ec-field-label">{{ t('imageExport.paddingLabel') }}</span>
          <div
            class="ec-segmented"
            role="radiogroup"
            :aria-label="t('imageExport.paddingLabel')"
          >
            <button
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': paddingPx === 24 }"
              :aria-checked="paddingPx === 24"
              data-testid="long-png-padding-24"
              @click="paddingPx = 24"
            >
              {{ t('imageExport.paddingCompact') }}
            </button>
            <button
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': paddingPx === 40 }"
              :aria-checked="paddingPx === 40"
              data-testid="long-png-padding-40"
              @click="paddingPx = 40"
            >
              {{ t('imageExport.paddingComfortable') }}
            </button>
          </div>
        </div>

        <div class="ec-field">
          <span class="ec-field-label">{{ t('imageExport.themeLabel') }}</span>
          <div
            class="ec-segmented"
            role="radiogroup"
            :aria-label="t('imageExport.themeLabel')"
          >
            <button
              v-for="mode in (['light', 'paper', 'dark'] as const)"
              :key="mode"
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': themeMode === mode }"
              :aria-checked="themeMode === mode"
              :data-testid="`long-png-theme-${mode}`"
              @click="themeMode = mode"
            >
              {{ t(`imageExport.theme${mode.charAt(0).toUpperCase()}${mode.slice(1)}`) }}
            </button>
          </div>
        </div>

        <div
          class="ec-meter-card"
          data-testid="long-png-estimate-box"
        >
          <div class="ec-png-est-row">
            <span class="ec-png-est-label">{{ t('imageExport.estimateLabel') }}</span>
            <span
              v-if="estimating"
              class="ec-tabular"
            >
              {{ t('imageExport.estimating') }}
            </span>
            <strong
              v-else-if="estimate"
              class="ec-tabular"
            >
              {{ estimate.widthPx }} × {{ estimate.heightPx.toLocaleString() }} px
            </strong>
          </div>
          <div
            v-if="estimate"
            class="ec-switch-sub ec-tabular"
          >
            {{
              t('imageExport.estimateValue', {
                width: estimate.widthPx,
                height: estimate.heightPx,
                physW: estimate.physicalWidthPx,
                physH: estimate.physicalHeightPx
              })
            }}
          </div>
        </div>

        <div
          v-if="estimate?.exceedsWarnThreshold"
          class="ec-warn-banner"
          data-testid="long-png-tall-warning"
          role="status"
        >
          {{ t('imageExport.tallWarning', { height: estimate.heightPx }) }}
        </div>
      </div>

      <div class="ec-png-preview-wrap">
        <div
          class="ec-png-mockup"
          :class="[`is-${themeMode}`, widthPreset === 430 ? 'is-mobile' : 'is-desktop', paddingPx === 24 ? 'is-compact' : 'is-comfortable']"
        >
          <div class="ec-png-mockup__title">
            {{ docTitle }}
          </div>
          <div class="ec-png-mockup__desc">
            {{ t('exportCenter.png.previewCaption') }}
          </div>
          <div class="ec-png-mockup__code" />
          <div class="ec-png-mockup__line is-long" />
          <div class="ec-png-mockup__line is-short" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { loadExportSettings } from '@/components/exportSettings/persistence'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import type {
  ImageExportEstimate,
  ImageExportPaddingPreset,
  ImageExportThemeMode,
  ImageExportWidthPreset
} from '@shared/types/imageExport'
import type { ExportCenterFooterContext } from '../types'
import { showExportProgressToast } from '../useExportBackgroundToast'

const props = defineProps<{
  active: boolean
}>()

const emit = defineEmits<{
  'close-modal': []
}>()

const { t } = useI18n()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const resolveThemeFromPreferences = (): ImageExportThemeMode => {
  const name = String(preferencesStore.theme || '').toLowerCase()
  if (name.includes('dark') || name.includes('one-dark') || name.includes('material')) return 'dark'
  if (name.includes('paper') || name.includes('ulysses')) return 'paper'
  return 'light'
}

const widthPreset = ref<ImageExportWidthPreset>(860)
const paddingPx = ref<ImageExportPaddingPreset>(40)
const themeMode = ref<ImageExportThemeMode>(resolveThemeFromPreferences())
const estimate = ref<ImageExportEstimate | null>(null)
const estimating = ref(false)
let estimateTimer: ReturnType<typeof setTimeout> | null = null

const docTitle = computed(() => editorStore.currentFile?.filename || 'Inkiva')

const scheduleEstimate = (): void => {
  if (!props.active) return
  if (estimateTimer) clearTimeout(estimateTimer)
  estimating.value = true
  estimateTimer = setTimeout(() => {
    estimateTimer = null
    bus.emit('long-png-estimate-request', {
      options: {
        widthPreset: widthPreset.value,
        paddingPx: paddingPx.value,
        themeMode: themeMode.value,
        dpr: 2
      },
      callback: (res: ImageExportEstimate | null) => {
        estimate.value = res
        estimating.value = false
      }
    })
  }, 180)
}

watch(
  () => [props.active, widthPreset.value, paddingPx.value, themeMode.value] as const,
  ([isActive]) => {
    if (isActive) scheduleEstimate()
  },
  { immediate: true }
)

onMounted(() => {
  themeMode.value = resolveThemeFromPreferences()
})

onBeforeUnmount(() => {
  if (estimateTimer) {
    clearTimeout(estimateTimer)
    estimateTimer = null
  }
})

const executePrimary = (): void => {
  const saved = loadExportSettings()
  const tabId = editorStore.currentFile?.id
  const blockRemoteImages = tabId
    ? editorStore.isRemoteImageBlockingActiveForTab(tabId)
    : Boolean(preferencesStore.blockRemoteImages)

  emit('close-modal')
  showExportProgressToast({
    formatLabel: t('exportCenter.formats.png.name'),
    description: editorStore.currentFile?.filename || 'image.png',
    progressPercent: 50
  })
  bus.emit('export', {
    ...saved,
    type: 'longPng',
    blockRemoteImages,
    imageExportOptions: {
      widthPreset: widthPreset.value,
      paddingPx: paddingPx.value,
      themeMode: themeMode.value,
      dpr: 2
    }
  })
}

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText: t('exportCenter.png.footerHint'),
  isWarning: Boolean(estimate.value?.exceedsWarnThreshold),
  primaryLabel: t('exportCenter.formats.png.action'),
  primaryDisabled: false
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-png-est-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}

.ec-png-est-label {
  color: var(--text-secondary);
}

.ec-png-preview-wrap {
  background: var(--surface-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 20px;
  display: flex;
  justify-content: center;
}

.ec-png-mockup {
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  transition: width var(--motion-normal), padding var(--motion-normal);
}

.ec-png-mockup.is-desktop {
  width: 240px;
}

.ec-png-mockup.is-mobile {
  width: 176px;
}

.ec-png-mockup.is-compact {
  padding: 12px;
}

.ec-png-mockup.is-comfortable {
  padding: 18px;
}

.ec-png-mockup.is-light {
  background: var(--surface-editor);
  color: var(--text-primary);
}

.ec-png-mockup.is-paper {
  background: var(--surface-chrome);
  color: var(--text-primary);
}

.ec-png-mockup.is-dark {
  background: var(--capsule-bg);
  color: var(--capsule-text);
}

.ec-png-mockup__title {
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
}

.ec-png-mockup__desc {
  font-size: 10.5px;
  opacity: 0.78;
  line-height: 1.6;
}

.ec-png-mockup__code {
  margin-top: 10px;
  height: 40px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.ec-png-mockup__line {
  margin-top: 8px;
  height: 7px;
  border-radius: 3px;
  background: currentColor;
  opacity: 0.16;
}

.ec-png-mockup__line.is-long {
  width: 85%;
}

.ec-png-mockup__line.is-short {
  width: 62%;
}
</style>
