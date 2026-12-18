<template>
  <div
    class="print-settings-dialog"
    :class="{
      'print-settings-dialog--pdf': isPdf,
      'is-native-save-hidden': hiddenForNativeSave
    }"
  >
    <el-dialog
      v-model="showExportSettingsDialog"
      :show-close="false"
      :modal="true"
      :close-on-click-modal="!hiddenForNativeSave"
      :close-on-press-escape="!hiddenForNativeSave && previewState.status !== 'saving'"
      class="ag-dialog-table"
      :width="isPdf ? undefined : '500px'"
    >
      <div class="dialog-header">
        <h3
          ref="dialogTitleRef"
          tabindex="-1"
        >
          {{ t('exportSettings.title') }}
        </h3>
        <button
          type="button"
          class="dialog-close-btn"
          data-testid="export-settings-close"
          :aria-label="t('dialog.close')"
          :disabled="hiddenForNativeSave || previewState.status === 'saving'"
          @click="handleCancelPreview"
        >
          ×
        </button>
      </div>

      <div
        class="dialog-body-grid"
        :class="{ 'dialog-body-grid--pdf': isPdf }"
      >
        <pdf-preview-panel
          v-if="isPdf"
          class="dialog-preview"
          :can-generate="canGenerate"
          :preparing="isPreparingPreview"
          @generate-preview="handleGeneratePreview"
          @jump-to-settings="handleJumpToSettings"
          @locate-editor="handleLocateEditor"
        />

        <div
          ref="settingsColumnRef"
          class="dialog-settings"
        >
          <div
            v-if="isLongPng"
            class="long-png-settings-panel"
            data-testid="long-png-settings-panel"
          >
            <div class="long-png-field">
              <span class="long-png-label">{{ t('imageExport.widthLabel') }}</span>
              <div
                class="long-png-segmented"
                role="radiogroup"
                :aria-label="t('imageExport.widthLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngWidth === 860"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngWidth === 860 }"
                  data-testid="long-png-width-860"
                  @click="longPngWidth = 860"
                >
                  {{ t('imageExport.widthDesktop') }}
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngWidth === 430"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngWidth === 430 }"
                  data-testid="long-png-width-430"
                  @click="longPngWidth = 430"
                >
                  {{ t('imageExport.widthMobile') }}
                </button>
              </div>
            </div>

            <div class="long-png-field">
              <span class="long-png-label">{{ t('imageExport.paddingLabel') }}</span>
              <div
                class="long-png-segmented"
                role="radiogroup"
                :aria-label="t('imageExport.paddingLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngPadding === 24"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngPadding === 24 }"
                  data-testid="long-png-padding-24"
                  @click="longPngPadding = 24"
                >
                  {{ t('imageExport.paddingCompact') }}
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngPadding === 40"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngPadding === 40 }"
                  data-testid="long-png-padding-40"
                  @click="longPngPadding = 40"
                >
                  {{ t('imageExport.paddingComfortable') }}
                </button>
              </div>
            </div>

            <div class="long-png-field">
              <span class="long-png-label">{{ t('imageExport.themeLabel') }}</span>
              <div
                class="long-png-segmented"
                role="radiogroup"
                :aria-label="t('imageExport.themeLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngTheme === 'light'"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngTheme === 'light' }"
                  data-testid="long-png-theme-light"
                  @click="longPngTheme = 'light'"
                >
                  {{ t('imageExport.themeLight') }}
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngTheme === 'dark'"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngTheme === 'dark' }"
                  data-testid="long-png-theme-dark"
                  @click="longPngTheme = 'dark'"
                >
                  {{ t('imageExport.themeDark') }}
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="longPngTheme === 'paper'"
                  class="long-png-seg-btn"
                  :class="{ 'is-active': longPngTheme === 'paper' }"
                  data-testid="long-png-theme-paper"
                  @click="longPngTheme = 'paper'"
                >
                  {{ t('imageExport.themePaper') }}
                </button>
              </div>
            </div>

            <div
              class="long-png-estimate-box"
              data-testid="long-png-estimate-box"
            >
              <span class="long-png-estimate-label">{{ t('imageExport.estimateLabel') }}</span>
              <span
                v-if="longPngEstimating"
                class="long-png-estimate-value"
              >
                {{ t('imageExport.estimating') }}
              </span>
              <span
                v-else-if="longPngEstimate"
                class="long-png-estimate-value"
              >
                {{
                  t('imageExport.estimateValue', {
                    width: longPngEstimate.widthPx,
                    height: longPngEstimate.heightPx,
                    physW: longPngEstimate.physicalWidthPx,
                    physH: longPngEstimate.physicalHeightPx
                  })
                }}
              </span>
            </div>

            <div
              v-if="longPngEstimate?.exceedsWarnThreshold"
              class="long-png-warning-banner"
              data-testid="long-png-tall-warning"
            >
              {{ t('imageExport.tallWarning', { height: longPngEstimate.heightPx }) }}
            </div>
          </div>

          <el-tabs
            v-else
            v-model="activeName"
          >
            <el-tab-pane
              :label="t('exportSettings.page.label')"
              name="page"
            >
              <!-- HTML -->
              <div
                v-if="!isPrintable"
                class="html-export-page-stack"
              >
                <text-box
                  :description="t('exportSettings.page.pageTitle')"
                  :input="htmlTitle"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('htmlTitle', value)"
                />

                <div
                  v-if="exportType === 'styledHtml'"
                  class="html-feature-box"
                  data-testid="html-self-contained-panel"
                >
                  <label class="html-checkbox-row">
                    <input
                      v-model="selfContainedHtml"
                      type="checkbox"
                      data-testid="html-export-self-contained-checkbox"
                    >
                    <div class="html-checkbox-copy">
                      <div class="html-checkbox-title">
                        {{ t('exportSettings.htmlSelfContained.toggleTitle') }}
                      </div>
                      <div class="html-checkbox-sub">
                        {{ t('exportSettings.htmlSelfContained.toggleSubtitle') }}
                      </div>
                    </div>
                  </label>

                  <div
                    v-if="selfContainedHtml && htmlInspectResult"
                    class="html-size-meter"
                    data-testid="html-export-size-meter"
                  >
                    <span>{{ htmlEstimateSummary }}</span>
                    <span
                      class="html-size-pill"
                      :class="{
                        warn: htmlInspectResult.singleImageOver10Mb || htmlInspectResult.totalOver25Mb
                      }"
                      data-testid="html-export-size-badge"
                    >
                      {{ formatHtmlExportBytes(htmlInspectResult.estimatedTotalBytes) }}
                    </span>
                  </div>

                  <div
                    v-if="
                      selfContainedHtml &&
                        htmlInspectResult &&
                        (htmlInspectResult.singleImageOver10Mb || htmlInspectResult.totalOver25Mb)
                    "
                    class="html-warn-banner"
                    role="status"
                    data-testid="html-export-size-warning"
                  >
                    <svg
                      viewBox="0 0 16 16"
                      width="16"
                      height="16"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.6"
                      aria-hidden="true"
                    >
                      <path
                        d="M8 2.2 14.2 13H1.8L8 2.2Z"
                        stroke-linejoin="round"
                      />
                      <path
                        d="M8 6.2v3.3M8 11.4h.01"
                        stroke-linecap="round"
                      />
                    </svg>
                    <div>
                      <strong>{{ t('exportSettings.htmlSelfContained.oversizeTitle') }}</strong>
                      {{ htmlOversizeMessage }}
                    </div>
                  </div>

                  <details
                    v-if="selfContainedHtml && htmlInspectResult && htmlInspectResult.anomalies.length > 0"
                    class="html-anomaly-details"
                    data-testid="html-export-anomalies"
                    open
                  >
                    <summary class="html-anomaly-summary">
                      <span>
                        {{
                          t('exportSettings.htmlSelfContained.anomaliesSummary', {
                            count: htmlInspectResult.anomalies.length
                          })
                        }}
                      </span>
                      <span class="html-anomaly-toggle-hint">
                        {{ t('exportSettings.htmlSelfContained.anomaliesToggleHint') }}
                      </span>
                    </summary>
                    <div class="html-anomaly-list">
                      <div
                        v-for="item in htmlInspectResult.anomalies"
                        :key="`${item.kind}:${item.rawSrc}`"
                        class="html-anomaly-item"
                      >
                        <span
                          class="html-anomaly-path"
                          :title="item.displayPath"
                        >{{ item.displayPath }}</span>
                        <span
                          class="html-tag-chip"
                          :class="htmlAnomalyTagClass(item.kind)"
                        >{{ htmlAnomalyLabel(item.kind) }}</span>
                      </div>
                    </div>
                  </details>
                </div>
              </div>

              <!-- PDF/Print -->
              <div
                v-if="isPrintable"
                class="page-settings-stack"
              >
                <div
                  v-if="exportType === 'pdf'"
                  class="page-settings-group"
                >
                  <div class="preset-section">
                    <div class="section-heading">
                      {{ t('exportSettings.page.pageSize') }}
                    </div>
                    <div
                      class="export-segmented"
                      role="radiogroup"
                      :aria-label="t('exportSettings.page.pageSize')"
                      data-testid="pdf-paper-preset-group"
                    >
                      <button
                        v-for="preset in paperQuickPresets"
                        :key="preset"
                        type="button"
                        role="radio"
                        :aria-checked="pageSize === preset && !showMorePaperDrawer"
                        class="export-seg-btn"
                        :class="{ 'is-active': pageSize === preset && !showMorePaperDrawer }"
                        :data-testid="`pdf-paper-preset-${preset.toLowerCase()}`"
                        @click="selectPaperQuickPreset(preset)"
                      >
                        {{ preset }}
                      </button>
                      <button
                        type="button"
                        role="radio"
                        :aria-checked="showMorePaperSelect"
                        :aria-label="t('exportSettings.page.pageSize')"
                        class="export-seg-btn"
                        :class="{ 'is-active': showMorePaperSelect }"
                        data-testid="pdf-paper-preset-more"
                        @click="toggleMorePaperSelect"
                      >
                        {{ morePaperButtonLabel }}
                      </button>
                    </div>
                  </div>
                  <cur-select
                    v-if="showMorePaperSelect"
                    class="page-size-select"
                    :description="t('exportSettings.page.pageSize')"
                    :value="pageSize"
                    :options="morePageSizeList"
                    hide-colon
                    hide-status
                    :on-change="handlePaperDropdownChange"
                  />

                  <div
                    v-if="pageSize === 'custom'"
                    class="row custom-size-section"
                  >
                    <div class="section-heading">
                      {{ t('exportSettings.page.widthHeight') }}
                    </div>
                    <div class="two-col-grid">
                      <div class="custom-size-field">
                        <label :for="pageWidthInputId">{{ t('exportSettings.page.pageWidth') }}</label>
                        <div class="number-with-unit">
                          <el-input-number
                            :id="pageWidthInputId"
                            v-model="pageSizeWidth"
                            size="small"
                            controls-position="right"
                            :aria-label="t('exportSettings.page.pageWidth')"
                            :min="100"
                          />
                          <span class="unit-tag">{{ t('exportSettings.page.unitMm') }}</span>
                        </div>
                      </div>
                      <div class="custom-size-field">
                        <label :for="pageHeightInputId">{{ t('exportSettings.page.pageHeight') }}</label>
                        <div class="number-with-unit">
                          <el-input-number
                            :id="pageHeightInputId"
                            v-model="pageSizeHeight"
                            size="small"
                            controls-position="right"
                            :aria-label="t('exportSettings.page.pageHeight')"
                            :min="100"
                          />
                          <span class="unit-tag">{{ t('exportSettings.page.unitMm') }}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="orientation-section">
                    <div class="section-heading">
                      {{ t('exportSettings.page.orientation') }}
                    </div>
                    <div
                      class="orientation-segmented"
                      role="radiogroup"
                      :aria-label="t('exportSettings.page.orientation')"
                    >
                      <label
                        class="segmented-option"
                        :class="{ 'is-active': !isLandscape }"
                      >
                        <input
                          type="radio"
                          name="export-pdf-orientation"
                          :checked="!isLandscape"
                          @change="onSelectChange('isLandscape', false)"
                        >
                        <span>{{ t('exportSettings.page.portrait') }}</span>
                      </label>
                      <label
                        class="segmented-option"
                        :class="{ 'is-active': isLandscape }"
                      >
                        <input
                          type="radio"
                          name="export-pdf-orientation"
                          :checked="isLandscape"
                          @change="onSelectChange('isLandscape', true)"
                        >
                        <span>{{ t('exportSettings.page.landscape') }}</span>
                      </label>
                    </div>
                  </div>
                </div>

                <div class="margin-section">
                  <div class="section-heading">
                    {{ t('exportSettings.page.marginPresetLabel') }}
                  </div>
                  <div
                    class="export-segmented margin-preset-segmented"
                    role="radiogroup"
                    :aria-label="t('exportSettings.page.marginPresetLabel')"
                    data-testid="pdf-margin-preset-group"
                  >
                    <button
                      v-for="preset in marginPresetOptions"
                      :key="preset.key"
                      type="button"
                      role="radio"
                      :aria-checked="activeMarginPreset === preset.key"
                      class="export-seg-btn"
                      :class="{ 'is-active': activeMarginPreset === preset.key }"
                      :data-testid="`pdf-margin-preset-${preset.key}`"
                      @click="selectMarginPreset(preset.key)"
                    >
                      {{ t(preset.labelKey) }}
                    </button>
                  </div>
                  <div class="section-heading">
                    {{ t('exportSettings.page.pageMargin') }}
                  </div>
                  <div class="margin-grid">
                    <div class="margin-field">
                      <label :for="marginInputIds.top">{{ t('exportSettings.page.marginTop') }}</label>
                      <div class="number-with-unit">
                        <el-input-number
                          :id="marginInputIds.top"
                          v-model="pageMarginTop"
                          size="small"
                          controls-position="right"
                          :aria-label="t('exportSettings.page.marginTop')"
                          :aria-invalid="marginInvalidFlags.top"
                          :min="0"
                          :max="100"
                          @input="(val: number | null | undefined) => onMarginInput('top', val)"
                          @blur="onMarginBlur('top')"
                        />
                        <span class="unit-tag">{{ t('exportSettings.page.unitMm') }}</span>
                      </div>
                    </div>
                    <div class="margin-field">
                      <label :for="marginInputIds.bottom">{{ t('exportSettings.page.marginBottom') }}</label>
                      <div class="number-with-unit">
                        <el-input-number
                          :id="marginInputIds.bottom"
                          v-model="pageMarginBottom"
                          size="small"
                          controls-position="right"
                          :aria-label="t('exportSettings.page.marginBottom')"
                          :aria-invalid="marginInvalidFlags.bottom"
                          :min="0"
                          :max="100"
                          @input="(val: number | null | undefined) => onMarginInput('bottom', val)"
                          @blur="onMarginBlur('bottom')"
                        />
                        <span class="unit-tag">{{ t('exportSettings.page.unitMm') }}</span>
                      </div>
                    </div>
                    <div class="margin-field">
                      <label :for="marginInputIds.left">{{ t('exportSettings.page.marginLeft') }}</label>
                      <div class="number-with-unit">
                        <el-input-number
                          :id="marginInputIds.left"
                          v-model="pageMarginLeft"
                          size="small"
                          controls-position="right"
                          :aria-label="t('exportSettings.page.marginLeft')"
                          :aria-invalid="marginInvalidFlags.left"
                          :min="0"
                          :max="100"
                          @input="(val: number | null | undefined) => onMarginInput('left', val)"
                          @blur="onMarginBlur('left')"
                        />
                        <span class="unit-tag">{{ t('exportSettings.page.unitMm') }}</span>
                      </div>
                    </div>
                    <div class="margin-field">
                      <label :for="marginInputIds.right">{{ t('exportSettings.page.marginRight') }}</label>
                      <div class="number-with-unit">
                        <el-input-number
                          :id="marginInputIds.right"
                          v-model="pageMarginRight"
                          size="small"
                          controls-position="right"
                          :aria-label="t('exportSettings.page.marginRight')"
                          :aria-invalid="marginInvalidFlags.right"
                          :min="0"
                          :max="100"
                          @input="(val: number | null | undefined) => onMarginInput('right', val)"
                          @blur="onMarginBlur('right')"
                        />
                        <span class="unit-tag">{{ t('exportSettings.page.unitMm') }}</span>
                      </div>
                    </div>
                  </div>
                  <p
                    v-if="hasInvalidMargin"
                    class="field-validation-error"
                    data-testid="pdf-margin-validation"
                    role="alert"
                  >
                    {{ t('exportSettings.page.marginRangeError') }}
                  </p>
                </div>

                <bool
                  data-testid="pdf-avoid-split-toggle"
                  :description="t('exportSettings.page.avoidCodeAndTableSplit')"
                  :bool="avoidPageBreakInside"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('avoidPageBreakInside', value)"
                />
              </div>
            </el-tab-pane>

            <el-tab-pane
              :label="t('exportSettings.style.label')"
              name="style"
            >
              <bool
                :description="t('exportSettings.style.overwriteThemeFont')"
                :bool="fontSettingsOverwrite"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('fontSettingsOverwrite', value)"
              />
              <div v-if="fontSettingsOverwrite">
                <font-text-box
                  :description="t('exportSettings.style.fontFamily')"
                  :value="fontFamily"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('fontFamily', value)"
                />
                <range
                  :description="t('exportSettings.style.fontSize')"
                  :value="fontSize"
                  :min="8"
                  :max="32"
                  unit="px"
                  :step="1"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('fontSize', value)"
                />
                <range
                  :description="t('exportSettings.style.lineHeight')"
                  :value="lineHeight"
                  :min="1.0"
                  :max="2.0"
                  :step="0.1"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('lineHeight', value)"
                />
              </div>
              <bool
                :description="t('exportSettings.autoNumberingHeadings')"
                :bool="autoNumberingHeadings"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('autoNumberingHeadings', value)"
              />
              <bool
                :description="t('exportSettings.showFrontMatter')"
                :bool="showFrontMatter"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('showFrontMatter', value)"
              />
            </el-tab-pane>

            <el-tab-pane
              :label="t('exportSettings.theme.label')"
              name="theme"
            >
              <div class="text">
                {{ t('exportSettings.theme.description') }}
              </div>
              <cur-select
                :description="t('exportSettings.theme.theme')"
                :more="exportThemesDocUrl"
                :value="theme"
                :options="themeList"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('theme', value)"
              />
            </el-tab-pane>

            <el-tab-pane
              v-if="isPrintable"
              :label="t('exportSettings.headerFooter.label')"
              name="header"
            >
              <div class="preset-section">
                <div class="section-heading">
                  {{ t('exportSettings.headerFooter.presetLabel') }}
                </div>
                <div
                  class="export-segmented hf-preset-segmented"
                  role="radiogroup"
                  :aria-label="t('exportSettings.headerFooter.presetLabel')"
                  data-testid="pdf-hf-preset-group"
                >
                  <button
                    v-for="preset in headerFooterPresetOptions"
                    :key="preset.key"
                    type="button"
                    role="radio"
                    :aria-checked="activeHeaderFooterPreset === preset.key"
                    class="export-seg-btn"
                    :class="{ 'is-active': activeHeaderFooterPreset === preset.key }"
                    :data-testid="`pdf-hf-preset-${preset.key}`"
                    @click="selectHeaderFooterPreset(preset.key)"
                  >
                    {{ t(preset.labelKey) }}
                  </button>
                </div>
              </div>
              <div class="text">
                {{ t('exportSettings.headerFooter.description') }}
              </div>
              <cur-select
                :description="t('exportSettings.headerFooter.headerType')"
                :value="headerType"
                :options="headerFooterTypes"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('headerType', value)"
              />
              <div
                v-if="headerType === 2"
                @focusin="activeHeaderTarget = 'headerTextLeft'"
              >
                <text-box
                  :description="t('exportSettings.headerFooter.leftHeaderText')"
                  :input="headerTextLeft"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('headerTextLeft', value)"
                />
              </div>
              <div
                v-if="headerType !== 0"
                @focusin="activeHeaderTarget = 'headerTextCenter'"
              >
                <text-box
                  :description="t('exportSettings.headerFooter.mainHeaderText')"
                  :input="headerTextCenter"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('headerTextCenter', value)"
                />
              </div>
              <div
                v-if="headerType === 2"
                @focusin="activeHeaderTarget = 'headerTextRight'"
              >
                <text-box
                  :description="t('exportSettings.headerFooter.rightHeaderText')"
                  :input="headerTextRight"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('headerTextRight', value)"
                />
              </div>
              <div
                v-if="isPdf && headerType !== 0"
                class="variable-chips-group"
              >
                <span class="variable-chips-label">{{ t('exportSettings.headerFooter.variableChipsLabel') }}</span>
                <div class="variable-chips">
                  <button
                    v-for="chip in headerFooterVariableChips"
                    :key="`header-${chip.key}`"
                    type="button"
                    class="variable-chip"
                    :data-testid="`pdf-hf-chip-${chip.key}`"
                    :title="chip.token"
                    @click="insertHeaderFooterVariable('header', chip.token)"
                  >
                    {{ t(chip.labelKey) }}
                  </button>
                </div>
              </div>

              <cur-select
                :description="t('exportSettings.headerFooter.footerType')"
                :value="footerType"
                :options="headerFooterTypes"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('footerType', value)"
              />
              <div
                v-if="footerType === 2"
                @focusin="activeFooterTarget = 'footerTextLeft'"
              >
                <text-box
                  :description="t('exportSettings.headerFooter.leftFooterText')"
                  :input="footerTextLeft"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('footerTextLeft', value)"
                />
              </div>
              <div
                v-if="footerType !== 0"
                @focusin="activeFooterTarget = 'footerTextCenter'"
              >
                <text-box
                  :description="t('exportSettings.headerFooter.mainFooterText')"
                  :input="footerTextCenter"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('footerTextCenter', value)"
                />
              </div>
              <div
                v-if="footerType === 2"
                @focusin="activeFooterTarget = 'footerTextRight'"
              >
                <text-box
                  :description="t('exportSettings.headerFooter.rightFooterText')"
                  :input="footerTextRight"
                  :emit-time="0"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('footerTextRight', value)"
                />
              </div>
              <div
                v-if="isPdf && footerType !== 0"
                class="variable-chips-group"
              >
                <span class="variable-chips-label">{{ t('exportSettings.headerFooter.variableChipsLabel') }}</span>
                <div class="variable-chips">
                  <button
                    v-for="chip in headerFooterVariableChips"
                    :key="`footer-${chip.key}`"
                    type="button"
                    class="variable-chip"
                    :data-testid="`pdf-hf-footer-chip-${chip.key}`"
                    :title="chip.token"
                    @click="insertHeaderFooterVariable('footer', chip.token)"
                  >
                    {{ t(chip.labelKey) }}
                  </button>
                </div>
              </div>

              <bool
                v-if="isPdf"
                :description="t('exportSettings.headerFooter.showPageNumber')"
                :bool="showPageNumber"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('showPageNumber', value)"
              />
              <p
                v-if="isPdf && showPageNumber"
                class="description page-number-hint"
                data-testid="pdf-preview-page-number-hint"
              >
                {{ t('exportSettings.headerFooter.pageNumberHint') }}
              </p>

              <bool
                :description="t('exportSettings.headerFooter.customizeStyle')"
                :bool="headerFooterCustomize"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('headerFooterCustomize', value)"
              />

              <div v-if="headerFooterCustomize">
                <bool
                  :description="t('exportSettings.headerFooter.allowStyled')"
                  :bool="headerFooterStyled"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('headerFooterStyled', value)"
                />
                <range
                  :description="t('exportSettings.headerFooter.fontSize')"
                  :value="headerFooterFontSize"
                  :min="8"
                  :max="20"
                  unit="px"
                  :step="1"
                  hide-colon
                  hide-status
                  :on-change="(value: unknown) => onSelectChange('headerFooterFontSize', value)"
                />
              </div>
            </el-tab-pane>

            <el-tab-pane
              :label="t('exportSettings.toc.label')"
              name="toc"
            >
              <bool
                :description="t('exportSettings.toc.includeTopHeading')"
                :detailed-description="t('exportSettings.toc.includeTopHeadingDetail')"
                :bool="tocIncludeTopHeading"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('tocIncludeTopHeading', value)"
              />
              <text-box
                :description="t('exportSettings.toc.title')"
                :input="tocTitle"
                :emit-time="0"
                hide-colon
                hide-status
                :on-change="(value: unknown) => onSelectChange('tocTitle', value)"
              />
            </el-tab-pane>
          </el-tabs>
        </div>
      </div>
      <p
        v-if="previewState.layoutProblem"
        class="page-number-warning"
        data-testid="pdf-preview-layout-warning"
        :data-problem="previewState.layoutProblem"
      >
        {{ t('exportSettings.headerFooter.pageNumberLayoutBlocked') }}
      </p>

      <div
        v-if="showRemoteImageWarning"
        class="remote-image-warn-banner"
        role="status"
        data-testid="pdf-remote-image-warning"
      >
        <div class="remote-warn-copy">
          <strong class="remote-warn-title">{{ remoteWarningTitle }}</strong>
          <span class="remote-warn-detail">{{ remoteWarningDetail }}</span>
        </div>
        <div class="remote-warn-actions">
          <button
            type="button"
            class="remote-warn-btn remote-warn-btn--primary"
            data-testid="remote-image-action-btn"
            :disabled="remotePrimaryActionDisabled"
            @click="handleRemoteWarningPrimaryAction"
          >
            {{ remotePrimaryActionLabel }}
          </button>
          <button
            type="button"
            class="remote-warn-btn"
            data-testid="remote-image-continue-btn"
            @click="handleRemoteWarningContinue"
          >
            {{ t('exportSettings.remoteWarning.continueBtn') }}
          </button>
        </div>
      </div>

      <div
        class="button-controlls"
        :class="{ 'button-controlls--pdf': isPdf }"
      >
        <template v-if="isPdf">
          <div
            class="footer-status"
            role="status"
            aria-live="polite"
          >
            <strong
              class="footer-status-title"
              :class="{
                'is-error': effectivePreviewStatus === 'failed' || previewState.saveFailed,
                'is-warning': effectivePreviewStatus === 'stale' || (effectivePreviewStatus === 'ready' && effectiveMissingCount > 0)
              }"
              :data-status="effectivePreviewStatus"
              :data-events="previewState.events.join(',')"
              :data-resources="previewState.resources.length"
              :data-missing-count="effectiveMissingCount"
              data-testid="pdf-preview-status"
            >
              {{ footerStatusTitle }}
            </strong>
            <span
              v-if="previewState.error"
              class="footer-status-detail is-error"
              data-testid="pdf-preview-error"
            >
              {{ previewState.error }}
            </span>
            <span
              v-else-if="footerStatusDetail"
              class="footer-status-detail"
            >
              {{ footerStatusDetail }}
            </span>
          </div>

          <div class="footer-actions">
            <button
              type="button"
              class="button-plain"
              data-testid="pdf-preview-cancel"
              :disabled="previewState.status === 'saving'"
              @click="handleCancelPreview"
            >
              {{ t('exportSettings.cancel') }}
            </button>
            <button
              v-if="hasPdfHistory"
              type="button"
              class="button-plain"
              data-testid="pdf-preview-quick-export"
              :disabled="isBusy || hasInvalidMargin"
              @click="() => runQuickPdfExport(false)"
            >
              {{ t('exportSettings.quickExportPdf') }}
            </button>
            <button
              ref="saveButtonRef"
              type="button"
              class="button-primary"
              data-primary="true"
              data-testid="pdf-preview-save"
              :disabled="!canSave"
              @click="handleSavePreview"
            >
              {{ t('exportSettings.savePreview') }}
            </button>
          </div>
        </template>
        <template v-else-if="exportType === 'styledHtml'">
          <div class="html-footer-row">
            <span class="html-footer-hint">
              {{ t('exportSettings.htmlSelfContained.footerHint') }}
            </span>
            <div class="footer-actions">
              <button
                type="button"
                class="button-plain"
                data-testid="export-html-cancel"
                @click="handleCancelPreview"
              >
                {{ t('exportSettings.cancel') }}
              </button>
              <button
                type="button"
                class="button-primary"
                data-testid="export-html-confirm"
                @click="handleClicked"
              >
                {{
                  selfContainedHtml
                    ? t('exportSettings.htmlSelfContained.exportButton')
                    : t('exportSettings.export')
                }}
              </button>
            </div>
          </div>
        </template>
        <template v-else-if="exportType === 'longPng'">
          <div class="html-footer-row">
            <span class="html-footer-hint" />
            <div class="footer-actions">
              <button
                type="button"
                class="button-plain"
                data-testid="export-long-png-cancel"
                @click="handleCancelPreview"
              >
                {{ t('exportSettings.cancel') }}
              </button>
              <button
                type="button"
                class="button-primary"
                data-testid="export-long-png-confirm"
                @click="handleClicked"
              >
                {{ t('imageExport.exportButton') }}
              </button>
            </div>
          </div>
        </template>
        <button
          v-else
          type="button"
          class="button-primary"
          @click="handleClicked"
        >
          {{ t('exportSettings.export') }}
        </button>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import bus from '../../bus'
