<template>
  <div class="ec-pdf-pane">
    <div
      class="ec-pdf-preview-col"
      data-testid="pdf-preview-status"
      :data-status="autoPreview.effectivePreviewStatus.value"
      :data-events="previewState.events.join(',')"
      :data-resources="previewState.resources.length"
      :data-missing-count="effectiveMissingCount"
    >
      <PdfPreviewPanel
        class="ec-pdf-preview-inner"
        :can-generate="autoPreview.canGenerate.value"
        :preparing="autoPreview.isPreparingPreview.value"
        :teardown-on-unmount="false"
        @generate-preview="handleGeneratePreview"
        @jump-to-settings="handleJumpToSettings"
        @locate-editor="handleLocateEditor"
      />
      <p
        v-if="previewState.error"
        class="ec-pdf-error-bar"
        data-testid="pdf-preview-error"
        role="alert"
      >
        {{ previewState.error }}
      </p>
      <p
        v-if="previewState.layoutProblem"
        class="ec-pdf-warn-bar"
        data-testid="pdf-preview-layout-warning"
        :data-problem="previewState.layoutProblem"
      >
        {{ t('exportSettings.headerFooter.pageNumberLayoutBlocked') }}
      </p>
      <div
        v-if="showRemoteImageWarning"
        class="ec-remote-warn-banner"
        role="status"
        data-testid="pdf-remote-image-warning"
      >
        <div class="ec-remote-warn-copy">
          <strong>{{ remoteWarningTitle }}</strong>
          <span>{{ remoteWarningDetail }}</span>
        </div>
        <div class="ec-remote-warn-actions">
          <button
            type="button"
            class="ec-btn ec-btn--xs ec-btn--primary"
            data-testid="remote-image-action-btn"
            :disabled="remotePrimaryActionDisabled"
            @click="handleRemoteWarningPrimaryAction"
          >
            {{ remotePrimaryActionLabel }}
          </button>
          <button
            type="button"
            class="ec-btn ec-btn--xs"
            data-testid="remote-image-continue-btn"
            @click="remoteWarningDismissed = true"
          >
            {{ t('exportSettings.remoteWarning.continueBtn') }}
          </button>
        </div>
      </div>
    </div>

    <div
      ref="settingsColRef"
      class="ec-pdf-settings-col"
    >
      <div class="ec-field">
        <label
          class="ec-field-label"
          for="ec-pdf-theme-select"
        >
          {{ t('exportSettings.theme.theme') }}
        </label>
        <select
          id="ec-pdf-theme-select"
          v-model="theme"
          class="ec-select"
          data-testid="ec-pdf-theme-select"
        >
          <option
            v-for="item in themeList"
            :key="item.value"
            :value="item.value"
          >
            {{ item.label }}
          </option>
        </select>
      </div>

      <div class="ec-field">
        <span class="ec-field-label">{{ t('exportSettings.page.pageSize') }}</span>
        <div
          class="ec-segmented"
          role="radiogroup"
          :aria-label="t('exportSettings.page.pageSize')"
          data-testid="pdf-paper-preset-group"
        >
          <button
            v-for="preset in paperQuickPresets"
            :key="preset"
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': pageSize === preset && !showMorePaperDrawer }"
            :aria-checked="pageSize === preset && !showMorePaperDrawer"
            :data-testid="`pdf-paper-preset-${preset.toLowerCase()}`"
            @click="selectPaperQuickPreset(preset)"
          >
            {{ preset }}
          </button>
          <button
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': showMorePaperSelect }"
            :aria-checked="showMorePaperSelect"
            data-testid="pdf-paper-preset-more"
            @click="showMorePaperDrawer = !showMorePaperDrawer"
          >
            {{ morePaperButtonLabel }}
          </button>
        </div>
        <select
          v-if="showMorePaperSelect"
          class="ec-select"
          data-testid="pdf-paper-more-select"
          :value="pageSize"
          :aria-label="t('exportSettings.page.pageSize')"
          @change="handlePaperDropdownChange(($event.target as HTMLSelectElement).value)"
        >
          <option
            v-for="item in morePageSizeList"
            :key="item.value"
            :value="item.value"
          >
            {{ item.label }}
          </option>
        </select>
        <div
          v-if="pageSize === 'custom'"
          class="ec-two-col-equal"
        >
          <div class="ec-field">
            <label
              class="ec-field-label"
              for="ec-pdf-width"
            >
              {{ t('exportSettings.page.pageWidth') }}
            </label>
            <input
              id="ec-pdf-width"
              v-model.number="pageSizeWidth"
              type="number"
              min="100"
              class="ec-input ec-tabular"
            >
          </div>
          <div class="ec-field">
            <label
              class="ec-field-label"
              for="ec-pdf-height"
            >
              {{ t('exportSettings.page.pageHeight') }}
            </label>
            <input
              id="ec-pdf-height"
              v-model.number="pageSizeHeight"
              type="number"
              min="100"
              class="ec-input ec-tabular"
            >
          </div>
        </div>
      </div>

      <div class="ec-field">
        <span class="ec-field-label">{{ t('exportSettings.page.orientation') }}</span>
        <div
          class="ec-segmented"
          role="radiogroup"
          :aria-label="t('exportSettings.page.orientation')"
        >
          <button
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': !isLandscape }"
            :aria-checked="!isLandscape"
            @click="isLandscape = false"
          >
            {{ t('exportSettings.page.portrait') }}
          </button>
          <button
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': isLandscape }"
            :aria-checked="isLandscape"
            @click="isLandscape = true"
          >
            {{ t('exportSettings.page.landscape') }}
          </button>
        </div>
      </div>

      <div class="ec-field">
        <span class="ec-field-label">{{ t('exportSettings.page.marginPresetLabel') }}</span>
        <div
          class="ec-segmented"
          role="radiogroup"
          :aria-label="t('exportSettings.page.marginPresetLabel')"
          data-testid="pdf-margin-preset-group"
        >
          <button
            v-for="preset in marginPresetOptions"
            :key="preset.key"
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': activeMarginPreset === preset.key }"
            :aria-checked="activeMarginPreset === preset.key"
            :data-testid="`pdf-margin-preset-${preset.key}`"
            @click="selectMarginPreset(preset.key)"
          >
            {{ t(preset.labelKey) }}
          </button>
        </div>
        <div class="ec-margin-grid">
          <div class="ec-margin-item">
            <label for="ec-margin-top">{{ t('exportSettings.page.marginTop') }}</label>
            <input
              id="ec-margin-top"
              v-model.number="pageMarginTop"
              type="number"
              min="0"
              max="100"
              class="ec-input ec-tabular"
              :aria-invalid="marginInvalidFlags.top"
              @input="onMarginInput('top', pageMarginTop)"
              @blur="onMarginBlur('top')"
            >
          </div>
          <div class="ec-margin-item">
            <label for="ec-margin-bottom">{{ t('exportSettings.page.marginBottom') }}</label>
            <input
              id="ec-margin-bottom"
              v-model.number="pageMarginBottom"
              type="number"
              min="0"
              max="100"
              class="ec-input ec-tabular"
              :aria-invalid="marginInvalidFlags.bottom"
              @input="onMarginInput('bottom', pageMarginBottom)"
              @blur="onMarginBlur('bottom')"
            >
          </div>
          <div class="ec-margin-item">
            <label for="ec-margin-left">{{ t('exportSettings.page.marginLeft') }}</label>
            <input
              id="ec-margin-left"
              v-model.number="pageMarginLeft"
              type="number"
              min="0"
              max="100"
              class="ec-input ec-tabular"
              :aria-invalid="marginInvalidFlags.left"
              @input="onMarginInput('left', pageMarginLeft)"
              @blur="onMarginBlur('left')"
            >
          </div>
          <div class="ec-margin-item">
            <label for="ec-margin-right">{{ t('exportSettings.page.marginRight') }}</label>
            <input
              id="ec-margin-right"
              v-model.number="pageMarginRight"
              type="number"
              min="0"
              max="100"
              class="ec-input ec-tabular"
              :aria-invalid="marginInvalidFlags.right"
              @input="onMarginInput('right', pageMarginRight)"
              @blur="onMarginBlur('right')"
            >
          </div>
        </div>
        <p
          v-if="hasInvalidMargin"
          class="ec-field-error"
          data-testid="pdf-margin-validation"
          role="alert"
        >
          {{ t('exportSettings.page.marginRangeError') }}
        </p>
      </div>

      <div class="ec-divider" />

      <div class="ec-field">
        <span class="ec-field-label">{{ t('exportSettings.headerFooter.presetLabel') }}</span>
        <div
          class="ec-segmented"
          role="radiogroup"
          :aria-label="t('exportSettings.headerFooter.presetLabel')"
          data-testid="pdf-hf-preset-group"
        >
          <button
            v-for="preset in headerFooterPresetOptions"
            :key="preset.key"
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': activeHeaderFooterPreset === preset.key }"
            :aria-checked="activeHeaderFooterPreset === preset.key"
            :data-testid="`pdf-hf-preset-${preset.key}`"
            @click="selectHeaderFooterPreset(preset.key)"
          >
            {{ t(preset.labelKey) }}
          </button>
        </div>
      </div>

      <div class="ec-switch-row">
        <div>
          <div class="ec-switch-title">
            {{ t('exportSettings.headerFooter.showPageNumber') }}
          </div>
          <div class="ec-switch-sub">
            {{ t('exportSettings.headerFooter.pageNumberHint') }}
          </div>
        </div>
        <button
          type="button"
          class="ec-switch"
          :class="{ 'is-on': showPageNumber }"
          role="switch"
          :aria-checked="showPageNumber"
          data-testid="pdf-show-page-numbers-toggle"
          @click="showPageNumber = !showPageNumber"
        />
      </div>

      <div class="ec-switch-row">
        <div>
          <div class="ec-switch-title">
            {{ t('exportSettings.page.avoidCodeAndTableSplit') }}
          </div>
        </div>
        <button
          type="button"
          class="ec-switch"
          :class="{ 'is-on': avoidPageBreakInside }"
          role="switch"
          :aria-checked="avoidPageBreakInside"
          data-testid="pdf-avoid-split-toggle"
          @click="avoidPageBreakInside = !avoidPageBreakInside"
        />
      </div>

      <div class="ec-switch-row">
        <div>
          <div class="ec-switch-title">
            {{ t('exportSettings.autoNumberingHeadings') }}
          </div>
        </div>
        <button
          type="button"
          class="ec-switch"
          :class="{ 'is-on': autoNumberingHeadings }"
          role="switch"
          :aria-checked="autoNumberingHeadings"
          @click="autoNumberingHeadings = !autoNumberingHeadings"
        />
      </div>

      <div class="ec-switch-row">
        <div>
          <div class="ec-switch-title">
            {{ t('exportSettings.showFrontMatter') }}
          </div>
        </div>
        <button
          type="button"
          class="ec-switch"
          :class="{ 'is-on': showFrontMatter }"
          role="switch"
          :aria-checked="showFrontMatter"
          @click="showFrontMatter = !showFrontMatter"
        />
      </div>

      <details
        class="ec-advanced-details"
        data-testid="ec-pdf-advanced-details"
      >
        <summary>{{ t('exportCenter.pdf.advancedOptions') }}</summary>
        <div class="ec-advanced-body">
          <div class="ec-field">
            <label
              class="ec-field-label"
              for="ec-pdf-footer-type"
            >
              {{ t('exportSettings.headerFooter.footerType') }}
            </label>
            <select
              id="ec-pdf-footer-type"
              v-model.number="footerType"
              class="ec-select"
              data-testid="ec-pdf-footer-type"
            >
              <option
                v-for="opt in headerFooterTypeList"
                :key="opt.value"
                :value="opt.value"
              >
                {{ opt.label }}
              </option>
            </select>
          </div>
          <div
            v-if="footerType === 2"
            class="ec-field"
          >
            <label
              class="ec-field-label"
              for="ec-pdf-footer-left"
            >
              {{ t('exportSettings.headerFooter.leftFooterText') }}
            </label>
            <input
              id="ec-pdf-footer-left"
              v-model="footerTextLeft"
              type="text"
              class="ec-input"
              data-testid="ec-pdf-footer-left"
            >
          </div>
          <div
            v-if="footerType !== 0"
            class="ec-field"
          >
            <label
              class="ec-field-label"
              for="ec-pdf-footer-center"
            >
              {{ t('exportSettings.headerFooter.mainFooterText') }}
            </label>
            <input
              id="ec-pdf-footer-center"
              v-model="footerTextCenter"
              type="text"
              class="ec-input"
              data-testid="ec-pdf-footer-center"
            >
          </div>
          <div
            v-if="footerType === 2"
            class="ec-field"
          >
            <label
              class="ec-field-label"
              for="ec-pdf-footer-right"
            >
              {{ t('exportSettings.headerFooter.rightFooterText') }}
            </label>
            <input
              id="ec-pdf-footer-right"
              v-model="footerTextRight"
              type="text"
              class="ec-input"
              data-testid="ec-pdf-footer-right"
            >
          </div>
          <div class="ec-switch-row">
            <div class="ec-switch-title">
              {{ t('exportSettings.headerFooter.customizeStyle') }}
            </div>
            <button
              type="button"
              class="ec-switch"
              :class="{ 'is-on': headerFooterCustomize }"
              role="switch"
              :aria-checked="headerFooterCustomize"
              data-testid="ec-pdf-hf-customize-toggle"
              @click="headerFooterCustomize = !headerFooterCustomize"
            />
          </div>
          <template v-if="headerFooterCustomize">
            <div class="ec-switch-row">
              <div class="ec-switch-title">
                {{ t('exportSettings.headerFooter.allowStyled') }}
              </div>
              <button
                type="button"
                class="ec-switch"
                :class="{ 'is-on': headerFooterStyled }"
                role="switch"
                :aria-checked="headerFooterStyled"
                data-testid="ec-pdf-hf-styled-toggle"
                @click="headerFooterStyled = !headerFooterStyled"
              />
            </div>
            <div class="ec-field">
              <label
                class="ec-field-label"
                for="ec-pdf-hf-font-size"
              >
                {{ t('exportSettings.headerFooter.fontSize') }}
              </label>
              <input
                id="ec-pdf-hf-font-size"
                v-model.number="headerFooterFontSize"
                type="number"
                min="8"
                max="20"
                class="ec-input ec-tabular"
                data-testid="ec-pdf-hf-font-size"
              >
            </div>
          </template>
          <div class="ec-divider" />
          <div class="ec-field">
            <label
              class="ec-field-label"
              for="ec-pdf-toc-title"
            >
              {{ t('exportSettings.toc.title') }}
            </label>
            <input
              id="ec-pdf-toc-title"
              v-model="tocTitle"
              type="text"
              class="ec-input"
            >
          </div>
          <div class="ec-switch-row">
            <div class="ec-switch-title">
              {{ t('exportSettings.toc.includeTopHeading') }}
            </div>
            <button
              type="button"
              class="ec-switch"
              :class="{ 'is-on': tocIncludeTopHeading }"
              role="switch"
              :aria-checked="tocIncludeTopHeading"
              @click="tocIncludeTopHeading = !tocIncludeTopHeading"
            />
          </div>
          <div class="ec-switch-row">
            <div class="ec-switch-title">
              {{ t('exportSettings.style.overwriteThemeFont') }}
            </div>
            <button
              type="button"
              class="ec-switch"
              :class="{ 'is-on': fontSettingsOverwrite }"
              role="switch"
              :aria-checked="fontSettingsOverwrite"
              @click="fontSettingsOverwrite = !fontSettingsOverwrite"
            />
          </div>
          <div
            v-if="fontSettingsOverwrite"
            class="ec-two-col-equal"
          >
            <div class="ec-field">
              <label
                class="ec-field-label"
                for="ec-pdf-font-size"
              >
                {{ t('exportSettings.style.fontSize') }}
              </label>
              <input
                id="ec-pdf-font-size"
                v-model.number="fontSize"
                type="number"
                min="8"
                max="32"
                class="ec-input ec-tabular"
              >
            </div>
            <div class="ec-field">
              <label
                class="ec-field-label"
                for="ec-pdf-line-height"
              >
                {{ t('exportSettings.style.lineHeight') }}
              </label>
              <input
                id="ec-pdf-line-height"
                v-model.number="lineHeight"
                type="number"
                min="1"
                max="2"
                step="0.1"
                class="ec-input ec-tabular"
              >
            </div>
          </div>
        </div>
      </details>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import PdfPreviewPanel from '@/components/exportSettings/PdfPreviewPanel.vue'
