<template>
  <div
    ref="editorWrapperRef"
    class="editor-wrapper"
    :class="[{ typewriter: typewriter, focus: focus, source: sourceCode }]"
    :dir="textDirection"
  >
    <div
      ref="editorRef"
      class="editor-component"
      data-inkiva-editor-root="true"
      :data-inkiva-kernel="activeKernel"
      data-composing="false"
      @dblclick="handleEditorDblClick"
    />
    <!-- BL-060: read-only Git Gutter overlay; unmounted (v-if) when no active hunks. -->
    <editor-gutter-overlay
      v-if="gitGutterOverlayVisible"
      :wrapper-el="editorWrapperRef"
      :scroll-container-el="editorRef"
      :markdown="currentFile?.markdown ?? ''"
      :hunks="gitActiveHunks"
      :selected-hunk-id="gitSelectedHunkId"
      :is-read-only="Boolean(currentFile?.isReadOnly)"
      @select-hunk="gitStore.SELECT_HUNK"
      @revert-hunk="gitStore.REVERT_HUNK"
      @open-full-diff="gitStore.OPEN_VS_HEAD_DIFF"
    />
    <!-- BL-062: read-only outer-lane authorship overlay; unmounted (v-if) when review mode is off. -->
    <editor-authorship-overlay
      v-if="authorshipOverlayVisible"
      :wrapper-el="editorWrapperRef"
      :scroll-container-el="editorRef"
      :document-id="currentFile?.id ?? ''"
      :markdown="currentFile?.markdown ?? ''"
    />
    <!-- BL-066: lazy read-only LanguageTool diagnostics overlay; unmounted when disabled or clean. -->
    <editor-inline-diagnostics-overlay
      v-if="languagetoolOverlayVisible"
      :wrapper-el="editorWrapperRef"
      :scroll-container-el="editorRef"
      :markdown="currentFile?.markdown ?? ''"
      :diagnostics="languagetoolDiagnostics"
      :selected-id="languagetoolSelectedId"
      @select-diagnostic="languagetoolStore.selectDiagnostic"
      @apply-replacement="handleLanguageToolReplacement"
      @ignore-rule="handleLanguageToolIgnoreRule"
    />
    <!-- BL-076: lazy read-only offline style & AI-ism overlay; unmounted when disabled or clean. -->
    <style-linter-overlay
      v-if="styleLinterOverlayVisible"
      :wrapper-el="editorWrapperRef"
      :scroll-container-el="editorRef"
      :markdown="currentFile?.markdown ?? ''"
      :issues="styleLinterIssues"
      :selected-id="styleLinterSelectedId"
      @select-issue="styleLinterStore.selectIssue"
      @ignore-item="handleStyleLinterIgnoreItem"
    />
    <!-- BL-074: lazy read-only cross-file embed cards; unmounted when document has no embeds. -->
    <editor-embed-overlay
      v-if="embedOverlayVisible"
      :wrapper-el="editorWrapperRef"
      :scroll-container-el="editorRef"
      :markdown="currentFile?.markdown ?? ''"
      :blocks="embedBlocks"
      :collapsed-map="embedCollapsedIds"
      @open-source="embedStore.openSource"
      @toggle-collapse="embedStore.toggleCollapsed"
      @reload="embedStore.reloadCurrentDocument"
    />
    <!-- BL-072: lazy @inkiva/kernel executable code blocks overlay; unmounted when disabled or absent. -->
    <code-block-run-overlay
      v-if="codeRunOverlayVisible"
      :wrapper-el="editorWrapperRef"
      :scroll-container-el="editorRef"
      :blocks="codeRunBlocks"
      :records-revision="codeRunRevision"
      :is-read-only="Boolean(currentFile?.isReadOnly)"
      :is-runtime-available="codeRunStore.isRuntimeAvailable"
      :get-record="codeRunStore.getRecordForBlock"
      @run="codeRunStore.runBlock"
      @abort="codeRunStore.abortBlock"
      @toggle-collapse="codeRunStore.toggleCollapsed"
      @clear="codeRunStore.clearBlockOutput"
      @insert-output="handleCodeRunInsertOutput"
    />
    <!-- BL-059: zero-noise edge hot zones for drag-adjusting the writing
         column width. Invisible at rest; a faint guide line fades in on hover.
         Hidden entirely on narrow panels (<560px) and unreachable in slideshow
         mode (the fixed full-screen BL-049 overlay swallows pointer events). -->
    <div v-if="edgeWidthZones.enabled" class="editor-width-layer">
      <div
        class="editor-width-hotzone editor-width-hotzone--left"
        :style="{ left: `${edgeWidthZones.leftOffsetPx}px`, width: `${edgeWidthZones.zoneWidthPx}px` }"
        @pointerdown="startEdgeWidthDrag($event, 'left')"
        @pointermove="handleEdgeWidthPointerMove"
        @pointerup="handleEdgeWidthPointerUp"
        @pointercancel="handleEdgeWidthPointerCancel"
        @wheel="handleEdgeZoneWheel"
        @dblclick="toggleEdgeWidthFullComfort"
      >
        <span class="editor-width-hotzone-line" aria-hidden="true" />
      </div>
      <div
        class="editor-width-hotzone editor-width-hotzone--right"
        :style="{ right: `${edgeWidthZones.rightOffsetPx}px`, width: `${edgeWidthZones.zoneWidthPx}px` }"
        @pointerdown="startEdgeWidthDrag($event, 'right')"
        @pointermove="handleEdgeWidthPointerMove"
        @pointerup="handleEdgeWidthPointerUp"
        @pointercancel="handleEdgeWidthPointerCancel"
        @wheel="handleEdgeZoneWheel"
        @dblclick="toggleEdgeWidthFullComfort"
      >
        <span class="editor-width-hotzone-line" aria-hidden="true" />
      </div>
    </div>
    <!-- BL-059: live width readout / toggle toast capsule. -->
    <div
      v-if="edgeWidthCapsule.visible"
      class="editor-width-capsule"
      :class="{ 'is-fading': edgeWidthCapsule.fading }"
      aria-hidden="true"
    >
      {{ edgeWidthCapsule.text }}
    </div>
    <inline-link-autocomplete
      v-if="inlineLinkVisible"
      :visible="inlineLinkVisible"
      :candidates="inlineLinkCandidates"
      :active-index="inlineLinkActiveIndex"
      :position="inlineLinkPosition"
      @select="applyInlineLinkCandidate"
    />
    <snippet-autocomplete
      v-if="snippetAutocompleteVisible"
      :visible="snippetAutocompleteVisible"
      :candidates="snippetCandidates"
      :active-index="snippetActiveIndex"
      :position="snippetPosition"
      @select="applySnippetCandidate"
    />
    <citation-overlay
      v-if="citationStore.enabled"
      ref="citationOverlayRef"
      :editor-element="editorRef"
      :read-only="Boolean(currentFile?.isReadOnly)"
      :source-code="sourceCode"
      @select="applyCitationCandidate"
    />
    <latex-completion-overlay
      v-if="latexCompletionVisible"
      :visible="latexCompletionVisible"
      :candidates="latexCandidates"
      :active-index="latexActiveIndex"
      :position="latexPosition"
      :symbols-expanded="latexSymbolsExpanded"
      @select="applyLatexCompletionEntry"
      @select-symbol="applyLatexCompletionEntry"
      @update:symbols-expanded="handleLatexSymbolsToggle"
    />
    <component
      :is="epDialog"
      v-model="linkCompletionVisible"
      class="ag-link-completion-dialog"
      :title="t('editor.linkCompletion.title')"
      :modal="true"
      :close-on-click-modal="false"
      width="480px"
      :close-on-press-escape="false"
      @close="cancelLinkCompletion"
    >
      <label
        class="ag-link-completion-label"
        for="ag-link-completion-destination"
      >
        {{ t('editor.linkCompletion.destination') }}
      </label>
      <input
        id="ag-link-completion-destination"
        ref="linkCompletionInput"
        v-model="linkCompletionQuery"
        class="ag-link-completion-input"
        :placeholder="t('editor.linkCompletion.placeholder')"
        autocomplete="off"
        aria-controls="ag-link-completion-list"
        :aria-expanded="linkSuggestionsVisible"
        @input="handleLinkCompletionInput"
        @keydown="handleLinkCompletionKeydown"
        @compositionstart="linkSession.setComposing(true)"
        @compositionend="handleLinkCompositionEnd"
      >
      <div
        v-if="linkSuggestionsVisible"
        id="ag-link-completion-list"
        class="ag-link-completion-list"
        role="listbox"
        :aria-label="t('editor.linkCompletion.suggestions')"
      >
        <p
          v-if="linkCompletionLoading"
          role="status"
        >
          {{ t('editor.linkCompletion.loading') }}
        </p>
        <p
          v-else-if="linkCompletionError"
          role="status"
        >
          {{ t('editor.linkCompletion.unavailable') }}
        </p>
        <p
          v-else-if="linkCompletionNeedsSave"
          role="status"
        >
          {{ t('editor.linkCompletion.saveAsFirst') }}
        </p>
        <p
          v-else-if="!linkCompletionWorkspaceAvailable"
          role="status"
        >
          {{ t('editor.linkCompletion.noWorkspace') }}
        </p>
        <p
          v-else-if="!linkCompletionCandidates.length"
          role="status"
        >
          {{ t('editor.linkCompletion.noMatches') }}
        </p>
        <button
          v-for="(candidate, index) in linkCompletionCandidates"
          :key="candidate.pathname"
          type="button"
          class="ag-link-completion-option"
          role="option"
          :aria-selected="index === linkCompletionFocusedIndex"
          :class="{ active: index === linkCompletionFocusedIndex }"
          @mousedown.prevent
          @click="selectLinkCompletionCandidate(index)"
        >
          {{ candidate.relativePath }}
        </button>
      </div>
      <template #footer>
        <el-button @click="cancelLinkCompletion">
          {{ t('common.cancel') }}
        </el-button>
        <el-button
          type="primary"
          :disabled="!linkCompletionQuery.trim() || linkCompletionSubmitting"
          @click="confirmLinkCompletion"
        >
          {{ t('common.ok') }}
        </el-button>
      </template>
    </component>
    <div
      v-show="imageViewerVisible"
      class="image-viewer"
    >
      <span
        class="icon-close"
        @click="setImageViewerVisible(false)"
      >
        <CloseIcon />
      </span>
      <div ref="imageViewerRef" />
    </div>
    <ImageLightbox
      :visible="lightboxVisible"
      :src="lightboxSrc"
      :alt="lightboxAlt"
      :is-diagram="lightboxIsDiagram"
      :diagram-type="lightboxDiagramType"
      :tab-id="currentFile?.id ?? ''"
      :document-path="currentFile?.pathname ?? null"
      :is-read-only="Boolean(currentFile?.isReadOnly)"
      :is-encrypted-document="Boolean(currentFile?.isEncrypted)"
      @close="closeImageLightbox"
      @redacted="handleInvalidateImageCache"
    />
    <OcrCaptureCapsule
      v-if="ocrCapsule.state.visible"
      :visible="ocrCapsule.state.visible"
      :text="ocrCapsule.state.text"
      :copied="ocrCapsule.state.copied"
      :is-read-only="Boolean(currentFile?.isReadOnly)"
      @insert="handleInsertOcrMarkdown"
      @copy="handleCopyOcrText"
      @close="ocrCapsule.dismiss()"
      @pause="ocrCapsule.pauseDismiss()"
      @resume="ocrCapsule.resumeDismiss()"
    />
    <component
      :is="epDialog"
      v-model="dialogTableVisible"
      :show-close="isShowClose"
      :modal="true"
      class="ag-insert-table-dialog"
      width="454px"
      center
      dir="ltr"
    >
      <template #title>
        <div class="dialog-title">
          {{ t('editor.insertTable.title') }}
        </div>
      </template>
      <component
        :is="epForm"
        :model="tableChecker"
        :inline="true"
      >
        <component
          :is="epFormItem"
          :label="t('editor.insertTable.rows')"
        >
          <component
            :is="epInputNumber"
            ref="rowInput"
            v-model="tableChecker.rows"
            size="mini"
            controls-position="right"
            :min="1"
            :max="30"
          />
        </component>
        <component
          :is="epFormItem"
          :label="t('editor.insertTable.columns')"
        >
          <component
            :is="epInputNumber"
            v-model="tableChecker.columns"
            size="mini"
            controls-position="right"
            :min="1"
            :max="20"
          />
        </component>
      </component>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="dialogTableVisible = false">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            @click="handleDialogTableConfirm"
          >
            {{ t('common.ok') }}
          </el-button>
        </div>
      </template>
    </component>
    <component
      :is="epDialog"
      v-model="tablePasteOverwriteVisible"
      :modal="true"
      :close-on-click-modal="false"
      class="ag-table-paste-overwrite-dialog"
      width="454px"
      center
      @closed="handleTablePasteOverwriteClosed"
    >
      <template #title>
        <div class="dialog-title">
          {{ t('editor.tablePaste.overwriteTitle') }}
        </div>
      </template>
      <div class="table-paste-overwrite-message">
        <p>{{ t('editor.tablePaste.overwriteMessage', { range: tablePasteOverwrite.range }) }}</p>
        <p>{{ t('editor.tablePaste.nonEmptyCount', { count: tablePasteOverwrite.nonEmptyCount }) }}</p>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="finishTablePasteOverwrite(false)">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            @click="finishTablePasteOverwrite(true)"
          >
            {{ t('editor.tablePaste.replace') }}
          </el-button>
        </div>
      </template>
    </component>
    <component
      :is="epDialog"
      v-model="tableResizeConfirmVisible"
      :modal="true"
      :close-on-click-modal="false"
      class="ag-table-resize-confirm-dialog"
      width="454px"
      center
      @closed="handleTableResizeConfirmClosed"
    >
      <template #title>
        <div class="dialog-title">
          {{ t('editor.tableResize.confirmTitle') }}
        </div>
      </template>
      <div class="table-paste-overwrite-message">
        <p>{{ t('editor.tableResize.resizeMessage', { from: tableResizeConfirm.from, to: tableResizeConfirm.to }) }}</p>
        <p>{{ t('editor.tableResize.removeMessage', { rows: tableResizeConfirm.rowsRemoved, columns: tableResizeConfirm.columnsRemoved }) }}</p>
        <p>{{ t('editor.tableResize.nonEmptyCount', { count: tableResizeConfirm.nonEmptyCount }) }}</p>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="finishTableResizeConfirm(false)">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            @click="finishTableResizeConfirm(true)"
          >
            {{ t('editor.tableResize.resize') }}
          </el-button>
        </div>
      </template>
    </component>
    <goto-line-dialog
      v-if="gotoLineVisible"
      :visible="gotoLineVisible"
      :max-line="gotoLineMaxLine"
      @jump="handleGotoLine"
      @close="gotoLineVisible = false"
    />
    <ai-paste-clean-toast
      v-if="aiPasteToast.visible"
      :visible="aiPasteToast.visible"
      :status="aiPasteToast.status"
      :applied-rules="aiPasteToast.appliedRules"
      @apply="applyAiPasteClean"
      @undo="undoAiPasteClean"
      @dismiss="dismissAiPasteClean"
    />
    <authorship-review-drawer v-if="authorshipReviewDrawerOpen" />
    <component
      :is="epDialog"
      v-model="offlineImageConfirm.visible"
      :modal="true"
      :close-on-click-modal="false"
      class="ag-image-guard-dialog"
      width="440px"
      center
      data-testid="bl057-localize-confirm-dialog"
      @closed="handleOfflineImageConfirmClosed"
    >
      <template #title>
        <div class="dialog-title">
          {{ t('image.alert.offlineGuardTitle') }}
        </div>
      </template>
      <div class="image-guard-message">
        <p>{{ t('image.alert.offlineGuard', { host: offlineImageConfirm.host }) }}</p>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="finishOfflineImageConfirm(false)">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            data-testid="bl057-localize-allow-once-btn"
            @click="finishOfflineImageConfirm(true)"
          >
            {{ t('image.alert.allowOnce') }}
          </el-button>
        </div>
      </template>
    </component>
    <component
      :is="epDialog"
      v-model="base64BloatConfirm.visible"
      :modal="true"
      :close-on-click-modal="false"
      class="ag-image-guard-dialog"
      width="440px"
      center
      data-testid="base64-bloat-confirm-dialog"
      @closed="handleBase64BloatConfirmClosed"
    >
      <template #title>
        <div class="dialog-title">
          {{ t('image.alert.bloatTitle') }}
        </div>
      </template>
      <div class="image-guard-message">
        <p>
          {{
            t('image.alert.bloatWarning', {
              size: base64BloatConfirm.sizeLabel,
              estimated: base64BloatConfirm.estimatedLabel
            })
          }}
        </p>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="finishBase64BloatConfirm(false)">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            data-testid="base64-bloat-confirm-btn"
            @click="finishBase64BloatConfirm(true)"
          >
            {{ t('image.alert.continueConvert') }}
          </el-button>
        </div>
      </template>
    </component>
    <AiReviewOverlay
      v-if="activeKernel === 'inkivaya' && aiReviewDocPath"
      :human-bridge="aiReviewHumanBridge"
      :doc-path="aiReviewDocPath"
      :current-doc-fingerprint="aiReviewDocFingerprint"
      :active-streams="aiReviewActiveStreams"
      :refresh-token="aiReviewRefreshToken"
      :on-abort-stream="handleAbortAiStream"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick, markRaw, toRaw, defineAsyncComponent, type Component } from 'vue'
import log from 'electron-log'
import {
  Muya,
  CodeBlockLanguageSelector,
  EmojiSelector,
  FootnoteTool,
  ImageEditTool,
  ImagePathPicker,
  ImageResizeBar,
  ImageToolBar,
  InlineFormatToolbar,
  LinkTools,
  ParagraphFrontButton,
  ParagraphFrontMenu,
  ParagraphQuickInsertMenu,
  PreviewToolBar,
  TableChessboard,
  TableColumnToolbar,
  TableDragBar,
  TableRowColumMenu,
  CONTENT_SWITCH_PROGRESSIVE_RENDER_START_DELAY_MS,
  wordCount as muyaWordCount,
  en,
  de,
  es,
  fr,
  ja,
  ko,
  pt,
  tr,
  zhCN,
  zhTW,
  type IHeadingCollapseState,
  type IImageDecodedEvidence,
  type ILocale,
  type ITableOverwriteRequest,
  type ITableResizeRequest
} from '@muyajs/core'
import { exportStyledHTML, type HeaderFooterPart } from '@/util/exportHtml'
import { applyCursor, isIndexCursor } from '@/util/cursor'
import {
  buildHeadingRecords,
  collectTouchedCollapseKeys,
  mergeRestoredCollapseStates,
  resolveCollapseRestore
} from '@/services/collapseRestore'
import bus, { type BusEvents } from '@/bus'
import {
  buildVersionSnapshot,
  collectResourceSnapshots,
  extractLocalImagePaths,
  readResourceHash
} from '@/components/exportSettings/previewVersions'
import { collectFooterTexts, type HeaderFooterTexts } from '@/services/pageNumberLayoutCheck'
import { setPdfPreviewContentProvider } from '@/services/pdfPreviewContentProvider'
import { resolveLocalImageSrc } from '@/util/resolveImageSrc'
import type { Handler } from 'mitt'
type AuthorImageDimensionsModule = typeof import('@shared/pdf/authorImageDimensions')
let authorImageDimensionsModulePromise: Promise<AuthorImageDimensionsModule> | null = null
const loadAuthorImageDimensions = () => {
  authorImageDimensionsModulePromise ??= import('@shared/pdf/authorImageDimensions')
  return authorImageDimensionsModulePromise
}
import { DEFAULT_EDITOR_FONT_FAMILY, DEFAULT_CODE_FONT_FAMILY } from '@/config'
import notice from '@/services/notification'
import { DocumentEditorRuntime } from '@/services/documentEditorRuntime'
import type { ColdTabHandle, EditorHostPort } from '@/editor/EditorHostPort'
import { MuyaHostAdapter } from '@/editor/MuyaHostAdapter'
import { createEditorHost, getKernelDiagnostics, resolveActiveKernel } from '@/editor/kernelSwitch'
import { attachInkivaBenchHook, isRendererBenchModeEnabled } from '@/editor/inkivaBenchHook'
import { activeEditorHost } from '@/editor/activeEditorHost'
import { bindInkivayaHostToStore, type InkivayaHostSyncHandle } from '@/editor/inkivayaHostSync'
import type { Sha256Digest, StagedProposalSummary, StructuredWriteResult } from '@inkiva/inkivaya'
import type { ActiveStreamSummary, AiReviewHumanBridge } from '@/components/aiReview/useAiReviewState'
import type { AiStreamSlotManager } from '@/editor/ai/aiStreamSlot'
import type { LiveTabBridgeConsumerHandle, LiveTabBridgeTransport } from '@/editor/ai/liveTabBridgeConsumer'
import {
  applyHostMarkdown,
  buildInkivayaSelectionChange,
  createHostSearchState,
  getHostMarkdownSnapshot,
  getHostToc,
  isHostCommandReadyForFocus,
  runHostFind,
  runHostCreateTable,
  runHostEditParagraph,
  runHostInlineFormat,
  runHostParagraphAction,
  runHostRenumberFootnotes,
  runHostCopyPaste,
  runHostRedo,
  runHostReplace,
  runHostSearch,
  runHostSelectAll,
  runHostSetContent,
  runHostUndo,
  type HostSearchOpt
} from '@/editor/editorHostActions'
import {
  attachInkivayaFloatTools,
  type InkivayaFloatToolsHandle
} from '@/editor/inkivayaFloatTools'
import {
  attachInkivayaTableTools,
  type InkivayaTableEngine,
  type InkivayaTableToolsHandle
} from '@/editor/inkivayaTableTools'
import {
  attachInkivayaImageTools,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'
import {
  attachInkivayaDiagramTools,
  type InkivayaDiagramToolsHandle
} from '@/editor/inkivayaDiagramTools'
import {
  attachInkivayaCodeHighlight,
  type InkivayaCodeHighlightHandle
} from '@/editor/inkivayaCodeHighlight'
import Printer from '@/services/printService'
import { SpellcheckerLanguageCommand } from '@/commands'
import { SpellChecker } from '@/spellchecker'
import { isOsx, animatedScrollTo } from '@/util'
import { getContentHash, moveImageToFolder, uploadImage } from '@/util/fileSystem'
import {
  buildFormattedImageFilename,
  DEFAULT_IMAGE_NAMING_TEMPLATE,
  IMAGE_NAMING_TOKENS,
  sanitizeImageBaseName
} from '@shared/imageNaming'
import { requestImageCustomName } from '@/services/imageRenamePrompt'
import { getDocumentExportController } from '@/services/documentExport'
import { guessClipboardFilePath } from '@/util/clipboard'
import { dataUrlToFile } from '@/util/imageData'
import { compressImageToWebp } from '@/util/imageWebpCompressor'
import { popupContextMenu, type ContextMenuItem } from '@/contextMenu/popupMenu'
import {
  getCssForOptions,
  getHtmlToc,
  resolveHeaderFooterPart,
  resolvePdfHeaderFooterContext,
  type PdfCssOptions,
  type HtmlTocOptions
} from '@/util/pdf'
import { resolveTocHeadingElement } from '@/util/tocNavigation'
import { createTocRefreshScheduler, createTocScrollSync } from '@/util/tocOutline'
import { createEditorLayoutReconciler } from '@/util/editorLayout'
import { createDocumentGeometryProjection } from '@/util/documentGeometry'
import { resolveBlockTargetForLine } from '@/util/lineNavigation'
import {
  createTypewriterFollowController,
  getTypewriterTargetScrollTop,
  isTypewriterEditingInput
} from '@/util/typewriterFollow'
import { addCommonStyle, setEditorWidth } from '@/util/theme'
import {
  BL059_CONSTANTS,
  computeEdgeZoneLayout,
  dragWidthFromPointer,
  formatToggleToast,
  formatWidthPreference,
  formatWidthReadout,
  isEdgeInteractionEnabled,
  readComfortWidthMemory,
  resolveFullComfortToggle,
  stepWidthPx,
  writeComfortWidthMemory
} from '@/util/editorWidth'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { useGitStore } from '@/store/git'
import { useAuthorshipStore } from '@/store/authorship'
import { useLanguagetoolStore } from '@/store/languagetool'
import { useStyleLinterStore } from '@/store/styleLinter'
import { useEmbedStore } from '@/store/embed'
import { useCodeRunStore } from '@/store/codeRun'
import { insertCodeExecutionOutputBlock } from '@shared/plugins/codeRun'
import type { CodeRunBlockRecord, ExecutableCodeBlock } from '@shared/types/codeRun'
import { useLayoutStore } from '@/store/layout'
import { SplitScrollSyncLock } from '@/util/splitSync'
import { useProjectStore } from '@/store/project'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import { useCommandCenterStore } from '@/store/commandCenter'
import { createContentPipelineRegistry } from '@/services/contracts'
import { computeAiPasteCleanedMarkdown, registerAiPasteCleaner } from '@/services/paste'
import {
  VIEW_STATE_PERSIST_DEBOUNCE_MS,
  extractLineColumnFromTab,
  loadRestorableViewState,
  navigateHistoryDirection,
  persistViewStateForTab,
  pushNavigationLocation
} from '@/services/navigation/viewStatePersistence'
import type { NavigationLocation } from '@/services/navigation/navigationHistory'
import type { ParsedLineColumn } from './GotoLineDialog.vue'
import { formatCjkMarkdown } from '@shared/markdown/cjkMarkdownFormatter'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { Context } from '@inkiva/kernel'
import {
  DIAGRAM_CLI_SERVICE_NAME,
  diagramCliPlugin,
  type DiagramCliService
} from '@/services/diagramCli/diagramCliPlugin'
const GotoLineDialog = defineAsyncComponent(() => import('./GotoLineDialog.vue'))
const AiPasteCleanToast = defineAsyncComponent(() => import('./AiPasteCleanToast.vue'))
const ImageLightbox = defineAsyncComponent(() => import('../lightbox/ImageLightbox.vue'))
const OcrCaptureCapsule = defineAsyncComponent(() => import('../ocr/OcrCaptureCapsule.vue'))
import {
  buildMarkdownWithInsertedOcr,
  createOcrCapsuleController
} from '../ocr/ocrCapsuleState'
const EditorGutterOverlay = defineAsyncComponent(() => import('./EditorGutterOverlay.vue'))
const EditorAuthorshipOverlay = defineAsyncComponent(() => import('./EditorAuthorshipOverlay.vue'))
const AuthorshipReviewDrawer = defineAsyncComponent(() => import('./AuthorshipReviewDrawer.vue'))
const EditorInlineDiagnosticsOverlay = defineAsyncComponent(
  () => import('./EditorInlineDiagnosticsOverlay.vue')
)
const StyleLinterOverlay = defineAsyncComponent(
  () => import('./StyleLinterOverlay.vue')
)
const EditorEmbedOverlay = defineAsyncComponent(
  () => import('./EditorEmbedOverlay.vue')
)
const CodeBlockRunOverlay = defineAsyncComponent(() => import('./CodeBlockRunOverlay.vue'))
import { debouncedSendBufferedState } from '@/store/bufferedState'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { getApplicationAppearance } from 'common/theme'
import { SyntheticHistory, type IFileHistoryLike } from './syntheticHistory'
import { isStaleEditorEvent, pruneKeyedDocumentCollections } from './editorEventGuard'
import {
  EditorSnapshotScheduler,
  getEditorMutationPolicy,
  shouldCaptureEditorBlocks,
  type EditorSnapshotMode
} from './editorHotPath'
import { rendererPerformance, rendererPerformanceMonitor } from '@/services/performance/runtime'
import { createInputParseProbe } from '@/services/performance/inputParse'
import { scheduleEditorPerformanceMilestones } from './editorPerformanceMilestones'
import {
  getEditorScrollInteractionRevision,
  markEditorScrollInteraction,
  getExplicitEditorInteractionRevision,
  markExplicitEditorInteractionRevision
} from '@/services/editorInteraction'
import { BACKGROUND_PRIORITY, BackgroundTaskScheduler } from '@/util/backgroundScheduler'
import { LinkCompletionSession } from '@/services/linkCompletion'
const InlineLinkAutocomplete = defineAsyncComponent(() => import('./InlineLinkAutocomplete.vue'))
const SnippetAutocomplete = defineAsyncComponent(() => import('./SnippetAutocomplete.vue'))
const CitationOverlay = defineAsyncComponent(() => import('./CitationOverlay.vue'))
import { useCitationStore } from '@/store/citation'
import type { CitationSelectionPayload } from './CitationOverlay.vue'
const LatexCompletionOverlay = defineAsyncComponent(() => import('./LatexCompletionOverlay.vue'))
import {
  detectInlineLinkContext,
  lookupInlineLinkCandidates,
  type InlineLinkCandidate,
  type InlineLinkContext
} from '@/services/inlineLinkAutocomplete'
import {
  detectSnippetQuery,
  expandSnippetTemplate
} from '@shared/snippets/snippetEngine'
import { transformSelectedText } from '@shared/snippets/textTransform'
import type {
  CustomSnippet,
  SnippetQueryMatch,
  TextTransformKind
} from '@shared/types/snippets'
import {
  detectLatexCompletionContext,
  shouldProbeLatexCompletion,
  type LatexAffiliationLike,
  type LatexCompletionContext,
  type LatexFormatTokenLike
} from '@/services/latexCompletionContext'
import type { LatexCommandEntry } from '@shared/math/latexCommands'
import type { MarkdownLinkCandidate } from '@shared/types/documentIntelligence'

// Desktop owns bundled Open Sans fonts and base editor styles in
// `src/renderer/src/assets/styles/editorBase.css`; the fallback engine named
// imports above remain until legacy retirement is approved.
import { Close as CloseIcon } from '@element-plus/icons-vue'

// Element Plus dialog-suite components are resolved at runtime through
// `loadElementPlusDialogSuite`: the static tags would pull dialog/form/form-item,
// input-number, input and async-validator into the first-screen appEntry bundle
// even though every dialog here only opens on a user action. The suite loads on
// the first dialog-open request (see the visibility watch below) instead of at
// editor mount, so its chunk evaluation never lands inside startup or the
// interaction-critical window.
const epDialog = shallowRef<Component | null>(null)
const epForm = shallowRef<Component | null>(null)
const epFormItem = shallowRef<Component | null>(null)
const epInputNumber = shallowRef<Component | null>(null)
let epDialogSuitePromise: Promise<void> | null = null
function loadElementPlusDialogSuite (): Promise<void> {
  epDialogSuitePromise ??= Promise.all([
    import('element-plus/es/components/dialog/index.mjs'),
    import('element-plus/es/components/form/index.mjs'),
    import('element-plus/es/components/input-number/index.mjs'),
    import('element-plus/es/components/dialog/style/css.mjs'),
    import('element-plus/es/components/form/style/css.mjs'),
    import('element-plus/es/components/input-number/style/css.mjs')
  ]).then(([dialog, form, inputNumber]) => {
    epDialog.value = dialog.ElDialog
    epForm.value = form.ElForm
    epFormItem.value = form.ElFormItem
    epInputNumber.value = inputNumber.ElInputNumber
  }).catch(() => {})
  return epDialogSuitePromise
}

const { t } = useI18n()
const STANDAR_Y = 320

// Map the desktop language preference to the engine's bundled locale objects.
const MUYA_LOCALES: Record<string, ILocale> = {
  en,
  de,
  es,
  fr,
  ja,
  ko,
  pt,
  tr,
  'zh-CN': zhCN,
  'zh-TW': zhTW
}

const getMuyaLocale = (language: string): ILocale => MUYA_LOCALES[language] ?? en

// `Muya.use(...)` appends to the static `Muya.plugins` array, and every
// `init()` instantiates the full list. Registration is process-global, so guard
// it with a module-level flag — otherwise remounting this component in the same
// renderer (window reuse / HMR) would register duplicate plugins and spawn
// duplicate UI handlers. The per-plugin option closures (imageAction/jumpClick)
// only read app-singleton Pinia stores, so capturing them once is correct.
let muyaPluginsRegistered = false

// The `@muyajs/core` `Muya` surface is deliberately permissive (`[key: string]:
// any` in muya-core.d.ts); everything that crosses the editor boundary leans on
// it, so the instance handle stays `any` until the engine ships built typings.
type MuyaInstance = any

// The engine's `selection-change` / `json-change` payload. The consumed
// `@muyajs/core` declaration does not re-export this shape, so describe the
// fields the desktop reads (each is re-cast in the body); the index signature
// keeps the boundary permissive for anything not enumerated here.
interface MuyaChange {
  anchorPath?: Array<string | number>
  focusPath?: Array<string | number>
  anchorBlock?: { text?: string } | null
  focusBlock?: { text?: string } | null
  anchorBlockInfo?: { type?: string; functionType?: string } | null
  focusBlockInfo?: { type?: string; functionType?: string } | null
  affiliation?: EngineAffiliationEntry[]
  anchor?: { offset?: number } | null
  focus?: { offset?: number } | null
  cursorCoords?: { y?: number } | null
  formats?: SelectionFormatLike[]
  tocChanged?: boolean
  mutationKind?: 'text-only' | 'structural' | 'diagram'
  [key: string]: unknown
}

const props = defineProps<{
  markdown?: string
  cursor?: unknown
  textDirection: string
  platform?: string
  hideFrontmatter?: boolean
}>()

// Get stores
const preferencesStore = usePreferencesStore()
const editorStore = useEditorStore()
const layoutStore = useLayoutStore()
const projectStore = useProjectStore()
const documentIntelligenceStore = useDocumentIntelligenceStore()
const gitStore = useGitStore()
const {
  activeHunks: gitActiveHunks,
  selectedHunkId: gitSelectedHunkId,
  hasActiveHeadBaseline: gitHasActiveHeadBaseline
} = storeToRefs(gitStore)
const gitGutterOverlayVisible = computed(
  () =>
    !sourceCode.value &&
    gitHasActiveHeadBaseline.value &&
    gitActiveHunks.value.length > 0
)
const authorshipStore = useAuthorshipStore()
const {
  reviewModeEnabled: authorshipReviewModeEnabled,
  reviewDrawerOpen: authorshipReviewDrawerOpen,
  activeSegments: authorshipActiveSegments
} = storeToRefs(authorshipStore)
const authorshipOverlayVisible = computed(
  () =>
    !sourceCode.value &&
    authorshipReviewModeEnabled.value &&
    authorshipActiveSegments.value.length > 0
)

const diagramCliKernelCtx = new Context()
diagramCliKernelCtx.plugin(diagramCliPlugin, {
  isOffline: () => Boolean(preferencesStore.blockRemoteImages),
  hasPlantumlServer: () => Boolean((preferencesStore.plantumlServer || '').trim())
})
const diagramCliService = diagramCliKernelCtx.get<DiagramCliService>(DIAGRAM_CLI_SERVICE_NAME)
const languagetoolStore = useLanguagetoolStore()
const {
  enabled: languagetoolEnabled,
  diagnostics: languagetoolDiagnostics,
  selectedDiagnosticId: languagetoolSelectedId
} = storeToRefs(languagetoolStore)
const languagetoolOverlayVisible = computed(
  () =>
    !sourceCode.value &&
    languagetoolEnabled.value &&
    languagetoolDiagnostics.value.length > 0
)

const handleLanguageToolReplacement = (payload: {
  diagnosticId: string
  replacement: string
}): void => {
  const muya = editor.value
  if (!muya) return
  languagetoolStore.applyReplacement(payload.diagnosticId, payload.replacement, (nextMd) => {
    if (typeof muya.replaceContent === 'function') {
      muya.replaceContent(nextMd)
    } else {
      muya.setContent(nextMd)
    }
  })
}

const handleLanguageToolIgnoreRule = (ruleId: string): void => {
  languagetoolStore.ignoreRule(ruleId).catch(() => {})
}

const styleLinterStore = useStyleLinterStore()
const {
  enabled: styleLinterEnabled,
  issues: styleLinterIssues,
  selectedIssueId: styleLinterSelectedId
} = storeToRefs(styleLinterStore)
const styleLinterOverlayVisible = computed(
  () =>
    !sourceCode.value &&
    styleLinterEnabled.value &&
    styleLinterIssues.value.length > 0
)

const handleStyleLinterIgnoreItem = (ignoreKey: string): void => {
  styleLinterStore.ignoreItem(ignoreKey).catch(() => {})
}

const embedStore = useEmbedStore()
const {
  blocks: embedBlocks,
  collapsedIds: embedCollapsedIds,
  hasBlocks: hasEmbedBlocks
} = storeToRefs(embedStore)
const embedOverlayVisible = computed(
  () => !sourceCode.value && hasEmbedBlocks.value
)

const codeRunStore = useCodeRunStore()
const {
  enabled: codeRunEnabled,
  executableBlocks: codeRunBlocks,
  revision: codeRunRevision
} = storeToRefs(codeRunStore)
const codeRunOverlayVisible = computed(
  () => !sourceCode.value && codeRunEnabled.value && codeRunBlocks.value.length > 0
)

const handleCodeRunInsertOutput = (
  block: ExecutableCodeBlock,
  record: CodeRunBlockRecord
): void => {
  const muya = editor.value
  const markdown = currentFile.value?.markdown
  if (!muya || typeof markdown !== 'string' || currentFile.value?.isReadOnly) return
  const nextMd = insertCodeExecutionOutputBlock(
    markdown,
    block,
    {
      stdout: record.stdout,
      stderr: record.stderr,
      exitCode: record.exitCode,
      updatedAt: record.updatedAt
    },
    t('codeRun.noOutput')
  )
  if (nextMd === markdown) return
  if (typeof muya.replaceContent === 'function') {
    muya.replaceContent(nextMd)
  } else {
    muya.setContent(nextMd)
  }
}

// Use storeToRefs to extract reactive properties from the stores
const {
  // Preferences
  preferLooseListItem,
  autoPairBracket,
  autoPairMarkdownSyntax,
  autoPairQuote,
  bulletListMarker,
  orderListDelimiter,
  tabSize,
  listIndentation,
  frontmatterType,
  superSubScript,
  footnote,
  katexMacros,
  wordCountExcludeFrontmatter,
  isHtmlEnabled,
  isGitlabCompatibilityEnabled,
  lineHeight,
  fontSize,
  paragraphSpacing,
  codeFontSize,
  codeFontFamily,
  codeBlockLineNumbers,
  trimUnnecessaryCodeBlockEmptyLines,
  editorFontFamily,
  hideQuickInsertHint,
  hideLinkPopup,
  autoCheck,
  editorLineWidth,
  editorBottomOverscroll,
  editorAutoNumberingHeadings,
  wrapCodeBlocks,
  imageInsertAction,
  imagePreferRelativeDirectory,
  imageRelativeDirectoryBase,
  imageRelativeDirectoryName,
  imageFolderPath,
  imageNamingPreset,
  imageNamingTemplate,
  imagePromptRenameOnPaste,
  imageWebpCompressionEnabled,
  imageWebpCompressionQuality,
  imageWebpCompressionMaxWidth,
  showImageCaption,
  fallbackImageCaptionToAlt,
  blockRemoteImages,
  theme,
  sequenceTheme,
  hideScrollbar,
  spellcheckerEnabled,
  spellcheckerNoUnderline,
  spellcheckerLanguage,
  spellcheckerLanguages,
  language,

  // Edit modes
  typewriter,
  focus,
  sourceCode
} = storeToRefs(preferencesStore)

// Editor store refs
const { currentFile, tabs, listToc } = storeToRefs(editorStore)

watch(
  () => [currentFile.value?.id, currentFile.value?.pathname, currentFile.value?.markdown] as const,
  ([, pathname, markdown]) => {
    embedStore.scheduleResolveForCurrentDocument({
      sourcePath: pathname ?? null,
      markdown: markdown ?? ''
    })
  },
  { immediate: true }
)
const typewriterFollow = createTypewriterFollowController(typewriter.value)
let cancelActiveTypewriterScroll: (() => void) | null = null
const stopTypewriterScrollAnimation = (): void => {
  cancelActiveTypewriterScroll?.()
  cancelActiveTypewriterScroll = null
}
const suspendTypewriterFollow = (): void => {
  stopTypewriterScrollAnimation()
  typewriterFollow.suspend()
}

// Project store refs
const { projectTree } = storeToRefs(projectStore)

// Component state
const defaultFontFamily = DEFAULT_EDITOR_FONT_FAMILY
const resolveEditorFont = (family: string): string =>
  family ? `${family}, ${defaultFontFamily}` : defaultFontFamily
const resolveCodeFont = (family: string): string => `${family}, ${DEFAULT_CODE_FONT_FAMILY}`
const selectionChange = ref<unknown>(null)
const kernelDiagnostics = getKernelDiagnostics()
const activeKernel = resolveActiveKernel(kernelDiagnostics.activeKernel)
const editorHostPort = shallowRef<EditorHostPort | null>(null)
const editor = ref<MuyaInstance>(null)
// The outline keeps every heading for navigation, but the active-heading
// highlight must ignore headings hidden by a collapsed ancestor. Otherwise a
// zero-height hidden heading can win the scroll offset lookup.
const visibleTocItems = () => {
  const items = listToc.value.filter(
    (item) => !editor.value || editor.value.isTocItemVisible(item.slug)
  )
  // Source/tab rebuilds can briefly expose a TOC list whose runtime slugs have
  // not caught up with the new block objects. Falling back to the full outline
  // preserves active-heading tracking until the next TOC refresh; a real
  // collapsed document always keeps at least its visible top-level headings.
  return items.length ? items : listToc.value
}
const linkCompletionVisible = ref(false)
const linkCompletionQuery = ref('')
const linkCompletionCandidates = ref<MarkdownLinkCandidate[]>([])
const linkCompletionFocusedIndex = ref(0)
const linkCompletionLoading = ref(false)
const linkCompletionError = ref(false)

const inlineLinkVisible = ref(false)
const inlineLinkCandidates = ref<InlineLinkCandidate[]>([])
const inlineLinkActiveIndex = ref(0)
const inlineLinkPosition = ref({ left: 0, top: 0 })
let activeInlineLinkContext: InlineLinkContext | null = null
let inlineLinkLookupGen = 0
let inlineLinkDebounceTimer: ReturnType<typeof setTimeout> | null = null

const closeInlineLinkAutocomplete = (): void => {
  if (
    !inlineLinkVisible.value &&
    inlineLinkCandidates.value.length === 0 &&
    !activeInlineLinkContext &&
    inlineLinkDebounceTimer === null
  ) {
    return
  }
  if (inlineLinkDebounceTimer !== null) {
    clearTimeout(inlineLinkDebounceTimer)
    inlineLinkDebounceTimer = null
  }
  inlineLinkLookupGen += 1
  inlineLinkVisible.value = false
  inlineLinkCandidates.value = []
  inlineLinkActiveIndex.value = 0
  activeInlineLinkContext = null
}

const applyInlineLinkCandidate = (candidate: InlineLinkCandidate): void => {
  const ctx = activeInlineLinkContext
  const instance = editor.value
  if (!ctx || !instance || currentFile.value?.isReadOnly) {
    closeInlineLinkAutocomplete()
    return
  }
  const sel = instance.getSelection() as {
    start?: { block?: { text?: string; setCursor?: (s: number, e: number, u?: boolean) => void }; offset?: number }
  } | null
  const block = sel?.start?.block
  const offset = typeof sel?.start?.offset === 'number' ? sel.start.offset : null
  if (!block || typeof block.text !== 'string' || offset === null) {
    closeInlineLinkAutocomplete()
    return
  }
  const before = block.text.slice(0, ctx.replaceStartOffset)
  const after = block.text.slice(offset)
  const suffix = after.startsWith(')') ? '' : ')'
  const inserted = `${candidate.insertText}${suffix}`
  block.text = `${before}${inserted}${after}`
  const nextOffset = before.length + inserted.length
  block.setCursor?.(nextOffset, nextOffset, true)
  closeInlineLinkAutocomplete()
}

const refreshInlineLinkAutocomplete = async (changes: unknown): Promise<void> => {
  if (currentFile.value?.isReadOnly || sourceCode.value) {
    closeInlineLinkAutocomplete()
    return
  }
  const sel = changes as {
    start?: { block?: { text?: string }; offset?: number }
    end?: { offset?: number }
  } | null
  const text = sel?.start?.block?.text
  const startOffset = sel?.start?.offset
  const endOffset = sel?.end?.offset
  if (typeof text !== 'string' || typeof startOffset !== 'number' || startOffset !== endOffset) {
    closeInlineLinkAutocomplete()
    return
  }
  const ctx = detectInlineLinkContext(text.slice(0, startOffset))
  if (!ctx) {
    closeInlineLinkAutocomplete()
    return
  }
  const gen = ++inlineLinkLookupGen
  activeInlineLinkContext = ctx

  const domSel = window.getSelection?.()
  if (domSel && domSel.rangeCount > 0) {
    const rect = domSel.getRangeAt(0).getBoundingClientRect()
    if (rect && (rect.left > 0 || rect.bottom > 0)) {
      inlineLinkPosition.value = {
        left: Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 356)),
        top: Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - 270))
      }
    }
  }

  const candidates = await lookupInlineLinkCandidates({
    mode: ctx.mode,
    query: ctx.query,
    sourcePath: currentFile.value?.pathname,
    markdown: currentFile.value?.markdown
  })
  if (gen !== inlineLinkLookupGen || activeInlineLinkContext !== ctx) return
  if (candidates.length === 0) {
    closeInlineLinkAutocomplete()
    return
  }
  inlineLinkCandidates.value = candidates
  inlineLinkActiveIndex.value = 0
  inlineLinkVisible.value = true
}

const scheduleInlineLinkAutocomplete = (changes: unknown): void => {
  if (currentFile.value?.isReadOnly || sourceCode.value) {
    closeInlineLinkAutocomplete()
    return
  }
  const sel = changes as {
    start?: { block?: { text?: string }; offset?: number }
    end?: { offset?: number }
  } | null
  const text = sel?.start?.block?.text
  const startOffset = sel?.start?.offset
  const endOffset = sel?.end?.offset
  if (typeof text !== 'string' || typeof startOffset !== 'number' || startOffset !== endOffset) {
    closeInlineLinkAutocomplete()
    return
  }
  if (!inlineLinkVisible.value) {
    const lookbackStart = Math.max(0, startOffset - 120)
    const tail = text.slice(lookbackStart, startOffset)
    if (!tail.includes('(') && !tail.includes('[[')) {
      if (
        activeInlineLinkContext !== null ||
        inlineLinkDebounceTimer !== null ||
        inlineLinkCandidates.value.length > 0
      ) {
        closeInlineLinkAutocomplete()
      }
      return
    }
  }
  if (!detectInlineLinkContext(text.slice(0, startOffset))) {
    closeInlineLinkAutocomplete()
    return
  }
  if (inlineLinkDebounceTimer !== null) {
    clearTimeout(inlineLinkDebounceTimer)
  }
  inlineLinkDebounceTimer = setTimeout(() => {
    inlineLinkDebounceTimer = null
    refreshInlineLinkAutocomplete(changes).catch(() => undefined)
  }, 130)
}

const citationStore = useCitationStore()
const citationOverlayRef = ref<{
  handleSelectionChange: (changes: unknown) => void
  handleKeydown: (event: KeyboardEvent) => boolean
  closeAutocomplete: () => void
} | null>(null)

const applyCitationCandidate = ({ entry, replaceStartOffset }: CitationSelectionPayload): void => {
  const instance = editor.value
  if (!instance || currentFile.value?.isReadOnly) return
  const sel = instance.getSelection() as {
    start?: { block?: { text?: string; setCursor?: (s: number, e: number, u?: boolean) => void }; offset?: number }
  } | null
  const block = sel?.start?.block
  const offset = typeof sel?.start?.offset === 'number' ? sel.start.offset : null
  if (!block || typeof block.text !== 'string' || offset === null) return

  const before = block.text.slice(0, replaceStartOffset)
  const after = block.text.slice(offset)
  const suffix = after.startsWith(']') ? '' : ']'
  const inserted = `[@${entry.key}${suffix}`
  block.text = `${before}${inserted}${after}`
  const nextOffset = before.length + inserted.length
  block.setCursor?.(nextOffset, nextOffset, true)
}

const handleInlineLinkKeydown = (event: KeyboardEvent): void => {
  if (citationOverlayRef.value?.handleKeydown(event)) {
    return
  }
  if (!inlineLinkVisible.value || inlineLinkCandidates.value.length === 0) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    inlineLinkActiveIndex.value = (inlineLinkActiveIndex.value + 1) % inlineLinkCandidates.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    inlineLinkActiveIndex.value =
      (inlineLinkActiveIndex.value - 1 + inlineLinkCandidates.value.length) %
      inlineLinkCandidates.value.length
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    event.stopPropagation()
    const chosen = inlineLinkCandidates.value[inlineLinkActiveIndex.value]
    if (chosen) applyInlineLinkCandidate(chosen)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeInlineLinkAutocomplete()
  }
}

const snippetAutocompleteVisible = ref(false)
const snippetCandidates = ref<CustomSnippet[]>([])
const snippetActiveIndex = ref(0)
const snippetPosition = ref({ left: 0, top: 0 })
let activeSnippetMatch: SnippetQueryMatch | null = null
let activeSnippetEndOffset = 0
let snippetDebounceTimer: ReturnType<typeof setTimeout> | null = null

const closeSnippetAutocomplete = (): void => {
  if (
    !snippetAutocompleteVisible.value &&
    snippetCandidates.value.length === 0 &&
    !activeSnippetMatch &&
    snippetDebounceTimer === null
  ) {
    return
  }
  if (snippetDebounceTimer !== null) {
    clearTimeout(snippetDebounceTimer)
    snippetDebounceTimer = null
  }
  snippetAutocompleteVisible.value = false
  snippetCandidates.value = []
  snippetActiveIndex.value = 0
  activeSnippetMatch = null
  activeSnippetEndOffset = 0
}

const applySnippetCandidate = (snippet: CustomSnippet): void => {
  const match = activeSnippetMatch
  const instance = editor.value
  if (!match || !instance || currentFile.value?.isReadOnly) {
    closeSnippetAutocomplete()
    return
  }
  const sel = instance.getSelection() as {
    start?: { offset?: number }
  } | null
  const endOffset = typeof sel?.start?.offset === 'number' ? sel.start.offset : activeSnippetEndOffset
  const expanded = expandSnippetTemplate(snippet.template)
  instance.insertSnippetText(match.replaceStartOffset, endOffset, expanded.text, expanded.cursorOffset)
  closeSnippetAutocomplete()
}

const scheduleSnippetAutocomplete = (changes: unknown): void => {
  if (preferencesStore.customSnippets.length === 0) {
    closeSnippetAutocomplete()
    return
  }
  if (currentFile.value?.isReadOnly || sourceCode.value || inlineLinkVisible.value) {
    closeSnippetAutocomplete()
    return
  }
  const sel = changes as {
    start?: { block?: { text?: string }; offset?: number }
    end?: { offset?: number }
  } | null
  const text = sel?.start?.block?.text
  const startOffset = sel?.start?.offset
  const endOffset = sel?.end?.offset
  if (typeof text !== 'string' || typeof startOffset !== 'number' || startOffset !== endOffset) {
    closeSnippetAutocomplete()
    return
  }

  const runProbe = () => {
    const match = detectSnippetQuery(text.slice(0, startOffset), preferencesStore.customSnippets)
    if (!match) {
      closeSnippetAutocomplete()
      return
    }
    const domSel = window.getSelection?.()
    if (domSel && domSel.rangeCount > 0) {
      const rect = domSel.getRangeAt(0).getBoundingClientRect()
      if (rect && (rect.left > 0 || rect.bottom > 0)) {
        snippetPosition.value = {
          left: Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 312)),
          top: Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - 256))
        }
      }
    }
    activeSnippetMatch = match
    activeSnippetEndOffset = startOffset
    snippetCandidates.value = match.matches
    snippetActiveIndex.value = 0
    snippetAutocompleteVisible.value = true
  }

  if (snippetDebounceTimer !== null) {
    clearTimeout(snippetDebounceTimer)
  }
  snippetDebounceTimer = setTimeout(() => {
    snippetDebounceTimer = null
    runProbe()
  }, 80)
}

const handleSnippetKeydown = (event: KeyboardEvent): void => {
  if (!snippetAutocompleteVisible.value || snippetCandidates.value.length === 0) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    snippetActiveIndex.value = (snippetActiveIndex.value + 1) % snippetCandidates.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    snippetActiveIndex.value =
      (snippetActiveIndex.value - 1 + snippetCandidates.value.length) %
      snippetCandidates.value.length
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    event.stopPropagation()
    const chosen = snippetCandidates.value[snippetActiveIndex.value]
    if (chosen) applySnippetCandidate(chosen)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeSnippetAutocomplete()
  }
}

const latexCompletionVisible = ref(false)
const latexCandidates = ref<LatexCommandEntry[]>([])
const latexActiveIndex = ref(0)
const latexPosition = ref({ left: 0, top: 0 })
const latexSymbolsExpanded = ref(false)
let activeLatexContext: LatexCompletionContext | null = null
let latexLookupGen = 0
let latexCommandsModule: typeof import('@shared/math/latexCommands') | null = null
let latexCommandsPromise: Promise<typeof import('@shared/math/latexCommands')> | null = null
let cachedMergedLatexKey = ''
let cachedMergedLatexCommands: LatexCommandEntry[] = []

const loadLatexCommandsModule = (): Promise<typeof import('@shared/math/latexCommands')> => {
  if (latexCommandsModule) return Promise.resolve(latexCommandsModule)
  latexCommandsPromise ??= import('@shared/math/latexCommands').then((mod) => {
    latexCommandsModule = mod
    return mod
  })
  return latexCommandsPromise
}

const closeLatexCompletion = (): void => {
  if (
    !latexCompletionVisible.value &&
    latexCandidates.value.length === 0 &&
    !activeLatexContext &&
    !latexSymbolsExpanded.value
  ) {
    return
  }
  latexLookupGen += 1
  latexCompletionVisible.value = false
  latexCandidates.value = []
  latexActiveIndex.value = 0
  latexSymbolsExpanded.value = false
  activeLatexContext = null
}

const handleLatexSymbolsToggle = (expanded: boolean): void => {
  latexSymbolsExpanded.value = expanded
  if (!expanded && latexCandidates.value.length === 0) {
    closeLatexCompletion()
  }
}

const updateLatexPopupPosition = (changes: MuyaChange): void => {
  const coords = changes.cursorCoords as DOMRect | null | undefined
  let rect: { left: number; top: number; bottom: number } | null =
    coords && (coords.left > 0 || coords.bottom > 0) ? coords : null
  if (!rect) {
    const domSel = window.getSelection?.()
    if (domSel && domSel.rangeCount > 0) {
      const domRect = domSel.getRangeAt(0).getBoundingClientRect()
      if (domRect && (domRect.left > 0 || domRect.bottom > 0)) {
        rect = domRect
      }
    }
  }
  if (!rect) return
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 316))
  const estimatedHeight = latexSymbolsExpanded.value ? 360 : 276
  const top =
    rect.bottom + estimatedHeight > window.innerHeight && rect.top > estimatedHeight
      ? Math.max(12, rect.top - estimatedHeight)
      : Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - 280))
  latexPosition.value = { left, top }
}

const scheduleLatexCompletion = (changes: MuyaChange): void => {
  const anchorBlock = changes.anchorBlock
  const focusBlock = changes.focusBlock
  const anchorOffset = typeof changes.anchor?.offset === 'number' ? changes.anchor.offset : null
  const focusOffset = typeof changes.focus?.offset === 'number' ? changes.focus.offset : null
  const text = typeof anchorBlock?.text === 'string' ? anchorBlock.text : null
  const affiliation = changes.affiliation as readonly LatexAffiliationLike[] | undefined
  const formats = changes.formats as readonly LatexFormatTokenLike[] | undefined

  if (
    text === null ||
    anchorOffset === null ||
    !shouldProbeLatexCompletion({
      isReadOnly: Boolean(currentFile.value?.isReadOnly),
      sourceCode: sourceCode.value,
      anchorOffset,
      focusOffset,
      sameBlock: Boolean(anchorBlock && anchorBlock === focusBlock),
      text,
      affiliation,
      formats
    })
  ) {
    closeLatexCompletion()
    return
  }

  const ctx = detectLatexCompletionContext({
    text,
    offset: anchorOffset,
    affiliation,
    formats
  })
  if (!ctx) {
    closeLatexCompletion()
    return
  }

  const gen = ++latexLookupGen
  activeLatexContext = ctx
  updateLatexPopupPosition(changes)

  const applySearch = (mod: typeof import('@shared/math/latexCommands')): void => {
    if (gen !== latexLookupGen || activeLatexContext !== ctx) return
    const macrosKey = getKatexMacrosKey(katexMacros.value)
    if (!cachedMergedLatexCommands.length || cachedMergedLatexKey !== macrosKey) {
      cachedMergedLatexCommands = mod.mergeLatexCommandsWithMacros(
        mod.BUILTIN_LATEX_COMMANDS,
        katexMacros.value
      )
      cachedMergedLatexKey = macrosKey
    }
    const hits = mod.searchLatexCommands(cachedMergedLatexCommands, ctx.query, 30)
    if (hits.length === 0 && !latexSymbolsExpanded.value) {
      closeLatexCompletion()
      return
    }
    latexCandidates.value = hits
    latexActiveIndex.value = 0
    latexCompletionVisible.value = true
  }

  if (latexCommandsModule) {
    applySearch(latexCommandsModule)
  } else {
    loadLatexCommandsModule().then(applySearch).catch(() => undefined)
  }
}

const applyLatexCompletionEntry = async (entry: LatexCommandEntry): Promise<void> => {
  const instance = editor.value
  const ctx = activeLatexContext
  if (!instance || currentFile.value?.isReadOnly) {
    closeLatexCompletion()
    return
  }
  const mod = latexCommandsModule ?? (await loadLatexCommandsModule().catch(() => null))
  if (!mod) {
    closeLatexCompletion()
    return
  }
  const sel = instance.getSelection?.() as {
    anchor?: {
      block?: { text?: string; setCursor?: (s: number, e: number, u?: boolean) => void }
      offset?: number
    }
  } | null
  const block = sel?.anchor?.block
  const offset = typeof sel?.anchor?.offset === 'number' ? sel.anchor.offset : null
  if (!block || typeof block.text !== 'string' || offset === null) {
    closeLatexCompletion()
    return
  }
  const replaceStart = ctx && ctx.replaceStartOffset <= offset ? ctx.replaceStartOffset : offset
  const inserted = mod.applyLatexCommandInsertion(block.text, replaceStart, offset, entry)
  instance.editor?.history?.cutoff?.()
  block.text = inserted.text
  block.setCursor?.(inserted.cursorOffset, inserted.cursorOffset, true)
  closeLatexCompletion()
}

const handleLatexCompletionKeydown = (event: KeyboardEvent): void => {
  if (!latexCompletionVisible.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeLatexCompletion()
    return
  }
  if (latexCandidates.value.length === 0) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    latexActiveIndex.value = (latexActiveIndex.value + 1) % latexCandidates.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    latexActiveIndex.value =
      (latexActiveIndex.value - 1 + latexCandidates.value.length) % latexCandidates.value.length
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    event.stopPropagation()
    const chosen = latexCandidates.value[latexActiveIndex.value]
    if (chosen) {
      applyLatexCompletionEntry(chosen).catch(() => undefined)
    }
  }
}
const linkCompletionNeedsSave = ref(false)
const linkCompletionWorkspaceAvailable = ref(false)
const linkCompletionSubmitting = ref(false)
const linkSuggestionsVisible = ref(true)
const linkCompletionInput = ref<HTMLInputElement | null>(null)
const linkSession = new LinkCompletionSession((source, query) =>
  window.documentIntelligence.searchWorkspaceLinkCandidates(source, query))
interface LinkSelectionSnapshot {
  tabId: string
  pathname: string | null
  root: string | null
  markdown: string
  editor: MuyaInstance | null
  anchor: { offset: number; block: unknown; path: Array<string | number> }
  focus: { offset: number; block: unknown; path: Array<string | number> }
  inkivaya?: {
    host: EditorHostPort
    startGlobal: number
    endGlobal: number
    label: string
    apply: (startGlobal: number, endGlobal: number, label: string, destination: string) => boolean
  }
}
let linkSnapshot: LinkSelectionSnapshot | null = null
let linkSearchTimer: ReturnType<typeof setTimeout> | null = null

const cancelLinkCompletion = (): void => {
  if (linkSearchTimer !== null) clearTimeout(linkSearchTimer)
  linkSearchTimer = null
  linkSession.cancel()
  linkSnapshot = null
  linkCompletionVisible.value = false
  linkCompletionCandidates.value = []
  linkCompletionLoading.value = false
  linkCompletionWorkspaceAvailable.value = false
  linkCompletionNeedsSave.value = false
  linkCompletionSubmitting.value = false
}

const refreshLinkSuggestions = async (): Promise<void> => {
  if (!linkCompletionWorkspaceAvailable.value) {
    linkCompletionLoading.value = false
    linkCompletionCandidates.value = []
    return
  }
  const query = linkCompletionQuery.value
  linkCompletionLoading.value = true
  await linkSession.search(query)
  if (!linkCompletionVisible.value || query !== linkCompletionQuery.value) return
  linkCompletionCandidates.value = linkSession.candidates
  linkCompletionLoading.value = linkSession.loading
  linkCompletionError.value = !!linkSession.error
  linkCompletionFocusedIndex.value = 0
}

const openInkivayaLinkCompletion = (
  host: EditorHostPort,
  ctx: { startGlobal: number; endGlobal: number; label: string; existingHref: string | null; markdown: string }
): boolean => {
  const tab = currentFile.value
  const pathname = tab?.pathname ?? null
  const root = projectTree.value?.pathname ?? null
  const apply = (host as {
    applyLinkCompletion?: (s: number, e: number, l: string, d: string) => boolean
  }).applyLinkCompletion?.bind(host)
  if (sourceCode.value || !tab?.id || !apply) return false
  cancelLinkCompletion()
  linkSnapshot = {
    tabId: tab.id,
    pathname,
    root,
    markdown: ctx.markdown,
    editor: null,
    anchor: { offset: ctx.startGlobal, block: null, path: [] },
    focus: { offset: ctx.endGlobal, block: null, path: [] },
    inkivaya: {
      host,
      startGlobal: ctx.startGlobal,
      endGlobal: ctx.endGlobal,
      label: ctx.label,
      apply
    }
  }
  const inWorkspace = Boolean(pathname && root &&
    window.fileUtils.isChildOfDirectory(root, pathname))
  linkCompletionWorkspaceAvailable.value = inWorkspace
  if (inWorkspace && pathname) linkSession.open(pathname, tab.id)
  linkCompletionQuery.value = ctx.existingHref ?? ''
  linkCompletionError.value = false
  linkSuggestionsVisible.value = true
  linkCompletionVisible.value = true
  if (inWorkspace) refreshLinkSuggestions()
  nextTick(() => linkCompletionInput.value?.focus())
  return true
}

const openLinkCompletion = (): boolean => {
  const tab = currentFile.value
  const pathname = tab?.pathname ?? null
  const root = projectTree.value?.pathname ?? null
  const muya = editor.value
  if (!muya && editorHostPort.value) {
    const getCtx = (editorHostPort.value as {
      getSelectionLinkContext?: () => {
        startGlobal: number
        endGlobal: number
        label: string
        existingHref: string | null
        markdown: string
      } | null
    }).getSelectionLinkContext
    const ctx = getCtx?.call(editorHostPort.value) ?? null
    if (!ctx) return false
    return openInkivayaLinkCompletion(editorHostPort.value, ctx)
  }
  if (sourceCode.value || !tab?.id || !muya) return false
  const selection = muya.getSelection()
  if (!selection?.anchor?.block || !selection?.focus?.block ||
    !selection.isSelectionInSameBlock) return false
  const existingLink = selection.anchor.block.getFormatsInRange?.().formats?.find(
    (format: { type?: string }) => format.type === 'link'
  )
  // A blank selection without an existing link keeps the editor's established
  // empty-link semantics; never invent a guessed label.
  if (selection.anchor.offset === selection.focus.offset && !existingLink) return false
  cancelLinkCompletion()
  linkSnapshot = {
    tabId: tab.id,
    pathname,
    root,
    markdown: serializeEditorMarkdown(muya),
    editor: muya,
    anchor: selection.anchor,
    focus: selection.focus
  }
  const inWorkspace = Boolean(pathname && root &&
    window.fileUtils.isChildOfDirectory(root, pathname))
  linkCompletionWorkspaceAvailable.value = inWorkspace
  if (inWorkspace && pathname) linkSession.open(pathname, tab.id)
  linkCompletionQuery.value = existingLink?.href ?? ''
  linkCompletionError.value = false
  linkSuggestionsVisible.value = true
  linkCompletionVisible.value = true
  if (inWorkspace) refreshLinkSuggestions()
  nextTick(() => linkCompletionInput.value?.focus())
  return true
}

const handleLinkCompletionInput = (): void => {
  if (linkSearchTimer !== null) clearTimeout(linkSearchTimer)
  if (!linkCompletionWorkspaceAvailable.value) {
    linkCompletionLoading.value = false
    linkCompletionCandidates.value = []
    return
  }
  linkSession.invalidate()
  linkCompletionCandidates.value = []
  linkCompletionFocusedIndex.value = 0
  linkSuggestionsVisible.value = true
  linkCompletionLoading.value = true
  linkSearchTimer = setTimeout(() => {
    linkSearchTimer = null
    refreshLinkSuggestions()
  }, 120)
}

watch(() => projectTree.value?.pathname, () => cancelLinkCompletion())

const handleLinkCompositionEnd = (): void => {
  linkSession.setComposing(false)
  handleLinkCompletionInput()
}

const selectLinkCompletionCandidate = (index: number): void => {
  const snapshot = linkSnapshot
  if (!snapshot?.pathname) return
  const candidate = linkSession.choose(index, snapshot.tabId, snapshot.pathname)
  if (!candidate) return
  linkCompletionQuery.value = candidate.relativePath
  linkCompletionFocusedIndex.value = index
  linkSuggestionsVisible.value = false
}

const handleLinkCompletionKeydown = (event: KeyboardEvent): void => {
  if (event.isComposing || event.keyCode === 229 || linkSession.isComposing) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!linkSuggestionsVisible.value) return
    event.preventDefault()
    const count = linkCompletionCandidates.value.length
    if (count) {
      linkCompletionFocusedIndex.value =
        (linkCompletionFocusedIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
    }
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (linkSuggestionsVisible.value && linkCompletionCandidates.value.length) {
      selectLinkCompletionCandidate(linkCompletionFocusedIndex.value)
    } else {
      confirmLinkCompletion()
    }
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (linkSuggestionsVisible.value) linkSuggestionsVisible.value = false
    else cancelLinkCompletion()
  }
}

const confirmLinkCompletion = async (): Promise<void> => {
  const snapshot = linkSnapshot
  if (!snapshot || linkSession.isComposing || linkCompletionSubmitting.value ||
    !linkCompletionQuery.value.trim()) return
  if (linkSearchTimer !== null) {
    clearTimeout(linkSearchTimer)
    linkSearchTimer = null
    linkCompletionLoading.value = false
  }
  if (linkCompletionLoading.value) return
  const destination = linkCompletionQuery.value.trim()
  if (!snapshot.pathname && !/^(?:https?:\/\/|mailto:|#)/i.test(destination)) {
    // Relative targets from an untitled document require Save As first.
    linkCompletionNeedsSave.value = true
    return
  }
  const readSnapshotMarkdown = (): string => {
    if (snapshot.editor) return serializeEditorMarkdown(snapshot.editor)
    const snap = snapshot.inkivaya?.host.captureSnapshot()
    if (!snap) return ''
    try {
      return snap.toMarkdownString()
    } finally {
      snap.release()
    }
  }
  const isCurrent = () =>
    linkSnapshot === snapshot && linkCompletionVisible.value &&
    currentFile.value?.id === snapshot.tabId &&
    (currentFile.value?.pathname ?? null) === snapshot.pathname &&
    (projectTree.value?.pathname ?? null) === snapshot.root &&
    (snapshot.inkivaya
      ? editorHostPort.value === snapshot.inkivaya.host
      : editor.value === snapshot.editor) &&
    readSnapshotMarkdown() === snapshot.markdown
  if (!isCurrent()) return
  linkCompletionSubmitting.value = true
  try {
    const candidate = linkCompletionCandidates.value.find((entry) =>
      entry.relativePath === destination)
    if (candidate && !(await window.fileUtils.pathExists(candidate.pathname))) {
      linkCompletionError.value = true
      return
    }
    if (!isCurrent()) return
    if (snapshot.inkivaya) {
      snapshot.inkivaya.apply(
        snapshot.inkivaya.startGlobal,
        snapshot.inkivaya.endGlobal,
        snapshot.inkivaya.label,
        destination
      )
      cancelLinkCompletion()
    } else if (snapshot.editor) {
      const { anchor, focus } = snapshot
      snapshot.editor.editor.selection.setSelection(anchor, focus)
      snapshot.editor.format('link', destination)
      cancelLinkCompletion()
      snapshot.editor.focus()
    }
  } finally {
    linkCompletionSubmitting.value = false
  }
}
// V06-07 deliberately reuses the established hyperlink dialog/one-Undo Muya
// command. No sidebar or background service may rewrite Markdown directly.
const handleBrokenLinkRepair = ({
  finding, resolve
}: BusEvents['document-intelligence-repair-link']): void => {
  const muya = editor.value
  const tab = currentFile.value
  if (!muya && editorHostPort.value) {
    if (!tab?.pathname || sourceCode.value || editorCompositionActive ||
      !window.fileUtils.isSamePathSync(tab.pathname, finding.sourcePath) ||
      finding.status !== 'missing-file' || !projectTree.value?.pathname) {
      resolve(false)
      return
    }
    const snap = editorHostPort.value.captureSnapshot()
    let md: string
    try {
      md = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const exact = md.slice(finding.start, finding.end)
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(exact)
    if (!linkMatch || linkMatch[2] !== finding.destination) {
      resolve(false)
      return
    }
    resolve(openInkivayaLinkCompletion(editorHostPort.value, {
      startGlobal: finding.start,
      endGlobal: finding.end,
      label: linkMatch[1],
      existingHref: linkMatch[2],
      markdown: md
    }))
    return
  }
  if (!muya || !tab?.pathname || sourceCode.value || editorCompositionActive ||
    !window.fileUtils.isSamePathSync(tab.pathname, finding.sourcePath) ||
    finding.status !== 'missing-file' || !projectTree.value?.pathname) {
    resolve(false)
    return
  }
  const markdown = serializeEditorMarkdown(muya)
  const exact = markdown.slice(finding.start, finding.end)
  if (!exact.includes(finding.destination) || !Number.isSafeInteger(finding.line) ||
    finding.line < 1) {
    resolve(false)
    return
  }
  // The destination modal legitimately releases the native DOM selection.
  // Re-acquire the source link via Muya's logical cursor mapper on every
  // explicit Repair, rather than trusting a prior Locate or stale DOM caret.
  const column = typeof finding.column === 'number' &&
    Number.isSafeInteger(finding.column) && finding.column >= 0
    ? finding.column
    : finding.start - (markdown.lastIndexOf('\n', finding.start - 1) + 1)
  const position = { line: finding.line - 1, ch: column + 2 }
  applyCursor(muya, { anchor: position, focus: position })
  const selection = muya.getSelection()
  const link = selection?.anchor?.block?.getFormatsInRange?.().formats?.find(
    (format: { type?: string; href?: string }) =>
      format.type === 'link' && format.href === finding.destination
  )
  if (!link || !openLinkCompletion()) {
    resolve(false)
    return
  }
  resolve(true)
}

const maybeConsumePendingBrokenLinkRepair = (documentId: string | undefined): void => {
  const pending = documentIntelligenceStore.pendingBrokenLinkRepair
  const tab = currentFile.value
  if (!pending || !documentId || !tab?.pathname || tab.id !== documentId) return
  if (!window.fileUtils.isSamePathSync(tab.pathname, pending.sourcePath)) return
  documentIntelligenceStore.SET_PENDING_BROKEN_LINK_REPAIR(null)
  handleBrokenLinkRepair({
    finding: pending,
    resolve: () => {}
  })
}
const isShowClose = ref(false)
const dialogTableVisible = ref(false)
const imageViewerVisible = ref<boolean | null>(null)
const lightboxVisible = ref(false)
const lightboxSrc = ref('')
const lightboxAlt = ref('')
const lightboxIsDiagram = ref(false)
const lightboxDiagramType = ref('')

const ocrCapsule = createOcrCapsuleController()

const handleCopyOcrText = () => {
  ocrCapsule.copyExtractedText().catch(() => undefined)
}

const handleInsertOcrMarkdown = () => {
  const file = currentFile.value
  if (!file || file.isReadOnly || !ocrCapsule.state.text) return
  const nextMarkdown = buildMarkdownWithInsertedOcr(
    file.markdown ?? '',
    ocrCapsule.state.imagePath,
    ocrCapsule.state.text
  )
  if (nextMarkdown !== (file.markdown ?? '')) {
    const documentId = String(file.id ?? '')
    bus.emit('preflight-apply-markdown', { documentId, markdown: nextMarkdown })
    file.markdown = nextMarkdown
  }
  ocrCapsule.dismiss()
}

const openImageLightbox = (src: string, alt = '', isDiagram = false, diagramType = '') => {
  lightboxSrc.value = src
  lightboxAlt.value = alt
  lightboxIsDiagram.value = isDiagram
  lightboxDiagramType.value = diagramType
  lightboxVisible.value = true
}

const closeImageLightbox = () => {
  lightboxVisible.value = false
  lightboxIsDiagram.value = false
  lightboxDiagramType.value = ''
  nextTick(() => {
    editor.value?.focus()
  })
}

const handleEditorDblClick = (event: MouseEvent) => {
  const target = event.target as HTMLElement | null
  const img = target?.closest('img')
  if (!img) return
  const src = img.getAttribute('src') || img.currentSrc
  if (!src) return
  event.preventDefault()
  event.stopPropagation()
  openImageLightbox(src, img.getAttribute('alt') ?? '', false, '')
}
const tableChecker = reactive({
  rows: 4,
  columns: 3
})

const tablePasteOverwriteVisible = ref(false)
const tablePasteOverwrite = reactive({
  range: '',
  nonEmptyCount: 0
})
let tablePasteOverwriteResolve: ((confirmed: boolean) => void) | null = null

const requestTablePasteOverwrite = (request: ITableOverwriteRequest): Promise<boolean> => {
  // Defensive cancellation if a second paste somehow reaches the same editor
  // while the first confirmation is still open.
  tablePasteOverwriteResolve?.(false)
  tablePasteOverwrite.range =
    `R${request.startRow + 1}C${request.startColumn + 1}–R${request.endRow + 1}C${request.endColumn + 1}`
  tablePasteOverwrite.nonEmptyCount = request.nonEmptyCount
  tablePasteOverwriteVisible.value = true

  return new Promise<boolean>((resolve) => {
    tablePasteOverwriteResolve = resolve
  })
}

const finishTablePasteOverwrite = (confirmed: boolean): void => {
  const resolve = tablePasteOverwriteResolve
  tablePasteOverwriteResolve = null
  tablePasteOverwriteVisible.value = false
  resolve?.(confirmed)
}

const handleTablePasteOverwriteClosed = (): void => {
  // Closing via Escape/title-bar X is semantically identical to Cancel.
  if (tablePasteOverwriteResolve) {
    finishTablePasteOverwrite(false)
  }
}

const tableResizeConfirmVisible = ref(false)

// Dialogs render through the lazy Element Plus suite above: pull it in the
// first time any dialog-open flag flips true (a one-time cost on the first
// dialog open, never during startup or tab switching).
watch(
  [linkCompletionVisible, dialogTableVisible, tablePasteOverwriteVisible, tableResizeConfirmVisible],
  (visible) => {
    if (visible.some(Boolean) && !epDialog.value) {
      // `no-void` is not allowed here; the ??= assignment is a statement and
      // loadElementPlusDialogSuite memoizes internally, so this is idempotent.
      epDialogSuitePromise ??= loadElementPlusDialogSuite()
    }
  }
)

const tableResizeConfirm = reactive({
  from: '',
  to: '',
  rowsRemoved: 0,
  columnsRemoved: 0,
  nonEmptyCount: 0
})
let tableResizeConfirmResolve: ((confirmed: boolean) => void) | null = null

const requestTableResizeConfirm = (request: ITableResizeRequest): Promise<boolean> => {
  tableResizeConfirmResolve?.(false)
  tableResizeConfirm.from = `${request.fromRows} × ${request.fromColumns}`
  tableResizeConfirm.to = `${request.toRows} × ${request.toColumns}`
  tableResizeConfirm.rowsRemoved = request.rowsRemoved
  tableResizeConfirm.columnsRemoved = request.columnsRemoved
  tableResizeConfirm.nonEmptyCount = request.nonEmptyCount
  tableResizeConfirmVisible.value = true

  return new Promise<boolean>((resolve) => {
    tableResizeConfirmResolve = resolve
  })
}

const finishTableResizeConfirm = (confirmed: boolean): void => {
  const resolve = tableResizeConfirmResolve
  tableResizeConfirmResolve = null
  tableResizeConfirmVisible.value = false
  resolve?.(confirmed)
}

const handleTableResizeConfirmClosed = (): void => {
  if (tableResizeConfirmResolve) {
    finishTableResizeConfirm(false)
  }
}

const notifyTablePasteFallback = (): void => {
  notice.notify({
    title: t('editor.tablePaste.unrecognizedTitle'),
    type: 'warning',
    time: 6000,
    message: t('editor.tablePaste.unrecognizedMessage')
  })
}

// Template refs
const editorRef = ref<HTMLDivElement | null>(null)
const imageViewerRef = ref<HTMLDivElement | null>(null)
const rowInput = ref<{ focus?: () => void } | null>(null)

// Non-reactive variables
let printer: Printer | null = null
let spellchecker: any = null
let switchLanguageCommand: SpellcheckerLanguageCommand | null = null
let imageViewer: SimpleImageViewer | null = null
let editorPerformanceGeneration = 0
// The engine has no `scroll` event; we listen on the scroll container directly.
let scrollHandler: ((e: Event) => void) | null = null
let scrollPerformanceEndTimer: ReturnType<typeof setTimeout> | null = null
let scrollPositionPersistTimer: ReturnType<typeof setTimeout> | null = null
let pendingScrollPosition: { id: string; scrollTop: number } | null = null
let tocScrollSync: ReturnType<typeof createTocScrollSync> | null = null
let editorLayoutReconciler: ReturnType<typeof createEditorLayoutReconciler> | null = null
let editorCompositionActive = false
type EditorCommandReadinessResolve = BusEvents['editor-command-readiness']['resolve']
interface PendingEditorCommandReadiness {
  documentId: string
  resolve: EditorCommandReadinessResolve
}
let editorCommandReadyDocumentId: string | null = null
const pendingEditorCommandReadiness = new Set<PendingEditorCommandReadiness>()

const rejectPendingEditorCommandReadiness = (): void => {
  for (const request of pendingEditorCommandReadiness) request.resolve(false)
  pendingEditorCommandReadiness.clear()
}

const invalidateEditorCommandContext = (nextDocumentId?: string): void => {
  editorCommandReadyDocumentId = null
  for (const request of pendingEditorCommandReadiness) {
    if (nextDocumentId && request.documentId === nextDocumentId) continue
    request.resolve(false)
    pendingEditorCommandReadiness.delete(request)
  }
}

const markEditorCompositionStart = (): void => {
  editorCompositionActive = true
  rejectPendingEditorCommandReadiness()
}
const markEditorCompositionEnd = (): void => { editorCompositionActive = false }
const handleTypewriterBeforeInput = (event: Event): void => {
  if (
    typewriter.value &&
    event.isTrusted &&
    event instanceof InputEvent &&
    isTypewriterEditingInput(event.inputType)
  ) {
    typewriterFollow.resumeFromInput()
  }
}

watch(
  () => currentFile.value?.id,
  (id, oldId) => {
    if (id !== oldId) invalidateEditorCommandContext(id)
  },
  { flush: 'sync' }
)
const tocRefreshScheduler = createTocRefreshScheduler()
type WindowWithAiBridge = typeof window & {
  aiBridge?: LiveTabBridgeTransport & {
    listProposals(path?: string): Promise<readonly StagedProposalSummary[]>
    resolveProposal(payload: {
      requestId: string
      docPath: string
      proposalId: string
      decision: 'accept' | 'reject' | 'withdraw'
      baseDocRevision: number
      baseDocFingerprint: string
    }): Promise<StructuredWriteResult>
  }
}
const windowAiBridge = typeof window !== 'undefined' ? (window as WindowWithAiBridge).aiBridge : undefined
const aiReviewDocPath = computed(() => currentFile.value?.pathname ?? '')
const aiReviewDocFingerprint = ref<Sha256Digest | undefined>(undefined)
const aiReviewActiveStreams = shallowRef<readonly ActiveStreamSummary[]>([])
const aiReviewRefreshToken = ref(0)
const AiReviewOverlay = defineAsyncComponent(() => import('@/components/aiReview/AiReviewOverlay.vue'))
const aiReviewHumanBridge: AiReviewHumanBridge | undefined = windowAiBridge
  ? {
      listProposals: (docPath) => windowAiBridge.listProposals(docPath),
      resolveProposal: (payload) => windowAiBridge.resolveProposal(payload)
    }
  : undefined
let aiStreamSlotManager: AiStreamSlotManager | null = null
let liveTabBridgeConsumer: LiveTabBridgeConsumerHandle | null = null
let computeDocFingerprintFn: ((markdown: string) => Sha256Digest) | null = null
let liveTabBridgeMountSeq = 0
let inkivayaCompositionEndEl: HTMLElement | null = null
let inkivayaCompositionEndHandler: (() => void) | null = null
let inkivayaEditContextEl: EventTarget | null = null
let inkivayaTextUpdateHandler: (() => void) | null = null
const inkivayaSearchState = createHostSearchState()
const syncAiReviewFingerprint = (markdown?: string): void => {
  const host = editorHostPort.value
  const fingerprintFn = computeDocFingerprintFn
  if (!host || !fingerprintFn) {
    aiReviewDocFingerprint.value = undefined
    return
  }
  if (typeof markdown === 'string') {
    aiReviewDocFingerprint.value = fingerprintFn(markdown)
    return
  }
  const snap = host.captureSnapshot()
  try {
    aiReviewDocFingerprint.value = fingerprintFn(snap.toMarkdownString())
  } finally {
    snap.release()
  }
}
watch(aiReviewDocPath, () => {
  syncAiReviewFingerprint()
})
const handleAbortAiStream = (streamId: string): void => {
  aiStreamSlotManager?.abort(streamId, 'user_abort')
}
let disposeInkivaBenchHook: (() => void) | null = null
let inkivayaHostSync: InkivayaHostSyncHandle | null = null
let inkivayaFloatTools: InkivayaFloatToolsHandle | null = null
let inkivayaTableTools: InkivayaTableToolsHandle | null = null
let inkivayaImageTools: InkivayaImageToolsHandle | null = null
let inkivayaDiagramTools: InkivayaDiagramToolsHandle | null = null
let inkivayaCodeHighlight: InkivayaCodeHighlightHandle | null = null
const inkivayaTabScrollTop = new Map<string, number>()
let pendingInkivayaScrollRestore: { id: string; target: number; cancel: () => void } | null = null
let disposeInkivayaScrollListener: (() => void) | null = null
let disposeInkivayaSelectionListener: (() => void) | null = null
let activeInkivayaTabId: string | null = null
let disposeInkivayaCollapseListener: (() => void) | null = null

interface InkivayaCollapseHostLike {
  getHeadingCollapseState?: () => IHeadingCollapseState[]
  setHeadingCollapsed?: (slug: string, collapsed: boolean) => void
  setHeadingCollapseState?: (state: ReadonlyArray<{ key: string; collapsed: boolean }>) => void
  collapseAllHeadings?: () => void
  expandAllHeadings?: () => void
  toggleCurrentHeadingCollapse?: () => void
  revealHeadingTarget?: (slug: string) => boolean
  onHeadingCollapseChange?: (listener: (state: IHeadingCollapseState[]) => void) => () => void
}

const getInkivayaCollapseHost = (): InkivayaCollapseHostLike | null => {
  if (editor.value || !editorHostPort.value) return null
  return editorHostPort.value as unknown as InkivayaCollapseHostLike
}
const inkivayaColdTabs = new Map<string, ColdTabHandle>()
const disposeAllInkivayaColdTabs = (): void => {
  for (const handle of inkivayaColdTabs.values()) {
    handle.dispose()
  }
  inkivayaColdTabs.clear()
  activeInkivayaTabId = null
}
const applyInkivayaTypographyVars = (el: HTMLElement | null): void => {
  if (!el) return
  el.style.setProperty('--mu-font-size', `${fontSize.value}px`)
  el.style.setProperty('--mu-line-height', String(lineHeight.value))
  el.style.setProperty('--mu-paragraph-spacing', `${paragraphSpacing.value}em`)
  el.style.fontFamily = resolveEditorFont(editorFontFamily.value)
}
watch(tabs, (nextTabs) => {
  if (inkivayaColdTabs.size === 0) return
  const aliveIds = new Set(nextTabs.map((tab) => tab.id))
  for (const [tabId, handle] of inkivayaColdTabs.entries()) {
    if (!aliveIds.has(tabId)) {
      inkivayaColdTabs.delete(tabId)
      handle.dispose()
    }
  }
})
function disposeEditorInstances (): void {
  liveTabBridgeMountSeq += 1
  if (inkivayaCompositionEndEl && inkivayaCompositionEndHandler) {
    inkivayaCompositionEndEl.removeEventListener('compositionend', inkivayaCompositionEndHandler, true)
    inkivayaCompositionEndEl.removeEventListener('beforeinput', handleTypewriterBeforeInput, true)
    for (const eventName of editorInteractionEvents) {
      inkivayaCompositionEndEl.removeEventListener(eventName, markExplicitEditorInteraction, true)
    }
  }
  if (inkivayaEditContextEl && inkivayaTextUpdateHandler) {
    inkivayaEditContextEl.removeEventListener('textupdate', inkivayaTextUpdateHandler)
  }
  inkivayaEditContextEl = null
  inkivayaTextUpdateHandler = null
  inkivayaCompositionEndEl = null
  inkivayaCompositionEndHandler = null
  inkivayaSearchState.handle?.clear()
  inkivayaSearchState.handle = null
  inkivayaSearchState.matches = []
  inkivayaSearchState.index = -1
  inkivayaSearchState.value = ''
  if (liveTabBridgeConsumer) {
    liveTabBridgeConsumer.dispose()
    liveTabBridgeConsumer = null
  }
  if (aiStreamSlotManager) {
    aiStreamSlotManager.dispose()
    aiStreamSlotManager = null
  }
  computeDocFingerprintFn = null
  aiReviewDocFingerprint.value = undefined
  aiReviewActiveStreams.value = []
  if (disposeInkivayaCollapseListener) {
    disposeInkivayaCollapseListener()
    disposeInkivayaCollapseListener = null
  }
  if (inkivayaHostSync) {
    inkivayaHostSync.dispose()
    inkivayaHostSync = null
  }
  if (inkivayaFloatTools) {
    inkivayaFloatTools.dispose()
    inkivayaFloatTools = null
  }
  if (inkivayaTableTools) {
    inkivayaTableTools.dispose()
    inkivayaTableTools = null
  }
  if (inkivayaImageTools) {
    inkivayaImageTools.dispose()
    inkivayaImageTools = null
  }
  if (inkivayaDiagramTools) {
    inkivayaDiagramTools.dispose()
    inkivayaDiagramTools = null
  }
  if (inkivayaCodeHighlight) {
    inkivayaCodeHighlight.dispose()
    inkivayaCodeHighlight = null
  }
  if (disposeInkivayaScrollListener) {
    disposeInkivayaScrollListener()
    disposeInkivayaScrollListener = null
  }
  if (pendingInkivayaScrollRestore) {
    pendingInkivayaScrollRestore.cancel()
    pendingInkivayaScrollRestore = null
  }
  if (disposeInkivayaSelectionListener) {
    disposeInkivayaSelectionListener()
    disposeInkivayaSelectionListener = null
  }
  disposeAllInkivayaColdTabs()
  if (activeEditorHost.value) {
    activeEditorHost.value = null
  }
  if (disposeInkivaBenchHook) {
    disposeInkivaBenchHook()
    disposeInkivaBenchHook = null
  }
  if (imageViewer) {
    imageViewer.destroy()
    imageViewer = null
  }

  if (editorHostPort.value) {
    editorHostPort.value.destroy()
    editorHostPort.value = null
    editor.value = null
  } else if (editor.value) {
    editor.value.destroy()
    editor.value = null
  }
}

function disposeEditorPresentationResources (): void {
  document.removeEventListener('keyup', keyup)

  // Engine `on(...)` listeners are torn down by Muya destroy. Runtime-owned
  // DOM listeners/timers/layout resources are released here as one ordered
  // group so Vue does not need to understand their individual lifecycle.
  const inputContainer = getScrollContainer()
  if (inputContainer) {
    for (const eventName of ['beforeinput', 'compositionend', 'paste'] as const) {
      inputContainer.removeEventListener(eventName, inputParseProbe.begin, true)
    }
    inputContainer.removeEventListener('compositionstart', markEditorCompositionStart, true)
    inputContainer.removeEventListener('compositionend', markEditorCompositionEnd, true)
    inputContainer.removeEventListener('beforeinput', handleTypewriterBeforeInput, true)
  }
  rejectPendingEditorCommandReadiness()
  editorCommandReadyDocumentId = null
  inputParseProbe.cancel()

  if (scrollHandler && editor.value) {
    const container = getScrollContainer()
    container?.removeEventListener('scroll', scrollHandler)
  }
  scrollHandler = null

  flushPendingScrollPosition()

  if (scrollPerformanceEndTimer !== null) {
    clearTimeout(scrollPerformanceEndTimer)
    scrollPerformanceEndTimer = null
  }
  rendererPerformanceMonitor.endScroll()

  tocRefreshScheduler.cancel()
  editorLayoutReconciler?.destroy()
  editorLayoutReconciler = null
  tocScrollSync?.destroy()
  tocScrollSync = null

  clearPendingScrollRestore()
  pruneKeyedDocumentCollections(perTabBookkeepingCollections(), null)
}

const editorRuntime = new DocumentEditorRuntime()
editorRuntime.registerDisposable(disposeEditorInstances)
editorRuntime.registerDisposable(disposeEditorPresentationResources)
const editorSnapshotScheduler = new EditorSnapshotScheduler()
editorRuntime.attachSnapshotScheduler(editorSnapshotScheduler)
const registerBusHandler = <K extends keyof BusEvents>(
  event: K,
  handler: Handler<BusEvents[K]>
): void => {
  bus.on(event, handler)
  editorRuntime.registerDisposable(() => bus.off(event, handler))
}
const inputParseProbe = createInputParseProbe({
  enabled: rendererPerformance.enabled,
  now: () => performance.now(),
  record: (duration) => {
    rendererPerformance.recordSample('parse.inputSync', 'ms', duration, {
      phase: 'editor'
    })
  }
})

const flushPendingScrollPosition = (): void => {
  if (scrollPositionPersistTimer !== null) {
    clearTimeout(scrollPositionPersistTimer)
    scrollPositionPersistTimer = null
  }
  const pending = pendingScrollPosition
  pendingScrollPosition = null
  if (pending) editorStore.updateScrollPosition(pending.id, pending.scrollTop)
}

let viewStatePersistTimer: ReturnType<typeof setTimeout> | null = null
let lastNavRecordedScrollTop = 0

const flushViewStatePersistence = (): void => {
  authorshipStore.flushPendingSaveSync()
  if (viewStatePersistTimer !== null) {
    clearTimeout(viewStatePersistTimer)
    viewStatePersistTimer = null
  }
  const container = getScrollContainer()
  if (currentFile.value?.pathname) {
    persistViewStateForTab(
      currentFile.value,
      container?.scrollTop ?? currentFile.value.scrollTop
    ).catch(() => undefined)
  }
}

const scheduleViewStatePersistence = (scrollTop: number): void => {
  if (!currentFile.value?.pathname) return
  if (viewStatePersistTimer !== null) clearTimeout(viewStatePersistTimer)
  viewStatePersistTimer = setTimeout(() => {
    viewStatePersistTimer = null
    const container = getScrollContainer()
    const file = currentFile.value
    if (!file) return
    if (file.pathname) {
      persistViewStateForTab(file, scrollTop).catch(() => undefined)
    }
    if (container && Math.abs(scrollTop - lastNavRecordedScrollTop) > container.clientHeight * 0.5) {
      lastNavRecordedScrollTop = scrollTop
      const pos = extractLineColumnFromTab(file)
      pushNavigationLocation({
        pathname: file.pathname ?? null,
        tabId: file.id,
        line: pos.line,
        column: pos.column,
        scrollTop,
        anchorHeadingSlug: file.viewportAnchorSlug ?? undefined
      })
    }
  }, VIEW_STATE_PERSIST_DEBOUNCE_MS)
}

const handleWindowBlurForViewState = (): void => {
  flushViewStatePersistence()
}

const scheduleScrollPositionPersistence = (id: string, scrollTop: number): void => {
  pendingScrollPosition = { id, scrollTop }
  if (scrollPositionPersistTimer !== null) clearTimeout(scrollPositionPersistTimer)
  scrollPositionPersistTimer = setTimeout(() => {
    scrollPositionPersistTimer = null
    const pending = pendingScrollPosition
    pendingScrollPosition = null
    if (pending) editorStore.updateScrollPosition(pending.id, pending.scrollTop)
  }, 120)
}

const flushActiveEditor = () => {
  flushPendingScrollPosition()
  flushViewStatePersistence()
  const id = currentFile.value?.id
  inkivayaHostSync?.flush()
  editor.value?.flush()
  if (id) editorRuntime.flushSnapshot(id)
}

const flushActiveEditorForSave = () => {
  flushPendingScrollPosition()
  const id = currentFile.value?.id
  inkivayaHostSync?.flush()
  editor.value?.flush()
  if (id) editorRuntime.flushSnapshot(id, 'persistence')
}

// A tab switch must persist the last queued edit before replacing the Muya
// document, but it does not need to deep-clone the whole block tree in the
// switch handler. Keep the Markdown/history snapshot and invalidate the
// reusable blocks cache; an idle snapshot can repopulate blocks later.
const flushActiveEditorForTabSwitch = () => {
  flushPendingScrollPosition()
  flushViewStatePersistence()
  const id = currentFile.value?.id
  inkivayaHostSync?.flush()
  editor.value?.flush()
  if (id && editor.value && !sourceCode.value) {
    const liveCursor = serializeCursor(editor.value.getSelection())
    if (liveCursor) {
      editorStore.PERSIST_CURSOR(id, liveCursor)
    }
  }
  if (id) editorRuntime.flushSnapshot(id, 'switch')
}

// Engine undo/redo state and the desktop save/dirty history are derived from
// the same authoritative document revision. Keep them in one revision snapshot
// so tab restore and dirty tracking cannot silently observe different content.
interface EditorHistoryRevisionSnapshot {
  engineHistory: unknown
  syntheticHistory: IFileHistoryLike
}

// The WYSIWYG caret captured the instant the user switches INTO source mode.
// Focus moves to CodeMirror while source mode is up, so by the time the tab is
// handed back (`replaceContent`) the live DOM selection no longer points into
// the muya tree. We stash the pre-source caret here and feed it to
// `replaceContent` as the rebuild boundary's restore-selection, so the first
// undo after the handoff returns the caret to where source mode was entered.
let preSourceModeSelection: unknown = null
// In-session document-scoped collapse state. Cross-session persistence is a
// separate work item; this map is the boundary it will replace.
const headingCollapseByDocument = new Map<string, IHeadingCollapseState[]>()

// Cross-session persistence (F5/F6). Main keys the record by file identity, so
// it follows the document across atomic saves and application restarts; a path
// alone never revives state for a file that may have been replaced.
// Written on every change rather than debounced: a user can collapse a section
// and quit immediately, and the store write must already have happened. The
// store serializes writes, and collapse changes are infrequent user actions.
const outlineTexts = (): string[] =>
  getHostToc(editorHostPort.value, editor.value).map((item: { content: string }) => item.content)

const persistCollapse = (pathname: string, state: IHeadingCollapseState[]): void => {
  window.collapseState?.save(pathname, buildHeadingRecords(state, outlineTexts())).catch(() => {})
}

let suppressCollapseChange = false
const handleHeadingCollapseStateChange = (state: IHeadingCollapseState[]): void => {
  if (documentContentSwitching || suppressCollapseChange) { return }
  editorLayoutReconciler?.reset(false)
  editorStore.SET_HEADING_COLLAPSE_STATE(state)
  if (insideProgrammaticCollapse) {
    if (currentFile.value?.id) {
      headingCollapseByDocument.set(currentFile.value.id, state)
    }
    return
  }
  collapseUserRevision += 1
  const userId = currentFile.value?.id
  if (userId) {
    const previousState = headingCollapseByDocument.get(userId) ?? []
    const touched = userTouchedKeys(userId)
    if (previousState.length === 0) {
      for (const entry of state) {
        if (entry.collapsed) { touched.add(entry.key) }
      }
    }
    collectTouchedCollapseKeys(previousState, state, touched)
    headingCollapseByDocument.set(userId, state)
  }
  const pathname = currentFile.value?.pathname
  if (pathname) {
    if (collapseRestorePending || (userId && !collapseRestoreSettled.has(userId))) {
      collapsePersistPending = true
      const touchedRecords = buildHeadingRecords(state, outlineTexts()).filter((record) =>
        userId ? userTouchedKeys(userId).has(record.key) : false
      )
      if (touchedRecords.length > 0) {
        window.collapseState?.stage(pathname, touchedRecords).catch(() => {})
      }
    } else {
      persistCollapse(pathname, state)
    }
  }
  tocScrollSync?.update(visibleTocItems())
  tocScrollSync?.refresh()
}

// An untitled document keeps its collapse state in the session only. When the
// first save gives it a path (or a rename/move changes it), attach that state to
// the file now, while the collapse is still known.
watch(
  () => [currentFile.value?.id, currentFile.value?.pathname] as const,
  ([id, pathname], [prevId, prevPathname]) => {
    if (!id || id !== prevId || !pathname || pathname === prevPathname) { return }
    const state = headingCollapseByDocument.get(id)
    if (state && state.length > 0) { persistCollapse(pathname, state) }
  }
)

// Cross-session persistence (F5/F6), per the architecture diagnosis:
//  - only a user collapse writes; restore, programmatic clears and tree
//    replacement change the UI only;
//  - a restore is bound to a document activation generation and a
//    user-interaction counter, so a late read cannot overwrite newer intent;
//  - the single non-user write is a prune derived from that restore's own
//    snapshot, committed once.
let documentActivation = 0
let collapseUserRevision = 0
let insideProgrammaticCollapse = false

const currentCollapseSnapshot = (): IHeadingCollapseState[] =>
  editor.value?.getHeadingCollapseState() ??
  getInkivayaCollapseHost()?.getHeadingCollapseState?.() ??
  []

const applyCollapseProgrammatically = (state: IHeadingCollapseState[]): void => {
  const previous = insideProgrammaticCollapse
  insideProgrammaticCollapse = true
  try {
    if (editor.value) {
      editor.value.setHeadingCollapseState(state)
    } else {
      getInkivayaCollapseHost()?.setHeadingCollapseState?.(state)
    }
    editorStore.SET_HEADING_COLLAPSE_STATE(currentCollapseSnapshot())
  } finally {
    insideProgrammaticCollapse = previous
  }
}

// A document with no session record must start fully expanded. Muya re-uses
// heading keys when it replaces the tree, so the previous document's collapsed
// sections would otherwise attach to this one — including an untitled document,
// which has no record and no path.
// Headings the user has toggled in this document. A restore must never undo one
// of these, whatever the order of the asynchronous read and the click.
// While a record read is in flight, a user toggle must not be written yet: the
// snapshot at that moment still lacks the stored headings, so writing it would
// erase the record it is racing with. The write is deferred and merged after the
// restore settles instead.
let collapseRestorePending = false
let collapsePersistPending = false
// Documents whose restore decision is final (restored, skipped, or impossible).
// A write before that point would persist a snapshot that is missing the very
// headings the record still has to restore, silently erasing them.
const collapseRestoreSettled = new Set<string>()
const collapseRestoreAttempted = new Set<string>()

const settleCollapseRestore = (id: string): void => {
  collapseRestoreSettled.add(id)
  collapseRestorePending = false
  if (!collapsePersistPending) { return }
  collapsePersistPending = false
  const activePath = currentFile.value?.pathname
  if (activePath) { persistCollapse(activePath, currentCollapseSnapshot()) }
}

const userTouchedByDocument = new Map<string, Set<string>>()
const userTouchedKeys = (documentId: string): Set<string> => {
  let keys = userTouchedByDocument.get(documentId)
  if (!keys) {
    keys = new Set<string>()
    userTouchedByDocument.set(documentId, keys)
  }
  return keys
}

const resetCollapseIfNoSessionRecord = (): void => {
  const id = currentFile.value?.id
  if (id && headingCollapseByDocument.has(id)) { return }
  applyCollapseProgrammatically([])
}

const restoreCollapseFromDisk = async (
  pathname: string,
  documentId: string,
  activation: number
): Promise<void> => {
  const revisionAtActivation = collapseUserRevision
  const record = await window.collapseState?.load(pathname).catch(() => null)
  // The user's newer intent is preserved per heading below, so a toggle made
  // while the read was open must not discard the whole record: the headings they
  // did not touch still have to come back. Identity and activation generation
  // remain the discard conditions.
  if (
    activation !== documentActivation ||
    currentFile.value?.id !== documentId ||
    currentFile.value?.pathname !== pathname
  ) {
    return
  }
  if (!record || record.headings.length === 0) { return }
  const currentState = currentCollapseSnapshot()
  if (currentState.length === 0) { return }
  const engineTexts = outlineTexts()
  const currentRecords = buildHeadingRecords(currentState, engineTexts)
  const { collapsedKeys, staleKeys, canPrune } = resolveCollapseRestore(
    record.headings,
    currentRecords
  )
  // A heading the user toggled themselves keeps the user's value; only untouched
  // headings take the stored record. The set is recorded from real user events,
  // so it also covers a toggle made before the read was requested — comparing two
  // snapshots could not tell that apart from the document's initial state.
  const userTouched = userTouchedKeys(documentId)
  if (collapsedKeys.length > 0 || userTouched.size > 0) {
    applyCollapseProgrammatically(
      mergeRestoredCollapseStates(currentRecords, currentState, collapsedKeys, userTouched)
    )
  }
  // One prune per restore transaction. It is derived from the snapshot this
  // restore just produced, so it cannot carry another document's headings, and
  // it is skipped when the user already acted or another document was activated.
  if (staleKeys.length === 0 || !canPrune) { return }
  if (revisionAtActivation !== collapseUserRevision || activation !== documentActivation) { return }

  const appliedRecords = buildHeadingRecords(currentCollapseSnapshot(), engineTexts)
  const stale = new Set(staleKeys)
  const pruned = appliedRecords.map((item, index) =>
    stale.has([...item.ancestors, item.text].join('/'))
      ? { ...item, collapsed: false }
      : item
  )
  window.collapseState?.save(pathname, pruned).catch(() => {})
}
let preSourceModeHeadingCollapse: IHeadingCollapseState[] | null = null
let documentContentSwitching = false
function withDocumentContentSwitch<T> (callback: () => T): T {
  const previous = documentContentSwitching
  documentContentSwitching = true
  try {
    return callback()
  } finally {
    documentContentSwitching = previous
  }
}
// Source -> WYSIWYG handoff rebuilds Muya from the canonical Source snapshot.
// `replaceContent` emits a synchronous `json-change` while parsing that snapshot;
// that event is a presentation rebuild, not a new user mutation. Recording it
// would allocate a newer revision and serialize Muya's normalized Markdown back
// over the exact Source text (for example auto-closing an unfinished fence).
let suppressEditorMutationRecording = false

// Per-tab monotonic save-tracking id allocator. The synthetic history entry id
// is a MONOTONIC, never-reused id keyed on the live document content (see
// `syntheticHistory.ts`), NOT the engine undo-stack depth: depth is reused
// across distinct documents at the same stack height, which falsely showed a
// divergently re-edited tab as clean (Phase G — G6). Reset whenever the engine
// reloads the document via `setContent` (which clears the engine history), so
// the reloaded content is the id-0 baseline matching the store's seeded
// `lastSavedHistoryId: 0`.
const syntheticHistoryByTab = new Map<string, SyntheticHistory>()
const getSyntheticHistory = (id: string, baselineContent: string): SyntheticHistory => {
  let tracker = syntheticHistoryByTab.get(id)
  if (!tracker) {
    tracker = new SyntheticHistory(baselineContent)
    syntheticHistoryByTab.set(id, tracker)
  }
  return tracker
}
// Re-baseline a tab's id allocator to the given content (id 0). Called after
// `setContent` reloads the document so the freshly loaded content is clean.
const resetSyntheticHistory = (id: string, baselineContent: string): void => {
  syntheticHistoryByTab.set(id, new SyntheticHistory(baselineContent))
}
const makeSyntheticHistory = (id: string, content: string, revision: number): IFileHistoryLike => {
  return getSyntheticHistory(id, content).build(content, revision)
}

type EditorE2eMetrics = {
  setContentCalls: number
  setContentSources: EditorSetContentSource[]
  markdownSerializationCalls: number
  markdownSerializationRevisions: number[]
  activationPhaseDurations: Record<string, number[]>
}

const getEditorE2eMetrics = (): EditorE2eMetrics | null => {
  if (window.electron?.process?.env?.PERF_TESTING !== 'true') return null

  const globalState = globalThis as typeof globalThis & {
    __inkiva_e2e_editor_metrics__?: EditorE2eMetrics
  }
  const metrics = (globalState.__inkiva_e2e_editor_metrics__ ??= {
    setContentCalls: 0,
    setContentSources: [],
    markdownSerializationCalls: 0,
    markdownSerializationRevisions: [],
    activationPhaseDurations: {}
  })
  metrics.activationPhaseDurations ??= {}
  return metrics
}

const recordEditorActivationPhase = (phase: string, durationMs: number): void => {
  const metrics = getEditorE2eMetrics()
  if (!metrics) return
  const samples = (metrics.activationPhaseDurations[phase] ??= [])
  samples.push(Math.max(0, durationMs))
}

function measureEditorActivationPhase<T> (phase: string, action: () => T): T {
  if (window.electron?.process?.env?.PERF_TESTING !== 'true') return action()
  const startedAt = performance.now()
  try {
    return action()
  } finally {
    recordEditorActivationPhase(phase, performance.now() - startedAt)
  }
}

const editorUiPluginScheduler = new BackgroundTaskScheduler({
  onError: (error) => {
    log.error('Deferred Muya UI plugin initialization failed', error)
  },
  onSlice: (task, durationMs) => {
    recordEditorActivationPhase('muya-ui-plugin-slice', durationMs)
    if (!rendererPerformance.enabled) return
    rendererPerformance.recordSample('background.taskSlice', 'ms', durationMs, {
      phase: 'editor',
      metadata: { task: task.id, priority: task.priority }
    })
  }
})
editorRuntime.registerDisposable(() => editorUiPluginScheduler.close())
let editorUiPluginsReady = false

const scheduleEditorUiPlugins = (): void => {
  if (editorUiPluginsReady) return
  const instance = editor.value
  if (!instance) return

  const enqueueNext = (): void => {
    editorUiPluginScheduler.enqueue({
      id: 'editor-ui-plugin-init',
      priority: BACKGROUND_PRIORITY.backgroundIndexing,
      run: () => {
        if (editor.value !== instance || editorRuntime.isDisposed) return
        const hasMore = instance.initNextUiPlugin()
        if (hasMore) {
          enqueueNext()
          return
        }
        editorUiPluginsReady = true
        if (window.electron?.process?.env?.PERF_TESTING === 'true') {
          const element = getEditorPerformanceElement()
          if (element) element.dataset.editorUiPluginsReadyAt = String(performance.now())
        }
      }
    })
  }

  enqueueNext()
}

const recordEditorMarkdownSerialization = (revision?: number): void => {
  const metrics = getEditorE2eMetrics()
  if (!metrics) return
  metrics.markdownSerializationCalls = (metrics.markdownSerializationCalls ?? 0) + 1
  metrics.markdownSerializationRevisions ??= []
  if (typeof revision === 'number') metrics.markdownSerializationRevisions.push(revision)
}

const serializeEditorMarkdown = (instance: MuyaInstance, revision?: number): string => {
  recordEditorMarkdownSerialization(revision)
  return measureEditorActivationPhase('serialize-markdown', () => instance.getMarkdown())
}

const serializeEditorMarkdownForRevision = (
  id: string,
  revision: number,
  instance: MuyaInstance
): string =>
  editorRuntime.getMarkdown(id, revision, () =>
    serializeEditorMarkdown(instance, revision)
  )

const captureEditorSnapshot = (
  id: string,
  revision: number,
  mode: EditorSnapshotMode = 'full'
): void => {
  if (!currentFile.value || currentFile.value.id !== id || !editor.value) return
  if (editorRuntime.currentRevision(id) !== revision) return

  const instance = editor.value
  const markdown = serializeEditorMarkdownForRevision(id, revision, instance)
  const historySnapshot = editorRuntime.getHistoryMeta<EditorHistoryRevisionSnapshot>(
    id,
    revision,
    () => ({
      engineHistory: instance.getHistory(),
      syntheticHistory: makeSyntheticHistory(id, markdown, revision)
    })
  )
  const includeDerivedMetadata = mode !== 'persistence'
  const virtualizationEnabled = Boolean(
    instance.editor?.scrollPage?.getVirtualizationPrototypeSnapshot?.().enabled
  )
  const includeBlocks = shouldCaptureEditorBlocks(mode, virtualizationEnabled)
  const wordCount = includeDerivedMetadata
    ? editorRuntime.getWordCount(id, revision, () =>
      muyaWordCount(markdown, { excludeFrontmatter: wordCountExcludeFrontmatter.value })
    )
    : undefined
  const blocks = includeBlocks
    ? editorRuntime.getBlocks(
      id,
      revision,
      () => instance.getState(),
      Math.max(markdown.length * 2, 1)
    )
    : null

  editorStore.LISTEN_FOR_CONTENT_CHANGE({
    id,
    revision,
    markdown,
    wordCount,
    cursor: serializeCursor(instance.getSelection()),
    history: historySnapshot.syntheticHistory,
    blocks
  })
}
// Drop per-tab bookkeeping for tabs that no longer exist. Tab ids are unique
// over the session, so without pruning these maps (and the content -> id map
// each `SyntheticHistory` holds) would grow unbounded as tabs are opened and
// closed. Driven by a watcher on the store's live tab id set.
const perTabBookkeepingCollections = () => [
  syntheticHistoryByTab,
  headingCollapseByDocument,
  userTouchedByDocument,
  collapseRestoreSettled,
  collapseRestoreAttempted
]

const pruneClosedTabState = (liveTabIds: Set<string>): void => {
  pruneKeyedDocumentCollections(perTabBookkeepingCollections(), liveTabIds)
  editorRuntime.prune(liveTabIds)
}

interface SelectionFormatLike {
  type: string
  [key: string]: unknown
}

// Container `blockName` → legacy `functionType`. The engine's affiliation
// entries carry `blockName` but not the legacy `functionType` the desktop
// menu-state builder keys off for `pre`/`figure` containers (table detection +
// Format-menu disable). Re-derive it here so `createApplicationMenuState`'s
// existing `pre`/`figure` branches fire. The `code$` / `multiplemath` /
// `frontmatter` / `html` / `table` values match the legacy muyajs vocabulary
// (`createApplicationMenuState`'s `/frontmatter|html|multiplemath|code$/` test
// and `=== 'table'` check).
const CONTAINER_FUNCTION_TYPE: Record<string, string> = {
  'code-block': 'fencecode',
  frontmatter: 'frontmatter',
  table: 'table',
  'html-block': 'html',
  'math-block': 'multiplemath',
  diagram: 'diagram'
}

interface EngineAffiliationEntry {
  type: string
  blockName: string
  listType?: string
  listItemType?: string
  isLooseListItem?: boolean
  [key: string]: unknown
}

// The engine's `selection-change` payload (since #4410) carries an
// `affiliation` chain (shared-ancestor paragraph-type blocks, outermost-first)
// plus per-endpoint `anchorBlockInfo`/`focusBlockInfo` describing the content
// leaf (`type: 'span'` + `functionType`), alongside the live `anchorBlock`/
// `focusBlock` refs (which carry `.text`). The desktop's application-menu state
// builder (`createApplicationMenuState`) and the selected-text derivation in
// `SELECTION_CHANGE` were written against the legacy `{ start, end, affiliation }`
// shape, so map the new payload onto it:
//   - `start.type`/`end.type` from the leaf info (`'span'`) so the
//     `start.type === 'span'` guards fire,
//   - `start.block.functionType`/`end.block.functionType` from the leaf info so
//     code-content / table-cell detection lights up,
//   - `start.block.text`/`end.block.text` from the live block so the store can
//     still slice the selected text (`SELECTION_CHANGE` → search prefill),
//   - `affiliation` straight through (entries already carry `type` +
//     `listType`/`listItemType`/`isLooseListItem`), surfacing a derived
//     `functionType` on `pre`/`figure` containers for table / code-fence keys.
const adaptSelectionChange = (changes: MuyaChange) => {
  const anchorPath = (changes.anchorPath ?? []) as Array<string | number>
  const focusPath = (changes.focusPath ?? anchorPath) as Array<string | number>
  const anchorBlock = changes.anchorBlock as { text?: string } | null | undefined
  const focusBlock = changes.focusBlock as { text?: string } | null | undefined
  const anchorInfo = changes.anchorBlockInfo as
    | { type?: string; functionType?: string }
    | null
    | undefined
  const focusInfo = changes.focusBlockInfo as
    | { type?: string; functionType?: string }
    | null
    | undefined
  const rawAffiliation = (changes.affiliation ?? []) as EngineAffiliationEntry[]
  const affiliation = rawAffiliation.map((entry) => {
    const functionType =
      entry.type === 'pre' || entry.type === 'figure'
        ? CONTAINER_FUNCTION_TYPE[entry.blockName]
        : undefined
    return functionType ? { ...entry, functionType } : entry
  })
  return {
    start: {
      key: anchorPath.join('/'),
      offset: (changes.anchor?.offset ?? 0) as number,
      block: { text: anchorBlock?.text, functionType: anchorInfo?.functionType },
      type: anchorInfo?.type
    },
    end: {
      key: focusPath.join('/'),
      offset: (changes.focus?.offset ?? 0) as number,
      block: { text: focusBlock?.text, functionType: focusInfo?.functionType },
      type: focusInfo?.type
    },
    affiliation
  }
}

// Build a JSON-serializable cursor from the engine selection (drop the live
// block references so it survives the buffered-state round-trip). `setCursor`
// re-resolves the target blocks from `anchorPath`/`focusPath`.
const serializeCursor = (
  selection: {
    anchor?: { offset: number; path?: Array<string | number> }
    focus?: { offset: number; path?: Array<string | number> }
  } | null
) => {
  if (!selection) return null
  return {
    anchor: selection.anchor ? { offset: selection.anchor.offset } : null,
    focus: selection.focus ? { offset: selection.focus.offset } : null,
    anchorPath: selection.anchor?.path,
    focusPath: selection.focus?.path
  }
}

class SimpleImageViewer {
  container: HTMLElement
  scale: number
  translateX: number
  translateY: number
  isDragging: boolean
  startX: number
  startY: number
  img!: HTMLImageElement
  _onWheel!: (e: WheelEvent) => void
  _onMousedown!: (e: MouseEvent) => void
  _onMousemove!: (e: MouseEvent) => void
  _onMouseup!: () => void

  constructor (container: HTMLElement, { url }: { url: string }) {
    this.container = container
    this.scale = 1
    this.translateX = 0
    this.translateY = 0
    this.isDragging = false
    this.startX = 0
    this.startY = 0
    this._init(url)
  }

  _init (url: string) {
    this.container.innerHTML = ''
    this.img = document.createElement('img')
    this.img.src = url
    this.img.style.cssText =
      'max-width:90vw;max-height:90vh;object-fit:contain;transform-origin:center center;user-select:none;display:block;'
    this.img.draggable = false
    this.container.appendChild(this.img)
    this._bindEvents()
  }

  _updateTransform () {
    this.img.style.transform = `translate(${this.translateX}px,${this.translateY}px) scale(${this.scale})`
  }

  _bindEvents () {
    this._onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.1 : 0.9
      this.scale = Math.max(0.1, Math.min(10, this.scale * factor))
      this._updateTransform()
    }
    this._onMousedown = (e: MouseEvent) => {
      if (e.button !== 0) return
      this.isDragging = true
      this.startX = e.clientX - this.translateX
      this.startY = e.clientY - this.translateY
      this.container.style.cursor = 'grabbing'
      e.preventDefault()
    }
    this._onMousemove = (e: MouseEvent) => {
      if (!this.isDragging) return
      this.translateX = e.clientX - this.startX
      this.translateY = e.clientY - this.startY
      this._updateTransform()
    }
    this._onMouseup = () => {
      this.isDragging = false
      this.container.style.cursor = 'grab'
    }
    this.container.addEventListener('wheel', this._onWheel, { passive: false })
    this.container.addEventListener('mousedown', this._onMousedown)
    document.addEventListener('mousemove', this._onMousemove)
    document.addEventListener('mouseup', this._onMouseup)
  }

  destroy () {
    this.container.removeEventListener('wheel', this._onWheel)
    this.container.removeEventListener('mousedown', this._onMousedown)
    document.removeEventListener('mousemove', this._onMousemove)
    document.removeEventListener('mouseup', this._onMouseup)
    this.container.innerHTML = ''
  }
}

// Watchers
// Prune per-tab engine/synthetic history bookkeeping when tabs close, so the
// maps don't accumulate stale entries (and their content -> id maps) over a long
// session. Watching the id set keeps this cheap — it only fires on tab add/close.
watch(
  () => tabs.value.map((t) => t.id),
  (ids) => {
    pruneClosedTabState(new Set(ids))
  }
)

watch(typewriter, (value) => {
  stopTypewriterScrollAnimation()
  typewriterFollow.setEnabled(value)
  debouncedSendBufferedState()
  if (value) {
    scrollTypewriterToCursor()
  }
})

watch(focus, (value) => {
  debouncedSendBufferedState()
  if (editor.value) {
    editor.value.setFocusMode(value)
  } else if (editorHostPort.value && editorRef.value) {
    editorRef.value.classList.toggle('mu-focus-mode', value)
  }
})

// In source-code mode the Paragraph and Format menus operate on the hidden
// WYSIWYG engine, so grey them out. On return to WYSIWYG, re-apply the menu
// state for the CURRENT cursor context (a code block/table still disables some
// items) rather than blanket-enabling everything (#3531).
watch(sourceCode, (isSource) => {
  const windowId = window.inkiva?.env?.windowId ?? -1
  if (isSource) {
    closeLatexCompletion()
    window.electron.ipcRenderer.send('mt::set-editor-format-menus-enabled', windowId, false)
    return
  }
  nextTick(() => {
    if (selectionChange.value) {
      pushSelectionMenuState(selectionChange.value as MuyaChange)
    } else if (!editor.value && editorHostPort.value) {
      if (!syncInkivayaSelectionMenuState()) {
        window.electron.ipcRenderer.send('mt::set-editor-format-menus-enabled', windowId, true)
      }
      markEditorCommandContextReady(currentFile.value?.id)
    } else {
      window.electron.ipcRenderer.send('mt::set-editor-format-menus-enabled', windowId, true)
    }
  })
})

watch(fontSize, (value, oldValue) => {
  if (value === oldValue) return
  if (editor.value) {
    editor.value.setOptions({ fontSize: value })
  } else if (editorHostPort.value) {
    editorRef.value?.style.setProperty('--mu-font-size', `${value}px`)
  }
})

watch(lineHeight, (value, oldValue) => {
  if (value === oldValue) return
  if (editor.value) {
    editor.value.setOptions({ lineHeight: value })
  } else if (editorHostPort.value) {
    editorRef.value?.style.setProperty('--mu-line-height', String(value))
  }
})

watch(paragraphSpacing, (value, oldValue) => {
  if (value === oldValue) return
  if (editor.value) {
    // Appearance-only update: Muya writes one CSS custom property and avoids
    // reparsing or rebuilding the document, which keeps preference changes
    // cheap even for large notes.
    editor.value.setOptions({ paragraphSpacing: value })
  } else if (editorHostPort.value) {
    editorRef.value?.style.setProperty('--mu-paragraph-spacing', `${value}em`)
  }
})

watch(editorFontFamily, (value, oldValue) => {
  if (value === oldValue) return
  if (editor.value) {
    editor.value.setOptions({ editorFontFamily: resolveEditorFont(value) })
  } else if (editorHostPort.value && editorRef.value) {
    editorRef.value.style.fontFamily = resolveEditorFont(value)
  }
})

watch(preferLooseListItem, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({
      preferLooseListItem: value
    })
  }
})

watch(tabSize, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ tabSize: value })
  }
})

watch(theme, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    // Agreement：Any black series theme needs to contain dark `word`.
    if (/dark/i.test(value)) {
      editor.value.setOptions(
        {
          mermaidTheme: 'dark',
          vegaTheme: 'dark'
        },
        true
      )
    } else {
      editor.value.setOptions(
        {
          mermaidTheme: 'default',
          vegaTheme: 'latimes'
        },
        true
      )
    }
  }
})

const applyRerenderingOptions = (options: Record<string, unknown>): void => {
  if (!editor.value) return
  editor.value.setOptions(options, true)
  refreshEditorToc()
}

watch(sequenceTheme, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    applyRerenderingOptions({ sequenceTheme: value })
  }
})

watch(
  () => preferencesStore.plantumlServer,
  (value, oldValue) => {
    if (value !== oldValue) {
      if (editor.value) {
        applyRerenderingOptions({ plantumlServer: value })
      } else {
        inkivayaDiagramTools?.refresh()
      }
    }
  }
)

watch(listIndentation, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setListIndentation(value)
    refreshEditorToc()
  }
})

watch(frontmatterType, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ frontmatterType: value })
  }
})

watch(
  () => Boolean(props.hideFrontmatter),
  (hideFrontmatter, prevHideFrontmatter) => {
    if (hideFrontmatter !== prevHideFrontmatter) {
      editor.value?.setOptions({ hideFrontmatter })
    }
  }
)

watch(superSubScript, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    applyRerenderingOptions({ superSubScript: value })
  }
})

watch(footnote, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    applyRerenderingOptions({ footnote: value })
  }
})

const getKatexMacrosKey = (raw: unknown): string => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ''
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([k, v]) => k.startsWith('\\') && typeof v === 'string')
    .sort(([a], [b]) => a.localeCompare(b))
  return entries.length > 0 ? JSON.stringify(entries) : ''
}

let lastAppliedKatexMacrosKey = getKatexMacrosKey(katexMacros.value)

watch(
  katexMacros,
  (value) => {
    const nextKey = getKatexMacrosKey(value)
    if (nextKey === lastAppliedKatexMacrosKey) return
    lastAppliedKatexMacrosKey = nextKey
    if (editor.value) {
      applyRerenderingOptions({ katexMacros: value })
    }
  }
)

watch(wordCountExcludeFrontmatter, (value, oldValue) => {
  if (value !== oldValue && !sourceCode.value && currentFile.value) {
    currentFile.value.wordCount = muyaWordCount(currentFile.value.markdown, {
      excludeFrontmatter: value
    })
  }
})

watch(isHtmlEnabled, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    applyRerenderingOptions({ disableHtml: !value })
  }
})

watch(isGitlabCompatibilityEnabled, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    applyRerenderingOptions({ isGitlabCompatibilityEnabled: value })
  }
})

watch(hideQuickInsertHint, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ hideQuickInsertHint: value })
  }
})

watch(editorLineWidth, (value, oldValue) => {
  if (value !== oldValue) {
    setEditorWidth(value)
  }
  // BL-059: preference changes from the settings page move the content column,
  // so the edge hot zones must follow the new geometry.
  updateEdgeWidthGeometry()
})

// ---------------------------------------------------------------------------
// BL-059 — edge-drag writing column width (AC-BL059-01…06)
//
// Pure math lives in @/util/editorWidth (unit-tested); this block only measures
// geometry, forwards pointer/keyboard input, and persists through the existing
// `editorLineWidth` preference pipeline. Width tweaks are a view preference:
// they never touch document content, so dragging is safe (and allowed) in
// read-only mode and never marks the document dirty.
// ---------------------------------------------------------------------------

const editorWrapperRef = ref<HTMLDivElement | null>(null)

const edgeWidthZones = reactive<{
  enabled: boolean
  leftOffsetPx: number
  rightOffsetPx: number
  zoneWidthPx: number
}>({
  enabled: false,
  leftOffsetPx: 0,
  rightOffsetPx: 0,
  zoneWidthPx: BL059_CONSTANTS.HOTZONE_WIDTH_PX
})

const edgeWidthCapsule = reactive({ visible: false, fading: false, text: '' })

interface EdgeWidthDragState {
  edge: 'left' | 'right'
  startClientX: number
  startWidthPx: number
  /** Raw wrapper width, for hot-zone placement only. */
  panelWidthPx: number
  /** `panelWidthPx − horizontalPaddingPx`: the width-math basis. */
  usablePanelWidthPx: number
  horizontalPaddingPx: number
  /** Pointer-capture bookkeeping, released on every finish path. */
  pointerId: number | null
  captureTarget: HTMLElement | null
  liveWidthPx: number
  latestDeltaPx: number
  moved: boolean
  rafId: number | null
}
let edgeWidthDragState: EdgeWidthDragState | null = null
let edgeWidthCapsuleHideTimer: number | null = null
let edgeWidthCapsuleFadeTimer: number | null = null
let edgeWidthResizeObserver: ResizeObserver | null = null

const edgeWidthReadoutLabels = (): { fullWidth: string; comfortWidth: string } => ({
  fullWidth: t('editor.edgeWidth.fullWidth'),
  comfortWidth: t('editor.edgeWidth.comfortWidth')
})

/** The element whose width represents the writing column: the WYSIWYG
 *  `.mu-container`. Source mode renders CodeMirror in a sibling component and
 *  disables the hot zones entirely, so there is no source-mode branch here. */
const getEdgeWidthContentElement = (): HTMLElement | null => {
  const root = editorRef.value
  if (!root) return null
  return (root.querySelector('.mu-container') as HTMLElement | null) ?? root
}

/** Single measurement point for every width decision: the raw panel width,
 *  the content column's horizontal padding, the current measured column width
 *  (content element minus padding — any `px`/`%`/`ch` preference honoured
 *  without rewriting it first), and the *usable* basis
 *  (`panelWidthPx − horizontalPaddingPx`) that all full-width/clamp math runs
 *  on. Unifying the basis fixes the `100%` double-click misjudgement and the
 *  100px edge-magnet offset. One DOM read per interaction — no duplicated
 *  getComputedStyle/getBoundingClientRect. */
const measureEdgeWidthBasis = (): {
  panelWidthPx: number
  horizontalPaddingPx: number
  usablePanelWidthPx: number
  currentWidthPx: number
} | null => {
  const wrapper = editorWrapperRef.value
  if (!wrapper) return null
  const panelWidthPx = wrapper.clientWidth
  const content = getEdgeWidthContentElement()
  let horizontalPaddingPx = 0
  let currentWidthPx = panelWidthPx
  if (content) {
    const rect = content.getBoundingClientRect()
    const styles = window.getComputedStyle(content)
    horizontalPaddingPx =
      (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
    currentWidthPx = Math.max(0, rect.width - horizontalPaddingPx)
  }
  return {
    panelWidthPx,
    horizontalPaddingPx,
    usablePanelWidthPx: Math.max(0, panelWidthPx - horizontalPaddingPx),
    currentWidthPx
  }
}

// Slideshow (BL-049) state mirror: the overlay lives in app.vue, so editor.vue
// follows it through the bus events instead of a shared store.
const isSlideshowActive = ref(false)

/** Source mode and slideshow mode never accept width interaction (§3.2.5). */
const isEdgeWidthInteractionBlocked = (): boolean => sourceCode.value || isSlideshowActive.value

// Inline preview variables used *during* a drag. `setEditorWidth()` rewrites a
// <head> stylesheet and reorders it (a synchronous reflow) — far too heavy per
// animation frame. Two inline custom properties on <html> override the
// stylesheet values at zero layout cost until the drag commits.
const applyEdgeWidthPreviewStyles = (widthPx: number): void => {
  // Mirrors setEditorWidth(): the +100px compensates the container padding.
  const value = `calc(100px + ${Math.round(widthPx)}px)`
  const rootStyle = document.documentElement.style
  rootStyle.setProperty('--editorAreaWidth', value)
  rootStyle.setProperty('--editor-area-width', value)
}

const clearEdgeWidthPreviewStyles = (): void => {
  const rootStyle = document.documentElement.style
  rootStyle.removeProperty('--editorAreaWidth')
  rootStyle.removeProperty('--editor-area-width')
}

/** Shared hot-zone placement from the content column's wrapper-relative edges. */
const applyEdgeZoneLayout = (
  wrapperWidthPx: number,
  contentLeftPx: number,
  contentRightPx: number
): void => {
  const layout = computeEdgeZoneLayout({ wrapperWidthPx, contentLeftPx, contentRightPx })
  edgeWidthZones.leftOffsetPx = layout.leftOffsetPx
  edgeWidthZones.rightOffsetPx = layout.rightOffsetPx
  edgeWidthZones.zoneWidthPx = layout.zoneWidthPx
}

const updateEdgeWidthGeometry = (): void => {
  const wrapper = editorWrapperRef.value
  if (!wrapper) return
  const panelWidthPx = wrapper.clientWidth
  // Source mode renders the CodeMirror pane as a sibling component and the
  // slideshow (BL-049) a fixed full-screen overlay: in both modes the hot
  // zones are disabled outright (§3.2.5).
  const enabled = isEdgeInteractionEnabled({
    panelWidthPx,
    isSlideshow: isSlideshowActive.value || sourceCode.value
  })
  edgeWidthZones.enabled = enabled
  if (!enabled) {
    // The zones can vanish mid-drag (mode switch, narrow panel): end any
    // active drag so pointer capture and window listeners cannot stick.
    if (edgeWidthDragState) finishEdgeWidthDrag(false)
    return
  }
  const content = getEdgeWidthContentElement()
  const wrapperRect = wrapper.getBoundingClientRect()
  const contentRect = (content ?? wrapper).getBoundingClientRect()
  applyEdgeZoneLayout(
    wrapperRect.width,
    contentRect.left - wrapperRect.left,
    contentRect.right - wrapperRect.left
  )
}

const showEdgeWidthCapsule = (text: string): void => {
  if (edgeWidthCapsuleHideTimer != null) {
    clearTimeout(edgeWidthCapsuleHideTimer)
    edgeWidthCapsuleHideTimer = null
  }
  if (edgeWidthCapsuleFadeTimer != null) {
    clearTimeout(edgeWidthCapsuleFadeTimer)
    edgeWidthCapsuleFadeTimer = null
  }
  edgeWidthCapsule.text = text
  edgeWidthCapsule.fading = false
  edgeWidthCapsule.visible = true
}

const scheduleEdgeWidthCapsuleFade = (delayMs: number): void => {
  if (edgeWidthCapsuleHideTimer != null) clearTimeout(edgeWidthCapsuleHideTimer)
  edgeWidthCapsuleHideTimer = window.setTimeout(() => {
    edgeWidthCapsuleHideTimer = null
    edgeWidthCapsule.fading = true
    edgeWidthCapsuleFadeTimer = window.setTimeout(() => {
      edgeWidthCapsuleFadeTimer = null
      edgeWidthCapsule.visible = false
    }, 300)
  }, delayMs)
}

/** Persist a committed width through the existing preference pipeline and
 *  remember non-full widths as the double-click "comfort width" (§3.2.3/4). */
const commitEdgeWidth = (widthPx: number, panelWidthPx: number): void => {
  const value = formatWidthPreference(widthPx, panelWidthPx)
  if (value !== editorLineWidth.value) {
    preferencesStore
      .SET_SINGLE_PREFERENCE({ type: 'editorLineWidth', value })
      .catch(() => undefined)
  }
  if (value !== '100%') writeComfortWidthMemory(widthPx)
}

/** Hot-zone offsets for the live drag width by pure math: the centered
 *  container spans `width + padding` (capped at the panel), so no
 *  getBoundingClientRect() runs per frame. The release path re-measures. */
const updateEdgeZoneOffsetsForDragPreview = (widthPx: number, drag: EdgeWidthDragState): void => {
  const containerWidthPx = Math.min(widthPx + drag.horizontalPaddingPx, drag.panelWidthPx)
  const contentLeftPx = Math.max(0, (drag.panelWidthPx - containerWidthPx) / 2)
  applyEdgeZoneLayout(drag.panelWidthPx, contentLeftPx, contentLeftPx + containerWidthPx)
}

const flushEdgeWidthDrag = (): void => {
  const drag = edgeWidthDragState
  if (!drag) return
  drag.rafId = null
  const snapTarget = readComfortWidthMemory() ?? BL059_CONSTANTS.DEFAULT_COMFORT_PX
  const width = dragWidthFromPointer(
    drag.startWidthPx,
    drag.edge,
    drag.latestDeltaPx,
    drag.usablePanelWidthPx,
    snapTarget
  )
  drag.liveWidthPx = width
  // Visual-only while dragging, and cheap: two inline CSS variables on <html>
  // instead of a <head> stylesheet rewrite + forced reflow every frame. The
  // preference is written once on release.
  applyEdgeWidthPreviewStyles(width)
  showEdgeWidthCapsule(
    formatWidthReadout(width, drag.usablePanelWidthPx, edgeWidthReadoutLabels())
  )
  updateEdgeZoneOffsetsForDragPreview(width, drag)
}

const startEdgeWidthDrag = (event: PointerEvent, edge: 'left' | 'right'): void => {
  if (!edgeWidthZones.enabled || edgeWidthDragState || event.button !== 0) return
  if (isEdgeWidthInteractionBlocked()) return
  const wrapper = editorWrapperRef.value
  if (!wrapper) return
  // Suppress the native text-selection/drag gesture up front: the
  // `user-select: none` class lands a tick later, and without this the
  // pointer can "stick" to a document selection mid-drag.
  event.preventDefault()
  const basis = measureEdgeWidthBasis()
  if (!basis) return
  const captureTarget = (event.currentTarget as HTMLElement | null) ?? null
  edgeWidthDragState = {
    edge,
    startClientX: event.clientX,
    startWidthPx: basis.currentWidthPx,
    panelWidthPx: basis.panelWidthPx,
    usablePanelWidthPx: basis.usablePanelWidthPx,
    horizontalPaddingPx: basis.horizontalPaddingPx,
    pointerId: event.pointerId,
    captureTarget,
    liveWidthPx: basis.currentWidthPx,
    latestDeltaPx: 0,
    moved: false,
    rafId: null
  }
  // Pointer capture keeps the drag alive even when the pointer leaves the
  // window, so releasing outside never leaves a "sticky" drag state.
  captureTarget?.setPointerCapture?.(event.pointerId)
  wrapper.classList.add('is-edge-width-dragging')
  window.addEventListener('keydown', handleEdgeWidthDragKeydown, true)
  window.addEventListener('blur', handleEdgeWidthDragBlur)
  showEdgeWidthCapsule(
    formatWidthReadout(
      basis.currentWidthPx,
      basis.usablePanelWidthPx,
      edgeWidthReadoutLabels()
    )
  )
}

const handleEdgeWidthPointerMove = (event: PointerEvent): void => {
  const drag = edgeWidthDragState
  if (!drag) return
  const delta = event.clientX - drag.startClientX
  if (!drag.moved && Math.abs(delta) > 2) drag.moved = true
  if (!drag.moved) return
  drag.latestDeltaPx = delta
  // rAF-throttled so 120Hz mice and large documents stay smooth (§3.5 AC-02).
  if (drag.rafId == null) {
    drag.rafId = window.requestAnimationFrame(flushEdgeWidthDrag)
  }
}

const finishEdgeWidthDrag = (commit: boolean): void => {
  const drag = edgeWidthDragState
  if (!drag) return
  if (drag.rafId != null) cancelAnimationFrame(drag.rafId)
  edgeWidthDragState = null
  // Release the pointer capture on every finish path: Esc/blur never get a
  // pointerup that would auto-release it, which otherwise leaves the zone
  // "holding" the pointer.
  const captureTarget = drag.captureTarget
  const pointerId = drag.pointerId
  drag.captureTarget = null
  drag.pointerId = null
  if (captureTarget && pointerId != null) {
    try {
      if (captureTarget.hasPointerCapture(pointerId)) captureTarget.releasePointerCapture(pointerId)
    } catch {
      // Already released (pointerup/pointercancel auto-release the capture).
    }
  }
  editorWrapperRef.value?.classList.remove('is-edge-width-dragging')
  window.removeEventListener('keydown', handleEdgeWidthDragKeydown, true)
  window.removeEventListener('blur', handleEdgeWidthDragBlur)
  // The inline preview must go before the committed value is re-applied, or
  // it would keep overriding the stylesheet.
  clearEdgeWidthPreviewStyles()
  if (commit) {
    if (drag.moved) {
      commitEdgeWidth(drag.liveWidthPx, drag.usablePanelWidthPx)
      // Land on the exact committed value now; the preference watcher would
      // apply the same value a tick later.
      setEditorWidth(formatWidthPreference(drag.liveWidthPx, drag.usablePanelWidthPx))
    }
    scheduleEdgeWidthCapsuleFade(300)
  } else {
    // Esc: restore the pre-drag width without touching the preference (§3.4.1).
    setEditorWidth(editorLineWidth.value)
    scheduleEdgeWidthCapsuleFade(0)
  }
  // One deliberate reflow on release (not per frame) so the zones follow the
  // final geometry.
  updateEdgeWidthGeometry()
}

const handleEdgeWidthPointerUp = (): void => {
  finishEdgeWidthDrag(true)
}

const handleEdgeWidthPointerCancel = (): void => {
  finishEdgeWidthDrag(true)
}

const handleEdgeWidthDragKeydown = (event: KeyboardEvent): void => {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  finishEdgeWidthDrag(false)
  finishOfflineImageConfirm(false)
  finishBase64BloatConfirm(false)
}

const handleEdgeWidthDragBlur = (): void => {
  // Window lost focus mid-drag: end safely, keeping what was already shown.
  finishEdgeWidthDrag(true)
}

/** Hot zones sit above the scroll container, so forward wheel scrolls to it
 *  to avoid a dead strip at the content edges (§3.4.2). */
const handleEdgeZoneWheel = (event: WheelEvent): void => {
  const scroller = editorRef.value
  if (!scroller) return
  if (event.deltaY !== 0) {
    scroller.scrollTop += event.deltaY
    event.preventDefault()
  }
  if (event.deltaX !== 0) {
    scroller.scrollLeft += event.deltaX
    event.preventDefault()
  }
}

const toggleEdgeWidthFullComfort = (): void => {
  const wrapper = editorWrapperRef.value
  if (!wrapper || !edgeWidthZones.enabled || edgeWidthDragState) return
  if (isEdgeWidthInteractionBlocked()) return
  const basis = measureEdgeWidthBasis()
  if (!basis) return
  // Unified usable basis: a `100%` column measures `panel − padding`, which
  // only reads as "full" against the same usable reference (§3.2.3).
  const { nextWidthPx, isFullWidth } = resolveFullComfortToggle({
    currentWidthPx: basis.currentWidthPx,
    panelWidthPx: basis.panelWidthPx,
    horizontalPaddingPx: basis.horizontalPaddingPx,
    comfortMemoryPx: readComfortWidthMemory()
  })
  commitEdgeWidth(nextWidthPx, basis.usablePanelWidthPx)
  setEditorWidth(formatWidthPreference(nextWidthPx, basis.usablePanelWidthPx))
  showEdgeWidthCapsule(
    formatToggleToast(
      isFullWidth,
      nextWidthPx,
      basis.usablePanelWidthPx,
      edgeWidthReadoutLabels()
    )
  )
  // ≈1.5s total: hold, then the shared 300ms fade.
  scheduleEdgeWidthCapsuleFade(1200)
}

const handleEditorWidthStep = (payload: { direction?: number } | undefined): void => {
  const wrapper = editorWrapperRef.value
  if (!wrapper || !edgeWidthZones.enabled) return
  // Keyboard width commands are intercepted in source/slideshow mode (§3.2.5).
  if (isEdgeWidthInteractionBlocked()) return
  const basis = measureEdgeWidthBasis()
  if (!basis) return
  const direction: 1 | -1 = payload?.direction === -1 ? -1 : 1
  const nextWidthPx = stepWidthPx(basis.currentWidthPx, direction, basis.usablePanelWidthPx)
  commitEdgeWidth(nextWidthPx, basis.usablePanelWidthPx)
  setEditorWidth(formatWidthPreference(nextWidthPx, basis.usablePanelWidthPx))
  showEdgeWidthCapsule(
    formatWidthReadout(nextWidthPx, basis.usablePanelWidthPx, edgeWidthReadoutLabels())
  )
  scheduleEdgeWidthCapsuleFade(800)
}

registerBusHandler('editor-width:step', handleEditorWidthStep)
registerBusHandler('editor-width:toggle-full', () => {
  toggleEdgeWidthFullComfort()
})
// Slideshow (BL-049) lives in app.vue; mirror its state through the bus so
// the hot zones switch off while presenting (§3.2.5).
registerBusHandler('view:slideshow-start', () => {
  isSlideshowActive.value = true
  updateEdgeWidthGeometry()
})
registerBusHandler('view:slideshow-stop', () => {
  isSlideshowActive.value = false
  updateEdgeWidthGeometry()
})

watch(sourceCode, async () => {
  // Source mode disables the hot zones and leaving it re-enables them against
  // the WYSIWYG column; re-measure once the DOM has settled.
  await nextTick()
  updateEdgeWidthGeometry()
})

onMounted(() => {
  updateEdgeWidthGeometry()
  if (editorWrapperRef.value && typeof ResizeObserver !== 'undefined') {
    edgeWidthResizeObserver = new ResizeObserver(() => {
      updateEdgeWidthGeometry()
    })
    edgeWidthResizeObserver.observe(editorWrapperRef.value)
  }
})

// NOTE: the edge-width teardown lives in the component's main onBeforeUnmount
// below — a second hook here broke the single-teardown contract checked by
// editor-switch-protection.spec.

watch(
  editorBottomOverscroll,
  (value) => {
    document.documentElement.style.setProperty(
      '--editorBottomOverscrollPadding',
      value === true ? '45vh' : '64px'
    )
  },
  { immediate: true }
)

watch(editorAutoNumberingHeadings, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setAutoNumberingHeadings(Boolean(value))
  }
})

watch(wrapCodeBlocks, (value, oldValue) => {
  if (value !== oldValue) {
    if (editor.value) {
      editor.value.setOptions({ wrapCodeBlocks: value })
    } else {
      editorHostPort.value?.setOptions({ wrapCodeBlocks: value })
    }
  }
})

watch(autoPairBracket, (value, oldValue) => {
  if (value !== oldValue) {
    if (editor.value) {
      editor.value.setOptions({ autoPairBracket: value })
    } else {
      editorHostPort.value?.setOptions({ autoPairBracket: value })
    }
  }
})

watch(autoPairMarkdownSyntax, (value, oldValue) => {
  if (value !== oldValue) {
    if (editor.value) {
      editor.value.setOptions({ autoPairMarkdownSyntax: value })
    } else {
      editorHostPort.value?.setOptions({ autoPairMarkdownSyntax: value })
    }
  }
})

watch(autoPairQuote, (value, oldValue) => {
  if (value !== oldValue) {
    if (editor.value) {
      editor.value.setOptions({ autoPairQuote: value })
    } else {
      editorHostPort.value?.setOptions({ autoPairQuote: value })
    }
  }
})

watch(trimUnnecessaryCodeBlockEmptyLines, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ trimUnnecessaryCodeBlockEmptyLines: value })
  }
})

watch(bulletListMarker, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ bulletListMarker: value })
  }
})

watch(orderListDelimiter, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ orderListDelimiter: value })
  }
})

watch(hideLinkPopup, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ hideLinkPopup: value })
  }
})

watch([showImageCaption, fallbackImageCaptionToAlt], ([showCaption, fallbackAlt]) => {
  if (editor.value) {
    editor.value.setOptions(
      {
        showImageCaption: showCaption,
        fallbackImageCaptionToAlt: fallbackAlt
      },
      true
    )
  }
})

watch(
  [
    blockRemoteImages,
    () => currentFile.value?.id ?? null,
    () => {
      const id = currentFile.value?.id
      return id ? Boolean(editorStore.temporarilyAllowedRemoteImageTabs[id]) : false
    }
  ],
  ([blockedPref, tabId, tabAllowed], [prevBlockedPref, _prevTabId, prevTabAllowed]) => {
    if (blockedPref || prevBlockedPref) {
      editorStore.syncActiveRemoteImageTab(tabId)
    }
    if (tabId && (!blockedPref || tabAllowed)) {
      editorStore.clearBlockedRemoteImages(tabId)
    }
    if (blockedPref !== prevBlockedPref || tabAllowed !== prevTabAllowed) {
      if (editor.value) {
        editor.value.invalidateImageCache()
      } else {
        inkivayaImageTools?.refresh()
      }
    }
  },
  { immediate: true }
)

watch(autoCheck, (value, oldValue) => {
  if (value !== oldValue) {
    if (editor.value) {
      editor.value.setOptions({ autoCheck: value })
    } else {
      editorHostPort.value?.setOptions({ autoCheck: value })
    }
  }
})

watch(codeFontSize, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ codeFontSize: value })
    // Source-mode CodeMirror is a separate surface muya doesn't own.
    addCommonStyle({
      codeFontSize: value,
      codeFontFamily: codeFontFamily.value,
      hideScrollbar: hideScrollbar.value
    })
  }
})

watch(codeBlockLineNumbers, (value, oldValue) => {
  if (value !== oldValue) {
    if (editor.value) {
      applyRerenderingOptions({ codeBlockLineNumbers: value })
    } else {
      editorHostPort.value?.setOptions({ codeBlockLineNumbers: value })
    }
  }
})

watch(codeFontFamily, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ codeFontFamily: resolveCodeFont(value) })
    // Source-mode CodeMirror is a separate surface muya doesn't own.
    addCommonStyle({
      codeFontSize: codeFontSize.value,
      codeFontFamily: value,
      hideScrollbar: hideScrollbar.value
    })
  }
})

watch(hideScrollbar, (value, oldValue) => {
  if (value !== oldValue) {
    addCommonStyle({
      codeFontSize: codeFontSize.value,
      codeFontFamily: codeFontFamily.value,
      hideScrollbar: value
    })
  }
})

watch(spellcheckerEnabled, (value, oldValue) => {
  if (value !== oldValue) {
    // Set the active editor kernel's spellcheck container attribute.
    editor.value?.setOptions({ spellcheckEnabled: value })
    editorHostPort.value?.setOptions({ spellcheckEnabled: value })

    // Disable native spell checker
    if (spellchecker) {
      if (value) {
        spellchecker.activateSpellchecker(
          spellcheckerLanguages.value.length > 0
            ? spellcheckerLanguages.value
            : spellcheckerLanguage.value
        )
      } else {
        spellchecker.deactivateSpellchecker()
      }
    }
  }
})

watch(spellcheckerNoUnderline, (value, oldValue) => {
  if (value !== oldValue) {
    // Hide only the spelling squiggle; the native checker (and its right-click
    // suggestions) stays controlled by `spellcheckerEnabled`.
    editor.value?.setOptions({ spellcheckHideMarks: value })
  }
})

watch(spellcheckerLanguage, (value, oldValue) => {
  if (value !== oldValue) {
    if (!spellchecker) return
    spellchecker.lang = value
  }
})

watch(
  spellcheckerLanguages,
  (langs) => {
    if (!spellchecker || !Array.isArray(langs) || langs.length === 0) return
    const plainLangs = Array.from(langs, (item) => String(item))
    spellchecker.languages = plainLangs
    if (spellchecker.isEnabled) {
      spellchecker.setLanguages(plainLangs).catch(() => undefined)
    }
  },
  { deep: true }
)

watch(currentFile, (value, oldValue) => {
  if (value && value !== oldValue) {
    cancelLinkCompletion()
    tocRefreshScheduler.cancel()
    scrollToCursor(0)
    // Hide float tools if needed.
    if (editor.value) {
      editor.value.hideAllFloatTools()
    }
  }
})

let pendingClipboardPaste: {
  documentKey: string
  beforeMarkdown: string
  expiresAt: number
} | null = null

watch(
  () =>
    [
      currentFile.value?.id ?? null,
      currentFile.value?.pathname ?? null,
      currentFile.value?.markdown ?? '',
      Boolean(currentFile.value?.isEncrypted)
    ] as const,
  ([nextId, nextPath, nextMd, nextEncrypted], prev) => {
    const [prevId, prevPath, prevMd, prevEncrypted] = prev ?? [null, null, '', false]
    if (nextEncrypted || isEncryptedDocumentContent(nextMd)) {
      pendingClipboardPaste = null
      authorshipStore.hydrateDocument(nextId, null, '').catch(() => undefined)
      return
    }
    const key = (nextPath && nextPath.trim()) || nextId
    if (nextId !== prevId || nextPath !== prevPath || nextEncrypted !== prevEncrypted) {
      pendingClipboardPaste = null
      authorshipStore.hydrateDocument(nextId, nextPath, nextMd).catch(() => undefined)
      return
    }
    if (!key || nextMd === prevMd) return
    if (
      pendingClipboardPaste &&
      pendingClipboardPaste.documentKey === key &&
      Date.now() <= pendingClipboardPaste.expiresAt
    ) {
      const captured = pendingClipboardPaste
      pendingClipboardPaste = null
      authorshipStore.recordAttribution({
        documentKey: key,
        beforeMarkdown: captured.beforeMarkdown,
        afterMarkdown: nextMd,
        source: 'paste',
        note: 'clipboard-paste'
      })
      return
    }
    authorshipStore.scheduleHumanDiff(key, nextMd)
  },
  { immediate: true }
)

watch(
  listToc,
  () => {
    tocScrollSync?.update(visibleTocItems())
  },
  { flush: 'post' }
)

watch(
  sourceCode,
  (value, oldValue) => {
    if (value && value !== oldValue) {
      rejectPendingEditorCommandReadiness()
      editorCommandReadyDocumentId = null
      if (!editor.value && editorHostPort.value) {
        inkivayaHostSync?.flush()
        if (currentFile.value) {
          currentFile.value.muyaIndexCursor =
            (editorHostPort.value as { getCursorOffset?: () => { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null })
              .getCursorOffset?.() ?? null
        }
        preSourceModeHeadingCollapse =
          getInkivayaCollapseHost()?.getHeadingCollapseState?.() ?? null
      }
      if (editor.value) {
        // Flush the WYSIWYG operation batch and its deferred snapshot before
        // the source editor mounts. The source view reads currentFile.markdown
        // as its initial value, so entering it must not expose a stale frame.
        flushActiveEditor()
        editor.value.hideAllFloatTools()
        // Compute the WYSIWYG caret as a source-markdown `{ line, ch }` index
        // cursor JUST-IN-TIME, only when entering source mode (Phase G — G7),
        // and write it to the tab before sourceCode.vue mounts (`flush: 'sync'`
        // runs this before the `v-if`-gated child reads `props.muyaIndexCursor`
        // in its onMounted). This is the inverse of the `setCursorByOffset`
        // source -> WYSIWYG path. Computing it here rather than on every
        // json-change/selection-change avoids serializing the whole document on
        // each keystroke/caret move, and guarantees a fresh (never stale) value.
        if (currentFile.value) {
          currentFile.value.muyaIndexCursor = editor.value.getCursorOffset() ?? null
        }
        // Capture the block-key caret too (same fresh selection getCursorOffset
        // reads) so the post-handoff undo can restore it — see
        // `preSourceModeSelection`.
        preSourceModeSelection = editor.value.getSelection()
        // Source mode shows the complete Markdown. Remember the valid
        // WYSIWYG collapse state so returning can restore it if the headings
        // still match after a source edit.
        preSourceModeHeadingCollapse = editor.value.getHeadingCollapseState()
      }
    }
  },
  { flush: 'sync' }
)

// Methods
// muya types the callback as (linkInfo: ILinkInfo | null) and href itself can
// be null when the rendered link has no usable href (see issue #4356).
const jumpClick = (linkInfo: { href?: string | null } | null) => {
  if (!linkInfo) return
  const { href } = linkInfo
  editorStore.FORMAT_LINK_CLICK({ data: { href: href ?? null }, dirname: window.DIRNAME })
}

interface ImagePathSuggestion {
  type: 'directory' | 'file' | string
  file: string
  [key: string]: unknown
}

const imagePathAutoComplete = async (src: string) => {
  const files = (await editorStore.ASK_FOR_IMAGE_AUTO_PATH(src)) as unknown as ImagePathSuggestion[]
  return files.map((f) => {
    const iconClass = f.type === 'directory' ? 'icon-folder' : 'icon-image'
    return Object.assign(f, { iconClass, text: f.file + (f.type === 'directory' ? '/' : '') })
  })
}

const EXT_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif'
}

const maybeCompressPastedImageToWebp = async (
  rawInput: string | File,
  currentPathname: string | undefined,
  allowLocalPathCompression: boolean
): Promise<string | File> => {
  let target: string | File = rawInput
  if (typeof target === 'string' && /^data:image\//i.test(target)) {
    try {
      target = dataUrlToFile(target)
    } catch {
      return rawInput
    }
  }

  if (!imageWebpCompressionEnabled.value) {
    return target
  }

  const compressionOptions = {
    enabled: true,
    quality: imageWebpCompressionQuality.value,
    maxWidth: imageWebpCompressionMaxWidth.value
  }

  if (target instanceof File) {
    const res = await compressImageToWebp(target, compressionOptions)
    return res.file
  }

  if (
    allowLocalPathCompression &&
    typeof target === 'string' &&
    !/^https?:\/\//i.test(target)
  ) {
    try {
      let localPath = target.trim()
      if (/^file:\/\//i.test(localPath)) {
        localPath = decodeURIComponent(localPath.replace(/^file:\/\//i, ''))
      }
      if (!window.path.isAbsolute(localPath)) {
        if (!currentPathname) return target
        localPath = window.path.resolve(window.path.dirname(currentPathname), localPath)
      }
      const ext = window.path.extname(localPath).toLowerCase()
      if (ext === '.gif' || ext === '.svg') return target
      const mime = EXT_MIME_MAP[ext]
      if (!mime) return target
      const rawBytes = await window.fileUtils.readFile(localPath)
      if (!(rawBytes instanceof Uint8Array)) return target
      const buf = new ArrayBuffer(rawBytes.byteLength)
      new Uint8Array(buf).set(rawBytes)
      const file = new File([buf], window.path.basename(localPath), { type: mime })
      const res = await compressImageToWebp(file, compressionOptions)
      return res.compressed ? res.file : target
    } catch {
      return target
    }
  }

  return target
}

const imageAction = async (
  image: string | File,
  id: string | null,
  alt: string = ''
): Promise<string> => {
  // TODO(Refactor): Refactor this method.
  if (!currentFile.value) return ''
  const { filename, pathname: currentPathname } = currentFile.value

  const preparedImage = await maybeCompressPastedImageToWebp(
    image,
    currentPathname,
    imageInsertAction.value === 'folder' || imageInsertAction.value === 'upload'
  )

  // Figure out the current working directory.
  // Save an image relative to the file, otherwise use the project root when available.
  const isTabSavedOnDisk = !!currentPathname
  let relativeBasePath: string | null = isTabSavedOnDisk
    ? window.path.dirname(currentPathname)
    : null
  if (isTabSavedOnDisk && imageRelativeDirectoryBase.value !== 'file' && projectTree.value) {
    const { pathname: rootPath } = projectTree.value as { pathname?: string }
    if (rootPath && window.fileUtils.isChildOfDirectory(rootPath, currentPathname)) {
      // Save assets relative to root directory.
      relativeBasePath = rootPath
    }
  }

  const getResolvedImagePath = (imagePath: string) => {
    const replacement = isTabSavedOnDisk
      ? filename.replace(/\.[^/.]+$/, '') // Filename w/o extension
      : ''
    return imagePath.replace(/\${filename}/g, replacement)
  }

  const resolvedGlobalImageFolderPath = getResolvedImagePath(imageFolderPath.value)
  const resolvedImageRelativeDirectoryName = getResolvedImagePath(imageRelativeDirectoryName.value) // assets/
  const resolvedImageRelativeFullDirectoryPath = relativeBasePath
    ? window.path.join(relativeBasePath, resolvedImageRelativeDirectoryName)
    : null // /root/dir/assets

  const resolveNamingOptions = async (targetImage: string | File) => {
    const docName = filename || 'untitled'
    const ext =
      typeof targetImage === 'string'
        ? window.path.extname(targetImage) || '.png'
        : window.path.extname(targetImage.name) || '.png'
    let template = imageNamingTemplate.value
    let customName: string | undefined

    const shouldPrompt =
      imageNamingPreset.value === 'prompt' || imagePromptRenameOnPaste.value
    if (shouldPrompt) {
      let hash8 = '00000000'
      try {
        if (typeof targetImage !== 'string') {
          const buf = new Uint8Array(await targetImage.arrayBuffer())
          hash8 = (await getContentHash(buf)).slice(0, 8)
        } else {
          hash8 = (await getContentHash(targetImage)).slice(0, 8)
        }
      } catch {
        // Keep fallback hash8
      }
      const suggested = buildFormattedImageFilename({
        template: template || DEFAULT_IMAGE_NAMING_TEMPLATE,
        docFilename: docName,
        hash8,
        ext
      })
      const entered = await requestImageCustomName({
        defaultBaseName: suggested.sanitizedBase,
        ext: suggested.sanitizedExt,
        docFilename: docName,
        hash8
      })
      if (entered) {
        template = IMAGE_NAMING_TOKENS.filename
        customName = sanitizeImageBaseName(entered)
      }
    }

    return {
      useFormattedNaming: true,
      template,
      customName,
      docFilename: docName
    }
  }

  let destImagePath = ''
  switch (imageInsertAction.value) {
    case 'upload': {
      let uploadSource: string | File = preparedImage
      try {
        if (typeof uploadSource === 'string' && /^data:image\//i.test(uploadSource)) {
          uploadSource = await dataUrlToFile(uploadSource)
        }
        // Pass the full preferences state object to avoid dereferencing non-existent .value
        destImagePath = (await uploadImage(
          currentPathname,
          uploadSource,
          preferencesStore.$state as unknown as import('@/util/fileSystem').UploadImagePreferences
        )) as string
      } catch (err) {
        notice.notify({
          title: 'Upload Image',
          type: 'warning',
          message: err instanceof Error ? err.message : String(err)
        })
        const naming = await resolveNamingOptions(uploadSource)
        destImagePath = (await moveImageToFolder(
          currentPathname,
          uploadSource,
          resolvedGlobalImageFolderPath,
          false,
          null,
          naming
        )) as string
      }
      break
    }
    case 'folder': {
      const naming = await resolveNamingOptions(preparedImage)
      if (isTabSavedOnDisk && imagePreferRelativeDirectory.value) {
        // `image` may be a path string (paste/drag/image-selector) — pass
        // `currentPathname` so moveImageToFolder can resolve relative paths
        // via `path.dirname(pathname)` instead of crashing on `dirname(null)`.
        destImagePath = (await moveImageToFolder(
          currentPathname,
          preparedImage,
          resolvedImageRelativeFullDirectoryPath as string,
          true,
          currentPathname,
          naming
        )) as string
      } else {
        destImagePath = (await moveImageToFolder(
          currentPathname,
          preparedImage,
          resolvedGlobalImageFolderPath,
          false,
          null,
          naming
        )) as string
      }
      break
    }
    case 'path': {
      if (typeof preparedImage === 'string') {
        // Input is a local path.
        destImagePath = preparedImage
      } else {
        // Save and move image to image folder if input is binary.
        const naming = await resolveNamingOptions(preparedImage)

        // Respect user preferences if tab exists on disk.
        if (isTabSavedOnDisk && imagePreferRelativeDirectory.value) {
          destImagePath = (await moveImageToFolder(
            null as unknown as string,
            preparedImage,
            resolvedImageRelativeFullDirectoryPath as string,
            true,
            currentPathname,
            naming
          )) as string
        } else {
          destImagePath = (await moveImageToFolder(
            currentPathname,
            preparedImage,
            resolvedGlobalImageFolderPath,
            false,
            null,
            naming
          )) as string
        }
      }
      break
    }
  }

  if (id && sourceCode.value) {
    bus.emit('image-action', {
      id,
      result: destImagePath,
      alt
    })
  }
  if (destImagePath && !currentFile.value?.isEncrypted && !currentFile.value?.isReadOnly) {
    ocrCapsule.triggerForImage({
      imagePath: destImagePath,
      documentPath: currentPathname ?? null,
      isEncryptedDocument: Boolean(currentFile.value?.isEncrypted)
    }).catch(() => undefined)
  }
  return destImagePath
}

const formatByteSizeLabel = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

const offlineImageConfirm = reactive({
  visible: false,
  host: ''
})
let offlineImageConfirmResolver: ((confirmed: boolean) => void) | null = null

const requestOfflineImageConfirm = (host: string): Promise<boolean> => {
  if (offlineImageConfirmResolver) {
    offlineImageConfirmResolver(false)
    offlineImageConfirmResolver = null
  }
  offlineImageConfirm.host = host
  offlineImageConfirm.visible = true
  return new Promise((resolve) => {
    offlineImageConfirmResolver = resolve
  })
}

const finishOfflineImageConfirm = (confirmed: boolean) => {
  const resolve = offlineImageConfirmResolver
  offlineImageConfirmResolver = null
  offlineImageConfirm.visible = false
  resolve?.(confirmed)
}

const handleOfflineImageConfirmClosed = () => {
  if (offlineImageConfirmResolver) {
    const resolve = offlineImageConfirmResolver
    offlineImageConfirmResolver = null
    resolve(false)
  }
}

const base64BloatConfirm = reactive({
  visible: false,
  sizeLabel: '',
  estimatedLabel: ''
})
let base64BloatConfirmResolver: ((confirmed: boolean) => void) | null = null

const requestBase64BloatConfirm = (bytes: number, estimatedBytes: number): Promise<boolean> => {
  if (base64BloatConfirmResolver) {
    base64BloatConfirmResolver(false)
    base64BloatConfirmResolver = null
  }
  base64BloatConfirm.sizeLabel = formatByteSizeLabel(bytes)
  base64BloatConfirm.estimatedLabel = formatByteSizeLabel(estimatedBytes)
  base64BloatConfirm.visible = true
  return new Promise((resolve) => {
    base64BloatConfirmResolver = resolve
  })
}

const finishBase64BloatConfirm = (confirmed: boolean) => {
  const resolve = base64BloatConfirmResolver
  base64BloatConfirmResolver = null
  base64BloatConfirm.visible = false
  resolve?.(confirmed)
}

const handleBase64BloatConfirmClosed = () => {
  if (base64BloatConfirmResolver) {
    const resolve = base64BloatConfirmResolver
    base64BloatConfirmResolver = null
    resolve(false)
  }
}

interface ImageAssetPayload {
  action: 'localize' | 'to-base64' | 'extract-local' | 'reset-width'
  block: {
    text: string
    replaceImage: (info: unknown, next: { alt: string; src: string; title: string }) => void
    resetImageWidth?: (info: unknown) => void
    deleteImage?: (info: unknown) => void
  }
  imageInfo: {
    token: {
      type: string
      raw: string
      range: { start: number; end: number }
      attrs: Record<string, string>
    }
    imageId: string
  }
  reference?: unknown
}

const resolveImageAssetTargetConfig = () => {
  const file = currentFile.value
  const currentPathname = file?.pathname || null
  const docFilename = file?.filename || ''
  const isTabSavedOnDisk = Boolean(currentPathname)
  const replaceDocToken = (pattern: string) => {
    const replacement = isTabSavedOnDisk ? docFilename.replace(/\.[^/.]+$/, '') : ''
    return pattern.replace(/\${filename}/g, replacement)
  }

  let relativeBasePath: string | null = currentPathname ? window.path.dirname(currentPathname) : null
  if (isTabSavedOnDisk && imageRelativeDirectoryBase.value !== 'file' && projectTree.value) {
    const { pathname: rootPath } = projectTree.value as { pathname?: string }
    if (rootPath && window.fileUtils.isChildOfDirectory(rootPath, currentPathname!)) {
      relativeBasePath = rootPath
    }
  }

  const preferRelative = Boolean(isTabSavedOnDisk && imagePreferRelativeDirectory.value)
  const relDirName = replaceDocToken(imageRelativeDirectoryName.value || 'assets')
  const globalDir = replaceDocToken(imageFolderPath.value || '')
  const outputDir =
    preferRelative && relativeBasePath
      ? window.path.join(relativeBasePath, relDirName)
      : globalDir || (relativeBasePath ? window.path.join(relativeBasePath, relDirName) : null)

  return {
    documentPath: currentPathname,
    outputDir,
    preferRelative: isTabSavedOnDisk
  }
}

const applyImageAssetReplacement = (
  targetTabId: string | undefined,
  payload: ImageAssetPayload,
  newSrc: string
): boolean => {
  if (!targetTabId || currentFile.value?.id !== targetTabId) return false
  const { block, imageInfo } = payload
  const { start, end } = imageInfo.token.range
  if (block.text.slice(start, end) !== imageInfo.token.raw) return false
  const attrs = imageInfo.token.attrs ?? {}
  block.replaceImage(imageInfo, {
    alt: attrs.alt ?? '',
    src: newSrc,
    title: attrs.title ?? ''
  })
  return true
}

const handleImageAssetAction = async (rawPayload: unknown) => {
  const payload = rawPayload as ImageAssetPayload | null
  if (!payload || !payload.block || !payload.imageInfo || !currentFile.value) return
  if (currentFile.value.isReadOnly) {
    editorStore.NOTIFY_READ_ONLY_BLOCKED()
    return
  }

  const targetTabId = currentFile.value.id
  const attrs = payload.imageInfo.token?.attrs ?? {}
  const src = (attrs.src ?? '').trim()
  const alt = (attrs.alt ?? '').trim()
  if (!src) return

  const targetConfig = resolveImageAssetTargetConfig()

  if (payload.action === 'localize') {
    let res = await window.imageLocalize.localizeRemote({
      url: src,
      documentPath: targetConfig.documentPath,
      outputDir: targetConfig.outputDir,
      preferRelative: targetConfig.preferRelative,
      baseNameHint: alt || undefined,
      userConfirmedOfflineBypass: false
    })

    if (!res.ok && res.code === 'OFFLINE_GUARD_REQUIRED') {
      const allowed = await requestOfflineImageConfirm(res.host || src)
      if (!allowed) return
      res = await window.imageLocalize.localizeRemote({
        url: src,
        documentPath: targetConfig.documentPath,
        outputDir: targetConfig.outputDir,
        preferRelative: targetConfig.preferRelative,
        baseNameHint: alt || undefined,
        userConfirmedOfflineBypass: true
      })
    }

    if (!res.ok) {
      notice.notify({
        title: t('image.action.localize'),
        type: 'warning',
        message: res.message
      })
      return
    }

    if (applyImageAssetReplacement(targetTabId, payload, res.markdownSrc)) {
      notice.notify({
        title: t('image.action.localize'),
        type: 'info',
        message: t('image.feedback.localized', { path: res.markdownSrc })
      })
    }
    return
  }

  if (payload.action === 'to-base64') {
    let res = await window.imageLocalize.readLocalForBase64({
      src,
      documentPath: targetConfig.documentPath,
      allowLarge: false
    })

    if (!res.ok && res.code === 'NEEDS_CONFIRMATION') {
      const confirmed = await requestBase64BloatConfirm(
        res.byteLength ?? 0,
        res.estimatedBase64Bytes ?? 0
      )
      if (!confirmed) return
      res = await window.imageLocalize.readLocalForBase64({
        src,
        documentPath: targetConfig.documentPath,
        allowLarge: true
      })
    }

    if (!res.ok) {
      notice.notify({
        title: t('image.action.toBase64'),
        type: 'warning',
        message: res.message
      })
      return
    }

    if (applyImageAssetReplacement(targetTabId, payload, res.dataUrl)) {
      notice.notify({
        title: t('image.action.toBase64'),
        type: 'info',
        message: t('image.feedback.convertedBase64')
      })
    }
    return
  }

  if (payload.action === 'extract-local') {
    const res = await window.imageLocalize.extractBase64({
      dataUrl: src,
      documentPath: targetConfig.documentPath,
      outputDir: targetConfig.outputDir,
      preferRelative: targetConfig.preferRelative,
      baseNameHint: alt || undefined
    })

    if (!res.ok) {
      notice.notify({
        title: t('image.action.extractLocal'),
        type: 'warning',
        message: res.message
      })
      return
    }

    if (applyImageAssetReplacement(targetTabId, payload, res.markdownSrc)) {
      notice.notify({
        title: t('image.action.extractLocal'),
        type: 'info',
        message: t('image.feedback.extractedLocal', { path: res.markdownSrc })
      })
    }
  }
}

const handleImageContextMenu = (rawPayload: unknown) => {
  const payload = rawPayload as {
    event: MouseEvent
    block: ImageAssetPayload['block']
    imageInfo: ImageAssetPayload['imageInfo']
    reference: unknown
  } | null
  if (!payload || !payload.event || !payload.block || !payload.imageInfo) return
  if (currentFile.value?.isReadOnly) return

  const attrs = payload.imageInfo.token?.attrs ?? {}
  const src = (attrs.src ?? '').trim()
  const items: ContextMenuItem[] = [
    {
      id: 'image-edit',
      label: t('image.action.edit'),
      click: () => {
        editor.value?.eventCenter.emit('muya-transformer', { reference: null })
        editor.value?.eventCenter.emit('muya-image-selector', {
          block: payload.block,
          reference: payload.reference,
          imageInfo: payload.imageInfo
        })
      }
    }
  ]

  if (/^https?:\/\//i.test(src)) {
    items.push({
      id: 'image-localize',
      label: t('image.action.localize'),
      click: () => {
        handleImageAssetAction({
          action: 'localize',
          block: payload.block,
          imageInfo: payload.imageInfo,
          reference: payload.reference
        }).catch(() => undefined)
      }
    })
  } else if (/^data:image\//i.test(src)) {
    items.push({
      id: 'image-extract-local',
      label: t('image.action.extractLocal'),
      click: () => {
        handleImageAssetAction({
          action: 'extract-local',
          block: payload.block,
          imageInfo: payload.imageInfo,
          reference: payload.reference
        }).catch(() => undefined)
      }
    })
  } else if (src) {
    items.push({
      id: 'image-to-base64',
      label: t('image.action.toBase64'),
      click: () => {
        handleImageAssetAction({
          action: 'to-base64',
          block: payload.block,
          imageInfo: payload.imageInfo,
          reference: payload.reference
        }).catch(() => undefined)
      }
    })
  }

  if (typeof attrs.width === 'string' && attrs.width.trim().length > 0) {
    items.push({
      id: 'image-reset-width',
      label: t('image.action.resetWidth'),
      click: () => {
        payload.block.resetImageWidth?.(payload.imageInfo)
        editor.value?.eventCenter.emit('muya-transformer', { reference: null })
      }
    })
  }

  items.push({ type: 'separator' })
  items.push({
    id: 'image-delete',
    label: t('image.action.delete'),
    click: () => {
      payload.block.deleteImage?.(payload.imageInfo)
      editor.value?.eventCenter.emit('muya-transformer', { reference: null })
      editor.value?.eventCenter.emit('muya-image-toolbar', { reference: null })
    }
  })

  popupContextMenu(items, {
    x: Math.round(payload.event.clientX),
    y: Math.round(payload.event.clientY)
  })
}

// Adapt the engine's `imageAction` contract (`{ src, alt, title }`) to the
// desktop's `imageAction(image, id, alt)`. The engine handles a single inline
// image edit (no `id` round-trip / source-mode bus event), so we pass `null`
// for `id`.
const muyaImageAction = (state: { src: string; alt?: string; title?: string }): Promise<string> =>
  imageAction(state.src, null, state.alt ?? '')

const imagePathPicker = () => {
  return editorStore.ASK_FOR_IMAGE_PATH()
}

const keyup = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    setImageViewerVisible(false)
  }
}

const setImageViewerVisible = (status: boolean) => {
  imageViewerVisible.value = status
  if (!status && imageViewer) {
    imageViewer.destroy()
    imageViewer = null
  }
}

const switchSpellcheckLanguage = (languageCode: unknown) => {
  const { isEnabled } = spellchecker

  // This method is also called from bus, so validate state before continuing.
  if (!isEnabled) {
    throw new Error(t('editor.spellcheck.disabledError'))
  }

  spellchecker
    .switchLanguage(languageCode)
    .then((langCode: string | null | undefined) => {
      if (!langCode) {
        // Unable to switch language due to missing dictionary. The spell checker is now in an invalid state.
        notice.notify({
          title: t('editor.spellcheck.title'),
          type: 'warning',
          message: t('editor.spellcheck.languageMissing', { languageCode: languageCode as string })
        })
      }
    })
    .catch((error: unknown) => {
      log.error(
        t('editor.spellcheck.errorSwitchingLanguage', { languageCode: languageCode as string })
      )
      log.error(error)

      const errMsg = (error as { message?: string } | null | undefined)?.message ?? String(error)
      notice.notify({
        title: t('editor.spellcheck.title'),
        type: 'error',
        message: t('editor.spellcheck.switchError', {
          languageCode: languageCode as string,
          error: errMsg
        })
      })
    })
}

const handleInvalidateImageCache = () => {
  if (editor.value) {
    editor.value.invalidateImageCache()
  }
}

const openSpellcheckerLanguageCommand = () => {
  if (!isOsx && switchLanguageCommand) {
    bus.emit('show-command-palette', switchLanguageCommand)
  }
}

const replaceMisspelling = (payload: unknown) => {
  const { word, replacement } = payload as { word: string; replacement: string }
  if (editor.value) {
    editor.value.replaceCurrentWordInlineUnsafe(word, replacement)
  }
}

const handleUndo = () => {
  if (sourceCode.value) {
    return
  }

  runHostUndo(editorHostPort.value, editor.value)
}

const handleRedo = () => {
  if (sourceCode.value) {
    return
  }

  runHostRedo(editorHostPort.value, editor.value)
}

const handleRenumberFootnotes = () => {
  if (sourceCode.value) {
    return
  }

  runHostRenumberFootnotes(editorHostPort.value, editor.value)
}

const TRANSFORM_LABEL_KEYS: Record<TextTransformKind, string> = {
  uppercase: 'editor.textTransform.uppercase',
  lowercase: 'editor.textTransform.lowercase',
  'title-case': 'editor.textTransform.titleCase',
  'sentence-case': 'editor.textTransform.sentenceCase',
  'merge-lines': 'editor.textTransform.mergeLines',
  'smart-quotes': 'editor.textTransform.smartQuotes',
  'cjk-fullwidth': 'editor.textTransform.cjkFullwidth',
  'cjk-halfwidth': 'editor.textTransform.cjkHalfwidth'
}

const handleTransformText = (kind: unknown) => {
  if (sourceCode.value || !editor.value || currentFile.value?.isReadOnly) {
    return
  }
  const transformKind = kind as TextTransformKind
  if (!TRANSFORM_LABEL_KEYS[transformKind]) {
    return
  }
  const applied = editor.value.transformSelectedText((text: string) =>
    transformSelectedText(text, transformKind)
  )
  if (applied) {
    bus.emit('editor:transform-text-feedback', {
      label: t('editor.textTransform.feedback', {
        action: t(TRANSFORM_LABEL_KEYS[transformKind])
      })
    })
  }
}

const handleFormatCjkMarkdown = () => {
  if (sourceCode.value || !editor.value) {
    return
  }
  if (editor.value.options?.readOnly) {
    return
  }
  const current = getCurrentRevisionMarkdownSnapshot()
  const res = formatCjkMarkdown(current)
  if (res.changed) {
    editor.value.replaceContent(res.markdown)
  }
}

const handleSelectAll = () => {
  if (sourceCode.value) {
    return
  }

  if (!runHostSelectAll(editorHostPort.value, editor.value)) {
    const activeElement = document.activeElement as HTMLElement | null
    const nodeName = activeElement?.nodeName
    if (nodeName === 'INPUT' || nodeName === 'TEXTAREA') {
      const selectable = activeElement as HTMLInputElement | HTMLTextAreaElement | null
      if (selectable && typeof selectable.select === 'function') {
        selectable.select()
      }
    }
  }
}

// Custom copyAsRich copyAsMarkdown copyAsHtml pasteAsPlainText.
// `copyAsRich` writes the rendered HTML to `text/html` AND the plain text to
// `text/plain`, so pasting into Word/email yields formatted rich text (whereas
// `copyAsHtml` blanks `text/html` and puts the HTML source into `text/plain`).
const COPY_PASTE_METHOD_MAP: Record<
  string,
  'copyAsPlainText' | 'copyAsRich' | 'copyAsMarkdown' | 'copyAsHtml' | 'pasteAsPlainText'
> = {
  copyAsPlainText: 'copyAsPlainText',
  copyAsRich: 'copyAsRich',
  copyAsMarkdown: 'copyAsMarkdown',
  copyAsHtml: 'copyAsHtml',
  pasteAsPlainText: 'pasteAsPlainText'
}
const handleCopyPaste = (type: unknown) => {
  const method = COPY_PASTE_METHOD_MAP[type as string]
  if (method) {
    runHostCopyPaste(editorHostPort.value, editor.value, method)
  }
}

const insertImage = (src: unknown) => {
  if (!sourceCode.value) {
    editor.value && editor.value.insertImage({ src })
  }
}

// muya's search/replace/find return the live Search instance (circular:
// Search -> muya -> ... -> ScrollPage) and each match carries a live `block`
// reference. The store deep-clones (JSON.stringify) its payload, so extract
// only the plain { index, matches, value } the search UI needs.
const toSearchMatches = (result: unknown) => {
  const r = (result ?? {}) as {
    index?: number
    value?: string
    matches?: Array<{ start: number; end: number; match: string }>
  }
  return {
    index: r.index ?? -1,
    matches: (r.matches ?? []).map((m) => ({ start: m.start, end: m.end, match: m.match })),
    value: r.value ?? ''
  }
}

let searchRequestGeneration = 0

const handleSearch = (payload: unknown) => {
  if (sourceCode.value) return
  const { value, opt } = payload as { value: string; opt: unknown }
  const requestGeneration = ++searchRequestGeneration
  if (!editor.value && editorHostPort.value) {
    const searchOpt = opt as HostSearchOpt | undefined
    const result = runHostSearch(editorHostPort.value, value, searchOpt, inkivayaSearchState)
    editorHostPort.value.syncSearchMatchBlocks?.(result.matches)
    editorStore.SEARCH(result)
    if (!value && searchOpt?.selectHighlight) {
      editorHostPort.value.focus()
    }
    return
  }
  if (!editor.value) return
  let revealedFirstMatch = false

  editor.value
    .searchAsync(value, opt, (result: ReturnType<typeof toSearchMatches>) => {
      if (requestGeneration !== searchRequestGeneration) return
      editorStore.SEARCH(toSearchMatches(result))
      if (!revealedFirstMatch && result.matches.length > 0) {
        revealedFirstMatch = true
        scrollToHighlight()
      }
    })
    .catch(() => {
      if (requestGeneration !== searchRequestGeneration) return
      editorStore.SEARCH({ index: -1, matches: [], value })
    })
}

const handReplace = (payload: unknown) => {
  if (sourceCode.value) return
  searchRequestGeneration += 1
  const { value, opt } = payload as { value: string; opt: unknown }
  if (!editor.value && editorHostPort.value) {
    const result = runHostReplace(editorHostPort.value, value, opt as HostSearchOpt | undefined, inkivayaSearchState)
    editorHostPort.value.syncSearchMatchBlocks?.(result.matches)
    editorStore.SEARCH(result)
    return
  }
  if (!editor.value) return
  editorStore.SEARCH(toSearchMatches(editor.value.replace(value, opt)))
}

const handleUploadedImage = (url: unknown, deletionUrl?: unknown) => {
  insertImage(url)
  editorStore.SHOW_IMAGE_DELETION_URL(deletionUrl as string)
}

// `muya.domNode` is the contenteditable + scroll container (it inherits the
// `.editor-component` class from the original mount point and `overflow:auto`).
// The legacy engine exposed the same element as `muya.container`.
const getScrollContainer = (): HTMLElement | null =>
  (editor.value?.domNode as HTMLElement | undefined) ??
  (editorHostPort.value ? editorRef.value : null)

type PendingScrollRestore = {
  container: HTMLElement
  target: number
  frame: number | null
  removeInteractionListeners: () => void
}

// The editor rebuilds its block tree synchronously, but diagrams and other
// media can change the document height after their asynchronous render. Do not
// add synthetic bottom padding to make a saved position writable: that padding
// becomes part of the scrollbar range when a later layout change is not
// observable by ResizeObserver. Instead, clamp to the real range now and retry
// the saved position briefly while the layout settles.
let pendingScrollRestore: PendingScrollRestore | null = null
const documentGeometry = createDocumentGeometryProjection({
  getSurface: () => editorHostPort.value?.surface ?? editor.value?.editor?.scrollPage,
  hasPendingScrollRestore: () => pendingScrollRestore !== null
})

const clearPendingScrollRestore = (): void => {
  const pending = pendingScrollRestore
  if (!pending) return

  if (pending.frame !== null) cancelAnimationFrame(pending.frame)
  pending.removeInteractionListeners()
  pendingScrollRestore = null
}

const getMaxScrollTop = (container: HTMLElement): number =>
  Math.max(0, container.scrollHeight - container.clientHeight)

const checkPendingScrollRestore = (): void => {
  const pending = pendingScrollRestore
  const container = getScrollContainer()
  if (!pending || !container || pending.container !== container) {
    clearPendingScrollRestore()
    return
  }

  const maxScrollTop = getMaxScrollTop(container)
  const restoredScrollTop = Math.min(pending.target, maxScrollTop)
  if (container.scrollTop !== restoredScrollTop) {
    container.scrollTop = restoredScrollTop
  }

  // A restore remains pending only while the requested offset is outside the
  // current real scroll range. Async diagram/image/table geometry is already
  // reported by editorLayoutReconciler, which schedules the next check. Keeping
  // this dormant state costs no polling and avoids guessing a settle timeout.
  if (maxScrollTop >= pending.target) {
    clearPendingScrollRestore()
    editorLayoutReconciler?.reset()
  }
}

const schedulePendingScrollRestoreCheck = (): void => {
  const pending = pendingScrollRestore
  if (!pending || pending.frame !== null) return

  pending.frame = requestAnimationFrame(() => {
    pending.frame = null
    checkPendingScrollRestore()
  })
}

// Viewport-relative caret rect (mirrors the engine's `Selection.getCursorCoords`
// / legacy `cursorCoords`). Used for typewriter + keep-cursor-visible scrolling
// when we are not inside a `selection-change` event (which already supplies it).
const getCursorY = (): number | null => {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return null
  const range = sel.getRangeAt(0).cloneRange()
  let rects = range.getClientRects()
  if (rects.length === 0 && range.startContainer) {
    const parent =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    rects = parent ? parent.getClientRects() : rects
  }
  return rects.length ? rects[0].y : null
}

const scrollCaretToTypewriterReference = (caretViewportY: number, duration: number): void => {
  const container = getScrollContainer()
  if (!container) return
  stopTypewriterScrollAnimation()

  const target = getTypewriterTargetScrollTop({
    scrollTop: container.scrollTop,
    caretViewportY,
    viewportTop: container.getBoundingClientRect().top,
    viewportHeight: container.clientHeight
  })
  if (Math.abs(container.scrollTop - target) <= 2) return

  editor.value?.editor?.scrollPage?.prepareForNavigation?.()
  cancelActiveTypewriterScroll = animatedScrollTo(container, target, duration, () => {
    cancelActiveTypewriterScroll = null
  })
}

const scrollTypewriterToCursor = (duration = 300): void => {
  nextTick(() => {
    const y = getCursorY()
    if (y == null) return
    scrollCaretToTypewriterReference(y, duration)
  })
}

const scrollToCursor = (duration = 300) => {
  // Caret reveal is deliberately deferred to Vue's next paintable DOM state,
  // but that also makes it a stale navigation candidate. A newer scroll owns
  // the viewport and must invalidate this delayed reveal before it can recenter
  // an old caret over the user's current reading position.
  const scrollRevision = getEditorScrollInteractionRevision()
  nextTick(() => {
    if (getEditorScrollInteractionRevision() !== scrollRevision) return
    const container = getScrollContainer()
    if (!container) return
    const y = getCursorY()
    if (y == null) return
    editor.value?.editor?.scrollPage?.prepareForNavigation?.()
    animatedScrollTo(container, container.scrollTop + y - STANDAR_Y, duration)
  })
}

const scrollToCords = (y: number) => {
  const container = getScrollContainer()
  if (!container) return
  suspendTypewriterFollow()

  // Cancel any restore state from the previous document before reusing the
  // editor root for this document.
  clearPendingScrollRestore()
  editor.value?.editor?.scrollPage?.prepareForNavigation?.()

  const target = Math.max(0, y)
  if (target === 0) {
    // Most tab activations restore the default top position. Avoid creating a
    // pending restore and forcing a post-mount scrollHeight read for this
    // common case; zero is valid regardless of the replacement document's
    // eventual height.
    container.scrollTop = 0
    container.style.visibility = 'visible'
    container.style.pointerEvents = 'auto'
    return
  }
  const pending: PendingScrollRestore = {
    container,
    target,
    // The old document may still occupy a large DOM tree here. Defer the
    // first scrollHeight read until the rAF after the new surface is mounted,
    // when the container is hidden and the browser can calculate one final
    // layout for the replacement document.
    frame: null,
    removeInteractionListeners: () => {}
  }
  pendingScrollRestore = pending
  const cancelOnInteraction = () => {
    if (pendingScrollRestore === pending) clearPendingScrollRestore()
  }
  const interactionEvents = ['wheel', 'touchstart', 'mousedown', 'pointerdown', 'keydown'] as const
  for (const eventName of interactionEvents) {
    container.addEventListener(eventName, cancelOnInteraction)
  }
  pending.removeInteractionListeners = () => {
    for (const eventName of interactionEvents) {
      container.removeEventListener(eventName, cancelOnInteraction)
    }
  }
  pending.frame = requestAnimationFrame(() => {
    if (pendingScrollRestore !== pending) return
    pending.frame = null
    // Reveal after the first real layout. If an async block later increases
    // scrollHeight, the local layout reconciler schedules another check without
    // making the user wait for the renderer.
    container.style.visibility = 'visible'
    container.style.pointerEvents = 'auto'
    checkPendingScrollRestore()
    markEditorCommandContextReady(currentFile.value?.id)
  })
}

// Smoothly scroll the editor so `anchor` sits at the standard top offset.
// A container-relative `viewportOffset` is available for navigation contracts
// that must align with the visible editor viewport (the TOC uses 8px).
// Keep the standard offset as the default for search highlights and anchors.
const scrollElementIntoView = (
  anchor: Element | null | undefined,
  duration = 300,
  viewportOffset?: number
) => {
  const container = getScrollContainer()
  if (!container || !anchor) return
  const { y } = anchor.getBoundingClientRect()
  let targetY = STANDAR_Y
  if (viewportOffset !== undefined) {
    targetY = container.getBoundingClientRect().top + viewportOffset
  }
  animatedScrollTo(container, container.scrollTop + y - targetY, duration)
}

const scrollToHighlight = () => {
  suspendTypewriterFollow()
  return scrollToElement('.mu-highlight')
}

/**
 * Scrolls the editor to the heading for a TOC entry. See
 * `resolveTocHeadingElement` for why the slug is resolved by document order
 * against the top-level headings only.
 * @param slug The TOC entry's slug from the `scroll-to-header` bus event.
 */
let scrollToHeaderSerial = 0
const scrollToHeader = (slug: unknown) => {
  const myScrollSerial = ++scrollToHeaderSerial
  suspendTypewriterFollow()
  const container = getScrollContainer()
  if (!container) return
  if (currentFile.value) {
    const pos = extractLineColumnFromTab(currentFile.value)
    pushNavigationLocation({
      pathname: currentFile.value.pathname ?? null,
      tabId: currentFile.value.id,
      line: pos.line,
      column: pos.column,
      scrollTop: container.scrollTop
    })
  }
  // A TOC jump is an explicit activation: expand only the collapsed ancestors
  // hiding the target heading. The target's own collapsed state stays intact.
  if (typeof slug === 'string') {
    editor.value?.revealHeadingTarget(slug)
    if (!editor.value) {
      getInkivayaCollapseHost()?.revealHeadingTarget?.(slug)
    }
  }
  const tocItem = editorStore.listToc.find((item) => item.slug === slug || item.githubSlug === slug)
  const targetSlug = tocItem?.slug ?? slug
  if (!editor.value && editorHostPort.value) {
    const applyExactSnap = (): boolean => {
      const target = resolveTocHeadingElement(container, editorStore.listToc, targetSlug)
      if (!target) return false
      const cRect = container.getBoundingClientRect()
      const tRect = target.getBoundingClientRect()
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
      const desired = container.scrollTop + (tRect.top - cRect.top) - 8
      const clamped = Math.min(maxScroll, Math.max(0, desired))
      if (Math.abs(container.scrollTop - clamped) > 2) {
        container.scrollTop = clamped
      }
      return true
    }
    let seekStep = Math.max(240, Math.round(container.clientHeight * 0.7))
    let lastSeekDir: -1 | 0 | 1 = 0
    const seekUnmountedHeading = (): boolean => {
      if (typeof tocItem?.blockIndex !== 'number') return false
      const mountedBlocks = Array.from(container.querySelectorAll('[data-block-index]'))
      let minIdx = Number.POSITIVE_INFINITY
      let maxIdx = Number.NEGATIVE_INFINITY
      for (const el of mountedBlocks) {
        const parsed = Number(el.getAttribute('data-block-index'))
        if (Number.isInteger(parsed)) {
          if (parsed < minIdx) minIdx = parsed
          if (parsed > maxIdx) maxIdx = parsed
        }
      }
      if (!Number.isFinite(minIdx) || !Number.isFinite(maxIdx)) {
        return false
      }
      let dir: -1 | 1
      if (tocItem.blockIndex < minIdx) dir = -1
      else if (tocItem.blockIndex > maxIdx) dir = 1
      else return false
      if (lastSeekDir !== 0 && dir !== lastSeekDir) {
        seekStep = Math.max(48, Math.round(seekStep / 2))
      }
      lastSeekDir = dir
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
      const nextTop =
        dir < 0
          ? Math.max(0, container.scrollTop - seekStep)
          : Math.min(maxScroll, container.scrollTop + seekStep)
      if (nextTop === container.scrollTop) return false
      container.scrollTop = nextTop
      return true
    }
    const snapScrollToHeading = (target: Element | null): boolean => {
      if (target) {
        applyExactSnap()
      }
      if (typeof targetSlug === 'string') {
        editorStore.UPDATE_ACTIVE_TOC(targetSlug)
      }
      let retries = 0
      const settle = () => {
        if (myScrollSerial !== scrollToHeaderSerial) return
        const snapped = applyExactSnap()
        if (snapped) {
          if (typeof targetSlug === 'string') {
            editorStore.UPDATE_ACTIVE_TOC(targetSlug)
          }
        } else {
          seekUnmountedHeading()
          if (applyExactSnap() && typeof targetSlug === 'string') {
            editorStore.UPDATE_ACTIVE_TOC(targetSlug)
          }
        }
        retries += 1
        if (retries < (snapped ? 6 : 36)) {
          requestAnimationFrame(settle)
        }
      }
      requestAnimationFrame(settle)
      return Boolean(target)
    }
    const mounted = resolveTocHeadingElement(container, editorStore.listToc, targetSlug)
    if (mounted) {
      snapScrollToHeading(mounted)
      return
    }
    if (
      typeof tocItem?.blockIndex === 'number' &&
      editorHostPort.value.surface.revealBlock(tocItem.blockIndex, { viewportOffset: 8 })
    ) {
      nextTick(() => {
        snapScrollToHeading(resolveTocHeadingElement(container, editorStore.listToc, targetSlug))
      })
      return
    }
  }
  if (
    typeof tocItem?.blockIndex === 'number' &&
    documentGeometry.revealBlock(tocItem.blockIndex, { viewportOffset: 8 })
  ) {
    return
  }
  scrollElementIntoView(
    resolveTocHeadingElement(container, editorStore.listToc, slug),
    300,
    8
  )
}

// Scrolls to a non-heading in-document anchor target (e.g. a custom
// `<a id="...">`) resolved by `FORMAT_LINK_CLICK` via `getElementById`.
const scrollToAnchorElement = (element: unknown) => {
  suspendTypewriterFollow()
  if (element instanceof Element) {
    const targetId = element.id
    editor.value?.revealElementTarget(element)
    scrollElementIntoView(
      targetId ? document.getElementById(targetId) : element
    )
  }
}

const scrollToElement = (selector: string) => {
  // Scroll to search highlight word. A find result is an explicit activation,
  // so reveal every collapsed section hiding it before the scroll.
  let element = document.querySelector(selector)
  if (element) {
    editor.value?.revealElementTarget(element)
    // Expanding a collapsed virtual section can remount the highlight.
    element = document.querySelector(selector)
  }
  scrollElementIntoView(element)
}

const handleFindAction = (action: unknown) => {
  if (sourceCode.value) return
  if (!editor.value && editorHostPort.value) {
    editorStore.SEARCH(runHostFind(inkivayaSearchState, action))
    return
  }
  if (!editor.value) return
  editorStore.SEARCH(toSearchMatches(editor.value.find(action)))
  scrollToHighlight()
}

interface ExportOptions {
  type: string
  header?: unknown
  footer?: unknown
  headerFooterStyled?: unknown
  htmlTitle?: string
  selfContained?: boolean
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
  /** P5: draw the page number line in the PDF footer (PDF flow only). */
  pageNumbers?: boolean
  /** Localized `%page%`/`%total%` label for that line. */
  pageNumberPattern?: string
  reuseLastPath?: boolean
  [key: string]: unknown
}

interface LastExportRequest {
  fileId: string
  options: ExportOptions
}

let lastExportRequest: LastExportRequest | null = null

const rememberLastExport = (options: ExportOptions, fileIdOverride?: string) => {
  const targetFileId = fileIdOverride ?? currentFile.value?.id
  if (
    !options.reuseLastPath &&
    (options.type === 'pdf' || options.type === 'styledHtml') &&
    targetFileId
  ) {
    getDocumentExportController()?.clearLastExport(targetFileId)
    lastExportRequest = {
      fileId: targetFileId,
      options: { ...options }
    }
  }
}

const handlePdfExportSaved = ({
  fileId,
  options
}: {
  fileId?: string
  options: Record<string, unknown>
}) => {
  if (fileId && fileId !== currentFile.value?.id) return
  rememberLastExport({ ...(options as ExportOptions), reuseLastPath: false }, fileId)
}

const getCurrentRevisionMarkdownSnapshot = (): string => {
  return getHostMarkdownSnapshot(
    editorHostPort.value,
    editor.value,
    () => {
      const id = currentFile.value?.id
      editor.value.flush()
      if (id) editorRuntime.flushSnapshot(id, 'persistence')
      const revision = id ? editorRuntime.currentRevision(id) : 0
      return id
        ? (editorRuntime.readMarkdown(id, revision) ??
            serializeEditorMarkdownForRevision(id, revision, editor.value))
        : serializeEditorMarkdown(editor.value)
    },
    () => {
      inkivayaHostSync?.flush()
    }
  )
}

if (window.electron?.process?.env?.PERF_TESTING === 'true') {
  ;(
    globalThis as typeof globalThis & {
      __inkiva_get_export_markdown_snapshot__?: () => string
    }
  ).__inkiva_get_export_markdown_snapshot__ = getCurrentRevisionMarkdownSnapshot
}

const handleExport = async (options: unknown) => {
  const opts = options as ExportOptions
  const { type, headerFooterStyled, htmlTitle } = opts

  if (!/^pdf|print|styledHtml|longPng$/.test(type)) {
    throw new Error(`Invalid type to export: "${type}".`)
  }

  const markdown = getCurrentRevisionMarkdownSnapshot()
  const pathname = (currentFile.value as unknown as { pathname?: string } | null)?.pathname ?? null
  const headerFooterContext = resolvePdfHeaderFooterContext({
    markdown,
    pathname,
    filename: currentFile.value?.filename,
    untitledLabel: t('exportSettings.headerFooter.untitled')
  })
  const extraCss = await getCssForOptions({
    ...(opts as unknown as PdfCssOptions),
    headerFooterContext
  })
  const htmlToc = getHtmlToc(getHostToc(editorHostPort.value, editor.value), opts as unknown as HtmlTocOptions)
  const header = resolveHeaderFooterPart(
    (opts.header ?? null) as HeaderFooterPart | null,
    headerFooterContext
  )
  const footer = resolveHeaderFooterPart(
    (opts.footer ?? null) as HeaderFooterPart | null,
    headerFooterContext
  )

  switch (type) {
    case 'styledHtml': {
      try {
        const content = await exportStyledHTML(editor.value, markdown, {
          title: htmlTitle || '',
          printOptimization: false,
          extraCss,
          toc: htmlToc,
          dir: props.textDirection
        })
        rememberLastExport(opts)
        editorStore.EXPORT({
          type,
          content,
          reuseLastPath: opts.reuseLastPath,
          selfContained: opts.selfContained !== false,
          blockRemoteImages: editorStore.isRemoteImageBlockingActiveForTab(currentFile.value?.id)
        })
      } catch (err) {
        log.error('Failed to export document:', err)
        notice.notify({
          title: t('editor.export.failed', { type: htmlTitle || 'html' }),
          type: 'error',
          message:
            (err as { message?: string } | null | undefined)?.message ?? t('editor.export.error')
        })
      }
      break
    }
    case 'pdf': {
      // PDF never renders in the editor window and never writes directly: it
      // goes through the preview artifact pipeline (P1-P4, P7).
      await handleExportPreview(opts)
      break
    }
    case 'longPng': {
      try {
        const html = await exportStyledHTML(editor.value, markdown, {
          title: currentFile.value?.filename || '',
          printOptimization: false,
          extraCss,
          toc: htmlToc,
          dir: props.textDirection
        })
        const imageExportOptions = (opts as {
          imageExportOptions?: {
            widthPreset: 860 | 430
            paddingPx: 24 | 40
            themeMode: 'light' | 'dark' | 'paper'
            dpr?: number
          }
        }).imageExportOptions ?? {
          widthPreset: 860,
          paddingPx: 24,
          themeMode: 'light',
          dpr: 2
        }
        await window.imageExport.exportLongPng({
          html,
          baseDir: pathname ? window.path.dirname(pathname) : null,
          title: currentFile.value?.filename,
          pathname: pathname ?? undefined,
          options: imageExportOptions
        })
      } catch (err) {
        log.error('Failed to export long PNG:', err)
        notice.notify({
          title: t('editor.export.failed', { type: 'PNG' }),
          type: 'error',
          message:
            (err as { message?: string } | null | undefined)?.message ?? t('editor.export.error')
        })
      }
      break
    }
    case 'print': {
      // NOTE: Print doesn't support page size or orientation.
      try {
        const html = await exportStyledHTML(editor.value, markdown, {
          title: '',
          printOptimization: true,
          extraCss,
          toc: htmlToc,
          header,
          footer,
          headerFooterStyled: headerFooterStyled as boolean | undefined,
          dir: props.textDirection
        })
        printer!.renderMarkdown(html, true, props.textDirection)
        editorStore.PRINT_RESPONSE()
      } catch (err) {
        log.error('Failed to export document:', err)
        notice.notify({
          title: t('editor.print.failed'),
          type: 'error',
          message: t('editor.print.error', { title: htmlTitle || '' })
        })
        handlePrintServiceClearup()
      }
      break
    }
  }
}

/**
 * Build the printable HTML for a PDF preview and ask main to render it on an
 * isolated print page. The same serialized content and settings produce both
 * the previewed pages and the saved file.
 */
const handleExportPreview = async (
  opts: ExportOptions,
  isStale: () => boolean = () => false
): Promise<void> => {
  const { pdfPreviewSession } = await import('@/services/pdfPreviewRuntime')
  const {
    buildKnownDimensionsMap,
    computePdfLayoutSignature,
    computeSnapshotHash,
    extractAuthorImageReferencesFromMarkdown,
    normalizeSourceIdentityUrl
  } = await loadAuthorImageDimensions()
  const { headerFooterStyled } = opts
  const markdown = getCurrentRevisionMarkdownSnapshot()
  const id = currentFile.value?.id
  const pathname = (currentFile.value as unknown as { pathname?: string } | null)?.pathname ?? null
  const headerFooterContext = resolvePdfHeaderFooterContext({
    markdown,
    pathname,
    filename: currentFile.value?.filename,
    untitledLabel: t('exportSettings.headerFooter.untitled')
  })
  const extraCss = await getCssForOptions({
    ...(opts as unknown as PdfCssOptions),
    headerFooterContext
  })
  const htmlToc = getHtmlToc(getHostToc(editorHostPort.value, editor.value), opts as unknown as HtmlTocOptions)
  const header = resolveHeaderFooterPart(
    (opts.header ?? null) as HeaderFooterPart | null,
    headerFooterContext
  )
  const footer = resolveHeaderFooterPart(
    (opts.footer ?? null) as HeaderFooterPart | null,
    headerFooterContext
  )

  const html = await exportStyledHTML(editor.value, markdown, {
    title: '',
    printOptimization: true,
    extraCss,
    toc: htmlToc,
    header,
    footer,
    headerFooterStyled: headerFooterStyled as boolean | undefined,
    dir: props.textDirection
  })
  if (isStale()) return

  // Record the identity of every local image the HTML embeds, so a later change
  // on disk can invalidate this preview before it is written (P2/P7).
  const resources = await collectResourceSnapshots(
    extractLocalImagePaths(html),
    (path) => readResourceHash(path, (target) => window.fileUtils.readFile(target))
  )
  if (isStale()) return

  const refs = extractAuthorImageReferencesFromMarkdown(markdown, (raw) =>
    normalizeSourceIdentityUrl(resolveLocalImageSrc(raw))
  )
  const snapshotHash = computeSnapshotHash(markdown)
  const layoutSignature = computePdfLayoutSignature(opts as Record<string, unknown>)

  let knownDimensions: Record<string, { width: number, height: number }> | undefined
  if (refs.length > 0 && window.pdfPreview?.resolveImageDimensions) {
    try {
      const resolved = await window.pdfPreview.resolveImageDimensions({
        documentPath: pathname,
        ephemeralDocId: id,
        snapshotHash,
        refs: refs.map((ref) => ({
          syntaxKind: ref.syntaxKind,
          rawSrc: ref.rawSrc,
          sourceIdentity: ref.sourceIdentity,
          refLabel: ref.refLabel,
          declaredWidth: ref.declaredWidth ?? null,
          declaredHeight: ref.declaredHeight ?? null,
          blockContainerKind: ref.blockContainerKind,
          prevContext: ref.prevContext,
          nextContext: ref.nextContext
        }))
      })
      const built = buildKnownDimensionsMap(refs, resolved, layoutSignature)
      if (Object.keys(built).length > 0) {
        knownDimensions = built
      }
    } catch (resolveErr) {
      log.warn('Failed to resolve stored image dimensions before PDF preview:', resolveErr)
    }
  }

  if (isStale()) return
  const footerTexts = collectFooterTexts(
    footer as HeaderFooterTexts | null,
    headerFooterContext
  )
  await pdfPreviewSession.requestPreview({
    html,
    resources,
    // P5: with page numbers on, the session measures the generated pages and
    // refuses to save one where the number, the footer and the body collide.
    layoutGuard:
      opts.pageNumbers === true
        ? {
            pattern: opts.pageNumberPattern,
            footerTexts,
            // Lets the checker keep body text from passing for the band: the band
            // is always drawn inside the bottom margin.
            bottomMarginPt: ((opts.pageMarginBottom as number | undefined) ?? 0) * (72 / 25.4)
          }
        : undefined,
    pageOptions: {
      pageSize: opts.pageSize,
      pageSizeWidth: opts.pageSizeWidth,
      pageSizeHeight: opts.pageSizeHeight,
      isLandscape: opts.isLandscape,
      pageMarginTop: typeof opts.pageMarginTop === 'number' ? opts.pageMarginTop : undefined,
      pageMarginBottom: typeof opts.pageMarginBottom === 'number' ? opts.pageMarginBottom : undefined,
      // P5: the number is part of the artifact, not of the HTML, so it must
      // travel with the page options for every generation (including refreshes).
      pageNumbers: opts.pageNumbers === true,
      pageNumberPattern: opts.pageNumberPattern
    },
    missingLabel: t('exportSettings.preview.missingImageLabel'),
    remoteImagePolicy: opts.remoteImagePolicy === 'allow-once' ? 'allow-once' : 'respect',
    blockRemoteImages: opts.blockRemoteImages === true,
    knownDimensions,
    ...(refs.length > 0
      ? {
          dimensionRecordContext: {
            documentPath: pathname,
            ephemeralDocId: id,
            snapshotHash,
            layoutSignature,
            refs: refs.map((ref) => ({
              occurrenceKey: ref.occurrenceKey,
              syntaxKind: ref.syntaxKind,
              rawSrc: ref.rawSrc,
              sourceIdentity: ref.sourceIdentity,
              ...(ref.refLabel !== undefined ? { refLabel: ref.refLabel } : {}),
              declaredWidth: ref.declaredWidth ?? null,
              declaredHeight: ref.declaredHeight ?? null,
              blockContainerKind: ref.blockContainerKind,
              prevContext: ref.prevContext,
              nextContext: ref.nextContext
            }))
          }
        }
      : {}),
    versions: buildVersionSnapshot({
      documentVersion: id ? `${id}:${editorRuntime.currentRevision(id)}` : '0',
      settingsOptions: opts as Record<string, unknown>,
      html,
      extraCss
    })
  })
}

const handleExportPreviewRequest = async (
  options: unknown,
  isStale?: () => boolean
): Promise<void> => {
  try {
    await handleExportPreview(options as ExportOptions, isStale)
  } catch (err) {
    log.error('Failed to build the PDF preview:', err)
    // electron-log is not visible from the E2E harness; keep the reason on the
    // renderer console too so a failing preview is diagnosable.
    console.error('Failed to build the PDF preview:', err)
    notice.notify({
      title: t('editor.export.failed', { type: 'PDF' }),
      type: 'error',
      message: t('editor.export.errorExporting', { type: 'PDF' })
    })
  }
}

const handleLongPngEstimateRequest = async (payload: unknown) => {
  const req = payload as {
    options: {
      widthPreset: 860 | 430
      paddingPx: 24 | 40
      themeMode: 'light' | 'dark' | 'paper'
      dpr?: number
    }
    callback: (estimate: unknown) => void
  }
  if (!req?.callback) return
  try {
    const markdown = getCurrentRevisionMarkdownSnapshot()
    const pathname = (currentFile.value as unknown as { pathname?: string } | null)?.pathname ?? null
    const html = await exportStyledHTML(editor.value, markdown, {
      title: currentFile.value?.filename || '',
      printOptimization: false,
      extraCss: '',
      toc: '',
      dir: props.textDirection
    })
    const estimate = await window.imageExport.estimateLongPng({
      html,
      baseDir: pathname ? window.path.dirname(pathname) : null,
      options: req.options
    })
    req.callback(estimate)
  } catch {
    req.callback(null)
  }
}

const handleExportAgain = () => {
  if (getDocumentExportController()?.hasLastExport(currentFile.value?.id)) {
    return
  }
  if (!lastExportRequest || lastExportRequest.fileId !== currentFile.value?.id) {
    notice.notify({
      title: t('exportSettings.title'),
      type: 'warning',
      message: t('exportSettings.noPreviousExport')
    })
    return
  }

  if (lastExportRequest.options.type === 'pdf') {
    // Keep the previous settings and default target, but still require a
    // generated preview before anything is written.
    lastExportRequest.options = { ...lastExportRequest.options, reuseLastPath: true }
    // P5: Export Again reuses the page-number setting of the export that was just
    // saved (a menu-launched export always starts with it off).
    bus.emit('showExportDialog', {
      type: 'pdf',
      reuseLastPath: true,
      pageNumbers: lastExportRequest.options.pageNumbers === true
    })
    return
  }

  handleExport({ ...lastExportRequest.options, reuseLastPath: true }).catch((err) => {
    log.error('Failed to repeat export:', err)
  })
}

const handlePrintServiceClearup = () => {
  printer!.clearup()
}

// Push the current selection to the application-menu / toolbar state. Called on
// every muya selection-change, and again right after a paragraph action: a no-op
// action (e.g. "Paragraph" inside a list/quote) fires no selection-change, so the
// clicked checkbox menu item's auto-toggled OS checkmark would otherwise linger.
const syncInkivayaSelectionMenuState = (): boolean => {
  const host = editorHostPort.value
  const container = editorRef.value
  const richNext = (host as {
    getMenuSelectionState?: () => ReturnType<typeof buildInkivayaSelectionChange>
  } | null)?.getMenuSelectionState?.() ?? null
  const next = richNext ?? buildInkivayaSelectionChange(host, container)
  if (!next) return false
  editorStore.SELECTION_CHANGE(next)
  editorStore.SELECTION_FORMATS([])
  return true
}

const pushSelectionMenuState = (changes: MuyaChange) => {
  editorStore.SELECTION_CHANGE({
    ...adaptSelectionChange(changes),
    // Read the live block tree (O(1)) rather than getState(), which deep-clones
    // the whole document — this runs on every cursor move.
    hasFrontMatter: editor.value?.editor?.scrollPage?.firstChild?.blockName === 'frontmatter'
  })
  // The active inline formats ride along on selection-change — drive the format
  // menu/toolbar state from them.
  editorStore.SELECTION_FORMATS((changes.formats ?? []) as SelectionFormatLike[])
}

const handleEditParagraph = (type: unknown) => {
  // These commands act on the hidden WYSIWYG engine, so block them in
  // source-code mode (mirrors handleUndo/handleSelectAll) — otherwise e.g. the
  // Insert Table wizard opens and writes to the invisible editor (#3531).
  if (sourceCode.value) {
    return
  }
  if (type === 'table') {
    tableChecker.rows = 4
    tableChecker.columns = 3
    dialogTableVisible.value = true
    nextTick(() => {
      rowInput.value?.focus?.()
    })
  } else if (editor.value) {
    runHostEditParagraph(editorHostPort.value, editor.value, type)
    // Re-sync the menu so a no-op action (e.g. "Paragraph" inside a list/quote)
    // does not leave the clicked checkbox item checked. A real conversion fires
    // its own selection-change, which resyncs again.
    if (selectionChange.value) {
      pushSelectionMenuState(selectionChange.value as MuyaChange)
    }
  } else if (runHostEditParagraph(editorHostPort.value, null, type)) {
    syncInkivayaSelectionMenuState()
  }
}

// handle `duplicate`, `delete`, `create paragraph below`
const handleParagraph = (type: unknown) => {
  if (sourceCode.value) {
    return
  }
  if (editor.value || editorHostPort.value) {
    const handled = runHostParagraphAction(editorHostPort.value, editor.value, type)
    if (!handled && type !== 'duplicate' && type !== 'createParagraph' && type !== 'deleteParagraph') {
      console.error(`unknow paragraph edit type: ${type}`)
    }
  }
}

const handleInlineFormat = (type: unknown) => {
  if (sourceCode.value) {
    return
  }
  if (type === 'link' && openLinkCompletion()) return
  if (type === 'image' && !editor.value && editorHostPort.value) {
    if (inkivayaImageTools?.openImageEditTool({ isNew: true })) return
  }
  runHostInlineFormat(editorHostPort.value, editor.value, type)
}

const handleToggleSectionFold = () => {
  if (sourceCode.value) {
    return
  }
  if (editor.value) {
    editor.value.toggleCurrentHeadingCollapse()
  } else {
    getInkivayaCollapseHost()?.toggleCurrentHeadingCollapse?.()
  }
}

const handleFoldAllSections = () => {
  if (sourceCode.value) {
    return
  }
  if (editor.value) {
    editor.value.collapseAllHeadings()
  } else {
    getInkivayaCollapseHost()?.collapseAllHeadings?.()
  }
}

const handleUnfoldAllSections = () => {
  if (sourceCode.value) {
    return
  }
  if (editor.value) {
    editor.value.expandAllHeadings()
  } else {
    getInkivayaCollapseHost()?.expandAllHeadings?.()
  }
}

const handleSetHeadingCollapsed = ({ slug, collapsed }: { slug: string; collapsed: boolean }) => {
  if (sourceCode.value || !slug) {
    return
  }
  if (editor.value) {
    editor.value.setHeadingCollapsed(slug, collapsed)
  } else {
    getInkivayaCollapseHost()?.setHeadingCollapsed?.(slug, collapsed)
  }
}

const handleReorderHeadingSection = ({
  sourceBlockIndex,
  targetBlockIndex,
  position
}: {
  sourceBlockIndex: number
  targetBlockIndex: number
  position: 'before' | 'after'
}) => {
  const instance = editor.value
  if (sourceCode.value || currentFile.value?.isReadOnly) {
    return
  }
  if (!instance) {
    const host = editorHostPort.value as (typeof editorHostPort.value & {
      moveHeadingSection?: (s: number, t: number, pos: 'before' | 'after') => { moved: boolean; nextHeadingIndex: number }
    }) | null
    const moved = host?.moveHeadingSection?.(sourceBlockIndex, targetBlockIndex, position)
    if (!moved?.moved) return
    const toc = getHostToc(host!, null)
    editorStore.UPDATE_TOC(toc, true)
    const movedItem = editorStore.listToc.find((item) => item.blockIndex === moved.nextHeadingIndex)
    if (typeof movedItem?.slug === 'string') {
      editorStore.UPDATE_ACTIVE_TOC(movedItem.slug)
    }
    return
  }
  const result = instance.moveHeadingSection(sourceBlockIndex, targetBlockIndex, position)
  if (!result?.moved) {
    return
  }

  editorStore.UPDATE_TOC(instance.getTOC(), true)
  const movedItem = editorStore.listToc.find((item) => item.blockIndex === result.nextHeadingIndex)
  const movedSlug = typeof movedItem?.slug === 'string' ? movedItem.slug : null
  if (movedSlug) {
    editorStore.UPDATE_ACTIVE_TOC(movedSlug)
  }

  nextTick(() => {
    const container = getScrollContainer()
    if (!container) return
    if (documentGeometry.revealBlock(result.nextHeadingIndex, { viewportOffset: 120 })) {
      return
    }
    const targetEl = movedSlug
      ? resolveTocHeadingElement(container, editorStore.listToc, movedSlug)
      : null
    if (targetEl) {
      scrollElementIntoView(targetEl, 200, 120)
    }
  })
}

const handleDialogTableConfirm = () => {
  dialogTableVisible.value = false
  runHostCreateTable(editorHostPort.value, editor.value, tableChecker)
}

interface FileLoadedPayload {
  id?: string
  markdown?: string
  cursor?: unknown
  contentAlreadyLoaded?: boolean
}

type EditorSetContentSource = 'markdown' | 'blocks'

const recordEditorSetContent = (source: EditorSetContentSource): void => {
  const metrics = getEditorE2eMetrics()
  if (!metrics) return
  metrics.setContentCalls += 1
  metrics.setContentSources.push(source)
}

type TocMetric = 'scheduledRefreshes' | 'refreshCalls'

const recordTocMetric = (metric: TocMetric): void => {
  if (window.electron?.process?.env?.PERF_TESTING !== 'true') return

  const globalState = globalThis as typeof globalThis & {
    __inkiva_e2e_toc_metrics__?: {
      scheduledRefreshes: number
      refreshCalls: number
    }
  }
  const metrics = (globalState.__inkiva_e2e_toc_metrics__ ??= {
    scheduledRefreshes: 0,
    refreshCalls: 0
  })
  metrics[metric] += 1
}

const refreshEditorToc = (force = true): void => {
  if (!editor.value && !editorHostPort.value) return
  editorStore.UPDATE_TOC(getHostToc(editorHostPort.value, editor.value), force)
  maybeRestoreCollapseFromDisk()
}

// Restoring waits for the logical outline: an engine that is still mounting
// headings would report a partial list and the record would look stale. A short
// not-ready window must not consume the attempt.
const maybeRestoreCollapseFromDisk = (): void => {
  const id = currentFile.value?.id
  const pathname = currentFile.value?.pathname
  if (!id) { return }
  if (!pathname) {
    // Untitled documents have no record and never will: the engine still carries
    // the previous tree's heading keys, so they must be cleared explicitly here.
    // This is the only point reached for a pathless document after its tree is
    // in place, and the clear is programmatic, so nothing is persisted.
    applyCollapseProgrammatically([])
    settleCollapseRestore(id)
    return
  }
  // Only a completed attempt skips the restore. A session cache entry is not a
  // reason to skip: the user may have collapsed something before the read, and
  // the record still has to restore the headings they did not touch.
  if (collapseRestoreAttempted.has(id)) {
    settleCollapseRestore(id)
    return
  }
  if (getHostToc(editorHostPort.value, editor.value).length === 0) { return }

  // Starting point for a document without a session record is fully expanded, but
  // a heading the user already toggled keeps its value: this clear must not undo
  // their intent. It is programmatic, so nothing here is persisted.
  const touched = userTouchedKeys(id)
  const snapshot = currentCollapseSnapshot()
  applyCollapseProgrammatically(
    touched.size === 0
      ? []
      : snapshot.map((item: IHeadingCollapseState) =>
        touched.has(item.key) ? item : { ...item, collapsed: false }
      )
  )
  collapseRestoreAttempted.add(id)
  collapseRestorePending = true
  restoreCollapseFromDisk(pathname, id, documentActivation)
    .catch(() => {})
    .finally(() => settleCollapseRestore(id))
}

// Every document activation opens a new generation, so a restore started for an
// earlier document (or an earlier activation of the same one) is discarded.
const beginCollapseActivation = (): void => {
  documentActivation += 1
  collapseUserRevision = 0
}

// US09 — delayed caret/viewport restoration is allowed to complete only while
// the user has not expressed a newer interaction intent. Document identity alone
// is insufficient: a slow progressive render can finish after the user already
// clicked, typed or scrolled somewhere else in the same document.
// A viewport scroll intentionally decouples the caret from the reading
// position. Do not let a later engine/init selection-change pull the viewport
// back to that offscreen caret. Pointer/keyboard caret intent reconnects the
// two; if that gesture itself scrolls (for example scrollbar dragging), the
// subsequent scroll event immediately suspends following again.
let suppressCaretVisibilityAfterScroll = false
const editorInteractionEvents = ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'wheel'] as const
const markExplicitEditorInteraction = (event: Event): void => {
  if (!event.isTrusted) return
  markExplicitEditorInteractionRevision()
  if (event.type !== 'wheel' && event.type !== 'touchstart') {
    suppressCaretVisibilityAfterScroll = false
  }
  suspendTypewriterFollow()
}

const runWhenEditorRenderComplete = (
  id: string | undefined,
  callback: (instance: MuyaInstance) => void
): void => {
  const instance = editor.value
  if (!instance) return

  instance.whenRenderComplete().then(() => {
    if (editor.value !== instance || (id && currentFile.value?.id !== id)) return
    callback(instance)
  })
}

const runWhenEditorRenderCompleteUnlessUserMoved = (
  id: string | undefined,
  callback: (instance: MuyaInstance) => void
): void => {
  const interactionRevision = getExplicitEditorInteractionRevision()
  runWhenEditorRenderComplete(id, (instance) => {
    if (getExplicitEditorInteractionRevision() !== interactionRevision) return
    callback(instance)
  })
}

// Link navigation is one-shot: another request, tab replacement or user gesture wins.
let linkNavigationSerial = 0
let lineNavigationSerial = 0
const navigateDocumentLine = ({
  pathname,
  documentId,
  line
}: {
  pathname: string
  documentId: string
  line: number
  column?: number
}): void => {
  const serial = ++lineNavigationSerial
  if (currentFile.value?.id !== documentId || currentFile.value.pathname !== pathname) return
  runWhenEditorRenderCompleteUnlessUserMoved(documentId, (instance) => {
    if (
      serial !== lineNavigationSerial ||
      currentFile.value?.id !== documentId ||
      currentFile.value.pathname !== pathname
    ) {
      return
    }
    const markdown = currentFile.value.markdown ?? ''
    const target = resolveBlockTargetForLine(markdown, line)
    if (!target) return

    editorStore.UPDATE_TOC(instance.getTOC())
    const coveringHeading = [...editorStore.listToc]
      .reverse()
      .find(
        (item) =>
          typeof item.blockIndex === 'number' && item.blockIndex <= target.blockIndex
      )
    if (coveringHeading?.slug && typeof instance.revealHeadingTarget === 'function') {
      instance.revealHeadingTarget(coveringHeading.slug)
    }

    documentGeometry.revealBlock(target.blockIndex, { viewportOffset: 120 })
  })
}

const gotoLineVisible = ref(false)
const gotoLineMaxLine = computed(() => {
  if (!gotoLineVisible.value) return 1
  const md = currentFile.value?.markdown ?? ''
  return md.length === 0 ? 1 : md.split('\n').length
})

const handleGotoLine = ({ line, column }: ParsedLineColumn): void => {
  const file = currentFile.value
  if (!file) return
  const container = getScrollContainer()
  const curPos = extractLineColumnFromTab(file)
  pushNavigationLocation({
    pathname: file.pathname ?? null,
    tabId: file.id,
    line: curPos.line,
    column: curPos.column,
    scrollTop: container?.scrollTop ?? file.scrollTop ?? 0,
    mode: 'scroll'
  })
  pushNavigationLocation({
    pathname: file.pathname ?? null,
    tabId: file.id,
    line,
    column,
    scrollTop: 0,
    mode: 'line'
  })
  bus.emit('navigate-document-line', {
    pathname: file.pathname ?? '',
    documentId: file.id,
    line,
    column
  })
}

const pendingCrossTabNavigation = new Map<string, NavigationLocation>()

const applyNavigationLocation = (loc: NavigationLocation): void => {
  if (loc.mode === 'line' || (loc.line > 1 && loc.scrollTop === 0)) {
    bus.emit('navigate-document-line', {
      pathname: loc.pathname ?? '',
      documentId: loc.tabId,
      line: loc.line,
      column: loc.column
    })
    return
  }
  scrollToCords(Math.max(0, loc.scrollTop))
}

const handleNavigateHistory = async (direction: 'back' | 'forward'): Promise<void> => {
  await navigateHistoryDirection(direction, {
    activeTabId: currentFile.value?.id ?? null,
    findOpenTab: (loc) =>
      editorStore.tabs.find(
        (t) => t.id === loc.tabId || (loc.pathname !== null && t.pathname === loc.pathname)
      ),
    switchToTab: (tab) => {
      if (currentFile.value?.id !== tab.id) {
        editorStore.UPDATE_CURRENT_FILE(tab as Parameters<typeof editorStore.UPDATE_CURRENT_FILE>[0])
      }
    },
    applyLocation: applyNavigationLocation,
    scheduleCrossTabLocation: (tabId, loc) => {
      pendingCrossTabNavigation.set(tabId, loc)
    },
    openFileOnDisk: (pathname) => {
      window.electron.ipcRenderer.send('mt::open-file', pathname, {})
    },
    pathExists: async (pathname) => Boolean(await window.fileUtils?.pathExists(pathname))
  })
}

const handleGlobalGotoLineKeydown = (e: KeyboardEvent): void => {
  const mod = isOsx ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'g') {
    if (!currentFile.value) return
    e.preventDefault()
    gotoLineVisible.value = true
  }
}

const pastePipelineRegistry = createContentPipelineRegistry()
let disposePasteCleaner: (() => void) | null = registerAiPasteCleaner(pastePipelineRegistry)

const aiPasteToast = reactive<{
  visible: boolean
  status: 'prompt' | 'applied'
  appliedRules: string[]
  rawText: string
  cleanedText: string
  beforePasteMarkdown: string | null
  beforeCleanMarkdown: string | null
}>({
  visible: false,
  status: 'prompt',
  appliedRules: [],
  rawText: '',
  cleanedText: '',
  beforePasteMarkdown: null,
  beforeCleanMarkdown: null
})

const handlePassiveAiPasteCheck = (event: ClipboardEvent): void => {
  if (sourceCode.value || currentFile.value?.isReadOnly) return
  const rawClipboardText = event.clipboardData?.getData('text/plain') ?? ''
  if (!rawClipboardText) return
  const pastedText = rawClipboardText.replace(/\r\n?/g, '\n')
  const beforePasteMarkdown = editor.value?.getMarkdown?.() ?? currentFile.value?.markdown ?? ''
  const activeKey = currentFile.value?.pathname || currentFile.value?.id || ''
  if (activeKey && (pastedText.includes('\n') || pastedText.length >= 16)) {
    pendingClipboardPaste = {
      documentKey: activeKey,
      beforeMarkdown: beforePasteMarkdown,
      expiresAt: Date.now() + 1200
    }
  }

  queueMicrotask(() => {
    const res = pastePipelineRegistry.runPastePreprocessors({
      rawText: pastedText,
      mode: 'wysiwyg'
    })
    if (!res.changed) return
    aiPasteToast.visible = true
    aiPasteToast.status = 'prompt'
    aiPasteToast.appliedRules = [...res.appliedRules]
    aiPasteToast.rawText = pastedText
    aiPasteToast.cleanedText = res.transformed
    aiPasteToast.beforePasteMarkdown = beforePasteMarkdown
    aiPasteToast.beforeCleanMarkdown = null
  })
}

const applyAiPasteClean = (): void => {
  const muya = editor.value
  const currentMd = muya?.getMarkdown?.() ?? currentFile.value?.markdown ?? ''
  if (!muya || !aiPasteToast.rawText) return
  const nextMd = computeAiPasteCleanedMarkdown({
    beforePasteMarkdown: aiPasteToast.beforePasteMarkdown,
    currentMarkdown: currentMd,
    normalizedRawText: aiPasteToast.rawText,
    cleanedText: aiPasteToast.cleanedText
  })
  if (nextMd === null) {
    aiPasteToast.visible = false
    aiPasteToast.beforePasteMarkdown = null
    return
  }
  aiPasteToast.beforeCleanMarkdown = currentMd
  if (typeof muya.replaceContent === 'function') {
    muya.replaceContent(nextMd)
  } else {
    muya.setContent(nextMd)
  }
  aiPasteToast.status = 'applied'
  const activeKey = currentFile.value?.pathname || currentFile.value?.id || ''
  if (activeKey && !currentFile.value?.isEncrypted && !isEncryptedDocumentContent(nextMd)) {
    pendingClipboardPaste = null
    authorshipStore.recordAttribution({
      documentKey: activeKey,
      beforeMarkdown: aiPasteToast.beforePasteMarkdown ?? currentMd,
      afterMarkdown: nextMd,
      source: 'ai',
      note: 'ai-paste-clean'
    })
  }
}

const undoAiPasteClean = (): void => {
  const muya = editor.value
  if (!muya || aiPasteToast.beforeCleanMarkdown === null) return
  if (typeof muya.undo === 'function') {
    muya.undo()
  } else {
    muya.setContent(aiPasteToast.beforeCleanMarkdown)
  }
  aiPasteToast.visible = false
  aiPasteToast.beforeCleanMarkdown = null
  aiPasteToast.beforePasteMarkdown = null
}

const dismissAiPasteClean = (): void => {
  aiPasteToast.visible = false
  aiPasteToast.beforeCleanMarkdown = null
  aiPasteToast.beforePasteMarkdown = null
}

const navigateDocumentFragment = ({
  pathname,
  documentId,
  fragment
}: {
  pathname: string
  documentId: string
  fragment: string
}): void => {
  const serial = ++linkNavigationSerial
  if (currentFile.value?.id !== documentId || currentFile.value.pathname !== pathname) return
  if (!editor.value && editorHostPort.value) {
    const attempt = (retriesLeft: number): void => {
      if (serial !== linkNavigationSerial || currentFile.value?.id !== documentId || currentFile.value.pathname !== pathname) {
        return
      }
      refreshEditorToc(false)
      const heading = editorStore.listToc.find((item) => item.githubSlug === fragment || item.slug === fragment)
      if (heading) {
        editorStore.FORMAT_LINK_CLICK({ data: { href: `#${heading.githubSlug ?? fragment}` }, dirname: window.DIRNAME })
        return
      }
      const customAnchor = document.getElementById(fragment)
      if (customAnchor && editorRef.value?.contains(customAnchor)) {
        editorStore.FORMAT_LINK_CLICK({ data: { href: `#${fragment}` }, dirname: window.DIRNAME })
        return
      }
      if (retriesLeft > 0) {
        setTimeout(() => attempt(retriesLeft - 1), 60)
        return
      }
      notice.notify({
        title: 'Link destination not found',
        type: 'warning',
        message: `The document opened, but #${fragment} was not found. No content was changed.`
      })
    }
    requestAnimationFrame(() => attempt(8))
    return
  }
  runWhenEditorRenderCompleteUnlessUserMoved(documentId, (instance) => {
    if (serial !== linkNavigationSerial || currentFile.value?.id !== documentId || currentFile.value.pathname !== pathname) return
    editorStore.UPDATE_TOC(instance.getTOC())
    const heading = editorStore.listToc.find((item) => item.githubSlug === fragment)
    const customAnchor = document.getElementById(fragment)
    if (heading || (customAnchor && instance.domNode.contains(customAnchor))) {
      editorStore.FORMAT_LINK_CLICK({ data: { href: `#${fragment}` }, dirname: window.DIRNAME })
      return
    }
    notice.notify({
      title: 'Link destination not found',
      type: 'warning',
      message: `The document opened, but #${fragment} was not found. No content was changed.`
    })
  })
}

const refreshEditorTocWhenReady = (id?: string): void => {
  // Large documents now mount their block tree progressively. Reading the TOC
  // before that completes would publish a truncated outline and make the
  // sidebar disagree with the authoritative JSON state. Small documents keep
  // the same behavior because their completion promise is already resolved.
  runWhenEditorRenderComplete(id, () => refreshEditorToc())
}

const scheduleTocRefresh = (id: string): void => {
  recordTocMetric('scheduledRefreshes')
  tocRefreshScheduler.schedule(id, () => {
    // A file switch can happen while the debounce timer is pending. The
    // scheduler cancels the common path; this guard is the final protection
    // against applying an old document's TOC to the active tab.
    if (!currentFile.value || currentFile.value.id !== id || !editor.value) return
    recordTocMetric('refreshCalls')
    refreshEditorToc(false)
  })
}

// listen for `open-single-file` event, it will call this method only when open a new file.
const editorPerformanceOperationId = (documentId?: string): string =>
  documentId ? `document-${documentId}` : 'document-initial'

// Muya replaces the Vue mount container with its own DOM root during init.
// Read the live root after init so post-paint milestones remain observable.
const getEditorPerformanceElement = (): HTMLElement | null =>
  (editor.value?.domNode as HTMLElement | undefined) ?? editorRef.value

const beginEditorPerformanceOperation = (documentId?: string): void => {
  editorPerformanceGeneration += 1
  editorUiPluginScheduler.setInteractivePending(true)
  const element = getEditorPerformanceElement()
  if (element) {
    element.dataset.editorOperationId = editorPerformanceOperationId(documentId)
    element.dataset.editorOpenStartAt = String(performance.now())
    delete element.dataset.editorFirstScreenAt
    delete element.dataset.editorInteractiveAt
    delete element.dataset.editorEditableAt
  }

  rendererPerformance.mark('document_open_start', {
    phase: 'document-open',
    operationId: editorPerformanceOperationId(documentId),
    documentId
  })
}

const markEditorFirstScreen = (documentId?: string): void => {
  const element = getEditorPerformanceElement()
  if (element) {
    element.dataset.editorFirstScreenAt = String(performance.now())
  }

  rendererPerformance.mark('document_first_screen', {
    phase: 'document-open',
    operationId: editorPerformanceOperationId(documentId),
    documentId
  })
}

const markEditorInteractive = (documentId?: string): void => {
  const element = getEditorPerformanceElement()
  if (element) {
    element.dataset.editorInteractiveAt = String(performance.now())
  }

  rendererPerformance.mark('first_editor_interactive', {
    phase: 'editor',
    operationId: editorPerformanceOperationId(documentId),
    documentId
  })
}

const createMountedBlockPrewarmer = (generation: number): (() => void) => {
  let nodes: HTMLElement[] | null = null
  let cursor = 0
  let passesRemaining = 2

  return () => {
    if (generation !== editorPerformanceGeneration) return
    const container = getScrollContainer()
    if (!container) return

    nodes ??= Array.from(container.querySelectorAll<HTMLElement>('[data-virtual-block-index]'))
    if (cursor >= nodes.length) return

    const remaining = nodes.length - cursor
    const budget = Math.max(1, Math.ceil(remaining / Math.max(1, passesRemaining)))
    passesRemaining = Math.max(0, passesRemaining - 1)
    const end = Math.min(nodes.length, cursor + budget)
    let checksum = 0
    for (; cursor < end; cursor += 1) {
      const node = nodes[cursor]
      const rect = node.getBoundingClientRect()
      checksum += rect.width + rect.height + node.offsetWidth
    }

    // Keep the reads observable to the optimizer without publishing diagnostics
    // or mutating editor state. Split the work across milestone frames so the
    // prewarm cannot create a new long task before editable.
    if (checksum < 0) container.dataset.editorPrewarm = String(checksum)
  }
}

const focusEditorAfterFirstScreen = (): void => {
  const ed = editor.value
  if (!ed || sourceCode.value) return

  const activeElement = document.activeElement
  const focusIsUnclaimed =
    !activeElement || activeElement === document.body || activeElement === document.documentElement
  const editorOwnsFocus = !!activeElement && ed.domNode.contains(activeElement)

  // First-screen autofocus is only a startup default. Once the user has moved
  // focus to another interactive control (Find, Settings, command palette,
  // etc.), the delayed milestone must not steal it back into the editor.
  if (!focusIsUnclaimed && !editorOwnsFocus) return
  if (editorOwnsFocus) {
    const liveCursor = serializeCursor(ed.getSelection())
    if (liveCursor) {
      applyCursor(ed, liveCursor)
      return
    }
  }
  ed.focus()
}

const scheduleEditorMilestones = (
  documentId?: string,
  notifyMainProcess = false,
  afterFirstScreen?: () => void,
  afterEditable?: () => void
): void => {
  const generation = editorPerformanceGeneration
  const prewarmMountedBlocks = createMountedBlockPrewarmer(generation)
  const captureFrameDiagnostics = window.electron?.process?.env?.PERF_TESTING === 'true'
  let frameSequence = 0
  const milestoneFrameTimings: Array<{
    sequence: number
    requestedAt: number
    timerRanAt?: number
    ranAt?: number
  }> = []
  const milestoneLongTasks: Array<{ startTime: number; duration: number }> = []
  const longTaskObserver =
    captureFrameDiagnostics && typeof PerformanceObserver !== 'undefined'
      ? new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          milestoneLongTasks.push({ startTime: entry.startTime, duration: entry.duration })
        }
        getEditorPerformanceElement()?.setAttribute(
          'data-editor-milestone-long-tasks',
          JSON.stringify(milestoneLongTasks)
        )
      })
      : null
  try {
    longTaskObserver?.observe({ entryTypes: ['longtask'] })
  } catch {
    longTaskObserver?.disconnect()
  }

  scheduleEditorPerformanceMilestones({
    requestFrame: (callback) => {
      if (!captureFrameDiagnostics) {
        window.requestAnimationFrame(() => callback())
        return
      }
      const sequence = ++frameSequence
      const entry = { sequence, requestedAt: performance.now() } as {
        sequence: number
        requestedAt: number
        timerRanAt?: number
        ranAt?: number
      }
      milestoneFrameTimings.push(entry)
      window.setTimeout(() => {
        entry.timerRanAt = performance.now()
        getEditorPerformanceElement()?.setAttribute(
          'data-editor-milestone-frame-timings',
          JSON.stringify(milestoneFrameTimings)
        )
      }, 0)
      window.requestAnimationFrame(() => {
        entry.ranAt = performance.now()
        getEditorPerformanceElement()?.setAttribute(
          'data-editor-milestone-frame-timings',
          JSON.stringify(milestoneFrameTimings)
        )
        callback()
      })
    },
    isCurrent: () => generation === editorPerformanceGeneration,
    markFirstScreen: () => markEditorFirstScreen(documentId),
    afterFirstScreen,
    markInteractive: () => markEditorInteractive(documentId),
    afterEditable,
    prewarmFrame: prewarmMountedBlocks,
    markEditable: () => {
      const element = getEditorPerformanceElement()
      if (element) {
        element.dataset.editorEditableAt = String(performance.now())
      }

      rendererPerformance.mark('document_editable', {
        phase: 'startup',
        operationId: editorPerformanceOperationId(documentId),
        documentId
      })
      editorUiPluginScheduler.setInteractivePending(false)
      scheduleEditorUiPlugins()
      gitStore.MARK_EDITOR_EDITABLE()
      longTaskObserver?.disconnect()
    },
    notifyMainProcess: notifyMainProcess
      ? () => window.electron.ipcRenderer.send('mt::document-editable')
      : undefined
  })
}

const setMarkdownToEditor = (payload: unknown) => {
  const {
    id,
    markdown: newMarkdown,
    cursor: newCursor,
    contentAlreadyLoaded
  } = (payload ?? {}) as FileLoadedPayload
  if (isStaleEditorEvent(id, currentFile.value?.id)) return
  if (editor.value) {
    invalidateEditorCommandContext(id)
    // A content load/switch begins a new activation: any restore still in flight
    // for the previous document (or the previous selection of this one) is stale.
    if (!contentAlreadyLoaded) { beginCollapseActivation() }
    if (!contentAlreadyLoaded) {
      beginEditorPerformanceOperation(id)
    }
    // `NEW_UNTITLED_TAB` emits `file-changed` first (which starts the
    // scroll-to-zero restore) and then emits `file-loaded` only to seed the
    // already-mounted document's baseline/focus. Do not cancel that pending
    // restore here: cancelling it leaves the editor hidden until the next tab
    // switch. A genuinely newly opened file has no preceding restore to keep.
    if (!contentAlreadyLoaded) {
      clearPendingScrollRestore()
    }
    if (!contentAlreadyLoaded) {
      // `setContent` resets the document and clears the undo history; only set
      // a cursor afterwards (a freshly-opened file has no history to restore).
      recordEditorSetContent('markdown')
      measureEditorActivationPhase('set-content-markdown', () =>
        withDocumentContentSwitch(() => editor.value.setContent(newMarkdown ?? ''))
      )
      editorLayoutReconciler?.reset(true)
      resetCollapseIfNoSessionRecord()
    }
    // The freshly loaded content is this tab's clean baseline (id 0). History
    // comparison needs Muya's normalized serialization, but the authoritative
    // revision Markdown must stay byte-identical to the loaded source until an
    // actual content mutation occurs. Keeping those roles separate prevents a
    // source-mode toggle/save from silently reformatting pristine Markdown.
    if (id) {
      const revision = editorRuntime.currentRevision(id)
      const normalizedMarkdown = serializeEditorMarkdown(editor.value)
      resetSyntheticHistory(id, normalizedMarkdown)
      editorRuntime.seedMarkdown(id, revision, newMarkdown ?? currentFile.value?.markdown ?? '')
    }
    if (newCursor) {
      runWhenEditorRenderCompleteUnlessUserMoved(id, (instance) => {
        applyCursor(instance, newCursor)
        // A folder-search jump carries an index cursor; a freshly opened file
        // starts scrolled to the top, so reveal the resolved caret.
        if (isIndexCursor(newCursor)) {
          scrollToCursor()
        }
      })
    }
    // `setContent` fires no `json-change`, so seed the TOC explicitly after any
    // progressive block rendering completes (otherwise a large file would
    // publish a partial outline while its tail is still mounting).
    refreshEditorTocWhenReady(id)
    if (id) {
      const savedCollapse = headingCollapseByDocument.get(id)
      if (savedCollapse) {
        editorStore.SET_HEADING_COLLAPSE_STATE(savedCollapse)
        runWhenEditorRenderComplete(id, () => {
          applyCollapseProgrammatically(savedCollapse)
        })
      }
      const pathname = currentFile.value?.pathname
      if (!savedCollapse && pathname) {
        runWhenEditorRenderComplete(id, () => maybeRestoreCollapseFromDisk())
      }
      if (pathname && !currentFile.value?.scrollTop && !currentFile.value?.viewportAnchorSlug) {
        const targetTab = currentFile.value
        runWhenEditorRenderComplete(id, () => {
          const container = getScrollContainer()
          const maxScrollTop = container
            ? Math.max(0, container.scrollHeight - container.clientHeight)
            : undefined
          loadRestorableViewState(targetTab, maxScrollTop)
            .then((restored) => {
              if (!restored || currentFile.value?.id !== id) return
              if (restored.scrollTop > 0) {
                scrollToCords(restored.scrollTop)
              }
            })
            .catch(() => undefined)
        })
      }
    }
    // A freshly created/opened tab should be ready to type into.
    focusFreshEditor(id)
    scheduleEditorMilestones(id)
    runWhenEditorRenderComplete(id, () => markEditorCommandContextReady(id))
    runWhenEditorRenderComplete(id, () => maybeConsumePendingBrokenLinkRepair(id))
    if (id && pendingCrossTabNavigation.has(id)) {
      const pendingLoc = pendingCrossTabNavigation.get(id)!
      pendingCrossTabNavigation.delete(id)
      runWhenEditorRenderComplete(id, () => {
        if (currentFile.value?.id === id) {
          applyNavigationLocation(pendingLoc)
        }
      })
    }
  }
}

interface FileChangePayload {
  id?: string
  markdown?: string
  cursor?: unknown
  renderCursor?: boolean
  history?: unknown
  scrollTop?: number
  viewportAnchorSlug?: string | null
  muyaIndexCursor?: unknown
  blocks?: unknown
  isReload?: boolean
  isBatchReplace?: boolean
  batchReplaceMode?: 'dirty-draft' | 'sync-saved'
  sourceEdited?: boolean
}

const isReusableBlocksSnapshot = (blocks: unknown): blocks is unknown[] => {
  if (!Array.isArray(blocks)) return false
  return blocks.every((block) => {
    if (block == null || typeof block !== 'object') return false
    return typeof (block as { name?: unknown }).name === 'string'
  })
}

// listen for markdown change form source mode or change tabs etc
const handleFileChange = (payload: unknown) => {
  const {
    id,
    markdown: newMarkdown,
    cursor: newCursor,
    muyaIndexCursor,
    history: payloadHistory,
    scrollTop,
    viewportAnchorSlug,
    blocks,
    isReload,
    isBatchReplace,
    batchReplaceMode,
    sourceEdited
  } = (payload ?? {}) as FileChangePayload
  if (isStaleEditorEvent(id, currentFile.value?.id)) return
  if (!editor.value) {
    const host = editorHostPort.value
    if (!host) return
    const isHostSourceModeHandoff =
      (isIndexCursor(muyaIndexCursor) || preSourceModeHeadingCollapse !== null) &&
      !newCursor &&
      payloadHistory == null &&
      !isReload &&
      !isBatchReplace
    const switchingTab = Boolean(id && id !== activeInkivayaTabId)
    if (switchingTab && id) {
      beginEditorPerformanceOperation(id)
      inkivayaHostSync?.flush()
      const inkivayaContainer = getScrollContainer()
      if (pendingInkivayaScrollRestore) {
        pendingInkivayaScrollRestore.cancel()
        pendingInkivayaScrollRestore = null
      }
      if (activeInkivayaTabId) {
        if (inkivayaContainer) {
          const savedTop = inkivayaContainer.scrollTop
          inkivayaTabScrollTop.set(activeInkivayaTabId, savedTop)
          editorStore.updateScrollPosition(activeInkivayaTabId, savedTop)
        }
        const prevCollapse = getInkivayaCollapseHost()?.getHeadingCollapseState?.() ?? []
        headingCollapseByDocument.set(activeInkivayaTabId, prevCollapse)
        const prevHandle = inkivayaColdTabs.get(activeInkivayaTabId)
        prevHandle?.dispose()
        inkivayaColdTabs.set(activeInkivayaTabId, host.detachTab(activeInkivayaTabId))
      }
      // Capture target tab's saved collapse state and switch activeInkivayaTabId
      // BEFORE attachTab so collapse events emitted during attach cannot erase
      // either the outgoing or incoming tab's saved state.
      const savedCollapse = (headingCollapseByDocument.get(id) ?? []).slice()
      activeInkivayaTabId = id
      const savedHandle = inkivayaColdTabs.get(id)
      const usedSavedHandle = Boolean(
        savedHandle &&
        !isReload &&
        !isBatchReplace &&
        !(isHostSourceModeHandoff && sourceEdited !== false)
      )
      const prevSuppressCollapse = suppressCollapseChange
      suppressCollapseChange = true
      try {
        if (usedSavedHandle && savedHandle) {
          inkivayaColdTabs.delete(id)
          recordEditorSetContent('blocks')
          measureEditorActivationPhase('set-content-blocks', () =>
            host.attachTab(id, savedHandle)
          )
        } else {
          if (savedHandle) {
            inkivayaColdTabs.delete(id)
            savedHandle.dispose()
          }
          const nextMd = typeof newMarkdown === 'string' ? newMarkdown : ''
          resetSyntheticHistory(id, nextMd)
          recordEditorSetContent('markdown')
          measureEditorActivationPhase('set-content-markdown', () =>
            host.attachTab(id, nextMd)
          )
        }
      } finally {
        suppressCollapseChange = prevSuppressCollapse
      }
      beginCollapseActivation()
      editorStore.UPDATE_TOC(getHostToc(host, null), true)
      const hadSessionCollapse = headingCollapseByDocument.has(id)
      if (hadSessionCollapse) {
        applyCollapseProgrammatically(savedCollapse)
        settleCollapseRestore(id)
      } else {
        applyCollapseProgrammatically([])
        maybeRestoreCollapseFromDisk()
      }
      tocScrollSync?.update(visibleTocItems())
      syncAiReviewFingerprint(usedSavedHandle ? undefined : (typeof newMarkdown === 'string' ? newMarkdown : undefined))
      inkivayaImageTools?.refresh()
      inkivayaDiagramTools?.refresh()
      inkivayaCodeHighlight?.refresh()
      markEditorCommandContextReady(id)
      scheduleEditorMilestones(id)
      const targetScroll = usedSavedHandle
        ? (inkivayaTabScrollTop.get(id) ?? (typeof scrollTop === 'number' ? scrollTop : 0))
        : (typeof scrollTop === 'number' ? scrollTop : 0)
      const preferSavedScroll = usedSavedHandle && targetScroll > 0
      if (inkivayaContainer && (preferSavedScroll || !viewportAnchorSlug)) {
        if (targetScroll > 0) {
          let cancelled = false
          let rafId = 0
          let frames = 0
          const cancel = () => {
            if (cancelled) return
            cancelled = true
            if (rafId) cancelAnimationFrame(rafId)
            inkivayaContainer.removeEventListener('wheel', cancel)
            inkivayaContainer.removeEventListener('pointerdown', cancel)
            inkivayaContainer.removeEventListener('touchstart', cancel)
            inkivayaContainer.removeEventListener('keydown', cancel)
            if (pendingInkivayaScrollRestore?.cancel === cancel) {
              pendingInkivayaScrollRestore = null
            }
          }
          const tryApply = () => {
            if (cancelled) return
            inkivayaContainer.scrollTop = targetScroll
            frames += 1
            if (inkivayaContainer.scrollTop >= targetScroll - 2 || frames >= 60) {
              if (inkivayaContainer.scrollTop >= targetScroll - 2) {
                cancel()
              }
              return
            }
            rafId = requestAnimationFrame(tryApply)
          }
          pendingInkivayaScrollRestore = { id, target: targetScroll, cancel }
          inkivayaContainer.addEventListener('wheel', cancel, { passive: true })
          inkivayaContainer.addEventListener('pointerdown', cancel, { passive: true })
          inkivayaContainer.addEventListener('touchstart', cancel, { passive: true })
          inkivayaContainer.addEventListener('keydown', cancel, { passive: true })
          tryApply()
        } else {
          inkivayaContainer.scrollTop = 0
        }
      }
      if (targetScroll <= 0) {
        focusFreshEditor(id)
      }
      const pendingAnchor = usedSavedHandle
        ? undefined
        : (viewportAnchorSlug || currentFile.value?.viewportAnchorSlug)
      if (pendingAnchor) {
        const applyPendingAnchor = (): boolean => {
          refreshEditorToc(false)
          const matched = editorStore.listToc.find(
            (item) => item.slug === pendingAnchor || item.githubSlug === pendingAnchor
          )
          if (matched) {
            scrollToHeader(matched.slug)
            return true
          }
          return false
        }
        requestAnimationFrame(() => {
          if (!applyPendingAnchor()) {
            setTimeout(() => {
              applyPendingAnchor()
            }, 80)
          }
        })
      }
      return
    }
    if (!(isHostSourceModeHandoff && sourceEdited === false) && typeof newMarkdown === 'string') {
      if (id && (isReload || (isBatchReplace && batchReplaceMode === 'sync-saved'))) {
        resetSyntheticHistory(id, newMarkdown)
      }
      if (isBatchReplace || isHostSourceModeHandoff || isReload) {
        applyHostMarkdown(host, null, newMarkdown)
      } else {
        recordEditorSetContent('markdown')
        measureEditorActivationPhase('set-content-markdown', () =>
          runHostSetContent(host, null, newMarkdown)
        )
      }
      if (id) {
        const revision = editorRuntime.currentRevision(id)
        editorStore.LISTEN_FOR_CONTENT_CHANGE({
          id,
          revision,
          markdown: newMarkdown,
          history: makeSyntheticHistory(id, newMarkdown, revision),
          preserveTrailingNewlines: true,
          ...(isBatchReplace && batchReplaceMode === 'dirty-draft' ? { skipAutoSave: true } : {})
        })
      }
      editorStore.UPDATE_TOC(getHostToc(host, null), true)
      tocScrollSync?.update(visibleTocItems())
      syncAiReviewFingerprint(newMarkdown)
      inkivayaImageTools?.refresh()
      inkivayaDiagramTools?.refresh()
    }
    if (isHostSourceModeHandoff) {
      const collapseToRestore = preSourceModeHeadingCollapse
      preSourceModeHeadingCollapse = null
      if (collapseToRestore) {
        const collapseHost = getInkivayaCollapseHost()
        collapseHost?.setHeadingCollapseState?.(collapseToRestore)
        editorStore.SET_HEADING_COLLAPSE_STATE(
          collapseHost?.getHeadingCollapseState?.() ?? collapseToRestore
        )
      }
      if (isIndexCursor(muyaIndexCursor)) {
        host.setCursorByOffset?.(muyaIndexCursor)
      }
    }
    return
  }
  closeLatexCompletion()
  linkNavigationSerial += 1
  const container = getScrollContainer()
  invalidateEditorCommandContext(id)
  if (!container) return

  // Hide the live editor before replacing a large rendered tree. Visibility
  // alone keeps the layout box intact, while preventing the browser from
  // laying out each detach/append operation on the switch's synchronous path.
  const restoresSemanticViewport =
    typeof viewportAnchorSlug === 'string' && viewportAnchorSlug.length > 0
  const restoresScroll = restoresSemanticViewport || (typeof scrollTop === 'number' && scrollTop > 0)
  if (restoresScroll) {
    container.style.visibility = 'hidden'
    container.style.pointerEvents = 'none'
  } else {
    container.style.visibility = 'visible'
    container.style.pointerEvents = 'auto'
  }

  clearPendingScrollRestore()

  const isSourceModeHandoff = isIndexCursor(muyaIndexCursor) && !newCursor && payloadHistory == null
  if (isSourceModeHandoff && sourceEdited === false) {
    // User toggled out of source mode without editing: keep the existing Muya
    // tree, undo history, and save/dirty state intact; only sync caret & collapse.
    // Restore collapse AFTER setCursorByOffset because setCursorByOffset runs
    // internal sentinel setContent passes that would drop keys for headings
    // carrying the source caret.
    preSourceModeSelection = null
    const collapseToRestore = preSourceModeHeadingCollapse
    preSourceModeHeadingCollapse = null
    if (collapseToRestore) {
      editorStore.SET_HEADING_COLLAPSE_STATE(collapseToRestore)
    }
    if (id) {
      const interactionRevision = getExplicitEditorInteractionRevision()
      runWhenEditorRenderComplete(id, (instance) => {
        if (getExplicitEditorInteractionRevision() === interactionRevision) {
          if (withDocumentContentSwitch(() => instance.setCursorByOffset(muyaIndexCursor))) {
            editorStore.UPDATE_TOC(instance.getTOC(), true)
          }
        }
        if (collapseToRestore) {
          applyCollapseProgrammatically(collapseToRestore)
        }
      })
    } else if (collapseToRestore) {
      runWhenEditorRenderComplete(id, () => {
        applyCollapseProgrammatically(collapseToRestore)
      })
    }
  } else if (typeof newMarkdown === 'string') {
    beginEditorPerformanceOperation(id)
    // Returning from source-code mode: the WYSIWYG engine is never unmounted
    // while source mode is up (index.vue overlays it via `v-if`), so it still
    // holds the PRE-source-mode document and undo history. Record the bulk
    // source-mode edit as a SINGLE engine undo boundary via `replaceContent`
    // (PG14 parity): the first Ctrl+Z after the handoff reverts the entire
    // source-mode change in one step, matching legacy muyajs' full-state
    // snapshot history. `replaceContent` builds a fully-invertible whole-document
    // ot-json1 op and applies undo/redo via a full block-tree rebuild (never the
    // incremental pick/drop walker), so arbitrary block-type changes round-trip
    // safely.
    //
    // Detection: only sourceCode.vue's onBeforeUnmount emits `file-changed` with
    // a source-mode index cursor AND no block-key `cursor` AND no `history`
    // (see sourceCode.vue ~L368). Every tab-switch / file-reload emitter in
    // editor.ts carries both `cursor` and `history` alongside, so requiring
    // those absent reliably isolates the WYSIWYG<-source handoff from a tab
    // activation that merely replays a tab's persisted `muyaIndexCursor`.

    if (isSourceModeHandoff) {
      // Record the bulk source-mode edit as a single undo boundary. When the
      // document is unchanged this is a no-op (returns false) and the existing
      // history/content already match — either way the caret still needs
      // remapping below.
      suppressEditorMutationRecording = true
      try {
        withDocumentContentSwitch(() =>
          editor.value.replaceContent(newMarkdown, preSourceModeSelection)
        )
      } finally {
        suppressEditorMutationRecording = false
        preSourceModeSelection = null
      }
      if (id) {
        // `replaceContent` updated the engine history, but its synchronous
        // `json-change` was intentionally suppressed so canonical Source text
        // cannot be normalized back over the document revision. Publish only
        // the save-tracking history metadata against the exact Source Markdown.
        // This keeps Source edits dirty, and lets a later WYSIWYG undo revisit
        // the same synthetic history id that was marked saved in the meantime.
        const revision = editorRuntime.currentRevision(id)
        const normalizedMarkdown = serializeEditorMarkdown(editor.value)
        const history = makeSyntheticHistory(id, normalizedMarkdown, revision)
        editorStore.LISTEN_FOR_CONTENT_CHANGE({
          id,
          revision,
          markdown: newMarkdown,
          history,
          preserveTrailingNewlines: true
        })
      }
      refreshEditorTocWhenReady(id)
      const collapseToRestore = preSourceModeHeadingCollapse
      preSourceModeHeadingCollapse = null
      const interactionRevision = getExplicitEditorInteractionRevision()
      // Run setCursorByOffset before restoring collapse state so internal
      // sentinel setContent rebuilds cannot erase collapsed heading keys.
      runWhenEditorRenderComplete(id, (instance) => {
        if (getExplicitEditorInteractionRevision() === interactionRevision) {
          if (withDocumentContentSwitch(() => instance.setCursorByOffset(muyaIndexCursor))) {
            editorStore.UPDATE_TOC(instance.getTOC(), true)
          }
        }
        if (collapseToRestore) {
          applyCollapseProgrammatically(collapseToRestore)
        }
      })
    } else if (isBatchReplace) {
      // Cross-file batch replace already updated store markdown, durability,
      // and save/dirty state. Only sync-saved tabs re-anchor the clean save
      // baseline to the new on-disk content; dirty-draft preserves the original
      // on-disk baseline. Push a single invertible undo boundary via
      // `replaceContent` while suppressing the synchronous `json-change` side
      // effects so dirty-draft vs sync-saved state stays authoritative.
      if (id && batchReplaceMode === 'sync-saved') {
        resetSyntheticHistory(id, newMarkdown)
      }
      suppressEditorMutationRecording = true
      try {
        withDocumentContentSwitch(() => editor.value.replaceContent(newMarkdown))
      } finally {
        suppressEditorMutationRecording = false
      }
      refreshEditorTocWhenReady(id)
    } else if (isReload) {
      // External disk reload (`loadChange`): the tab is already the live engine
      // document, so record the new on-disk content as a SINGLE invertible undo
      // boundary via `replaceContent` (legacy muyajs full-state-snapshot parity)
      // — the first undo after the reload restores the pre-reload document in one
      // step. `setContent` would clear the engine history and lose that boundary;
      // restoring the per-tab engine history (the tab-switch path) would clobber
      // it too. `replaceContent` preserves the existing undo stack and pushes the
      // boundary on top.
      //
      // The new content is this tab's clean baseline (the store seeds
      // `lastSavedHistoryId: 0`), so re-seed the save-tracking allocator BEFORE
      // applying: `replaceContent` fires a SYNCHRONOUS `json-change` that would
      // otherwise mark the tab dirty against the stale (pre-reload) baseline.
      if (id) {
        resetSyntheticHistory(id, newMarkdown)
      }
      withDocumentContentSwitch(() => editor.value.replaceContent(newMarkdown))
      resetCollapseIfNoSessionRecord()
      authorshipStore.handleExternalReload(currentFile.value?.pathname ?? id ?? null, newMarkdown)
      refreshEditorTocWhenReady(id)
      if (newCursor) {
        applyCursor(editor.value, newCursor)
      }
    } else {
      // Tab switch / programmatic content swap: `setContent` replaces the
      // document and clears history, so restore the real engine history (kept
      // per-tab) afterwards — preserves undo/redo on in-session tab switch. The
      // `history` in the payload is the synthetic desktop-shaped history used
      // for save tracking, not the engine history.
      // Tabs that have already been edited in WYSIWYG mode carry a serialized
      // block tree in the store. Reusing it avoids parsing the same Markdown
      // again on every return to the tab. Source-mode handoffs and external
      // reloads do not enter this branch, and invalid snapshots fall back to
      // the Markdown path.
      const reusableBlocks = isReusableBlocksSnapshot(blocks) ? blocks : null
      if (reusableBlocks) {
        recordEditorSetContent('blocks')
        // `blocks` came through Pinia and may be reactive. Give Muya the raw
        // snapshot so its document model does not retain Vue proxies.
        measureEditorActivationPhase('set-content-blocks', () =>
          withDocumentContentSwitch(() =>
            editor.value.setContent(
              toRaw(reusableBlocks),
              false,
              true,
              CONTENT_SWITCH_PROGRESSIVE_RENDER_START_DELAY_MS,
              id ?? null
            )
          )
        )
        resetCollapseIfNoSessionRecord()
      } else {
        recordEditorSetContent('markdown')
        measureEditorActivationPhase('set-content-markdown', () =>
          withDocumentContentSwitch(() =>
            editor.value.setContent(
              newMarkdown,
              false,
              true,
              CONTENT_SWITCH_PROGRESSIVE_RENDER_START_DELAY_MS,
              id ?? null
            )
          )
        )
      }
      // Tab switch swaps content without firing `json-change`, so re-seed the
      // TOC (otherwise returning to an open tab keeps the other tab's TOC).
      refreshEditorTocWhenReady(id)
      if (newCursor || isIndexCursor(muyaIndexCursor)) {
        runWhenEditorRenderCompleteUnlessUserMoved(id, (instance) => {
          if (newCursor) {
            applyCursor(instance, newCursor)
          } else {
            // Source-mode handoff for a tab the engine has no history for
            // (e.g. first interaction after load): fall back to a caret-only
            // remap. The engine runs its own synchronous setContent dance
            // internally, so restore the history after.
            withDocumentContentSwitch(() => instance.setCursorByOffset(muyaIndexCursor))
          }
        })
      }
      if (id) {
        editorRuntime.restoreCurrentHistory<EditorHistoryRevisionSnapshot>(id, (historySnapshot) => {
          if (historySnapshot.engineHistory) editor.value.setHistory(historySnapshot.engineHistory)
        })
      }
      // First activation of a tab the save-tracking allocator has never seen:
      // seed its clean baseline from the payload already held by the store.
      // For a tab that already has a tracker this is a no-op — switching back
      // must keep the existing content -> id map and must not serialize the
      // whole document just to discover that no seed is needed.
      if (id && !syntheticHistoryByTab.has(id)) {
        getSyntheticHistory(id, newMarkdown)
      }
    }
    editorLayoutReconciler?.reset(true)
    if (id && !isSourceModeHandoff) {
      const savedCollapse = headingCollapseByDocument.get(id)
      if (savedCollapse) {
        editorStore.SET_HEADING_COLLAPSE_STATE(savedCollapse)
        runWhenEditorRenderComplete(id, () => {
          applyCollapseProgrammatically(savedCollapse)
        })
      } else {
        const pathname = currentFile.value?.pathname
        if (pathname) {
          runWhenEditorRenderComplete(id, () => maybeRestoreCollapseFromDisk())
        }
      }
    }
  } else if (newCursor) {
    applyCursor(editor.value, newCursor)
  }

  if (restoresSemanticViewport) {
    // A persisted pixel offset becomes stale as images/diagrams/fonts settle.
    // Resolve the heading against the freshly rendered TOC, then reveal that
    // semantic location. If the heading disappeared, fall back to the old
    // offset/caret without jumping to an unrelated same-level heading.
    runWhenEditorRenderCompleteUnlessUserMoved(id, () => {
      refreshEditorToc(false)
      const anchorExists = editorStore.listToc.some((item) => item.slug === viewportAnchorSlug)
      if (anchorExists) {
        scrollToHeader(viewportAnchorSlug)
        container.style.visibility = 'visible'
        container.style.pointerEvents = 'auto'
      } else if (typeof scrollTop === 'number') {
        editorStore.UPDATE_ACTIVE_TOC(null)
        scrollToCords(scrollTop)
      } else {
        editorStore.UPDATE_ACTIVE_TOC(null)
        scrollToCursor(0)
      }
    })
  } else if (typeof scrollTop === 'number') {
    scrollToCords(scrollTop)
  } else {
    scrollToCursor(0)
  }

  runWhenEditorRenderComplete(id, () => markEditorCommandContextReady(id))
  runWhenEditorRenderComplete(id, () => maybeConsumePendingBrokenLinkRepair(id))

  if (typeof newMarkdown === 'string') {
    scheduleEditorMilestones(id)
  }
}

const handleInsertParagraph = (location: unknown) => {
  editor.value && editor.value.insertParagraph(location)
}

const blurEditor = () => {
  if (editor.value) {
    editor.value.blur(false, true)
  } else {
    editorHostPort.value?.blur()
  }
}

const focusEditor = () => {
  if (editor.value) {
    editor.value.focus()
  } else {
    editorHostPort.value?.focus()
  }
}

const resolveEditorCommandReadiness = (request: PendingEditorCommandReadiness): void => {
  const ed = editor.value
  const host = editorHostPort.value
  const currentDocumentId = currentFile.value?.id
  if (!ed && host) {
    if (
      !currentDocumentId ||
      request.documentId !== currentDocumentId ||
      sourceCode.value ||
      editorCompositionActive
    ) {
      request.resolve(false)
      return
    }
    const container = getScrollContainer()
    if (
      editorCommandReadyDocumentId !== currentDocumentId ||
      container?.style.visibility === 'hidden'
    ) {
      pendingEditorCommandReadiness.add(request)
      return
    }
    pendingEditorCommandReadiness.delete(request)
    request.resolve(isHostCommandReadyForFocus(host, container))
    return
  }
  if (
    !ed ||
    !currentDocumentId ||
    request.documentId !== currentDocumentId ||
    sourceCode.value ||
    editorCompositionActive
  ) {
    request.resolve(false)
    return
  }

  const container = getScrollContainer()
  if (
    editorCommandReadyDocumentId !== currentDocumentId ||
    container?.style.visibility === 'hidden'
  ) {
    pendingEditorCommandReadiness.add(request)
    return
  }

  pendingEditorCommandReadiness.delete(request)
  const activeElement = document.activeElement
  const alreadyFocused = ed.hasFocus() && !!activeElement && ed.domNode.contains(activeElement)
  if (!alreadyFocused) {
    ed.domNode.focus()
    ed.focus()
  }

  const resolvedActiveElement = document.activeElement
  request.resolve(
    ed.hasFocus() &&
    !!resolvedActiveElement &&
    ed.domNode.contains(resolvedActiveElement)
  )
}

const markEditorCommandContextReady = (documentId?: string): void => {
  if (!documentId || currentFile.value?.id !== documentId || sourceCode.value) return
  const container = getScrollContainer()
  if (container?.style.visibility === 'hidden') return

  editorCommandReadyDocumentId = documentId
  for (const request of [...pendingEditorCommandReadiness]) {
    if (request.documentId === documentId) resolveEditorCommandReadiness(request)
  }
}

const ensureEditorCommandReadiness = ({ resolve }: BusEvents['editor-command-readiness']) => {
  const documentId = currentFile.value?.id
  if (!documentId || sourceCode.value || editorCompositionActive) {
    resolve(false)
    return
  }
  resolveEditorCommandReadiness({ documentId, resolve })
}

// Focus a freshly opened/created tab's editor. The sibling `file-changed`
// handler (emitted first, while the store commits the tab switch) hides the
// editor and queues a `requestAnimationFrame` via `scrollToCords` to restore
// it, and focus() is a no-op while the container is `visibility:hidden`. Our
// rAF is registered after that restore rAF, so it runs once the editor is
// visible; then take DOM focus (the engine's `focus()` only sets the selection
// range — the contenteditable also needs focus or no caret blinks) and place
// the caret at the document start.
const focusFreshEditor = (expectedDocumentId?: string) => {
  const targetDocumentId = expectedDocumentId ?? currentFile.value?.id
  requestAnimationFrame(() => {
    if (sourceCode.value || (targetDocumentId && currentFile.value?.id !== targetDocumentId)) {
      return
    }
    const ed = editor.value
    if (!ed) {
      editorHostPort.value?.focus()
      return
    }
    ed.domNode.focus()
    const liveCursor = serializeCursor(ed.getSelection())
    if (liveCursor) {
      applyCursor(ed, liveCursor)
      return
    }
    ed.focus()
  })
}

// When a focus-trapping modal (the command palette) opens, release the editor's
// contenteditable focus first. element-plus's el-dialog restores focus to the
// previously focused element on close; restoring it into the engine's
// contenteditable while its selection is uncommitted makes the focus-trap and
// the engine's selection handling fight, freezing the renderer. Blurring up
// front removes the editor as the restore target and avoids the loop.
const handleModalOpening = () => {
  if (editor.value && editor.value.hasFocus()) {
    editor.value.blur(true, true)
  }
}

// macOS Edit → Screenshot. The main process captures the region, saves it to a
// PNG, and hands us the path. `document.execCommand('paste')` no longer fires in
// Electron 42 Chromium, so insert the saved image at the cursor through the
// engine (routing via `imageAction` → upload/folder/path).
const handleScreenShot = (filePath?: unknown) => {
  if (editor.value && typeof filePath === 'string' && filePath) {
    editor.value.pasteImage(filePath)
  }
}

const handleLanguageChanged = (newLocale?: unknown) => {
  const locale = typeof newLocale === 'string' ? newLocale : language.value
  if (editor.value) {
    const muyaLocale = getMuyaLocale(locale)
    const currentLocaleName = (editor.value as { i18n?: { lang?: string } }).i18n?.lang
    if (currentLocaleName === muyaLocale.name) {
      return
    }
    editor.value.locale(muyaLocale)
    refreshEditorToc()
  } else {
    ;(editorHostPort.value as { setLocale?: (loc: string) => void } | null)?.setLocale?.(locale)
  }
}

onMounted(() => {
  const performanceDocumentId = currentFile.value?.id
  const performanceOperationId = performanceDocumentId
    ? `document-${performanceDocumentId}`
    : 'document-initial'

  printer = new Printer()
  const ele = editorRef.value
  if (!ele) return
  beginEditorPerformanceOperation(performanceDocumentId)

  // Register the engine UI plugins once per renderer process (see
  // `muyaPluginsRegistered`). The image-edit tool receives the desktop's image
  // callbacks; LinkTools receives the ctrl/cmd-click jump handler.
  if (!muyaPluginsRegistered) {
    muyaPluginsRegistered = true
    Muya.use(TableChessboard)
    Muya.use(ParagraphQuickInsertMenu)
    Muya.use(CodeBlockLanguageSelector)
    Muya.use(EmojiSelector)
    Muya.use(ImagePathPicker)
    Muya.use(ImageEditTool, {
      imageAction: muyaImageAction,
      imagePathPicker,
      imagePathAutoComplete
    })
    Muya.use(ImageResizeBar)
    Muya.use(ImageToolBar)
    // Muya.use registers plugins globally once per renderer process. Route
    // link requests through the active editor's existing scoped bus listener
    // rather than capturing the first mounted component's modal controller.
    Muya.use(InlineFormatToolbar, {
      requestLink: () => {
        bus.emit('format', 'link')
        return true
      }
    })
    Muya.use(ParagraphFrontButton)
    Muya.use(ParagraphFrontMenu)
    Muya.use(PreviewToolBar)
    Muya.use(LinkTools, {
      jumpClick
    })
    Muya.use(FootnoteTool)
    Muya.use(TableColumnToolbar)
    Muya.use(TableDragBar)
    Muya.use(TableRowColumMenu)
  }

  const handleEditorImageDecoded = (evidence: IImageDecodedEvidence): void => {
    if (documentContentSwitching) return
    loadAuthorImageDimensions().then(
      ({ computeSnapshotHash, extractAuthorImageReferencesFromMarkdown, matchDecodedEvidenceToRef, normalizeSourceIdentityUrl }) => {
        const file = currentFile.value
        const pathname = (file as unknown as { pathname?: string } | null)?.pathname ?? null
        const normalizedUrl = normalizeSourceIdentityUrl(evidence.sourceUrl)
        const markdown = editor.value
          ? getCurrentRevisionMarkdownSnapshot()
          : (file?.markdown ?? '')
        const refs = markdown
          ? extractAuthorImageReferencesFromMarkdown(markdown, (raw) =>
            normalizeSourceIdentityUrl(resolveLocalImageSrc(raw))
          )
          : []
        const snapshotHash = markdown ? computeSnapshotHash(markdown) : null
        const matched = matchDecodedEvidenceToRef(evidence, refs)
        if (!matched) return
        window.pdfPreview?.recordImageDimension?.({
          documentPath: pathname,
          ephemeralDocId: file?.id,
          snapshotHash,
          origin: 'editor',
          occurrenceKey: matched.occurrenceKey,
          syntaxKind: matched.syntaxKind,
          rawSrc: matched.rawSrc,
          sourceIdentity: matched.sourceIdentity || normalizedUrl,
          ...(matched.refLabel !== undefined ? { refLabel: matched.refLabel } : {}),
          declaredWidth: matched.declaredWidth ?? evidence.width ?? null,
          declaredHeight: matched.declaredHeight ?? evidence.height ?? null,
          blockContainerKind: matched.blockContainerKind,
          prevContext: matched.prevContext,
          nextContext: matched.nextContext,
          naturalWidth: evidence.naturalWidth,
          naturalHeight: evidence.naturalHeight
        })
      }
    ).catch(() => {})
  }

  const options: Record<string, unknown> = {
    focusMode: focus.value,
    markdown: props.markdown,
    locale: getMuyaLocale(language.value),
    preferLooseListItem: preferLooseListItem.value,
    autoPairBracket: autoPairBracket.value,
    autoPairMarkdownSyntax: autoPairMarkdownSyntax.value,
    trimUnnecessaryCodeBlockEmptyLines: trimUnnecessaryCodeBlockEmptyLines.value,
    autoPairQuote: autoPairQuote.value,
    bulletListMarker: bulletListMarker.value,
    orderListDelimiter: orderListDelimiter.value,
    tabSize: tabSize.value,
    fontSize: fontSize.value,
    lineHeight: lineHeight.value,
    paragraphSpacing: paragraphSpacing.value,
    editorFontFamily: resolveEditorFont(editorFontFamily.value),
    codeFontSize: codeFontSize.value,
    codeFontFamily: resolveCodeFont(codeFontFamily.value),
    wrapCodeBlocks: wrapCodeBlocks.value,
    codeBlockLineNumbers: codeBlockLineNumbers.value,
    listIndentation: listIndentation.value,
    frontmatterType: frontmatterType.value,
    hideFrontmatter: Boolean(props.hideFrontmatter),
    superSubScript: superSubScript.value,
    footnote: footnote.value,
    katexMacros: katexMacros.value,
    disableHtml: !isHtmlEnabled.value,
    virtualizeLargeDocuments: true,
    isGitlabCompatibilityEnabled: isGitlabCompatibilityEnabled.value,
    hideQuickInsertHint: hideQuickInsertHint.value,
    hideLinkPopup: hideLinkPopup.value,
    showImageCaption: showImageCaption.value,
    fallbackImageCaptionToAlt: fallbackImageCaptionToAlt.value,
    shouldBlockRemoteImage: (src: string) =>
      editorStore.isRemoteImageBlockedForTab(currentFile.value?.id, src),
    autoCheck: autoCheck.value,
    autoNumberingHeadings: editorAutoNumberingHeadings.value === true,
    sequenceTheme: sequenceTheme.value,
    plantumlServer: preferencesStore.plantumlServer,
    externalDiagramRenderer: diagramCliService
      ? (req: { type: 'd2' | 'plantuml' | 'typst'; source: string; refreshProbe?: boolean }) =>
          diagramCliService.renderExternal(req)
      : undefined,
    externalDiagramUiLabels: {
      cliMissingHint: (cli: string) => t('diagram.cliMissing', { cli }),
      installGuide: t('diagram.installGuide'),
      recheck: t('diagram.recheck'),
      rechecking: t('diagram.rechecking'),
      compileFailed: (cli: string) => t('diagram.compileFailed', { cli }),
      stderrDetailsTitle: t('diagram.stderr')
    },
    openExternalUrl: (url: string) => {
      window.electron.shell.openExternal(url)
    },
    spellcheckEnabled: spellcheckerEnabled.value,
    spellcheckHideMarks: spellcheckerNoUnderline.value,
    readOnly: Boolean(currentFile.value?.isReadOnly),
    // Resolve the OS clipboard to a local file path on paste (image-from-file).
    clipboardFilePath: guessClipboardFilePath,
    // Read the OS clipboard's plain text for "Paste as Plain Text" (execCommand('paste') no longer fires).
    clipboardText: () => window.electron.clipboard.readText(),
    confirmTableOverwrite: requestTablePasteOverwrite,
    confirmTableResize: requestTableResizeConfirm,
    notifyTablePasteFallback,
    // Image-persist callbacks read by the engine's clipboard + drag-drop handlers
    // from `muya.options.*` (distinct from the ImageEditTool plugin option above).
    // Without these, local-file drag-drop, screenshot/binary clipboard paste, and
    // copy-to-assets on a pasted image file silently no-op or insert raw paths.
    imageAction: muyaImageAction,
    getPathForFile: (file: File) => window.electron.webUtils.getPathForFile(file),
    onImageDecoded: (evidence: IImageDecodedEvidence) => {
      handleEditorImageDecoded(evidence)
    }
  }

  if (getApplicationAppearance(theme.value) === 'dark') {
    Object.assign(options, {
      mermaidTheme: 'dark',
      vegaTheme: 'dark'
    })
  } else {
    Object.assign(options, {
      mermaidTheme: 'default',
      vegaTheme: 'latimes'
    })
  }

  // `markRaw` keeps Vue from wrapping the Muya instance in a reactive Proxy.
  // The engine stores live DOM nodes and block-tree references and patches the
  // DOM via snabbdom; proxying them silently breaks identity checks so the
  // document tree never renders.
  if (activeKernel === 'inkivaya') {
    const host = markRaw(createEditorHost('inkivaya'))
    host.mount(ele, String(options.markdown ?? ''), {
      readOnly: Boolean(options.readOnly),
      spellcheckEnabled: Boolean(options.spellcheckEnabled),
      autoPairBracket: Boolean(options.autoPairBracket),
      autoPairMarkdownSyntax: Boolean(options.autoPairMarkdownSyntax),
      autoPairQuote: Boolean(options.autoPairQuote),
      autoCheck: Boolean(options.autoCheck),
      wrapCodeBlocks: Boolean(options.wrapCodeBlocks),
      codeBlockLineNumbers: Boolean(options.codeBlockLineNumbers),
      operationId: performanceOperationId
    })
    ;(host as { setCopyAnchorHandler?: (fn: (slug: string) => void) => void }).setCopyAnchorHandler?.(
      (key: string) => {
        editorStore.copyGithubSlug(key)
      }
    )
    ;(host as { setLocale?: (loc: string) => void }).setLocale?.(language.value)
    editorHostPort.value = host
    activeEditorHost.value = host
    activeInkivayaTabId = currentFile.value?.id ?? null
    ele.classList.toggle('mu-focus-mode', Boolean(focus.value))
    applyInkivayaTypographyVars(ele)
    setEditorWidth(editorLineWidth.value)
    updateEdgeWidthGeometry()
    disposeInkivayaSelectionListener?.()
    disposeInkivayaSelectionListener = host.on('selection-change', (payload) => {
      if (sourceCode.value) return
      if (typewriterFollow.shouldFollow() && !editorCompositionActive) {
        const y = getCursorY()
        if (y != null) {
          scrollCaretToTypewriterReference(y, 100)
        }
      }
      syncInkivayaSelectionMenuState()
      if (payload.utf16Start === payload.utf16End) return
      const selected = host.getSelectedText?.() ?? ''
      if (selected) {
        editorStore.SEARCH({ matches: [], index: -1, value: selected })
      }
    })
    if (activeInkivayaTabId) {
      resetSyntheticHistory(activeInkivayaTabId, String(options.markdown ?? ''))
    }
    inkivayaHostSync?.dispose()
    inkivayaHostSync = bindInkivayaHostToStore({
      host,
      getCurrentFileId: () => currentFile.value?.id,
      onContentChange: (payload) => {
        editorStore.LISTEN_FOR_CONTENT_CHANGE(payload)
        syncAiReviewFingerprint(payload.markdown)
      },
      onUpdateToc: (toc, force) => {
        editorStore.UPDATE_TOC(toc, force)
        tocScrollSync?.update(visibleTocItems())
      },
      computeWordCount: (markdown) =>
        muyaWordCount(markdown, { excludeFrontmatter: wordCountExcludeFrontmatter.value }),
      buildHistory: (id, markdown) =>
        makeSyntheticHistory(id, markdown, editorRuntime.currentRevision(id))
    })
    const mountSeq = ++liveTabBridgeMountSeq
    liveTabBridgeConsumer?.dispose()
    liveTabBridgeConsumer = null
    aiStreamSlotManager?.dispose()
    aiStreamSlotManager = null
    Promise.all([
      import('@/editor/ai/aiStreamSlot'),
      import('@/editor/ai/liveTabBridgeConsumer')
    ])
      .then(([{ AiStreamSlotManager }, consumerMod]) => {
        if (mountSeq !== liveTabBridgeMountSeq || !editorHostPort.value) {
          return
        }
        computeDocFingerprintFn = consumerMod.computeLiveTabDocFingerprint
        syncAiReviewFingerprint()
        const slotManager = new AiStreamSlotManager({
          overlayRoot: ele,
          onStateChange: () => {
            aiReviewActiveStreams.value = aiStreamSlotManager?.getActiveStreams() ?? []
          }
        })
        aiStreamSlotManager = slotManager
        if (windowAiBridge) {
          liveTabBridgeConsumer = consumerMod.createLiveTabBridgeConsumer({
            transport: windowAiBridge,
            getActiveDocPath: () => currentFile.value?.pathname ?? null,
            getHost: () => editorHostPort.value,
            slotManager,
            isReadOnly: () => Boolean(currentFile.value?.isReadOnly),
            onStagedProposal: () => {
              aiReviewRefreshToken.value += 1
            }
          })
        }
      })
      .catch((error) => {
        console.error('[ai-bridge] Failed to lazy-load live tab bridge consumer:', error)
      })
    if (inkivayaCompositionEndEl && inkivayaCompositionEndHandler) {
      inkivayaCompositionEndEl.removeEventListener('compositionend', inkivayaCompositionEndHandler, true)
      inkivayaCompositionEndEl.removeEventListener('beforeinput', handleTypewriterBeforeInput, true)
      for (const eventName of editorInteractionEvents) {
        inkivayaCompositionEndEl.removeEventListener(eventName, markExplicitEditorInteraction, true)
      }
    }
    inkivayaCompositionEndEl = ele
    inkivayaCompositionEndHandler = () => {
      liveTabBridgeConsumer?.flushImeQueue()
    }
    ele.addEventListener('compositionend', inkivayaCompositionEndHandler, true)
    ele.addEventListener('beforeinput', handleTypewriterBeforeInput, true)
    for (const eventName of editorInteractionEvents) {
      ele.addEventListener(eventName, markExplicitEditorInteraction, true)
    }
    if (inkivayaEditContextEl && inkivayaTextUpdateHandler) {
      inkivayaEditContextEl.removeEventListener('textupdate', inkivayaTextUpdateHandler)
    }
    const maybeEditContext = (ele as HTMLElement & { editContext?: EventTarget | null }).editContext
    if (maybeEditContext && typeof maybeEditContext.addEventListener === 'function') {
      inkivayaEditContextEl = maybeEditContext
      inkivayaTextUpdateHandler = () => {
        if (typewriter.value && !editorCompositionActive) {
          typewriterFollow.resumeFromInput()
          scrollTypewriterToCursor(100)
        }
      }
      maybeEditContext.addEventListener('textupdate', inkivayaTextUpdateHandler)
    }
    registerBusHandler('undo', handleUndo)
    registerBusHandler('redo', handleRedo)
    registerBusHandler('renumberFootnotes', handleRenumberFootnotes)
    registerBusHandler('export', handleExport)
    registerBusHandler('export-again', handleExportAgain)
    registerBusHandler('pdf-export-saved', handlePdfExportSaved)
    registerBusHandler('long-png-estimate-request', handleLongPngEstimateRequest)
    registerBusHandler('print-service-clearup', handlePrintServiceClearup)
    registerBusHandler('selectAll', handleSelectAll)
    registerBusHandler('copyAsPlainText', handleCopyPaste)
    registerBusHandler('copyAsRich', handleCopyPaste)
    registerBusHandler('copyAsMarkdown', handleCopyPaste)
    registerBusHandler('copyAsHtml', handleCopyPaste)
    registerBusHandler('pasteAsPlainText', handleCopyPaste)
    registerBusHandler('paragraph', handleEditParagraph)
    registerBusHandler('duplicate', handleParagraph)
    registerBusHandler('createParagraph', handleParagraph)
    registerBusHandler('deleteParagraph', handleParagraph)
    registerBusHandler('format', handleInlineFormat)
    registerBusHandler('searchValue', handleSearch)
    registerBusHandler('replaceValue', handReplace)
    registerBusHandler('find-action', handleFindAction)
    disposeInkivayaCollapseListener?.()
    const collapseHost = getInkivayaCollapseHost()
    disposeInkivayaCollapseListener = collapseHost?.onHeadingCollapseChange?.((state) => {
      handleHeadingCollapseStateChange(state)
    }) ?? null
    beginCollapseActivation()
    editorStore.SET_HEADING_COLLAPSE_STATE(collapseHost?.getHeadingCollapseState?.() ?? [])
    maybeRestoreCollapseFromDisk()
    tocScrollSync?.destroy()
    tocScrollSync = createTocScrollSync(
      ele,
      (slug) => {
        editorStore.UPDATE_ACTIVE_TOC(slug)
      },
      40,
      documentGeometry.getBlockOffset
    )
    tocScrollSync.update(visibleTocItems())
    tocScrollSync.attach()
    editorLayoutReconciler?.destroy()
    editorLayoutReconciler = createEditorLayoutReconciler(ele, {
      getScrollOwner: documentGeometry.getScrollOwner,
      onChange: (changes) => {
        schedulePendingScrollRestoreCheck()
        tocScrollSync?.reconcile(changes)
      }
    })
    registerBusHandler('file-changed', handleFileChange)
    registerBusHandler('batch-replace-rebaseline-tab', ({ id, markdown }) => {
      if (!id || typeof markdown !== 'string') return
      resetSyntheticHistory(id, markdown)
    })
    registerBusHandler('scroll-to-header', scrollToHeader)
    registerBusHandler('view:toggle-section-fold', handleToggleSectionFold)
    registerBusHandler('view:fold-all', handleFoldAllSections)
    registerBusHandler('view:unfold-all', handleUnfoldAllSections)
    registerBusHandler('view:set-heading-collapsed', handleSetHeadingCollapsed)
    registerBusHandler('language-changed', handleLanguageChanged)
    registerBusHandler('toc:reorder-section', handleReorderHeadingSection)
    registerBusHandler('document-intelligence-repair-link', handleBrokenLinkRepair)
    registerBusHandler('navigate-document-fragment', navigateDocumentFragment)
    registerBusHandler('editor-focus', focusEditor)
    const onInkivayaLinkShortcut = (ev: KeyboardEvent): void => {
      if (
        !sourceCode.value &&
        !editor.value &&
        (ev.metaKey || ev.ctrlKey) &&
        !ev.altKey &&
        !ev.shiftKey &&
        ev.key.toLowerCase() === 'k'
      ) {
        if (openLinkCompletion()) {
          ev.preventDefault()
          ev.stopPropagation()
        }
      }
    }
    ele.addEventListener('keydown', onInkivayaLinkShortcut)
    const prevDisposeSel = disposeInkivayaSelectionListener
    disposeInkivayaSelectionListener = () => {
      ele.removeEventListener('keydown', onInkivayaLinkShortcut)
      prevDisposeSel?.()
    }
    registerBusHandler('editor-blur', blurEditor)
    registerBusHandler('editor-command-readiness', ensureEditorCommandReadiness)
    registerBusHandler('flush-active-editor', () => { inkivayaHostSync?.flush() })
    registerBusHandler('flush-active-editor-for-save', () => { inkivayaHostSync?.flush() })
    registerBusHandler('flush-active-editor-for-tab-switch', () => { inkivayaHostSync?.flush() })
    if (isRendererBenchModeEnabled()) {
      disposeInkivaBenchHook?.()
      disposeInkivaBenchHook = attachInkivaBenchHook({ host, container: ele })
    }
    inkivayaFloatTools?.dispose()
    inkivayaFloatTools = attachInkivayaFloatTools({
      container: ele,
      host,
      isReadOnly: () => Boolean(currentFile.value?.isReadOnly),
      onJumpClick: jumpClick
    })
    inkivayaTableTools?.dispose()
    inkivayaTableTools = attachInkivayaTableTools({
      container: ele,
      host,
      getEngine: () =>
        ((host as { getInkivayaEditor?: () => unknown }).getInkivayaEditor?.() ??
          null) as InkivayaTableEngine | null,
      isReadOnly: () => Boolean(currentFile.value?.isReadOnly),
      confirmTableOverwrite: requestTablePasteOverwrite,
      confirmTableResize: requestTableResizeConfirm
    })
    const openInkivayaImagePreview = (url: string) => {
      if (imageViewer) {
        imageViewer.destroy()
      }
      if (imageViewerRef.value) {
        imageViewer = new SimpleImageViewer(imageViewerRef.value, { url })
        setImageViewerVisible(true)
      }
    }
    inkivayaImageTools?.dispose()
    inkivayaImageTools = attachInkivayaImageTools({
      container: ele,
      host,
      isReadOnly: () => Boolean(currentFile.value?.isReadOnly),
      getDirname: () => window.DIRNAME || '',
      isRemoteImageBlocked: (imgSrc: string) =>
        editorStore.isRemoteImageBlockedForTab(currentFile.value?.id, imgSrc),
      onRemoteImageBlocked: (item) => {
        const tabId = currentFile.value?.id
        if (!tabId) return
        editorStore.recordBlockedRemoteImage(tabId, item)
      },
      showImageCaption: () => Boolean(showImageCaption.value),
      fallbackImageCaptionToAlt: () => Boolean(fallbackImageCaptionToAlt.value),
      onPreviewImage: openInkivayaImagePreview,
      onImageDecoded: handleEditorImageDecoded
    })
    inkivayaDiagramTools?.dispose()
    inkivayaDiagramTools = attachInkivayaDiagramTools({
      container: ele,
      getPlantumlServer: () => preferencesStore.plantumlServer || 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => (getApplicationAppearance(theme.value) === 'dark' ? 'dark' : 'default'),
      onDiagramSettled: () => {
        const pending = pendingInkivayaScrollRestore
        if (pending && currentFile.value?.id === pending.id) {
          ele.scrollTop = pending.target
          if (ele.scrollTop >= pending.target - 2) {
            pending.cancel()
          }
        }
      }
    })
    inkivayaCodeHighlight?.dispose()
    inkivayaCodeHighlight = attachInkivayaCodeHighlight({
      container: ele
    })
    // Ensure multi-language native spellchecker is initialized on Inkivaya too.
    spellchecker?.deactivateSpellchecker?.()
    spellchecker = new SpellChecker(
      spellcheckerEnabled.value,
      spellcheckerLanguages.value.length > 0 ? spellcheckerLanguages.value : spellcheckerLanguage.value
    )
    disposeInkivayaScrollListener?.()
    const onInkivayaScroll = () => {
      if (pendingInkivayaScrollRestore) return
      const tabId = currentFile.value?.id
      if (!tabId) return
      inkivayaTabScrollTop.set(tabId, ele.scrollTop)
      scheduleScrollPositionPersistence(tabId, ele.scrollTop)
    }
    document.addEventListener('keyup', keyup)
    ele.addEventListener('scroll', onInkivayaScroll, { passive: true })
    disposeInkivayaScrollListener = () => {
      ele.removeEventListener('scroll', onInkivayaScroll)
    }
    setPdfPreviewContentProvider(handleExportPreviewRequest)
    import('@/components/exportSettings/htmlInspect').then(
      ({ setHtmlExportMarkdownProvider }) => setHtmlExportMarkdownProvider(getCurrentRevisionMarkdownSnapshot)
    ).catch(() => {})
    if (window.electron?.process?.env?.PERF_TESTING === 'true') {
      ;(
        globalThis as typeof globalThis & { __inkiva_pdf_preview_ready__?: boolean }
      ).__inkiva_pdf_preview_ready__ = true
    }
    markEditorCommandContextReady(currentFile.value?.id)
    focusFreshEditor(currentFile.value?.id)
    if (currentFile.value?.viewportAnchorSlug) {
      const documentId = currentFile.value.id
      const anchorSlug = currentFile.value.viewportAnchorSlug
      runWhenEditorRenderCompleteUnlessUserMoved(documentId, () => {
        refreshEditorToc(false)
        if (editorStore.listToc.some((item) => item.slug === anchorSlug)) {
          scrollToHeader(anchorSlug)
        } else {
          editorStore.UPDATE_ACTIVE_TOC(null)
          scrollToCords(currentFile.value?.scrollTop ?? 0)
        }
      })
    }
    scheduleEditorMilestones(performanceDocumentId, true)
    return
  }

  const muya = markRaw(measureEditorActivationPhase('muya-constructor', () => new Muya(ele, options)))
  // The new engine requires an explicit init() after construction (it builds
  // the document tree and instantiates the registered UI plugins).
  rendererPerformance.mark('muya_init_start', {
    phase: 'document-open',
    operationId: performanceOperationId,
    documentId: performanceDocumentId
  })
  measureEditorActivationPhase('muya-init', () =>
    measureEditorActivationPhase('muya-editor-core-init', () => muya.initEditorCore(false))
  )
  // "Editable" must include transient interaction receivers whose triggering
  // event cannot be reconstructed later. Quick Insert listens for the opening
  // `/`, ImageEditTool listens for the one-shot image-selector event, and
  // LinkTools listens for the one-shot link-tools event. Keep these receivers
  // ready before user input/commands are accepted; all remaining UI plugins stay
  // deferred behind the editable milestone.
  measureEditorActivationPhase('muya-critical-ui-init', () => {
    muya.initUiPlugin(ParagraphQuickInsertMenu.pluginName)
    muya.initUiPlugin(ImageEditTool.pluginName)
    muya.initUiPlugin(LinkTools.pluginName)
  })
  rendererPerformance.measure('muya_init_end', 'muya_init_start', {
    phase: 'document-open',
    operationId: performanceOperationId,
    documentId: performanceDocumentId
  })
  editor.value = muya
  const muyaContainer = muya.domNode ?? ele
  const muyaHost = markRaw(MuyaHostAdapter.adoptMountedInstance(muya, muyaContainer))
  editorHostPort.value = muyaHost
  if (isRendererBenchModeEnabled()) {
    disposeInkivaBenchHook?.()
    disposeInkivaBenchHook = attachInkivaBenchHook({ host: muyaHost, container: muyaContainer })
  }
  muya.eventCenter.on('remote-image-blocked', (payload: unknown) => {
    const tabId = currentFile.value?.id
    if (!tabId || !payload || typeof payload !== 'object') return
    const item = payload as { src?: unknown; alt?: unknown; host?: unknown }
    if (typeof item.src !== 'string' || !item.src) return
    editorStore.recordBlockedRemoteImage(tabId, {
      src: item.src,
      ...(typeof item.alt === 'string' && item.alt ? { alt: item.alt } : {}),
      host: typeof item.host === 'string' && item.host ? item.host : item.src
    })
  })
  muya.eventCenter.on('image-asset-action', (payload: unknown) => {
    handleImageAssetAction(payload).catch(() => undefined)
  })
  muya.eventCenter.on('image-contextmenu', (payload: unknown) => {
    handleImageContextMenu(payload)
  })
  watch(
    () => Boolean(currentFile.value?.isReadOnly),
    (isReadOnly) => {
      editor.value?.setReadOnly(isReadOnly)
    },
    { immediate: true }
  )
  runWhenEditorRenderComplete(currentFile.value?.id, () => {
    markEditorCommandContextReady(currentFile.value?.id)
  })
  // The first document's content is set via constructor options, so no
  // `file-loaded` / `setMarkdownToEditor` runs for it — seed its TOC here.
  refreshEditorTocWhenReady(currentFile.value?.id)
  if (currentFile.value?.viewportAnchorSlug) {
    const documentId = currentFile.value.id
    const anchorSlug = currentFile.value.viewportAnchorSlug
    runWhenEditorRenderCompleteUnlessUserMoved(documentId, () => {
      refreshEditorToc(false)
      if (editorStore.listToc.some((item) => item.slug === anchorSlug)) {
        scrollToHeader(anchorSlug)
      } else {
        editorStore.UPDATE_ACTIVE_TOC(null)
        scrollToCords(currentFile.value?.scrollTop ?? 0)
      }
    })
  }

  // Seed the save-tracking baseline from Muya's normalized serialization so
  // undo/redo compares against the engine's own representation. Keep the clean
  // revision's authoritative Markdown as the exact store/disk source; otherwise
  // merely entering source mode would rewrite formatting such as table spacing.
  if (currentFile.value?.id) {
    const id = currentFile.value.id
    const revision = editorRuntime.currentRevision(id)
    const normalizedMarkdown = serializeEditorMarkdown(muya)
    getSyntheticHistory(id, normalizedMarkdown)
    editorRuntime.seedMarkdown(id, revision, currentFile.value.markdown)
  }

  const container = getScrollContainer()!

  for (const eventName of editorInteractionEvents) {
    container.addEventListener(eventName, markExplicitEditorInteraction, true)
  }

  const inputParseStartEvents = ['beforeinput', 'compositionend', 'paste'] as const
  for (const eventName of inputParseStartEvents) {
    container.addEventListener(eventName, inputParseProbe.begin, true)
  }
  container.addEventListener('beforeinput', handleTypewriterBeforeInput, true)
  container.addEventListener('compositionstart', markEditorCompositionStart, true)
  container.addEventListener('compositionend', markEditorCompositionEnd, true)

  // Cache top-level heading positions for active-TOC highlighting. The sync
  // reads layout only during outline/DOM rebuilds; scroll events use a binary
  // search over the cache so diagram nodes and large documents do not trigger
  // a forced layout per event.
  tocScrollSync = createTocScrollSync(
    container,
    (slug) => {
      editorStore.UPDATE_ACTIVE_TOC(slug)
    },
    40,
    documentGeometry.getBlockOffset
  )
  tocScrollSync.update(visibleTocItems())

  const activatePostPaintGeometry = (): void => {
    tocScrollSync?.attach()
    // Reconcile asynchronous block geometry at the editor's direct-child
    // boundary only after editable. Fresh-DOM geometry reads otherwise force
    // Chromium to synchronously lay out the full activation surface.
    editorLayoutReconciler = createEditorLayoutReconciler(container, {
      // Render Surface 2.0 owns scroll anchoring while large-document
      // virtualization is active. The desktop layout reconciler must still
      // observe geometry for TOC/tab restoration, but must not compete with
      // Muya by writing scrollTop on diagram/image/table resize.
      getScrollOwner: documentGeometry.getScrollOwner,
      onChange: (changes) => {
        schedulePendingScrollRestoreCheck()
        tocScrollSync?.reconcile(changes)
      }
    })
  }

  // Listen for language changes and update the engine locale.
  registerBusHandler('language-changed', handleLanguageChanged)

  // Create spell check wrapper and enable spell checking if preferred.
  spellchecker = new SpellChecker(
    spellcheckerEnabled.value,
    spellcheckerLanguages.value.length > 0 ? spellcheckerLanguages.value : spellcheckerLanguage.value
  )

  // Register command palette entry for switching spellchecker language.
  switchLanguageCommand = new SpellcheckerLanguageCommand(spellchecker)
  const spellcheckerLanguageCommand = switchLanguageCommand
  bus.emit('cmd::register-command', spellcheckerLanguageCommand)

  if (typewriter.value) {
    scrollTypewriterToCursor()
  }

  // listen for bus events.
  registerBusHandler('file-loaded', setMarkdownToEditor)
  registerBusHandler('invalidate-image-cache', handleInvalidateImageCache)
  registerBusHandler('undo', handleUndo)
  registerBusHandler('redo', handleRedo)
  registerBusHandler('renumberFootnotes', handleRenumberFootnotes)
  registerBusHandler('formatCjkMarkdown', handleFormatCjkMarkdown)
  registerBusHandler('editor:transform-text', handleTransformText)
  registerBusHandler('selectAll', handleSelectAll)
  registerBusHandler('export', handleExport)
  registerBusHandler('export-again', handleExportAgain)
  registerBusHandler('pdf-export-saved', handlePdfExportSaved)
  registerBusHandler('long-png-estimate-request', handleLongPngEstimateRequest)
  registerBusHandler('print-service-clearup', handlePrintServiceClearup)
  registerBusHandler('paragraph', handleEditParagraph)
  registerBusHandler('format', handleInlineFormat)
  registerBusHandler('searchValue', handleSearch)
  registerBusHandler('replaceValue', handReplace)
  registerBusHandler('find-action', handleFindAction)
  registerBusHandler('insert-image', insertImage)
  registerBusHandler('image-uploaded', handleUploadedImage)
  registerBusHandler('file-changed', handleFileChange)
  registerBusHandler('batch-replace-rebaseline-tab', ({ id, markdown }) => {
    if (!id || typeof markdown !== 'string') return
    resetSyntheticHistory(id, markdown)
  })
  registerBusHandler('document-intelligence-repair-link', handleBrokenLinkRepair)
  registerBusHandler('flush-active-editor', flushActiveEditor)
  registerBusHandler('flush-active-editor-for-save', flushActiveEditorForSave)
  registerBusHandler('flush-active-editor-for-tab-switch', flushActiveEditorForTabSwitch)
  registerBusHandler('editor-blur', blurEditor)
  registerBusHandler('editor-focus', focusEditor)
  registerBusHandler('editor-command-readiness', ensureEditorCommandReadiness)
  registerBusHandler('copyAsPlainText', handleCopyPaste)
  registerBusHandler('copyAsRich', handleCopyPaste)
  registerBusHandler('copyAsMarkdown', handleCopyPaste)
  registerBusHandler('copyAsHtml', handleCopyPaste)
  registerBusHandler('pasteAsPlainText', handleCopyPaste)
  registerBusHandler('duplicate', handleParagraph)
  registerBusHandler('createParagraph', handleParagraph)
  registerBusHandler('deleteParagraph', handleParagraph)
  registerBusHandler('insertParagraph', handleInsertParagraph)
  registerBusHandler('scroll-to-header', scrollToHeader)
  registerBusHandler('navigate-document-fragment', navigateDocumentFragment)
  registerBusHandler('navigate-document-line', navigateDocumentLine)
  registerBusHandler('split-sync-scroll-wysiwyg', ({ ratio }) => {
    if (!layoutStore.splitEditor || layoutStore.splitMode !== 'wysiwyg-source') return
    const container = editorRef.value
    if (!container) return
    container.scrollTop = SplitScrollSyncLock.computeScrollTopFromRatio(
      ratio,
      container.scrollHeight,
      container.clientHeight
    )
  })
  registerBusHandler('split-sync-to-wysiwyg', ({ id, markdown }) => {
    if (!layoutStore.splitEditor || layoutStore.splitMode !== 'wysiwyg-source') return
    const instance = editor.value
    if (!instance || !currentFile.value || currentFile.value.id !== id) return
    if (currentFile.value.isReadOnly) return
    if (currentFile.value.markdown === markdown) return
    suppressEditorMutationRecording = true
    try {
      instance.setContent(markdown)
    } finally {
      suppressEditorMutationRecording = false
    }
    const revision = editorRuntime.currentRevision(id)
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id,
      revision,
      markdown,
      preserveTrailingNewlines: true
    })
  })
  registerBusHandler('git:revert-hunk-markdown', ({ documentId, markdown }) => {
    if (!currentFile.value || currentFile.value.id !== documentId) return
    if (currentFile.value.isReadOnly) return
    applyHostMarkdown(editorHostPort.value, editor.value, markdown)
  })
  registerBusHandler('preflight-apply-markdown', ({ documentId, markdown }) => {
    if (!currentFile.value || currentFile.value.id !== documentId) return
    if (currentFile.value.isReadOnly) return
    if (sourceCode.value) {
      editorStore.LISTEN_FOR_CONTENT_CHANGE({
        id: documentId,
        revision: editorRuntime.currentRevision(documentId),
        markdown,
        preserveTrailingNewlines: true
      })
      return
    }
    applyHostMarkdown(editorHostPort.value, editor.value, markdown)
  })

  const commandCenterStore = useCommandCenterStore()
  commandCenterStore.REGISTER_COMMAND({
    id: 'edit.goto-line',
    description: t('gotoLine.commandTitle'),
    execute: async () => {
      if (currentFile.value) {
        gotoLineVisible.value = true
      }
    }
  })
  commandCenterStore.REGISTER_COMMAND({
    id: 'view.toggle-authorship-review',
    description: t('authorship.toggleCommand'),
    execute: async () => {
      if (currentFile.value) {
        authorshipStore.toggleReviewDrawer()
      }
    }
  })
  window.addEventListener('keydown', handleGlobalGotoLineKeydown, false)
  window.addEventListener('blur', handleWindowBlurForViewState, false)
  window.addEventListener('beforeunload', handleWindowBlurForViewState, false)
  editorRef.value?.addEventListener('paste', handlePassiveAiPasteCheck, true)
  registerBusHandler('scroll-to-anchor-element', scrollToAnchorElement)
  registerBusHandler('locate-export-image-in-editor', ({ index, alt, displayName }) => {
    const muya = editor.value
    if (sourceCode.value || !muya || !currentFile.value) return
    loadAuthorImageDimensions().then(({ pickAuthorImageLocation }) => {
      const target = pickAuthorImageLocation(getCurrentRevisionMarkdownSnapshot(), {
        index,
        alt,
        displayName
      })
      if (!target) return
      const pos = { line: target.line, ch: target.ch }
      applyCursor(muya, { anchor: pos, focus: pos })
      const activeDom = muya.editor?.activeContentBlock?.domNode
      if (activeDom instanceof Element) {
        muya.revealElementTarget(activeDom)
        scrollElementIntoView(activeDom)
      }
      muya.focus?.()
    }).catch(() => {})
  })
  registerBusHandler('screenshot-captured', handleScreenShot)
  registerBusHandler('show-command-palette', handleModalOpening)
  registerBusHandler('switch-spellchecker-language', switchSpellcheckLanguage)
  registerBusHandler('open-command-spellchecker-switch-language', openSpellcheckerLanguageCommand)
  registerBusHandler('replace-misspelling', replaceMisspelling)
  registerBusHandler('view:toggle-section-fold', handleToggleSectionFold)
  registerBusHandler('view:fold-all', handleFoldAllSections)
  registerBusHandler('view:unfold-all', handleUnfoldAllSections)
  registerBusHandler('view:set-heading-collapsed', handleSetHeadingCollapsed)
  registerBusHandler('toc:reorder-section', handleReorderHeadingSection)
  registerBusHandler('view:navigate-back', () => {
    handleNavigateHistory('back').catch(() => undefined)
  })
  registerBusHandler('view:navigate-forward', () => {
    handleNavigateHistory('forward').catch(() => undefined)
  })

  // The engine emits a low-level `json-change` on every document mutation. Keep
  // the input callback to classification, dirty-revision allocation, and
  // scheduling only. Markdown/history/AST serialization is deferred for text
  // input and only flushed synchronously for structural work or an explicit
  // boundary such as save/tab switch.
  editor.value.on('readonly-blocked', () => {
    editorStore.NOTIFY_READ_ONLY_BLOCKED()
  })

  editor.value.on('muya-diagram-zoom', (payload: { src?: string; alt?: string; diagramType?: string }) => {
    if (payload?.src) {
      openImageLightbox(payload.src, payload.alt ?? '', true, payload.diagramType ?? '')
    }
  })

  editor.value.on('json-change', (change: MuyaChange = {}) => {
    // Muya emits json-change synchronously while handling beforeinput. This
    // probe records the actual synchronous input-to-model boundary; it never
    // estimates parsing from a timer or a test-side constant.
    inputParseProbe.finish()

    // There is a chance that this event is fired AFTER the tab is switched. If we purely rely on this.currentFile later on
    // it can cause invalid updates. Hence, we need the id to identify changes as part of each tab
    if (!currentFile.value || !editor.value) return
    const { id } = currentFile.value
    if (!id) return
    if (suppressEditorMutationRecording) return
    const policy = getEditorMutationPolicy(change)
    editorRuntime.recordMutation(
      id,
      (documentId) => editorStore.MARK_CONTENT_DIRTY(documentId),
      captureEditorSnapshot,
      policy.snapshot === 'immediate'
    )

    if (policy.refreshToc) scheduleTocRefresh(id)
  })

  // The engine does not emit `scroll`; listen on the scroll container directly
  // so the desktop can persist each tab's scroll position.
  scrollHandler = () => {
    suppressCaretVisibilityAfterScroll = true
    markEditorScrollInteraction()
    const pending = pendingScrollRestore
    if (pending) {
      // A layout pass can clamp scrollTop while diagrams or media settle. The
      // explicit interaction listeners installed by scrollToCords cancel on
      // real user input; the local editor-layout reconciler schedules checks for
      // actual block changes, while this fallback remains a bounded safety net.
      return
    }
    if (currentFile.value) {
      scheduleScrollPositionPersistence(currentFile.value.id, container.scrollTop)
      scheduleViewStatePersistence(container.scrollTop)
      if (layoutStore.splitEditor && layoutStore.splitMode === 'wysiwyg-source') {
        bus.emit('split-wysiwyg-scroll', {
          scrollTop: container.scrollTop,
          scrollHeight: container.scrollHeight,
          clientHeight: container.clientHeight
        })
      }
    }

    if (rendererPerformance.enabled) {
      rendererPerformanceMonitor.beginScroll()
      if (scrollPerformanceEndTimer !== null) clearTimeout(scrollPerformanceEndTimer)
      scrollPerformanceEndTimer = setTimeout(() => {
        scrollPerformanceEndTimer = null
        rendererPerformanceMonitor.endScroll()
      }, 120)
    }
  }
  container.addEventListener('scroll', scrollHandler, { passive: true })

  // Clicking the hover-to-copy affordance on a heading emits `heading-copy-link`
  // with the heading's stable slug; copy the matching GitHub anchor to the
  // clipboard (resolved via `listToc.find(i => i.slug === key)`).
  editor.value.on('heading-copy-link', ({ key }: { key: string }) => {
    editorStore.copyGithubSlug(key)
  })

  editor.value.on(
    'heading-collapse-change',
    ({ state }: { state: IHeadingCollapseState[] }) => {
      handleHeadingCollapseStateChange(state)
    }
  )

  editor.value.on(
    'format-click',
    ({ event, formatType, data }: { event: MouseEvent; formatType: string; data: unknown }) => {
      const ctrlOrMeta = (isOsx && event.metaKey) || (!isOsx && event.ctrlKey)
      if (formatType === 'link' && ctrlOrMeta) {
        editorStore.FORMAT_LINK_CLICK({
          data: data as { href: string; [key: string]: unknown },
          dirname: window.DIRNAME
        })
      } else if (formatType === 'image' && ctrlOrMeta) {
        if (imageViewer) {
          imageViewer.destroy()
        }
        if (imageViewerRef.value) {
          imageViewer = new SimpleImageViewer(imageViewerRef.value, { url: data as string })
          setImageViewerVisible(true)
        }
      }
    }
  )

  editor.value.on('preview-image', ({ data }: { data: string }) => {
    if (imageViewer) {
      imageViewer.destroy()
    }
    if (imageViewerRef.value) {
      imageViewer = new SimpleImageViewer(imageViewerRef.value, { url: data })
      setImageViewerVisible(true)
    }
  })

  editor.value.on('selection-change', (changes: MuyaChange) => {
    const y = (changes.cursorCoords?.y ?? null) as number | null
    if (y != null) {
      if (typewriterFollow.shouldFollow() && !editorCompositionActive) {
        scrollCaretToTypewriterReference(y, 100)
      }

      if (!suppressCaretVisibilityAfterScroll) {
        // Used to fix #628: auto scroll cursor to visible if the cursor is too low.
        if (container.clientHeight - y < 100) {
          // editableHeight is the lowest cursor position(till to top) that editor allowed.
          const editableHeight = container.clientHeight - 100
          animatedScrollTo(container, container.scrollTop + (y - editableHeight), 0)
        } else if (y < 100) {
          // Symmetric to #628: scroll up when the cursor rises above the top edge
          // (e.g. Arrow-Up), otherwise the caret leaves the viewport (#3329).
          animatedScrollTo(container, container.scrollTop + (y - 100), 0)
        }
      }
    }

    selectionChange.value = changes
    scheduleInlineLinkAutocomplete(changes)
    scheduleSnippetAutocomplete(changes)
    if (citationStore.enabled) {
      citationOverlayRef.value?.handleSelectionChange(changes)
    }
    scheduleLatexCompletion(changes)
    // Persist the caret so a click/arrow-key move (which never fires
    // `json-change`) survives an in-session tab switch — `tab.cursor` is what
    // `handleFileChange` replays on re-activation. Cheap: serialized caret only.
    if (currentFile.value?.id && editor.value) {
      editorStore.PERSIST_CURSOR(currentFile.value.id, serializeCursor(editor.value.getSelection()))
    }
    pushSelectionMenuState(changes)
  })

  document.addEventListener('keyup', keyup)
  editorRef.value?.addEventListener('keydown', handleInlineLinkKeydown, true)
  editorRef.value?.addEventListener('keydown', handleSnippetKeydown, true)
  editorRef.value?.addEventListener('keydown', handleLatexCompletionKeydown, true)

  setEditorWidth(editorLineWidth.value)
  // BL-059: the editor DOM now exists — position the edge hot zones against
  // the real content column geometry.
  updateEdgeWidthGeometry()
  // The main process uses this milestone—not the earlier bootstrap handshake—
  // to release deferred startup work and safe-restore state. The scheduler
  // crosses a paint boundary before first-screen, then publishes interactive
  // and editable in order.
  scheduleEditorMilestones(
    performanceDocumentId,
    true,
    focusEditorAfterFirstScreen,
    activatePostPaintGeometry
  )

  // From this point the dialog can ask for a preview; before it the request
  // would have nowhere to go.
  setPdfPreviewContentProvider(handleExportPreviewRequest)
  import('@/components/exportSettings/htmlInspect').then(
    ({ setHtmlExportMarkdownProvider }) => setHtmlExportMarkdownProvider(getCurrentRevisionMarkdownSnapshot)
  ).catch(() => {})
  if (window.electron?.process?.env?.PERF_TESTING === 'true') {
    ;(
      globalThis as typeof globalThis & { __inkiva_pdf_preview_ready__?: boolean }
    ).__inkiva_pdf_preview_ready__ = true
  }
})

onBeforeUnmount(() => {
  ocrCapsule.dismiss()
  setPdfPreviewContentProvider(null)
  import('@/components/exportSettings/htmlInspect').then(
    ({ setHtmlExportMarkdownProvider }) => setHtmlExportMarkdownProvider(null)
  ).catch(() => {})
  cancelLinkCompletion()
  stopTypewriterScrollAnimation()
  window.removeEventListener('keydown', handleGlobalGotoLineKeydown, false)
  window.removeEventListener('blur', handleWindowBlurForViewState, false)
  window.removeEventListener('beforeunload', handleWindowBlurForViewState, false)
  if (viewStatePersistTimer !== null) {
    clearTimeout(viewStatePersistTimer)
    viewStatePersistTimer = null
  }
  editorRef.value?.removeEventListener('paste', handlePassiveAiPasteCheck, true)
  editorRef.value?.removeEventListener('keydown', handleInlineLinkKeydown, true)
  editorRef.value?.removeEventListener('keydown', handleSnippetKeydown, true)
  editorRef.value?.removeEventListener('keydown', handleLatexCompletionKeydown, true)
  closeInlineLinkAutocomplete()
  closeSnippetAutocomplete()
  closeLatexCompletion()
  disposePasteCleaner?.()
  disposePasteCleaner = null
  const container = getScrollContainer()
  if (container) {
    for (const eventName of editorInteractionEvents) {
      container.removeEventListener(eventName, markExplicitEditorInteraction, true)
    }
  }
  editorPerformanceGeneration += 1
  flushActiveEditor()
  // BL-059: end any in-flight edge-width drag and tear down its preview,
  // timers and observer so nothing leaks across unmount.
  finishEdgeWidthDrag(false)
  finishOfflineImageConfirm(false)
  finishBase64BloatConfirm(false)
  clearEdgeWidthPreviewStyles()
  if (edgeWidthCapsuleHideTimer != null) clearTimeout(edgeWidthCapsuleHideTimer)
  if (edgeWidthCapsuleFadeTimer != null) clearTimeout(edgeWidthCapsuleFadeTimer)
  edgeWidthResizeObserver?.disconnect()
  edgeWidthResizeObserver = null
  editorRuntime.dispose()
})
</script>

<style>
/* ... existing style ... */
.editor-wrapper {
  height: 100%;
  position: relative;
  /* Contain the editor's z-indexed children (e.g. the math/diagram preview
     popups at z-index 10000) in their own stacking context so they cannot
     paint above modal dialogs rendered outside the editor. */
  isolation: isolate;
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
}

/* --------------------------------------------------------------------------
   BL-059 — edge-drag writing column width.
   At rest these zones are fully transparent (zero visual noise); only the
   2px guide line fades in on hover. During a drag the wrapper switches to
   col-resize and suppresses text selection.
   -------------------------------------------------------------------------- */
.editor-width-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 5;
}

.editor-width-hotzone {
  position: absolute;
  top: 0;
  bottom: 0;
  pointer-events: auto;
  cursor: col-resize;
  display: flex;
  justify-content: center;
  touch-action: none;
}

.editor-width-hotzone-line {
  align-self: stretch;
  width: 2px;
  margin: 56px 0;
  border-radius: 1px;
  background: color-mix(in srgb, var(--border-focus) 45%, transparent);
  opacity: 0;
  transition: opacity var(--motion-fast, 150ms) ease;
}

.editor-width-hotzone:hover .editor-width-hotzone-line {
  opacity: 1;
}

.editor-wrapper.is-edge-width-dragging,
.editor-wrapper.is-edge-width-dragging .editor-component {
  cursor: col-resize;
  user-select: none;
  -webkit-user-select: none;
}

.editor-wrapper.is-edge-width-dragging .editor-width-hotzone-line {
  opacity: 1;
}

.editor-width-capsule {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 6;
  pointer-events: none;
  padding: 4px 12px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 4px 16px rgb(0 0 0 / 10%);
  opacity: 1;
  transition: opacity 300ms ease;
}

.editor-width-capsule.is-fading {
  opacity: 0;
}

.ag-link-completion-dialog {
  max-width: calc(100vw - 32px);
}

.ag-link-completion-label {
  display: block;
  margin-bottom: 8px;
}

.ag-link-completion-input {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 10px;
  background: var(--surface-editor);
  color: var(--text-primary);
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
}

.ag-link-completion-input:focus-visible,
.ag-link-completion-option:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
}

.ag-link-completion-list {
  margin-top: 10px;
  max-height: 210px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.ag-link-completion-list > p {
  color: var(--el-text-color-secondary);
  margin: 12px 0;
}

.ag-link-completion-option {
  border: none;
  border-radius: 4px;
  text-align: left;
  background: transparent;
  color: inherit;
  cursor: pointer;
  overflow-wrap: anywhere;
  padding: 8px;
}

.ag-link-completion-option.active,
.ag-link-completion-option:hover {
  background: var(--el-fill-color-light);
}

.ag-insert-table-dialog {
  & .el-form--inline {
    display: flex;
    flex-wrap: nowrap;
    justify-content: space-between;
    align-items: center;
  }
  & .el-form--inline .el-form-item {
    margin-right: 0;
  }
  & .el-input-number {
    width: 100px;
    min-width: 0;
  }
  & .el-button {
    font-size: 13px;
    width: 70px;
  }
}

.editor-wrapper.source {
  position: absolute;
  z-index: -1;
  top: 0;
  left: 0;
  overflow: hidden;
  /* `z-index: -1` only hides the editor visually; `document.elementsFromPoint`
     ignores stacking, so muya's mousemove-driven float tools (front button/menu,
     table drag/column toolbars, preview toolbar) still re-trigger over the source
     editor. Drop the subtree from hit-testing too so they cannot (#4731). */
  pointer-events: none;
}

.editor-component {
  height: 100%;
  min-width: 0;
  overflow: auto;
  box-sizing: border-box;
  cursor: default;
  overflow-anchor: none !important;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  background: var(--surface-editor);
  /* Keep the large Markdown scroll surface on an independent compositor layer.
     Without this identity transform Chromium marks the editor RepaintsOnScroll,
     forcing main-thread repaint work instead of accelerated scrolling. */
  transform: translateZ(0);
}

.editor-component .mu-container {
  padding-top: var(--editorContentTopPadding, 40px);
  padding-bottom: var(--editorBottomOverscrollPadding, 45vh);
}

.editor-component .mu-editor {
  color: var(--markdown-text-primary);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

.editor-component[data-inkiva-kernel='inkivaya'] {
  padding-top: var(--editorContentTopPadding, 40px);
  padding-bottom: var(--editorBottomOverscrollPadding, 45vh);
  padding-inline: max(var(--markdown-content-side-padding, 50px), calc((100% - var(--editor-area-width, var(--editorAreaWidth, 100%))) / 2));
  font-size: var(--mu-font-size, 18px);
  line-height: var(--mu-line-height, 1.7);
  color: var(--markdown-text-primary);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

.editor-component[data-inkiva-kernel='inkivaya'] [data-block-kind='paragraph'],
.editor-component[data-inkiva-kernel='inkivaya'] [data-block-kind='heading'] {
  margin-block: var(--mu-paragraph-spacing, 0.75em);
}

.editor-component.mu-focus-mode[data-inkiva-kernel='inkivaya'] > [data-block-index] {
  opacity: 0.25;
  transition: opacity 200ms ease;
}

.editor-component.mu-focus-mode[data-inkiva-kernel='inkivaya'] > .mu-active,
.editor-component.mu-focus-mode[data-inkiva-kernel='inkivaya'] > .mu-focus-selection,
.editor-component.mu-focus-mode[data-inkiva-kernel='inkivaya'] > [data-inkiva-search-match='true'] {
  opacity: 1;
}

.editor-component .mu-container > h1:first-child,
.editor-component .mu-container > .mu-virtual-segment[data-virtual-segment-index='0'] > h1:first-child {
  margin-top: 0;
}

.typewriter .editor-component {
  padding-top: calc(50vh - 136px);
  padding-bottom: calc(50vh - 54px);
}

.typewriter .editor-component .mu-container {
  padding-bottom: 0;
}

.image-viewer {
  position: fixed;
  backdrop-filter: blur(5px);
  top: 0;
  right: 0;
  left: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.8);
  z-index: 11;
  & .icon-close {
    z-index: 1000;
    width: 30px;
    height: 30px;
    position: absolute;
    top: 50px;
    left: 50px;
    display: block;
    color: #efefef;
    & svg {
      width: 100%;
      height: 100%;
    }
  }
}

.image-viewer > div {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  overflow: hidden;
}
</style>