import {
  canCompleteQuickExportWithoutDialog,
  hasSavedPdfExportHistory,
  loadExportSettings,
  markPdfExportHistorySaved,
  saveExportSettings
} from './persistence'
import type { PdfPreviewMissingImageSummary, RemoteImagePolicy } from '@shared/types/pdfPreview'
import Bool from '@/prefComponents/common/bool/index.vue'
import CurSelect from '@/prefComponents/common/select/index.vue'
import FontTextBox from '@/prefComponents/common/fontTextBox/index.vue'
import Range from '@/prefComponents/common/range/index.vue'
import TextBox from '@/prefComponents/common/textBox/index.vue'
import { getPageSizeList, getMorePageSizeList, getHeaderFooterTypes, getExportThemeList } from './exportOptions'
import {
  PAPER_SIZE_QUICK_PRESETS,
  MARGIN_PRESETS,
  resolveMarginPreset,
  applyHeaderFooterPreset,
  resolveHeaderFooterPreset,
  type PaperSizePresetKey,
  type MarginPresetKey,
  type HeaderFooterPresetKey
} from './presets'
import { useI18n } from 'vue-i18n'
import PdfPreviewPanel from './PdfPreviewPanel.vue'
import { pdfPreviewSession } from '@/services/pdfPreviewRuntime'
import type { PdfPreviewSaveOutcome } from '@/services/pdfPreviewSession'
import {
  cancelPendingPdfPreviewRequests,
  requestPdfPreviewFromEditor
} from '@/services/pdfPreviewContentProvider'
import { computeSettingsVersion } from './previewVersions'
import { resolveInitialPageNumbers } from './pageNumberDefault'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import type {
  ImageExportEstimate,
  ImageExportPaddingPreset,
  ImageExportThemeMode,
  ImageExportWidthPreset
} from '@shared/types/imageExport'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import type { HtmlExportAssetAnomalyKind, HtmlExportInspectResult } from '@shared/types/htmlExport'
import {
  buildHtmlExportInspectRequest,
  countRemoteImagesInMarkdown,
  formatHtmlExportBytes,
  getHtmlExportMarkdown
} from './htmlInspect'