import { getExportThemeList, getHeaderFooterTypes, getMorePageSizeList } from '@/components/exportSettings/exportOptions'
import {
  hasSavedPdfExportHistory,
  loadExportSettings,
  markPdfExportHistorySaved,
  saveExportSettings
} from '@/components/exportSettings/persistence'
import {
  MARGIN_PRESETS,
  PAPER_SIZE_QUICK_PRESETS,
  applyHeaderFooterPreset,
  resolveHeaderFooterPreset,
  resolveMarginPreset,
  type HeaderFooterPresetKey,
  type MarginPresetKey,
  type PaperSizePresetKey
} from '@/components/exportSettings/presets'
import { resolveInitialPageNumbers } from '@/components/exportSettings/pageNumberDefault'
import { countRemoteImagesInMarkdown, getHtmlExportMarkdown } from '@/components/exportSettings/htmlInspect'
import { pdfPreviewSession } from '@/services/pdfPreviewRuntime'
import type { PdfPreviewSaveOutcome } from '@/services/pdfPreviewSession'
import {
  cancelPendingPdfPreviewRequests,
  requestPdfPreviewFromEditor
} from '@/services/pdfPreviewContentProvider'
import { computeSettingsVersion } from '@/services/export/previewVersions'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import type { PdfPreviewMissingImageSummary, RemoteImagePolicy } from '@shared/types/pdfPreview'
import { usePdfAutoPreview } from '../usePdfAutoPreview'
import { showExportSuccessToast } from '../useExportBackgroundToast'
import type { ExportCenterFooterContext } from '../types'

