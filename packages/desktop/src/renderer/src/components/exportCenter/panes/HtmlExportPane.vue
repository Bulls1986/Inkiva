<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('exportCenter.html.title') }}</h3>
        <p>{{ t('exportCenter.html.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-stack">
      <div class="ec-field">
        <label
          class="ec-field-label"
          for="ec-html-title"
        >
          {{ t('exportSettings.page.pageTitle') }}
        </label>
        <input
          id="ec-html-title"
          v-model="htmlTitle"
          type="text"
          class="ec-input"
          :placeholder="defaultTitle"
          data-testid="ec-html-title-input"
        >
      </div>

      <div class="ec-field">
        <span class="ec-field-label">{{ t('exportCenter.html.readingThemeLabel') }}</span>
        <div
          class="ec-segmented"
          role="radiogroup"
          :aria-label="t('exportCenter.html.readingThemeLabel')"
        >
          <button
            v-for="opt in themeOptions"
            :key="opt.id"
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': htmlReadingTheme === opt.id }"
            :aria-checked="htmlReadingTheme === opt.id"
            @click="htmlReadingTheme = opt.id"
          >
            {{ t(opt.labelKey) }}
          </button>
        </div>
      </div>

      <div
        class="ec-meter-card"
        data-testid="html-self-contained-panel"
      >
        <div class="ec-switch-row">
          <div>
            <div class="ec-switch-title">
              {{ t('exportSettings.htmlSelfContained.toggleTitle') }}
            </div>
            <div class="ec-switch-sub">
              {{ t('exportSettings.htmlSelfContained.toggleSubtitle') }}
            </div>
          </div>
          <button
            type="button"
            class="ec-switch"
            :class="{ 'is-on': selfContainedHtml }"
            role="switch"
            :aria-checked="selfContainedHtml"
            data-testid="html-export-self-contained-checkbox"
            @click="selfContainedHtml = !selfContainedHtml"
          />
        </div>

        <div
          v-if="selfContainedHtml && htmlInspectResult"
          class="ec-size-meter-wrap"
          data-testid="html-export-size-meter"
        >
          <div class="ec-divider" />
          <div class="ec-size-head">
            <span>
              {{ t('exportCenter.html.estimatedSizePrefix') }}
              <strong class="ec-tabular">{{ formatHtmlExportBytes(htmlInspectResult.estimatedTotalBytes) }}</strong>
              ({{ htmlEstimateSummary }})
            </span>
            <span
              class="ec-pill"
              :class="isOversize ? 'ec-pill--warn' : 'ec-pill--ok'"
              data-testid="html-export-size-badge"
            >
              {{ isOversize ? t('exportSettings.htmlSelfContained.oversizeTitle') : t('exportCenter.html.sizeHealthy') }}
            </span>
          </div>
          <div class="ec-meter-track">
            <div
              class="ec-meter-fill"
              :class="isOversize ? 'is-warn' : 'is-ok'"
              :style="{ width: `${sizePercent}%` }"
            />
          </div>
          <div
            v-if="isOversize"
            class="ec-warn-banner"
            role="status"
            data-testid="html-export-size-warning"
          >
            {{ htmlOversizeMessage }}
          </div>
          <details
            v-if="htmlInspectResult.anomalies.length > 0"
            class="ec-anomaly-box"
            data-testid="html-export-anomalies"
            open
          >
            <summary>
              {{ t('exportSettings.htmlSelfContained.anomaliesSummary', { count: htmlInspectResult.anomalies.length }) }}
            </summary>
            <div class="ec-anomaly-list">
              <div
                v-for="item in htmlInspectResult.anomalies"
                :key="`${item.kind}:${item.rawSrc}`"
                class="ec-anomaly-item"
              >
                <span :title="item.displayPath">{{ item.displayPath }}</span>
                <span class="ec-pill ec-pill--warn">{{ anomalyLabel(item.kind) }}</span>
              </div>
            </div>
          </details>
        </div>
        <div
          v-else-if="!selfContainedHtml"
          class="ec-switch-sub"
        >
          {{ t('exportCenter.html.relativePathsHint') }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { loadExportSettings, saveExportSettings } from '@/components/exportSettings/persistence'
import {
  buildHtmlExportInspectRequest,
  formatHtmlExportBytes,
  getHtmlExportMarkdown
} from '@/components/exportSettings/htmlInspect'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import type { HtmlExportAssetAnomalyKind, HtmlExportInspectResult } from '@shared/types/htmlExport'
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

const htmlTitle = ref('')
const htmlReadingTheme = ref<'follow' | 'light' | 'paper' | 'dark'>('follow')
const selfContainedHtml = ref(true)
const htmlInspectResult = ref<HtmlExportInspectResult | null>(null)
let inspectSeq = 0

const themeOptions: Array<{ id: 'follow' | 'light' | 'paper' | 'dark'; labelKey: string }> = [
  { id: 'follow', labelKey: 'exportCenter.html.themeFollow' },
  { id: 'light', labelKey: 'imageExport.themeLight' },
  { id: 'paper', labelKey: 'imageExport.themePaper' },
  { id: 'dark', labelKey: 'imageExport.themeDark' }
]

const defaultTitle = computed(() => editorStore.currentFile?.filename || 'Untitled')

const refreshHtmlInspection = async (): Promise<void> => {
  if (!selfContainedHtml.value) {
    htmlInspectResult.value = null
    return
  }
  const inspectFn = window.htmlExport?.inspect
  if (typeof inspectFn !== 'function') {
    htmlInspectResult.value = null
    return
  }
  const seq = (inspectSeq += 1)
  const file = editorStore.currentFile as { markdown?: string; pathname?: string } | null
  const markdown = getHtmlExportMarkdown(file?.markdown ?? '')
  const req = buildHtmlExportInspectRequest(markdown, file?.pathname ?? null)
  try {
    const res = await inspectFn(req)
    if (seq === inspectSeq) htmlInspectResult.value = res
  } catch {
    if (seq === inspectSeq) htmlInspectResult.value = null
  }
}

watch(
  () => [props.active, selfContainedHtml.value, editorStore.currentFile?.id] as const,
  ([isActive]) => {
    if (isActive) {
      refreshHtmlInspection().catch(() => {})
    }
  },
  { immediate: true }
)

onMounted(() => {
  const saved = loadExportSettings()
  if (typeof saved.htmlTitle === 'string') htmlTitle.value = saved.htmlTitle
  if (typeof saved.selfContainedHtml === 'boolean') selfContainedHtml.value = saved.selfContainedHtml
})

watch([htmlTitle, selfContainedHtml], () => {
  const saved = loadExportSettings()
  saveExportSettings({
    ...saved,
    htmlTitle: htmlTitle.value,
    selfContainedHtml: selfContainedHtml.value
  })
})

const isOversize = computed(() =>
  Boolean(htmlInspectResult.value?.singleImageOver10Mb || htmlInspectResult.value?.totalOver25Mb)
)

const sizePercent = computed(() => {
  const bytes = htmlInspectResult.value?.estimatedTotalBytes ?? 0
  return Math.min(100, Math.max(6, Math.round((bytes / (10 * 1024 * 1024)) * 100)))
})

const htmlEstimateSummary = computed(() => {
  const res = htmlInspectResult.value
  if (!res) return ''
  return t('exportSettings.htmlSelfContained.sizeSummary', {
    images: res.localImageCount,
    mermaid: res.mermaidCount,
    mathSuffix: res.hasMath ? t('exportSettings.htmlSelfContained.mathSuffix') : ''
  })
})

const htmlOversizeMessage = computed(() => {
  const res = htmlInspectResult.value
  if (!res) return ''
  const parts: string[] = []
  if (res.singleImageOver10Mb) {
    parts.push(
      t('exportSettings.htmlSelfContained.oversizeSingleDetail', {
        name: res.maxSingleImageName ?? 'image',
        size: formatHtmlExportBytes(res.maxSingleImageBytes)
      })
    )
  }
  if (res.totalOver25Mb) {
    parts.push(
      t('exportSettings.htmlSelfContained.oversizeTotalDetail', {
        size: formatHtmlExportBytes(res.estimatedTotalBytes)
      })
    )
  }
  parts.push(t('exportSettings.htmlSelfContained.oversizeAdvice'))
  return parts.join(' ')
})

const anomalyLabel = (kind: HtmlExportAssetAnomalyKind): string => {
  if (kind === 'missing') return t('exportSettings.htmlSelfContained.anomalyMissing')
  if (kind === 'remote') return t('exportSettings.htmlSelfContained.anomalyRemote')
  return t('exportSettings.htmlSelfContained.anomalyPlantuml')
}

const executePrimary = (): void => {
  const saved = loadExportSettings()
  const tabId = editorStore.currentFile?.id
  const blockRemoteImages = tabId
    ? editorStore.isRemoteImageBlockingActiveForTab(tabId)
    : Boolean(preferencesStore.blockRemoteImages)

  const resolvedTheme =
    htmlReadingTheme.value === 'follow'
      ? (typeof saved.theme === 'string' && saved.theme !== 'default' ? saved.theme : null)
      : null

  emit('close-modal')
  showExportProgressToast({
    formatLabel: t('exportCenter.formats.html.name'),
    description: editorStore.currentFile?.filename || 'document.html',
    progressPercent: 55
  })
  bus.emit('export', {
    ...saved,
    type: 'styledHtml',
    htmlTitle: htmlTitle.value || defaultTitle.value,
    selfContained: selfContainedHtml.value,
    theme: resolvedTheme,
    blockRemoteImages
  })
}

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText: selfContainedHtml.value
    ? t('exportSettings.htmlSelfContained.footerHint')
    : t('exportCenter.html.relativePathsHint'),
  isWarning: isOversize.value,
  primaryLabel: selfContainedHtml.value
    ? t('exportCenter.formats.html.action')
    : t('exportSettings.export'),
  primaryDisabled: false
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-size-meter-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ec-size-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-primary);
}

.ec-anomaly-box {
  font-size: 12px;
  color: var(--text-secondary);
}

.ec-anomaly-box summary {
  cursor: pointer;
  font-weight: 500;
}

.ec-anomaly-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.ec-anomaly-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ec-anomaly-item > span:first-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