const { t, te, locale } = useI18n()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const exportThemesDocUrl = 'https://marktext.me/docs/export-themes'

const previewState = pdfPreviewSession.state
const isPdf = computed(() => exportType.value === 'pdf')
const isLongPng = computed(() => exportType.value === 'longPng')

const isRemoteImageBlockingActive = computed(() => {
  const tabId = editorStore.currentFile?.id
  if (tabId) {
    return editorStore.isRemoteImageBlockingActiveForTab(tabId)
  }
  return Boolean(preferencesStore.blockRemoteImages)
})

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
  const editorBlockedCount = editorStore.blockedRemoteImagesByTab[tabId]?.length ?? 0
  const inspectRemoteCount = htmlInspectResult.value
    ? htmlInspectResult.value.anomalies.filter((item) => item.kind === 'remote').length
    : 0
  const sourceMarkdown = getHtmlExportMarkdown(editorStore.currentFile?.markdown ?? '')
  const sourceRemoteCount = countRemoteImagesInMarkdown(sourceMarkdown)
  return Math.max(editorBlockedCount, inspectRemoteCount, sourceRemoteCount)
})

const resolveThemeModeFromPreferences = (): ImageExportThemeMode => {
  const themeName = String(preferencesStore.theme || '').toLowerCase()
  if (themeName.includes('dark') || themeName.includes('one-dark') || themeName.includes('material')) {
    return 'dark'
  }
  if (themeName.includes('paper') || themeName.includes('ulysses')) {
    return 'paper'
  }
  return 'light'
}