const props = defineProps<{
  modalOpen: boolean
  active: boolean
  hiddenForNativeSave: boolean
  repeatExport?: boolean
  initialPageNumbers?: boolean
}>()

const emit = defineEmits<{
  'update:hiddenForNativeSave': [hidden: boolean]
  'close-modal': []
}>()

const { t, te, locale } = useI18n()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const previewState = pdfPreviewSession.state
const settingsColRef = ref<HTMLElement | null>(null)

const pageSize = ref('A4')
const pageSizeWidth = ref(210)
const pageSizeHeight = ref(297)
const isLandscape = ref(false)
const pageMarginTop = ref(20)
const pageMarginRight = ref(20)
const pageMarginBottom = ref(20)
const pageMarginLeft = ref(20)
const showMorePaperDrawer = ref(false)
const avoidPageBreakInside = ref(true)
const fontSettingsOverwrite = ref(false)
const fontFamily = ref('Default')
const fontSize = ref(14)
const lineHeight = ref(1.5)
const autoNumberingHeadings = ref(false)
const showFrontMatter = ref(false)
const theme = ref('default')
const themeList = ref(getExportThemeList())
const headerFooterTypeList = ref(getHeaderFooterTypes())
const morePageSizeList = ref(getMorePageSizeList())
const themesLoaded = ref(false)
const headerType = ref(0)
const headerTextLeft = ref('')
const headerTextCenter = ref('')
const headerTextRight = ref('')
const footerType = ref(0)
const footerTextLeft = ref('')
const footerTextCenter = ref('')
const footerTextRight = ref('')
const headerFooterCustomize = ref(false)
const headerFooterStyled = ref(true)
const headerFooterFontSize = ref(12)
const tocTitle = ref('')
const tocIncludeTopHeading = ref(true)
const showPageNumber = ref(false)
const remoteImagePolicy = ref<RemoteImagePolicy>('respect')
const remoteWarningDismissed = ref(false)
const isOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true)
const hasPdfHistory = ref(hasSavedPdfExportHistory())
let dialogSession = 0