const longPngWidth = ref<ImageExportWidthPreset>(860)
const longPngPadding = ref<ImageExportPaddingPreset>(24)
const longPngTheme = ref<ImageExportThemeMode>('light')
const longPngEstimate = ref<ImageExportEstimate | null>(null)
const longPngEstimating = ref(false)
let longPngEstimateTimer: ReturnType<typeof setTimeout> | null = null

const scheduleLongPngEstimate = () => {
  if (!showExportSettingsDialog.value || !isLongPng.value) return
  if (longPngEstimateTimer) {
    clearTimeout(longPngEstimateTimer)
  }
  longPngEstimating.value = true
  longPngEstimateTimer = setTimeout(() => {
    longPngEstimateTimer = null
    bus.emit('long-png-estimate-request', {
      options: {
        widthPreset: longPngWidth.value,
        paddingPx: longPngPadding.value,
        themeMode: longPngTheme.value,
        dpr: 2
      },
      callback: (estimate: ImageExportEstimate | null) => {
        longPngEstimate.value = estimate
        longPngEstimating.value = false
      }
    })
  }, 200)
}

const dialogTitleRef = ref<HTMLElement | null>(null)
const settingsColumnRef = ref<HTMLElement | null>(null)
const saveButtonRef = ref<HTMLButtonElement | null>(null)
const isPreparingPreview = ref(false)
const activePreviewReason = ref<'manual' | 'auto' | null>(null)

const pageWidthInputId = 'export-pdf-page-width'
const pageHeightInputId = 'export-pdf-page-height'
const marginInputIds = {
  top: 'export-pdf-margin-top',
  bottom: 'export-pdf-margin-bottom',
  left: 'export-pdf-margin-left',
  right: 'export-pdf-margin-right'
} as const

type MarginEdge = keyof typeof marginInputIds
const marginInvalidFlags = reactive<Record<MarginEdge, boolean>>({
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

const exportType = ref('')
const themesLoaded = ref(false)
const isPrintable = ref(true)
const showExportSettingsDialog = ref(false)
const hiddenForNativeSave = ref(false)
const activeName = ref('page')
const hasPdfHistory = ref(hasSavedPdfExportHistory())
const htmlTitle = ref('')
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
const pageSizeList = ref(getPageSizeList())
const morePageSizeList = ref(getMorePageSizeList())
const headerFooterTypes = ref(getHeaderFooterTypes())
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
// P5: the page number is a separate footer line, off unless the user asks.
const showPageNumber = ref(false)
const selfContainedHtml = ref(true)
const htmlInspectResult = ref<HtmlExportInspectResult | null>(null)
let htmlInspectSeq = 0

const remoteImagePolicy = ref<RemoteImagePolicy>('respect')
const remoteWarningDismissed = ref(false)
const isOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true)

const handleOnlineStatusChange = () => {
  isOnline.value = typeof navigator !== 'undefined' ? navigator.onLine : true
}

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
    const loc = String(locale.value || '').toLowerCase()
    if (loc.startsWith('zh')) return '更多…'
    if (loc.startsWith('ja')) return 'その他…'
    if (loc.startsWith('ko')) return '더보기…'
    return 'More…'
  }
  if (pageSize.value === 'custom') return t('exportSettings.options.pageSizes.custom')
  return pageSize.value
})
const selectPaperQuickPreset = (preset: PaperSizePresetKey): void => {
  showMorePaperDrawer.value = false
  onSelectChange('pageSize', preset)
}
const toggleMorePaperSelect = (): void => {
  showMorePaperDrawer.value = !showMorePaperDrawer.value
}
const handlePaperDropdownChange = (value: unknown): void => {
  onSelectChange('pageSize', value)
  if (paperQuickPresets.includes(value as PaperSizePresetKey)) {
    showMorePaperDrawer.value = false
  }
}
const marginPresetOptions: Array<{ key: MarginPresetKey; labelKey: string }> = [
  { key: 'compact', labelKey: 'exportSettings.page.marginCompact' },
  { key: 'standard', labelKey: 'exportSettings.page.marginStandard' },
  { key: 'wide', labelKey: 'exportSettings.page.marginWide' }
]
const headerFooterPresetOptions: Array<{ key: HeaderFooterPresetKey; labelKey: string }> = [
  { key: 'none', labelKey: 'exportSettings.headerFooter.presetNone' },
  { key: 'minimalPage', labelKey: 'exportSettings.headerFooter.presetMinimalPage' },
  { key: 'titleAndPage', labelKey: 'exportSettings.headerFooter.presetTitleAndPage' },
  { key: 'academic', labelKey: 'exportSettings.headerFooter.presetAcademic' }
]