const marginInvalidFlags = reactive({
  top: false,
  bottom: false,
  left: false,
  right: false
})

const hasInvalidMargin = computed(
  () =>
    marginInvalidFlags.top ||
    marginInvalidFlags.bottom ||
    marginInvalidFlags.left ||
    marginInvalidFlags.right
)

const persistableSettings: Record<string, Ref<unknown>> = {
  pageSize,
  pageSizeWidth,
  pageSizeHeight,
  isLandscape,
  pageMarginTop,
  pageMarginRight,
  pageMarginBottom,
  pageMarginLeft,
  fontSettingsOverwrite,
  fontFamily,
  fontSize,
  lineHeight,
  autoNumberingHeadings,
  showFrontMatter,
  theme,
  headerType,
  headerTextLeft,
  headerTextCenter,
  headerTextRight,
  footerType,
  footerTextLeft,
  footerTextCenter,
  footerTextRight,
  headerFooterCustomize,
  headerFooterStyled,
  headerFooterFontSize,
  avoidPageBreakInside,
  tocTitle,
  tocIncludeTopHeading
}

const restoreExportSettings = (): void => {
  const saved = loadExportSettings()
  for (const [key, settingRef] of Object.entries(persistableSettings)) {
    if (key in saved) settingRef.value = saved[key]
  }
}

watch(Object.values(persistableSettings), () => {
  saveExportSettings(
    Object.fromEntries(
      Object.entries(persistableSettings).map(([key, settingRef]) => [key, settingRef.value])
    )
  )
})

const isRemoteImageBlockingActive = computed(() => {
  const tabId = editorStore.currentFile?.id
  if (tabId) return editorStore.isRemoteImageBlockingActiveForTab(tabId)
  return Boolean(preferencesStore.blockRemoteImages)
})

const collectOptions = (): Record<string, unknown> => {
  const options: Record<string, unknown> = {
    type: 'pdf',
    reuseLastPath: Boolean(props.repeatExport),
    pageSize: pageSize.value,
    pageSizeWidth: pageSizeWidth.value,
    pageSizeHeight: pageSizeHeight.value,
    isLandscape: isLandscape.value,
    pageMarginTop: pageMarginTop.value,
    pageMarginRight: pageMarginRight.value,
    pageMarginBottom: pageMarginBottom.value,
    pageMarginLeft: pageMarginLeft.value,
    avoidPageBreakInside: avoidPageBreakInside.value,
    autoNumberingHeadings: autoNumberingHeadings.value,
    showFrontMatter: showFrontMatter.value,
    theme: theme.value === 'default' ? null : theme.value,
    tocTitle: tocTitle.value,
    tocIncludeTopHeading: tocIncludeTopHeading.value,
    remoteImagePolicy: remoteImagePolicy.value,
    blockRemoteImages: isRemoteImageBlockingActive.value && remoteImagePolicy.value !== 'allow-once'
  }
  if (fontSettingsOverwrite.value) {
    Object.assign(options, {
      fontSize: fontSize.value,
      lineHeight: lineHeight.value,
      fontFamily: fontFamily.value === 'Default' ? null : fontFamily.value
    })
  }
  if (headerType.value !== 0) {
    Object.assign(options, {
      header: {
        type: headerType.value,
        left: headerTextLeft.value,
        center: headerTextCenter.value,
        right: headerTextRight.value
      }
    })
  }
  if (footerType.value !== 0) {
    Object.assign(options, {
      footer: {
        type: footerType.value,
        left: footerTextLeft.value,
        center: footerTextCenter.value,
        right: footerTextRight.value
      }
    })
  }
  if (headerFooterCustomize.value) {
    Object.assign(options, {
      headerFooterStyled: headerFooterStyled.value,
      headerFooterFontSize: headerFooterFontSize.value
    })
  }
  if (showPageNumber.value) {
    Object.assign(options, {
      pageNumbers: true,
      pageNumberPattern: t('exportSettings.headerFooter.pageNumberPattern')
    })
  }
  return options
}

const currentDocumentVersion = (): string | null => {
  const id = editorStore.currentFile?.id
  if (!id) return null
  return `${id}:${documentRevisionSnapshots.currentRevision(id)}`
}

const autoPreview = usePdfAutoPreview({
  isModalOpen: () => props.modalOpen,
  isPdfTabActive: () => props.active,
  isHiddenForNativeSave: () => props.hiddenForNativeSave,
  hasInvalidMargin: () => hasInvalidMargin.value,
  collectOptions,
  getDocumentVersion: currentDocumentVersion,
  session: pdfPreviewSession,
  requestPreview: requestPdfPreviewFromEditor,
  cancelPendingRequests: cancelPendingPdfPreviewRequests
})

watch(autoPreview.previewSettingsVersion, (next) => {
  autoPreview.onSettingsVersionChanged(next)
})

watch(
  () => editorStore.currentFile?.id,
  (nextId, prevId) => {
    if (!props.modalOpen || nextId === prevId) return
    if (previewState.versions || previewState.status !== 'idle') {
      pdfPreviewSession.invalidate('document')
    }
    if (props.active) {
      autoPreview.scheduleAutoPreview(120)
    }
  }
)