const activeMarginPreset = computed(() =>
  resolveMarginPreset({
    top: pageMarginTop.value,
    right: pageMarginRight.value,
    bottom: pageMarginBottom.value,
    left: pageMarginLeft.value
  })
)

const selectMarginPreset = (key: MarginPresetKey) => {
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

const selectHeaderFooterPreset = (key: HeaderFooterPresetKey) => {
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

const onMarginInput = (edge: MarginEdge, raw: number | null | undefined) => {
  marginInvalidFlags[edge] = raw === null || raw === undefined || Number.isNaN(raw) || raw < 0 || raw > 100
}

const onMarginBlur = (edge: MarginEdge) => {
  const values: Record<MarginEdge, Ref<number>> = {
    top: pageMarginTop,
    bottom: pageMarginBottom,
    left: pageMarginLeft,
    right: pageMarginRight
  }
  const current = values[edge].value
  if (typeof current !== 'number' || Number.isNaN(current)) {
    values[edge].value = 0
  } else if (current < 0) {
    values[edge].value = 0
  } else if (current > 100) {
    values[edge].value = 100
  }
  marginInvalidFlags[edge] = false
}

// #2287 — persist the chosen export options across sessions. Every option ref
// is registered here; changes are saved to localStorage and restored on mount.
const persistableSettings: Record<string, Ref<unknown>> = {
  htmlTitle,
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
  tocIncludeTopHeading,
  selfContainedHtml
}

type HeaderFieldKey = 'headerTextLeft' | 'headerTextCenter' | 'headerTextRight'
type FooterFieldKey = 'footerTextLeft' | 'footerTextCenter' | 'footerTextRight'

const activeHeaderTarget = ref<HeaderFieldKey>('headerTextCenter')
const activeFooterTarget = ref<FooterFieldKey>('footerTextCenter')

const headerFooterVariableChips = [
  { key: 'title', token: '{{title}}', labelKey: 'exportSettings.headerFooter.chipTitle' },
  { key: 'filename', token: '{{filename}}', labelKey: 'exportSettings.headerFooter.chipFilename' },
  { key: 'date', token: '{{date}}', labelKey: 'exportSettings.headerFooter.chipDate' },
  { key: 'page', token: '{{page}}', labelKey: 'exportSettings.headerFooter.chipPage' },
  { key: 'pages', token: '{{pages}}', labelKey: 'exportSettings.headerFooter.chipPages' }
] as const

const insertHeaderFooterVariable = (section: 'header' | 'footer', token: string) => {
  const headerRefs: Record<HeaderFieldKey, Ref<string>> = {
    headerTextLeft,
    headerTextCenter,
    headerTextRight
  }
  const footerRefs: Record<FooterFieldKey, Ref<string>> = {
    footerTextLeft,
    footerTextCenter,
    footerTextRight
  }
  const targetRef =
    section === 'header'
      ? (headerType.value === 1 ? headerTextCenter : headerRefs[activeHeaderTarget.value])
      : (footerType.value === 1 ? footerTextCenter : footerRefs[activeFooterTarget.value])
  const current = targetRef.value ?? ''
  targetRef.value = current ? `${current}${token}` : token
}

const restoreExportSettings = () => {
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

onMounted(() => {
  restoreExportSettings()
  hasPdfHistory.value = hasSavedPdfExportHistory()
  bus.on('showExportDialog', showDialog)
  bus.on('quick-export-pdf', handleQuickExportFromMenu)
  bus.on('language-changed', updateTranslations)
  window.addEventListener('online', handleOnlineStatusChange)
  window.addEventListener('offline', handleOnlineStatusChange)
})

onBeforeUnmount(() => {
  clearAutoPreviewTimer()
  previewRequestSeq += 1
  cancelPendingPdfPreviewRequests()
  if (longPngEstimateTimer) {
    clearTimeout(longPngEstimateTimer)
    longPngEstimateTimer = null
  }
  bus.off('showExportDialog', showDialog)
  bus.off('quick-export-pdf', handleQuickExportFromMenu)
  bus.off('language-changed', updateTranslations)
  window.removeEventListener('online', handleOnlineStatusChange)
  window.removeEventListener('offline', handleOnlineStatusChange)
})

const updateTranslations = () => {
  themeList.value = getExportThemeList()
  pageSizeList.value = getPageSizeList()
  morePageSizeList.value = getMorePageSizeList()
  headerFooterTypes.value = getHeaderFooterTypes()
}

const repeatExport = ref(false)
// Bumped on every dialog open. A save that finishes after the user already
// started a new export must not close that newer dialog.
let dialogSession = 0

const refreshHtmlAssetInspection = async () => {
  if (exportType.value !== 'styledHtml' || !selfContainedHtml.value) {
    htmlInspectResult.value = null
    return
  }
  const inspectFn = window.htmlExport?.inspect
  if (typeof inspectFn !== 'function') {
    htmlInspectResult.value = null
    return
  }
  const seq = (htmlInspectSeq += 1)
  const file = editorStore.currentFile as { markdown?: string; pathname?: string } | null
  const markdown = getHtmlExportMarkdown(file?.markdown ?? '')
  const request = buildHtmlExportInspectRequest(markdown, file?.pathname ?? null)
  try {
    const res = await inspectFn(request)
    if (seq === htmlInspectSeq) {
      htmlInspectResult.value = res
    }
  } catch {
    if (seq === htmlInspectSeq) {
      htmlInspectResult.value = null
    }
  }
}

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

const htmlAnomalyTagClass = (kind: HtmlExportAssetAnomalyKind): string => {
  if (kind === 'missing') return 'tag-danger'
  if (kind === 'remote') return 'tag-info'
  return 'tag-warn'
}

const htmlAnomalyLabel = (kind: HtmlExportAssetAnomalyKind): string => {
  if (kind === 'missing') return t('exportSettings.htmlSelfContained.anomalyMissing')
  if (kind === 'remote') return t('exportSettings.htmlSelfContained.anomalyRemote')
  return t('exportSettings.htmlSelfContained.anomalyPlantuml')
}

watch(selfContainedHtml, () => {
  if (showExportSettingsDialog.value && exportType.value === 'styledHtml') {
    refreshHtmlAssetInspection().catch(() => {})
  }
})

const showDialog = (type: unknown) => {
  dialogSession += 1
  hiddenForNativeSave.value = false
  remoteImagePolicy.value = 'respect'
  remoteWarningDismissed.value = false
  handleOnlineStatusChange()
  marginInvalidFlags.top = false
  marginInvalidFlags.bottom = false
  marginInvalidFlags.left = false
  marginInvalidFlags.right = false
  const payload = type as {
    type?: string
    reuseLastPath?: boolean
    pageNumbers?: boolean
  } | string | null
  const exportTypeValue =
    typeof payload === 'string' ? payload : String(payload?.type ?? '')
  // Ignore an empty request: it would clear the export kind while a PDF preview
  // is running, unmounting the panel and tearing that preview down.
  if (!exportTypeValue) return
  repeatExport.value = typeof payload === 'object' && !!payload?.reuseLastPath
  // P5 two distinct paths: a new export from the menu starts with page numbers
  // off (nothing reserved), while "Export Again" carries the setting of the
  // export that was just saved — and still has to generate a fresh preview.
  showPageNumber.value = resolveInitialPageNumbers({
    repeatExport: repeatExport.value,
    lastExportPageNumbers:
      typeof payload === 'object' && payload !== null ? payload.pageNumbers === true : false
  })
  exportType.value = exportTypeValue
  isPrintable.value = exportTypeValue !== 'styledHtml'
  if (!isPrintable.value && activeName.value === 'header') {
    activeName.value = 'page'
  }
  hasPdfHistory.value = hasSavedPdfExportHistory()

  showExportSettingsDialog.value = true
  showMorePaperDrawer.value = false
  if (exportTypeValue !== 'pdf' || repeatExport.value) {
    pdfPreviewSession.close()
  }
  if (exportTypeValue === 'styledHtml') {
    refreshHtmlAssetInspection().catch(() => {})
  } else {
    htmlInspectResult.value = null
  }
  if (exportTypeValue === 'longPng') {
    longPngTheme.value = resolveThemeModeFromPreferences()
    scheduleLongPngEstimate()
  } else {
    longPngEstimate.value = null
    longPngEstimating.value = false
  }
  bus.emit('editor-blur')

  if (!themesLoaded.value) {
    themesLoaded.value = true
    loadThemesFromDisk()
  }

  nextTick(() => {
    const activeTab = settingsColumnRef.value?.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement | null
    if (activeTab) {
      activeTab.focus()
    } else {
      dialogTitleRef.value?.focus()
    }
  }).catch(() => {})

  if (exportTypeValue === 'pdf') {
    previewRequestSeq += 1
    cancelPendingPdfPreviewRequests()
    scheduleAutoPreview(120)
  } else {
    clearAutoPreviewTimer()
  }
}

const handleJumpToSettings = () => {
  settingsColumnRef.value?.scrollIntoView({ block: 'start' })
  const activeTab = settingsColumnRef.value?.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement | null
  activeTab?.focus({ preventScroll: true })
}

const effectivePreviewStatus = computed(() =>
  isPreparingPreview.value && previewState.status !== 'saving'
    ? 'generating'
    : previewState.status
)
const isBusy = computed(
  () => isPreparingPreview.value || previewState.status === 'generating' || previewState.status === 'saving'
)
const canSave = computed(
  () =>
    !isPreparingPreview.value &&
    previewState.status === 'ready' &&
    !hasInvalidMargin.value &&
    !previewState.layoutProblem
)
const canGenerate = computed(
  () =>
    previewState.status !== 'saving' &&
    !(isBusy.value && activePreviewReason.value === 'manual')
)

const footerStatusTitle = computed(() => {
  if (previewState.saveFailed && effectivePreviewStatus.value === 'ready') {
    return t('exportSettings.preview.saveFailedTitle')
  }
  switch (effectivePreviewStatus.value) {
    case 'generating':
      return t('exportSettings.preview.generatingTitle')
    case 'ready':
      return t('exportSettings.preview.readyTitle')
    case 'stale':
      return t('exportSettings.preview.staleTitle')
    case 'saving':
      return t('exportSettings.preview.savingTitle')
    case 'saved':
      return t('exportSettings.preview.savedTitle')
    case 'failed':
      return t('exportSettings.preview.failedTitle')
    default:
      return t('exportSettings.preview.emptyTitle')
  }
})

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

const hasPrivacyBlockedImages = computed(() =>
  remoteMissingImages.value.some((item) => item.reason === 'privacy-blocked') ||
  exportBlockedRemoteImageCount.value > 0
)

const htmlRemoteAnomaliesCount = computed(() => {
  const anomalies = htmlInspectResult.value?.anomalies ?? []
  return anomalies.filter((item) => item.kind === 'remote').length
})

const showRemoteImageWarning = computed(() => {
  if (remoteWarningDismissed.value) return false
  if (isPdf.value) {
    return (
      ((previewState.status === 'ready' || previewState.status === 'saved') &&
        remoteMissingImages.value.length > 0) ||
      exportBlockedRemoteImageCount.value > 0
    )
  }
  if (exportType.value === 'styledHtml' && selfContainedHtml.value) {
    return htmlRemoteAnomaliesCount.value > 0 || exportBlockedRemoteImageCount.value > 0
  }
  return false
})

const remoteUnloadedCount = computed(() => {
  if (isPdf.value) {
    return previewState.status === 'ready' || previewState.status === 'saved'
      ? Math.max(remoteMissingImages.value.length, exportBlockedRemoteImageCount.value)
      : exportBlockedRemoteImageCount.value
  }
  return Math.max(htmlRemoteAnomaliesCount.value, exportBlockedRemoteImageCount.value)
})

const remoteWarningTitle = computed(() => {
  if (hasPrivacyBlockedImages.value) {
    return t('exportSettings.remoteWarning.privacyTitle', { count: remoteUnloadedCount.value })
  }
  return t('exportSettings.remoteWarning.offlineTitle', { count: remoteUnloadedCount.value })
})

const remoteWarningDetail = computed(() => {
  if (hasPrivacyBlockedImages.value) {
    return t('exportSettings.remoteWarning.privacyDetail')
  }
  if (!isOnline.value) {
    return t('exportSettings.remoteWarning.offlineNetworkDetail')
  }
  return t('exportSettings.remoteWarning.failedDetail')
})

const remotePrimaryActionDisabled = computed(() => {
  if (!isOnline.value) return true
  if (isPdf.value && isBusy.value) return true
  return false
})

const remotePrimaryActionLabel = computed(() =>
  hasPrivacyBlockedImages.value
    ? t('exportSettings.remoteWarning.allowOnceBtn')
    : t('exportSettings.remoteWarning.retryBtn')
)

const handleRemoteWarningPrimaryAction = () => {
  if (remotePrimaryActionDisabled.value) return
  if (hasPrivacyBlockedImages.value) {
    remoteImagePolicy.value = 'allow-once'
    const tabId = editorStore.currentFile?.id
    if (tabId) {
      editorStore.allowRemoteImagesForTab(tabId)
    }
  }
  if (isPdf.value) {
    handleGeneratePreview()
  } else {
    refreshHtmlAssetInspection().catch(() => {})
  }
}

const handleRemoteWarningContinue = () => {
  remoteWarningDismissed.value = true
}

const footerStatusDetail = computed(() => {
  if (previewState.saveFailed && effectivePreviewStatus.value === 'ready') {
    return t('exportSettings.preview.saveFailedDetail')
  }
  if (effectivePreviewStatus.value === 'generating') {
    return t('exportSettings.preview.generating')
  }
  if (
    (effectivePreviewStatus.value === 'ready' || effectivePreviewStatus.value === 'saved') &&
    effectiveMissingCount.value > 0
  ) {
    return t('exportSettings.preview.missingResources', {
      count: effectiveMissingCount.value
    })
  }
  switch (effectivePreviewStatus.value) {
    case 'ready':
      return t('exportSettings.preview.ready')
    case 'stale':
      return t('exportSettings.preview.stale')
    case 'saving':
      return t('exportSettings.preview.saving')
    case 'saved':
      return t('exportSettings.preview.saved')
    case 'failed':
      return t('exportSettings.preview.failedDetail')
    default:
      return t('exportSettings.preview.empty')
  }
})

const collectOptions = (): Record<string, unknown> => {
  const options: Record<string, unknown> = {
    type: exportType.value,
    reuseLastPath: repeatExport.value,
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

  if (!isPrintable.value) {
    options.htmlTitle = htmlTitle.value
    if (exportType.value === 'styledHtml') {
      options.selfContained = selfContainedHtml.value
    }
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

  // Page numbers belong to the PDF flow only (the design keeps them out of
  // print and styled-HTML export). Including them in the settings payload is
  // also what makes `computeSettingsVersion` treat a toggle as a change, so a
  // preview generated without them can never be saved after turning them on.
  if (exportType.value === 'pdf' && showPageNumber.value) {
    Object.assign(options, {
      pageNumbers: true,
      pageNumberPattern: t('exportSettings.headerFooter.pageNumberPattern')
    })
  }

  if (exportType.value === 'longPng') {
    options.imageExportOptions = {
      widthPreset: longPngWidth.value,
      paddingPx: longPngPadding.value,
      themeMode: longPngTheme.value,
      dpr: 2
    }
  }

  return options
}

const handleClicked = () => {
  const options = collectOptions()
  showExportSettingsDialog.value = false
  bus.emit('export', options)
}

const previewSettingsVersion = computed(() => computeSettingsVersion(collectOptions()))

let autoPreviewTimer: ReturnType<typeof setTimeout> | null = null
let previewRequestSeq = 0

const clearAutoPreviewTimer = () => {
  if (autoPreviewTimer) {
    clearTimeout(autoPreviewTimer)
    autoPreviewTimer = null
  }
}

const triggerPreviewRequest = (reason: 'manual' | 'auto') => {
  clearAutoPreviewTimer()
  if (!showExportSettingsDialog.value || !isPdf.value) return
  if (hasInvalidMargin.value) {
    if (reason === 'manual') {
      activeName.value = 'page'
    }
    return
  }
  if (previewState.status === 'saving') return
  if (reason === 'manual' && isBusy.value && activePreviewReason.value === 'manual') return

  const seq = (previewRequestSeq += 1)
  activePreviewReason.value = reason
  if (isPreparingPreview.value || previewState.status === 'generating') {
    cancelPendingPdfPreviewRequests()
  }
  isPreparingPreview.value = true
  requestPdfPreviewFromEditor(collectOptions())
    .catch((error: unknown) => {
      if (seq === previewRequestSeq) {
        console.error('Failed to start the PDF preview:', error)
      }
    })
    .finally(() => {
      if (seq === previewRequestSeq) {
        isPreparingPreview.value = false
        activePreviewReason.value = null
      }
    })
}

const scheduleAutoPreview = (delayMs: number) => {
  clearAutoPreviewTimer()
  if (!showExportSettingsDialog.value || !isPdf.value) return
  if (hasInvalidMargin.value || previewState.status === 'saving') return
  autoPreviewTimer = setTimeout(() => {
    autoPreviewTimer = null
    triggerPreviewRequest('auto')
  }, delayMs)
}

// Any option that changes paper, margins, theme, fonts, header/footer or TOC
// makes the paginated result obsolete: the old pages stay visible for
// reference, and debounced auto-preview regenerates with race-guard protection.
watch(previewSettingsVersion, (next) => {
  const versions = previewState.versions
  const changed =
    (versions && versions.settingsVersion !== next) ||
    (!versions && (isPreparingPreview.value || previewState.status === 'generating'))
  if (changed) {
    previewRequestSeq += 1
    cancelPendingPdfPreviewRequests()
    isPreparingPreview.value = false
    activePreviewReason.value = null
    pdfPreviewSession.invalidate('settings')
  }
  if (showExportSettingsDialog.value && isPdf.value && previewState.status !== 'saving') {
    if (hasInvalidMargin.value) {
      clearAutoPreviewTimer()
    } else if (changed || previewState.status === 'stale' || previewState.status === 'idle') {
      scheduleAutoPreview(650)
    }
  }
})

watch([longPngWidth, longPngPadding, longPngTheme], () => {
  scheduleLongPngEstimate()
})

watch(showExportSettingsDialog, (visible) => {
  if (!visible) {
    clearAutoPreviewTimer()
    previewRequestSeq += 1
    cancelPendingPdfPreviewRequests()
    isPreparingPreview.value = false
    activePreviewReason.value = null
    if (longPngEstimateTimer) {
      clearTimeout(longPngEstimateTimer)
      longPngEstimateTimer = null
    }
    hiddenForNativeSave.value = false
    pdfPreviewSession.teardown()
  }
})

watch(
  () => editorStore.currentFile?.id,
  (nextId, prevId) => {
    if (!showExportSettingsDialog.value || nextId === prevId) return
    if (previewState.versions || previewState.status !== 'idle') {
      pdfPreviewSession.invalidate('document')
    }
  }
)

const handleGeneratePreview = () => {
  triggerPreviewRequest('manual')
}

const currentDocumentVersion = (): string | null => {
  const id = editorStore.currentFile?.id
  if (!id) return null
  return `${id}:${documentRevisionSnapshots.currentRevision(id)}`
}

const handleSavePreview = async () => {
  const documentVersion = currentDocumentVersion()
  const versions = previewState.versions
  if (!versions) return
  if (documentVersion !== null && documentVersion !== versions.documentVersion) {
    pdfPreviewSession.invalidate('document')
  }
  if (previewState.status !== 'ready') return

  const file = editorStore.currentFile
  const pathname = (file as unknown as { pathname?: string } | null)?.pathname
  let defaultPath = 'report.pdf'
  if (pathname) {
    defaultPath = window.path.join(window.path.dirname(pathname), window.path.basename(pathname, '.md') + '.pdf')
  }

  const readCurrentVersions = () => ({
    documentVersion: currentDocumentVersion(),
    settingsVersion: computeSettingsVersion(collectOptions()),
    resourceVersion: versions.resourceVersion
  })
  const sessionAtSave = dialogSession

  // Hide the export modal before opening the OS save dialog while keeping the
  // preview session, current page, settings, and two-phase permit intact.
  hiddenForNativeSave.value = true
  await nextTick()
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  let outcome: PdfPreviewSaveOutcome = 'failed'
  try {
    outcome = await pdfPreviewSession.save({
      defaultPath,
      reuseLastPath: repeatExport.value,
      readCurrentVersions
    })
  } finally {
    hiddenForNativeSave.value = false
    if (sessionAtSave === dialogSession) {
      if (outcome === 'saved') {
        markPdfExportHistorySaved()
        hasPdfHistory.value = true
        showExportSettingsDialog.value = false
      } else if (showExportSettingsDialog.value) {
        await nextTick()
        if (previewState.status === 'ready') {
          saveButtonRef.value?.focus()
        }
      }
    }
  }
}

const openPdfDialogFallback = () => {
  showExportSettingsDialog.value = true
  hiddenForNativeSave.value = false
  if (!themesLoaded.value) {
    themesLoaded.value = true
    loadThemesFromDisk()
  }
}

const runQuickPdfExport = async (fromMenu: boolean): Promise<void> => {
  if (fromMenu) {
    if (!editorStore.currentFile) return
    restoreExportSettings()
    if (!hasSavedPdfExportHistory()) {
      showDialog('pdf')
      return
    }
    dialogSession += 1
    exportType.value = 'pdf'
    isPrintable.value = true
    repeatExport.value = false
    showPageNumber.value = false
    activeName.value = 'page'
    if (hasInvalidMargin.value) {
      openPdfDialogFallback()
      return
    }
  } else if (hasInvalidMargin.value) {
    activeName.value = 'page'
    return
  }

  if (exportBlockedRemoteImageCount.value > 0) {
    openPdfDialogFallback()
    return
  }

  const sessionAtQuick = dialogSession
  try {
    await requestPdfPreviewFromEditor(collectOptions())
  } catch {
    openPdfDialogFallback()
    return
  }
  if (sessionAtQuick !== dialogSession) return

  if (
    !canCompleteQuickExportWithoutDialog({
      hasHistory: true,
      status: previewState.status,
      layoutProblem: previewState.layoutProblem,
      missingCount: effectiveMissingCount.value
    })
  ) {
    openPdfDialogFallback()
    return
  }

  await handleSavePreview()
}

const handleQuickExportFromMenu = () => {
  runQuickPdfExport(true).catch(() => {})
}

const handleLocateEditor = (item: PdfPreviewMissingImageSummary) => {
  handleCancelPreview()
  nextTick(() => {
    bus.emit('locate-export-image-in-editor', {
      index: item.index,
      alt: item.alt,
      displayName: item.displayName
    })
  }).catch(() => {})
}

const handleCancelPreview = () => {
  clearAutoPreviewTimer()
  previewRequestSeq += 1
  cancelPendingPdfPreviewRequests()
  isPreparingPreview.value = false
  activePreviewReason.value = null
  hiddenForNativeSave.value = false
  pdfPreviewSession.close()
  showExportSettingsDialog.value = false
}

const onSelectChange = (key: string, value: unknown) => {
  const state: Record<string, Ref<unknown>> = {
    htmlTitle,
    pageSize,
    isLandscape,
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
    tocIncludeTopHeading,
    showPageNumber,
    avoidPageBreakInside,
    tocTitle
  }
  if (key in state) {
    state[key]!.value = value
  }
}

const loadThemesFromDisk = async () => {
  const inkiva = (window as unknown as { inkiva?: { paths?: { userDataPath?: string } } })
    .inkiva
  const userDataPath = inkiva?.paths?.userDataPath
  if (!userDataPath) return
  const themeDir = window.path.join(userDataPath, 'themes/export')

  if (!(await window.fileUtils.isDirectory(themeDir))) return
  let filenames
  try {
    filenames = await window.fileUtils.readdir(themeDir)
  } catch {
    return
  }

  for (const filename of filenames) {
    const fullname = window.path.join(themeDir, filename)
    if (!/.+\.css$/i.test(filename)) continue
    if (!(await window.fileUtils.isFile(fullname))) continue
    try {
      const buf = await window.fileUtils.readFile(fullname)
      const content = buf instanceof Uint8Array ? new TextDecoder('utf-8').decode(buf) : String(buf)
      const match = content.match(/^(?:\/\*+[ \t]*([A-z0-9 -]+)[ \t]*(?:\*+\/|[\n\r])?)/)
      const label = match && match[1] ? match[1] : filename
      themeList.value.push({ value: filename, label })
    } catch (e) {
      console.error('loadThemesFromDisk failed:', e)
    }
  }
}
</script>

<style scoped>
.print-settings-dialog {
  user-select: none;
}

.dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.dialog-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-primary, #1f2329);
  outline: none;
}

.dialog-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: var(--hit-target-sm, 28px);
  height: var(--hit-target-sm, 28px);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--icon-secondary);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.dialog-close-btn:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.dialog-close-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.dialog-close-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.row {
  margin-bottom: 12px;
}
.section-heading {
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary, #1f2329);
}

.page-number-warning {
  margin: 8px 0 0;
  color: var(--el-color-danger);
  font-size: 12px;
  line-height: 1.5;
}

.page-number-hint {
  font-size: 12px;
  opacity: 0.8;
}

.text {
  display: block;
  white-space: pre-wrap;
  word-break: break-word;
  margin-bottom: 10px;
  color: var(--text-secondary, #4b5563);
}

.dialog-body-grid {
  display: block;
}

.dialog-body-grid--pdf {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(285px, 1fr);
  gap: 16px;
  align-items: stretch;
  overflow: hidden;
}

.dialog-preview {
  order: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dialog-settings {
  order: 2;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.page-settings-stack,
.page-settings-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.two-col-grid,
.margin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}

.margin-field,
.custom-size-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.margin-field label,
.custom-size-field label {
  font-size: 12px;
  color: var(--text-secondary, #4b5563);
  line-height: 1.35;
}

.number-with-unit {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.unit-tag {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--text-tertiary, #6b7280);
}

.orientation-segmented {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.segmented-option {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: 6px;
  background: var(--surface-editor, #fff);
  color: var(--text-secondary, #4b5563);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.segmented-option input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  margin: 0;
}

.segmented-option.is-active {
  border-color: var(--color-accent, #0b63e5);
  background: var(--color-accent-soft, rgba(11, 99, 229, 0.08));
  color: var(--color-accent, #0b63e5);
  font-weight: 500;
}

.segmented-option:has(input:focus-visible) {
  outline: 2px solid var(--color-accent, #0b63e5);
  outline-offset: 2px;
}

.field-validation-error {
  margin: 6px 0 0 0;
  font-size: 12px;
  color: var(--color-danger-text);
}

.variable-chips-group {
  margin: 6px 0 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.variable-chips-label {
  font-size: 11px;
  color: var(--text-tertiary);
}

.variable-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.variable-chip {
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--surface-hover);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    background-color var(--motion-fast, 120ms),
    border-color var(--motion-fast, 120ms),
    color var(--motion-fast, 120ms);
}

.variable-chip:hover,
.variable-chip:active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.variable-chip:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.button-controlls {
  flex-shrink: 0;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.button-controlls--pdf {
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 16px;
}

.footer-status {
  flex: 1 1 220px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
}

.footer-status-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary, #1f2329);
}

.footer-status-title.is-error {
  color: var(--color-danger-text);
}

.footer-status-title.is-warning {
  color: var(--color-warning-text);
}

.footer-status-detail {
  font-size: 12px;
  color: var(--text-secondary);
  word-break: break-word;
}

.footer-status-detail.is-error {
  color: var(--color-danger-text);
}

.footer-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}

.button-controlls .button-plain,
.button-controlls .button-primary {
  min-height: 36px;
  padding: 0 14px;
  font-size: 13px;
  border-radius: 6px;
  white-space: nowrap;
  font-weight: 500;
  cursor: pointer;
}

.button-controlls .button-plain {
  border: 1px solid var(--border-default);
  background: var(--surface-editor, transparent);
  color: var(--text-primary, #1f2329);
  transition:
    border-color var(--motion-fast, 120ms),
    background-color var(--motion-fast, 120ms),
    color var(--motion-fast, 120ms);
}

.button-controlls .button-plain:hover:not(:disabled) {
  background: var(--surface-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--text-tertiary, #7b8794);
}

.button-controlls .button-plain:active:not(:disabled) {
  background: var(--surface-chrome, rgba(0, 0, 0, 0.08));
}

.button-controlls .button-plain:disabled,
.button-controlls .button-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.button-controlls button:focus-visible {
  outline: 2px solid var(--color-accent, #0b63e5);
  outline-offset: 2px;
}

.el-tab-pane section:first-child {
  margin-top: 0;
}

@media (max-width: 760px) {
  .dialog-body-grid--pdf {
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
    gap: 12px;
    padding-right: 2px;
  }

  .dialog-preview {
    flex: 0 0 auto;
    height: auto;
  }

  .dialog-settings {
    flex: 0 0 auto;
  }

  .button-controlls--pdf {
    flex-direction: column;
    align-items: stretch;
  }

  .footer-status {
    flex: 0 0 auto;
  }

  .footer-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .button-controlls .button-plain,
  .button-controlls .button-primary {
    min-height: 32px;
    padding: 0 10px;
  }
}

.html-export-page-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.html-feature-box {
  border: 1px solid var(--border-subtle, #e5e7eb);
  background: var(--surface-chrome, #f8fafc);
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.html-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
}

.html-checkbox-row input {
  margin-top: 2px;
  accent-color: var(--color-accent-solid, var(--color-accent, #2563eb));
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.html-checkbox-copy {
  min-width: 0;
}

.html-checkbox-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-primary, #1f2329);
}

.html-checkbox-sub {
  font-size: 11.5px;
  color: var(--text-secondary, #4b5563);
  margin-top: 2px;
  line-height: 1.4;
}

.html-size-meter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary, #4b5563);
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--surface-editor, #ffffff);
  border: 1px solid var(--border-subtle, #e5e7eb);
}

.html-size-pill {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary, #1f2329);
  background: var(--surface-hover, #f3f4f6);
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11.5px;
  white-space: nowrap;
}

.html-size-pill.warn {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.html-warn-banner {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 11px;
  border-radius: 6px;
  background: var(--color-warning-soft);
  border: 1px solid color-mix(in srgb, var(--color-warning-text) 35%, transparent);
  color: var(--color-warning-text);
  font-size: 12px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.html-warn-banner svg {
  flex: 0 0 16px;
  margin-top: 1px;
}

.html-anomaly-details {
  border: 1px solid var(--border-subtle, #e5e7eb);
  border-radius: 6px;
  background: var(--surface-editor, #ffffff);
  overflow: hidden;
}

.html-anomaly-summary {
  list-style: none;
  padding: 8px 11px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary, #1f2329);
  user-select: none;
}

.html-anomaly-summary:hover {
  background: var(--surface-hover, #f3f4f6);
}

.html-anomaly-summary:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.html-anomaly-toggle-hint {
  font-size: 11px;
  color: var(--text-tertiary, #6b7280);
  white-space: nowrap;
}

.html-anomaly-list {
  border-top: 1px solid var(--border-subtle, #e5e7eb);
  padding: 8px 11px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-height: 120px;
  overflow-y: auto;
}

.html-anomaly-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
}

.html-anomaly-path {
  font-family: ui-monospace, Consolas, monospace;
  color: var(--text-primary, #1f2329);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.html-tag-chip {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 4px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.html-tag-chip.tag-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text, var(--color-danger));
}

.html-tag-chip.tag-info {
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.html-tag-chip.tag-warn {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.html-footer-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.html-footer-hint {
  font-size: 11.5px;
  color: var(--text-tertiary, #6b7280);
}
</style>

<style>
.print-settings-dialog.is-native-save-hidden,
.print-settings-dialog.is-native-save-hidden .el-overlay,
.print-settings-dialog.is-native-save-hidden .el-dialog {
  display: none !important;
}

.print-settings-dialog--pdf .el-dialog.ag-dialog-table {
  width: min(1120px, calc(100vw - 32px)) !important;
  max-width: calc(100vw - 32px) !important;
  max-height: min(780px, calc(100vh - 24px)) !important;
  margin: 12px auto !important;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}

@media (max-width: 640px) {
  .print-settings-dialog--pdf .el-dialog.ag-dialog-table {
    width: calc(100vw - 16px) !important;
    max-width: calc(100vw - 16px) !important;
    max-height: calc(100vh - 16px) !important;
    margin: 8px auto !important;
  }
}

.print-settings-dialog .el-dialog__header {
  display: none;
}

.print-settings-dialog .el-dialog__body {
  padding: 16px 20px;
  box-sizing: border-box;
}

.print-settings-dialog--pdf .el-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 16px 20px;
}

@media (max-width: 640px) {
  .print-settings-dialog--pdf .el-dialog__body {
    padding: 12px;
  }
}

.print-settings-dialog--pdf .dialog-settings .el-tabs {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 auto;
}

.print-settings-dialog--pdf .dialog-settings .el-tabs__header {
  margin-bottom: 12px;
  flex-shrink: 0;
}

.print-settings-dialog--pdf .dialog-settings .el-tabs__nav {
  flex-wrap: wrap;
  gap: 2px 10px;
}

.print-settings-dialog--pdf .dialog-settings .el-tabs__item {
  height: auto;
  line-height: 28px;
  padding: 2px 4px;
}

.print-settings-dialog--pdf .dialog-settings .el-tabs__active-bar {
  display: none;
}

.print-settings-dialog--pdf .dialog-settings .el-tabs__item.is-active {
  color: var(--color-accent, #0b63e5);
  box-shadow: inset 0 -2px 0 var(--color-accent, #0b63e5);
}

.print-settings-dialog--pdf .dialog-settings .el-tabs__content {
  flex: 1 1 auto;
  max-height: 100%;
  box-sizing: border-box;
  padding: 0 12px 24px 0;
  overflow-x: hidden;
  overflow-y: auto;
}

.print-settings-dialog .el-tabs__content {
  max-height: 360px;
  overflow-x: hidden;
  overflow-y: auto;
}

@media (max-width: 760px) {
  .print-settings-dialog--pdf .dialog-settings .el-tabs__content {
    max-height: none;
    overflow: visible;
  }
}

.print-settings-dialog #pane-header .pref-text-box-item .el-input,
.print-settings-dialog .pref-select-item .el-select {
  width: 100% !important;
  max-width: 100%;
}

.print-settings-dialog .margin-field .el-input-number,
.print-settings-dialog .custom-size-field .el-input-number {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  flex: 1 1 auto;
}

.print-settings-dialog .el-tabs__content::-webkit-scrollbar:vertical {
  width: 5px;
}

.print-settings-dialog .el-input-number {
  & div {
    background: var(--surface-editor);
  }
  & input {
    border: none !important;
  }
}

.long-png-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 4px 0;
}

.long-png-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.long-png-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.export-segmented,
.long-png-segmented {
  display: inline-flex;
  width: 100%;
  box-sizing: border-box;
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: var(--surface-elevated, var(--surface-editor));
  border: 1px solid var(--border-subtle);
}

.export-seg-btn,
.long-png-seg-btn {
  flex: 1 1 0;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.export-seg-btn:focus-visible,
.long-png-seg-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.export-seg-btn.is-active,
.long-png-seg-btn.is-active {
  background: var(--color-accent-selected);
  color: var(--color-accent-text);
  font-weight: 600;
}

.preset-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}

.margin-preset-segmented {
  margin-bottom: 10px;
}

.hf-preset-segmented {
  width: 100%;
}

.remote-image-warn-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--color-warning-soft);
  border: 1px solid color-mix(in srgb, var(--color-warning-text) 35%, transparent);
  color: var(--color-warning-text);
  font-size: 12px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.remote-warn-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.remote-warn-title {
  font-weight: 600;
}

.remote-warn-detail {
  opacity: 0.92;
}

.remote-warn-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.remote-warn-btn {
  min-height: 28px;
  padding: 0 12px;
  font-size: 12px;
  border-radius: var(--radius-sm, 4px);
  border: 1px solid color-mix(in srgb, var(--color-warning-text) 35%, transparent);
  background: transparent;
  color: var(--color-warning-text);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.remote-warn-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-warning-text) 12%, transparent);
}

.remote-warn-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.remote-warn-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.remote-warn-btn--primary {
  background: var(--color-warning-text);
  border-color: var(--color-warning-text);
  color: var(--surface-editor, #ffffff);
  font-weight: 500;
}

.remote-warn-btn--primary:hover:not(:disabled) {
  opacity: 0.9;
  background: var(--color-warning-text);
}

.long-png-estimate-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--surface-elevated, var(--surface-editor));
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}

.long-png-estimate-label {
  color: var(--text-secondary);
}

.long-png-estimate-value {
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.long-png-warning-banner {
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12px;
  line-height: 1.45;
}
</style>