const paperQuickPresets = PAPER_SIZE_QUICK_PRESETS
const isMorePaperSize = computed(
  () => !paperQuickPresets.includes(pageSize.value as PaperSizePresetKey)
)
const showMorePaperSelect = computed(
  () => showMorePaperDrawer.value || isMorePaperSize.value
)
const morePaperButtonLabel = computed(() => {
  if (!isMorePaperSize.value) {
    if (te('exportSettings.options.pageSizes.more')) {
      return t('exportSettings.options.pageSizes.more')
    }
    return String(locale.value || '').toLowerCase().startsWith('zh') ? '更多…' : 'More…'
  }
  if (pageSize.value === 'custom') return t('exportSettings.options.pageSizes.custom')
  return pageSize.value
})
const selectPaperQuickPreset = (preset: PaperSizePresetKey): void => {
  showMorePaperDrawer.value = false
  pageSize.value = preset
}
const handlePaperDropdownChange = (value: string): void => {
  pageSize.value = value
  if (paperQuickPresets.includes(value as PaperSizePresetKey)) {
    showMorePaperDrawer.value = false
  }
}

const marginPresetOptions: Array<{ key: MarginPresetKey; labelKey: string }> = [
  { key: 'compact', labelKey: 'exportSettings.page.marginCompact' },
  { key: 'standard', labelKey: 'exportSettings.page.marginStandard' },
  { key: 'wide', labelKey: 'exportSettings.page.marginWide' }
]
const activeMarginPreset = computed(() =>
  resolveMarginPreset({
    top: pageMarginTop.value,
    right: pageMarginRight.value,
    bottom: pageMarginBottom.value,
    left: pageMarginLeft.value
  })
)
const selectMarginPreset = (key: MarginPresetKey): void => {
  const preset = MARGIN_PRESETS[key]
  pageMarginTop.value = preset.top
  pageMarginRight.value = preset.right
  pageMarginBottom.value = preset.bottom
  pageMarginLeft.value = preset.left
  marginInvalidFlags.top = false
  marginInvalidFlags.right = false
  marginInvalidFlags.bottom = false
  marginInvalidFlags.left = false
}

const onMarginInput = (edge: keyof typeof marginInvalidFlags, raw: number): void => {
  marginInvalidFlags[edge] = typeof raw !== 'number' || Number.isNaN(raw) || raw < 0 || raw > 100
}
const onMarginBlur = (edge: keyof typeof marginInvalidFlags): void => {
  const map = {
    top: pageMarginTop,
    bottom: pageMarginBottom,
    left: pageMarginLeft,
    right: pageMarginRight
  }
  const val = map[edge].value
  if (typeof val !== 'number' || Number.isNaN(val) || val < 0) map[edge].value = 0
  else if (val > 100) map[edge].value = 100
  marginInvalidFlags[edge] = false
}

const headerFooterPresetOptions: Array<{ key: HeaderFooterPresetKey; labelKey: string }> = [
  { key: 'none', labelKey: 'exportSettings.headerFooter.presetNone' },
  { key: 'minimalPage', labelKey: 'exportSettings.headerFooter.presetMinimalPage' },
  { key: 'titleAndPage', labelKey: 'exportSettings.headerFooter.presetTitleAndPage' },
  { key: 'academic', labelKey: 'exportSettings.headerFooter.presetAcademic' }
]
const activeHeaderFooterPreset = computed(() =>
  resolveHeaderFooterPreset({
    headerType: headerType.value,
    headerTextLeft: headerTextLeft.value,
    headerTextCenter: headerTextCenter.value,
    headerTextRight: headerTextRight.value,
    footerType: footerType.value,
    footerTextLeft: footerTextLeft.value,
    footerTextCenter: footerTextCenter.value,
    footerTextRight: footerTextRight.value,
    showPageNumber: showPageNumber.value
  })
)
const selectHeaderFooterPreset = (key: HeaderFooterPresetKey): void => {
  const values = applyHeaderFooterPreset(key)
  headerType.value = values.headerType
  headerTextLeft.value = values.headerTextLeft
  headerTextCenter.value = values.headerTextCenter
  headerTextRight.value = values.headerTextRight
  footerType.value = values.footerType
  footerTextLeft.value = values.footerTextLeft
  footerTextCenter.value = values.footerTextCenter
  footerTextRight.value = values.footerTextRight
  showPageNumber.value = values.showPageNumber
  if (typeof values.headerFooterCustomize === 'boolean') {
    headerFooterCustomize.value = values.headerFooterCustomize
  }
  if (typeof values.headerFooterStyled === 'boolean') {
    headerFooterStyled.value = values.headerFooterStyled
  }
}

const effectiveMissingCount = computed(() => {
  if (previewState.missingImageCount > 0) return previewState.missingImageCount
  if (previewState.missingImages.length > 0) return previewState.missingImages.length
  return previewState.missingResources.length
})
const remoteMissingImages = computed<PdfPreviewMissingImageSummary[]>(() =>
  (previewState.missingImages ?? []).filter(
    (item) =>
      item.isRemote === true ||
      item.reason === 'offline-or-failed' ||
      item.reason === 'privacy-blocked'
  )
)
const exportBlockedRemoteImageCount = computed(() => {
  const tabId = editorStore.currentFile?.id
  if (
    !tabId ||
    !preferencesStore.blockRemoteImages ||
    editorStore.temporarilyAllowedRemoteImageTabs[tabId] ||
    remoteImagePolicy.value === 'allow-once'
  ) {
    return 0
  }
  const editorBlocked = editorStore.blockedRemoteImagesByTab[tabId]?.length ?? 0
  const sourceRemote = countRemoteImagesInMarkdown(
    getHtmlExportMarkdown(editorStore.currentFile?.markdown ?? '')
  )
  return Math.max(editorBlocked, sourceRemote)
})
const hasPrivacyBlockedImages = computed(
  () =>
    remoteMissingImages.value.some((item) => item.reason === 'privacy-blocked') ||
    exportBlockedRemoteImageCount.value > 0
)
const showRemoteImageWarning = computed(() => {
  if (remoteWarningDismissed.value) return false
  return (
    ((previewState.status === 'ready' || previewState.status === 'saved') &&
      remoteMissingImages.value.length > 0) ||
    exportBlockedRemoteImageCount.value > 0
  )
})
const remoteUnloadedCount = computed(() =>
  previewState.status === 'ready' || previewState.status === 'saved'
    ? Math.max(remoteMissingImages.value.length, exportBlockedRemoteImageCount.value)
    : exportBlockedRemoteImageCount.value
)
const remoteWarningTitle = computed(() =>
  hasPrivacyBlockedImages.value
    ? t('exportSettings.remoteWarning.privacyTitle', { count: remoteUnloadedCount.value })
    : t('exportSettings.remoteWarning.offlineTitle', { count: remoteUnloadedCount.value })
)
const remoteWarningDetail = computed(() => {
  if (hasPrivacyBlockedImages.value) return t('exportSettings.remoteWarning.privacyDetail')
  if (!isOnline.value) return t('exportSettings.remoteWarning.offlineNetworkDetail')
  return t('exportSettings.remoteWarning.failedDetail')
})
const remotePrimaryActionDisabled = computed(
  () => !isOnline.value || autoPreview.isBusy.value
)
const remotePrimaryActionLabel = computed(() =>
  hasPrivacyBlockedImages.value
    ? t('exportSettings.remoteWarning.allowOnceBtn')
    : t('exportSettings.remoteWarning.retryBtn')
)
const handleRemoteWarningPrimaryAction = (): void => {
  if (remotePrimaryActionDisabled.value) return
  if (hasPrivacyBlockedImages.value) {
    remoteImagePolicy.value = 'allow-once'
    const tabId = editorStore.currentFile?.id
    if (tabId) editorStore.allowRemoteImagesForTab(tabId)
  }
  handleGeneratePreview()
}

const handleGeneratePreview = (): void => {
  autoPreview.triggerPreviewRequest('manual')
}
const handleJumpToSettings = (): void => {
  settingsColRef.value?.scrollIntoView({ block: 'start' })
}
const handleLocateEditor = (item: PdfPreviewMissingImageSummary): void => {
  autoPreview.onCancelAndClose()
  emit('close-modal')
  nextTick(() => {
    bus.emit('locate-export-image-in-editor', {
      index: item.index,
      alt: item.alt,
      displayName: item.displayName
    })
  }).catch(() => {})
}

const loadThemesFromDisk = async (): Promise<void> => {
  const userDataPath = (window as unknown as { inkiva?: { paths?: { userDataPath?: string } } })
    .inkiva?.paths?.userDataPath
  if (!userDataPath) return
  const themeDir = window.path.join(userDataPath, 'themes/export')
  if (!(await window.fileUtils.isDirectory(themeDir))) return
  let filenames: string[]
  try {
    filenames = await window.fileUtils.readdir(themeDir)
  } catch {
    return
  }
  for (const filename of filenames) {
    if (!/.+\.css$/i.test(filename)) continue
    const fullname = window.path.join(themeDir, filename)
    if (!(await window.fileUtils.isFile(fullname))) continue
    try {
      const buf = await window.fileUtils.readFile(fullname)
      const content = buf instanceof Uint8Array ? new TextDecoder('utf-8').decode(buf) : String(buf)
      const match = content.match(/^(?:\/\*+[ \t]*([A-z0-9 -]+)[ \t]*(?:\*+\/|[\n\r])?)/)
      const label = match?.[1] ?? filename
      if (!themeList.value.some((item) => item.value === filename)) {
        themeList.value.push({ value: filename, label })
      }
    } catch {
      // ignore unreadable theme file
    }
  }
}

const executePrimary = async (): Promise<void> => {
  const documentVersion = currentDocumentVersion()
  const versions = previewState.versions
  if (!versions) return
  if (documentVersion !== null && documentVersion !== versions.documentVersion) {
    pdfPreviewSession.invalidate('document')
  }
  if (previewState.status !== 'ready') return

  const file = editorStore.currentFile
  const pathname = (file as unknown as { pathname?: string } | null)?.pathname
  const defaultPath = pathname
    ? window.path.join(window.path.dirname(pathname), `${window.path.basename(pathname, '.md')}.pdf`)
    : 'report.pdf'

  const savedOptions = collectOptions()
  const readCurrentVersions = () => ({
    documentVersion: currentDocumentVersion(),
    settingsVersion: computeSettingsVersion(savedOptions),
    resourceVersion: versions.resourceVersion
  })
  const sessionAtSave = dialogSession

  emit('update:hiddenForNativeSave', true)
  await nextTick()
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  let outcome: PdfPreviewSaveOutcome = 'failed'
  try {
    outcome = await pdfPreviewSession.save({
      defaultPath,
      reuseLastPath: Boolean(props.repeatExport),
      readCurrentVersions
    })
  } finally {
    emit('update:hiddenForNativeSave', false)
    if (sessionAtSave === dialogSession && outcome === 'saved') {
      markPdfExportHistorySaved()
      hasPdfHistory.value = true
      bus.emit('pdf-export-saved', { fileId: file?.id, options: savedOptions })
      if (previewState.message) {
        showExportSuccessToast({
          formatLabel: 'PDF',
          description: previewState.message,
          filePath: previewState.message
        })
      }
      emit('close-modal')
    }
  }
}

const prepareOnModalOpen = (): void => {
  dialogSession += 1
  restoreExportSettings()
  remoteImagePolicy.value = 'respect'
  remoteWarningDismissed.value = false
  showPageNumber.value = resolveInitialPageNumbers({
    repeatExport: Boolean(props.repeatExport),
    lastExportPageNumbers: Boolean(props.initialPageNumbers)
  })
  hasPdfHistory.value = hasSavedPdfExportHistory()
  if (props.repeatExport) {
    pdfPreviewSession.close()
  }
  if (!themesLoaded.value) {
    themesLoaded.value = true
    loadThemesFromDisk().catch(() => {})
  }
  if (props.active) {
    autoPreview.onTabActivated()
  }
}

const footerContext = computed<ExportCenterFooterContext>(() => {
  const status = autoPreview.effectivePreviewStatus.value
  let statusText = t('exportCenter.pdf.footerSynced')
  let isWarning = false

  if (previewState.error) {
    statusText = previewState.error
    isWarning = true
  } else if (status === 'generating') {
    statusText = t('exportSettings.preview.generatingTitle')
  } else if (status === 'stale') {
    statusText = t('exportCenter.pdf.footerStale')
    isWarning = true
  } else if (status === 'failed') {
    statusText = t('exportSettings.preview.failedTitle')
    isWarning = true
  } else if (effectiveMissingCount.value > 0) {
    statusText = t('exportSettings.preview.missingResources', { count: effectiveMissingCount.value })
    isWarning = true
  }

  return {
    statusText,
    isWarning,
    primaryLabel: t('exportCenter.formats.pdf.action'),
    primaryDisabled: !autoPreview.canSave.value,
    primaryBusy: previewState.status === 'saving'
  }
})

const handleOnlineChange = (): void => {
  isOnline.value = typeof navigator !== 'undefined' ? navigator.onLine : true
}

onMounted(() => {
  restoreExportSettings()
  window.addEventListener('online', handleOnlineChange)
  window.addEventListener('offline', handleOnlineChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('online', handleOnlineChange)
  window.removeEventListener('offline', handleOnlineChange)
  autoPreview.dispose()
})

defineExpose({
  footerContext,
  executePrimary,
  prepareOnModalOpen,
  onTabActivated: () => autoPreview.onTabActivated(),
  onTabDeactivated: () => autoPreview.onTabDeactivated(),
  onModalClosed: () => autoPreview.onModalClosed(),
  onCancelAndClose: () => autoPreview.onCancelAndClose()
})
</script>

<style scoped>
.ec-pdf-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.ec-pdf-preview-col {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  gap: 8px;
  background: var(--surface-subtle);
  border-right: 1px solid var(--border-subtle);
}

.ec-pdf-preview-inner {
  flex: 1 1 auto;
  min-height: 0;
}

.ec-pdf-warn-bar {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12px;
}

.ec-pdf-error-bar {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 12px;
}

.ec-remote-warn-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12px;
}

.ec-remote-warn-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ec-remote-warn-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.ec-pdf-settings-col {
  width: 316px;
  flex: 0 0 316px;
  box-sizing: border-box;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ec-margin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.ec-margin-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ec-margin-item label {
  font-size: 11.5px;
  color: var(--text-secondary);
}

.ec-field-error {
  margin: 0;
  font-size: 11.5px;
  color: var(--color-danger-text);
}

.ec-advanced-details {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  padding: 8px 12px;
}

.ec-advanced-details summary {
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  user-select: none;
}

.ec-advanced-details summary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ec-advanced-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}

@media (max-width: 820px) {
  .ec-pdf-pane {
    flex-direction: column;
    overflow-y: auto;
  }

  .ec-pdf-preview-col {
    border-right: 0;
    border-bottom: 1px solid var(--border-subtle);
    min-height: 320px;
  }

  .ec-pdf-settings-col {
    width: auto;
    flex: 0 0 auto;
    overflow-y: visible;
  }
}
</style>
