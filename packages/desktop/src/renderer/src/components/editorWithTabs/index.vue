<template>
  <div
    ref="editorWithTabsRef"
    class="editor-with-tabs"
    :class="{ 'is-split': splitActive && !isNarrowSplitSuspended, 'is-resizing-split': isDraggingSplitter }"
    data-testid="editor-with-tabs"
    @compositionstart.capture="handleCompositionStart"
    @compositionend.capture="handleCompositionEnd"
    @dragover="handleSplitDragOver"
    @dragleave="handleSplitDragLeave"
    @drop="handleSplitDrop"
  >
    <div
      v-if="isNarrowSplitSuspended"
      class="split-narrow-notice"
      data-testid="split-narrow-notice"
      role="status"
    >
      {{ t('split.narrowWindowNotice') }}
    </div>
    <div
      class="container"
      data-testid="editor-split-container"
    >
      <div
        class="primary-editor-pane"
        :class="{ 'has-frontmatter-bar': hasFrontmatterBar }"
        data-testid="primary-editor-pane"
        :style="primaryPaneStyle"
        :data-tab-lifecycle="currentFile ? tabLifecycle[currentFile.id] ?? 'active' : 'none'"
      >
        <tab-notifications recovered-copy />
        <missing-images-doc-banner />
        <div
          v-if="autosaveFailureBanner"
          class="remote-image-banner as-fail"
          :class="{ 'is-conflict': isConflictBanner }"
          data-testid="autosave-failure-banner"
          :role="isConflictBanner ? 'status' : 'alert'"
        >
          <div class="remote-image-banner__main">
            <span class="as-fail__i" aria-hidden="true">!</span>
            <div>
              <b>{{ t(getAutosaveBannerKey(autosaveFailureBanner.code)) }}</b>
              <span class="as-fail__s">{{
                isConflictBanner
                  ? t('saveFailure.conflict.bannerSub')
                  : t('saveFailure.autosaveBannerSub')
              }}</span>
            </div>
          </div>
          <div class="remote-image-banner__actions">
            <button
              type="button"
              class="remote-image-banner__btn as-fail__cta"
              data-testid="autosave-banner-save-as-btn"
              @click="editorStore.FILE_SAVE_AS(autosaveFailureBanner.tabId)"
            >
              {{ isConflictBanner ? t('saveFailure.conflict.saveAsCopy') : t('saveFailure.saveAs') }}
            </button>
            <button
              v-if="isConflictBanner"
              type="button"
              class="remote-image-banner__btn remote-image-banner__btn--secondary"
              data-testid="autosave-banner-compare-btn"
              @click="editorStore.OPEN_SAVE_CONFLICT_DIFF(autosaveFailureBanner.tabId)"
            >
              {{ t('saveFailure.conflict.compareWithDisk') }}
            </button>
            <button
              v-else
              type="button"
              class="remote-image-banner__btn remote-image-banner__btn--secondary"
              data-testid="autosave-banner-retry-btn"
              @click="editorStore.RETRY_SAVE_TAB(autosaveFailureBanner.tabId)"
            >
              {{ t('saveFailure.retry') }}
            </button>
          </div>
        </div>
        <div
          v-if="showOsReadOnlyInterceptBar"
          class="remote-image-banner os-ro-intercept-bar"
          data-testid="os-readonly-intercept-bar"
          role="status"
        >
          <div class="remote-image-banner__main">
            <span class="remote-image-banner__text">{{ t('statusBar.osReadOnlyBlockedMsg') }}</span>
          </div>
          <div class="remote-image-banner__actions">
            <button
              type="button"
              class="remote-image-banner__btn os-ro-intercept-cta"
              data-testid="os-readonly-save-as-btn"
              @click="currentFile && (editorStore.CLEAR_READ_ONLY_BLOCKED_HINT(), editorStore.FILE_SAVE_AS(currentFile.id))"
            >
              {{ t('statusBar.saveAsCopy') }}
            </button>
            <button
              type="button"
              class="os-ro-intercept-sec"
              data-testid="os-readonly-edit-memory-btn"
              @click="editorStore.ENABLE_IN_MEMORY_EDIT_FOR_OS_READONLY()"
            >
              {{ t('statusBar.editInMemory') }}
            </button>
            <button
              type="button"
              class="remote-image-banner__dismiss"
              data-testid="os-readonly-dismiss-btn"
              :aria-label="t('statusBar.dismiss')"
              @click="editorStore.CLEAR_READ_ONLY_BLOCKED_HINT()"
            >
              ×
            </button>
          </div>
        </div>
        <div
          v-if="showBlockedRemoteImagesBanner"
          class="remote-image-banner remote-image-banner--blocked"
          data-testid="remote-image-blocked-banner"
          role="region"
          :aria-label="t('editor.remoteImagesBlocked.regionLabel')"
        >
          <div class="remote-image-banner__main">
            <span
              class="remote-image-banner__icon remote-image-banner__icon--info"
              aria-hidden="true"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
              >
                <path
                  d="M8 1.5L2.5 3.8v4.1c0 3.3 2.3 5.7 5.5 6.6 3.2-.9 5.5-3.3 5.5-6.6V3.8L8 1.5z"
                  stroke="currentColor"
                  stroke-width="1.4"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <span class="remote-image-banner__text">
              {{ t('editor.remoteImagesBlocked.banner', { count: blockedRemoteImagesCount }) }}
              <span class="remote-image-banner__meta">
                {{ t('editor.remoteImagesBlocked.bannerMeta') }}
              </span>
            </span>
          </div>
          <div class="remote-image-banner__actions">
            <button
              type="button"
              class="remote-image-banner__btn remote-image-banner__btn--primary"
              data-testid="remote-image-allow-once-btn"
              @click="handleAllowRemoteImagesOnce"
            >
              {{ t('editor.remoteImagesBlocked.allowOnce') }}
            </button>
            <button
              type="button"
              class="remote-image-banner__dismiss"
              data-testid="remote-image-banner-dismiss-btn"
              :aria-label="t('editor.remoteImagesBlocked.dismiss')"
              :title="t('editor.remoteImagesBlocked.dismissTooltip')"
              @click="handleDismissRemoteImagesBanner"
            >
              ×
            </button>
          </div>
        </div>
        <div
          v-else-if="showAllowedRemoteImagesBanner"
          class="remote-image-banner remote-image-banner--allowed"
          data-testid="remote-image-allowed-banner"
          role="status"
          aria-live="polite"
        >
          <div class="remote-image-banner__main">
            <span
              class="remote-image-banner__icon"
              aria-hidden="true"
            >
              ✓
            </span>
            <span class="remote-image-banner__text">
              {{ t('editor.remoteImagesBlocked.allowedBanner') }}
            </span>
          </div>
          <div class="remote-image-banner__actions">
            <button
              type="button"
              class="remote-image-banner__btn remote-image-banner__btn--secondary"
              data-testid="remote-image-restore-block-btn"
              @click="handleRestoreRemoteImagesBlock"
            >
              {{ t('editor.remoteImagesBlocked.restoreBlock') }}
            </button>
            <button
              type="button"
              class="remote-image-banner__dismiss"
              data-testid="remote-image-banner-dismiss-btn"
              :aria-label="t('editor.remoteImagesBlocked.collapse')"
              @click="handleDismissRemoteImagesBanner"
            >
              ×
            </button>
          </div>
        </div>
        <locked-document-placeholder
          v-if="isCurrentTabEncryptedLocked"
          :filename="currentFile?.filename ?? ''"
          @unlock="openUnlockModal"
        />
        <template v-else>
          <frontmatter-property-bar
            v-if="hasFrontmatterBar"
            :markdown="props.markdown"
            :read-only="Boolean(currentFile?.isReadOnly)"
            @update-markdown="handleFrontmatterUpdate"
            @switch-source="handleFrontmatterSwitchSource"
          />
          <editor
            v-if="!isExtremeDocument && !isPlainTextDocument"
            :markdown="props.markdown"
            :cursor="props.cursor"
            :text-direction="props.textDirection"
            :platform="props.platform"
            :hide-frontmatter="hasFrontmatterBar"
          />
          <div
            v-else
            ref="degradedEditorRef"
            class="editor-component degraded-editor-component"
            data-editor-mode="bounded-source"
          >
            <div
              class="degraded-editor-notice"
              role="status"
            >
              {{ t('editor.degradedNotice') }}
            </div>
            <source-code
              :markdown="props.markdown"
              :muya-index-cursor="props.muyaIndexCursor"
              :text-direction="props.textDirection"
              :degraded="true"
            />
          </div>
          <source-code
            v-if="(sourceCode || isPlainTextDocument) && !isExtremeDocument"
            :markdown="props.markdown"
            :muya-index-cursor="props.muyaIndexCursor"
            :text-direction="props.textDirection"
          />
        </template>
        <NavigationBackPill
          v-if="currentFile && !isCurrentTabEncryptedLocked"
          :has-top-banner="hasAnyTopEditorBanner"
        />
      </div>
      <div
        v-if="splitActive && !isNarrowSplitSuspended && effectiveSecondaryFile"
        class="split-resizer"
        data-testid="split-resizer"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        :aria-label="t('split.resizerAriaLabel')"
        aria-valuemin="25"
        aria-valuemax="75"
        :aria-valuenow="splitRatio"
        @pointerdown="handleSplitterPointerDown"
        @keydown="handleSplitterKeydown"
        @dblclick="resetSplitRatio"
      >
        <span class="split-resizer-line" />
      </div>
      <split-document-pane
        v-if="splitActive && !isNarrowSplitSuspended && effectiveSecondaryFile"
        ref="splitPaneRef"
        :file="effectiveSecondaryFile"
        :text-direction="textDirection"
        :mode="splitMode"
        :tabs="tabs"
        :ratio="splitRatio"
        @activate="activateSecondary"
        @select-tab="handleSelectSecondaryTab"
        @source-edit="handleSecondarySourceEdit"
        @source-scroll="handleSecondarySourceScroll"
      />
    </div>
    <editor-search />
    <tab-notifications />
    <div
      v-if="splitGuideActive"
      class="split-dropzone-guide"
      data-testid="split-dropzone-guide"
      aria-hidden="true"
    />
    <div
      v-if="splitDropZone.canSplit"
      class="split-dropzone-preview"
      data-testid="split-dropzone-preview"
      aria-hidden="true"
    />
    <PluginWriteCancelToast
      v-if="pluginWriteCancelToast"
      :visible="true"
      :doc-path="pluginWriteCancelToast.docPath"
      :reason="pluginWriteCancelToast.reason"
      :detail="pluginWriteCancelToast.detail"
      :count="pluginWriteCancelToast.count"
      :seq="pluginWriteCancelToast.seq"
      :variant="pluginWriteCancelToast.variant"
      @switch-back="handlePluginWriteCancelSwitchBack"
      @unlock="handlePluginWriteCancelUnlock"
      @dismiss="handlePluginWriteCancelDismiss"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { resolveActiveKernel } from '@/editor/kernelSwitch'
import { shouldUseDegradedLargeDocumentMode } from '@/util/largeDocumentMode'
import { isPlainTextDocumentPath } from '@shared/plainTextFiles'
import { rendererPerformance } from '@/services/performance/runtime'
import bus from '../../bus'
import { scheduleDegradedEditorPerformanceMilestones } from './degradedEditorPerformance'
import Editor from './editor.vue'
import TabNotifications from './notifications.vue'
import MissingImagesDocBanner from '../imageAssets/MissingImagesDocBanner.vue'
import SplitDocumentPane from './splitDocumentPane.vue'
import { getAutosaveBannerKey, isSaveConflictCode } from '@/util/saveRecovery'
import { storeToRefs } from 'pinia'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { getDefaultSplitTabId, normalizeSplitTabId, promoteSplitTab } from '@/util/splitEditor'
import {
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_KEYBOARD_STEP,
  SplitEditSyncCoordinator,
  SplitScrollSyncLock,
  adjustSplitRatioByStep,
  computeRatioFromPointer,
  shouldSuspendSplitForWidth
} from '@/util/splitSync'
import {
  evaluateTabSplitDropZone,
  resolveTabDropAction,
  SPLIT_DROP_MIN_WINDOW_WIDTH,
  type TabSplitDropZoneResult
} from './tabDrag'
import type { IFileState } from '@shared/types/files'
import type {
  PluginWriteCancelDetail,
  PluginWriteCancelEvent,
  PluginWriteCancelReason
} from '@/editor/ai/liveTabBridgeConsumer'

// Source mode is optional and disabled by default. Keep CodeMirror and its
// language/runtime dependencies out of the WYSIWYG first-paint path.
const SourceCode = defineAsyncComponent(() => import('./sourceCode.vue'))
const EditorSearch = defineAsyncComponent(() => import('../search/index.vue'))
const FrontmatterPropertyBar = defineAsyncComponent(
  () => import('../frontmatter/FrontmatterPropertyBar.vue')
)
const LockedDocumentPlaceholder = defineAsyncComponent(
  () => import('../encryption/LockedDocumentPlaceholder.vue')
)
const PluginWriteCancelToast = defineAsyncComponent(
  () => import('./PluginWriteCancelToast.vue')
)
const NavigationBackPill = defineAsyncComponent(
  () => import('./NavigationBackPill.vue')
)

interface PluginWriteCancelToastState {
  readonly docPath: string
  readonly reason: PluginWriteCancelReason
  readonly detail: PluginWriteCancelDetail
  readonly count: number
  readonly seq: number
  readonly variant: 'warn' | 'info'
}
const pluginWriteCancelToast = shallowRef<PluginWriteCancelToastState | null>(null)
const cancelDedupCounts = new Map<string, number>()
let pluginWriteCancelSeq = 0
const normalizeTabPath = (pathname: string): string =>
  pathname.replace(/\\/g, '/').replace(/\/+$/, '')
const makeCancelDedupKey = (docPath: string, reason: PluginWriteCancelReason): string =>
  `${normalizeTabPath(docPath)}::${reason}`
const findOpenTabByDocPath = (docPath: string) => {
  const target = normalizeTabPath(docPath)
  return editorStore.tabs.find(
    (tab) => typeof tab.pathname === 'string' && normalizeTabPath(tab.pathname) === target
  )
}
const handlePluginWriteCancelled = (event: PluginWriteCancelEvent): void => {
  const key = makeCancelDedupKey(event.docPath, event.reason)
  const count = (cancelDedupCounts.get(key) ?? 0) + 1
  cancelDedupCounts.set(key, count)
  pluginWriteCancelToast.value = {
    docPath: event.docPath,
    reason: event.reason,
    detail: event.detail,
    count,
    seq: ++pluginWriteCancelSeq,
    variant: 'warn'
  }
}
const handlePluginWriteCancelSwitchBack = (docPath: string): void => {
  const current = pluginWriteCancelToast.value
  if (current) {
    cancelDedupCounts.delete(makeCancelDedupKey(current.docPath, current.reason))
  }
  const target = findOpenTabByDocPath(docPath)
  if (!target) {
    pluginWriteCancelToast.value = {
      docPath,
      reason: 'context_switched',
      detail: 'tab_closed',
      count: 1,
      seq: ++pluginWriteCancelSeq,
      variant: 'warn'
    }
    return
  }
  if (currentFile.value?.id !== target.id) {
    editorStore.UPDATE_CURRENT_FILE(target as Parameters<typeof editorStore.UPDATE_CURRENT_FILE>[0])
  }
  pluginWriteCancelToast.value = {
    docPath,
    reason: 'context_switched',
    detail: 'tab_switched',
    count: 1,
    seq: ++pluginWriteCancelSeq,
    variant: 'info'
  }
}
const handlePluginWriteCancelUnlock = (docPath: string): void => {
  const current = pluginWriteCancelToast.value
  if (current) {
    cancelDedupCounts.delete(makeCancelDedupKey(current.docPath, current.reason))
  }
  const target = findOpenTabByDocPath(docPath) ?? currentFile.value
  if (target?.id) {
    bus.emit('encryption:open-modal', { mode: 'unlock', tabId: target.id })
  }
  pluginWriteCancelToast.value = null
}
const handlePluginWriteCancelDismiss = (): void => {
  const current = pluginWriteCancelToast.value
  if (current) {
    cancelDedupCounts.delete(makeCancelDedupKey(current.docPath, current.reason))
  }
  pluginWriteCancelToast.value = null
}

const props = defineProps<{
  markdown: string
  cursor: unknown
  muyaIndexCursor?: unknown
  sourceCode: boolean
  textDirection: string
  platform: string
}>()

const { t } = useI18n()
const editorStore = useEditorStore()
const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()
const {
  currentFile,
  tabs,
  tabLifecycle,
  readOnlyBlockedHintTabId,
  autosavePausedByTabId,
  saveFailureByTabId,
  blockedRemoteImagesByTab,
  temporarilyAllowedRemoteImageTabs,
  dismissedRemoteImageBannerByTab
} = storeToRefs(editorStore)
const { blockRemoteImages } = storeToRefs(preferencesStore)

const autosaveFailureBanner = computed(() => {
  const file = currentFile.value
  return file && !file.isSaved && autosavePausedByTabId.value[file.id]
    ? saveFailureByTabId.value[file.id] ?? null
    : null
})
const isConflictBanner = computed(() =>
  Boolean(autosaveFailureBanner.value && isSaveConflictCode(autosaveFailureBanner.value.code))
)

const showOsReadOnlyInterceptBar = computed(() =>
  Boolean(
    currentFile.value?.id &&
      readOnlyBlockedHintTabId.value === currentFile.value.id &&
      currentFile.value.isReadOnly &&
      currentFile.value.readOnlySource === 'os-readonly'
  )
)

const isCurrentTabRemoteImagesAllowed = computed(() => {
  const id = currentFile.value?.id
  return Boolean(id && blockRemoteImages.value && temporarilyAllowedRemoteImageTabs.value[id])
})

const isRemoteImageBannerDismissed = computed(() => {
  const id = currentFile.value?.id
  return Boolean(id && dismissedRemoteImageBannerByTab.value[id])
})

const blockedRemoteImagesCount = computed(() => {
  const id = currentFile.value?.id
  if (!id || !blockRemoteImages.value || temporarilyAllowedRemoteImageTabs.value[id]) {
    return 0
  }
  return blockedRemoteImagesByTab.value[id]?.length ?? 0
})

const showBlockedRemoteImagesBanner = computed(
  () => blockedRemoteImagesCount.value > 0 && !isRemoteImageBannerDismissed.value
)

const showAllowedRemoteImagesBanner = computed(
  () => isCurrentTabRemoteImagesAllowed.value && !isRemoteImageBannerDismissed.value
)

const hasAnyTopEditorBanner = computed(() =>
  Boolean(
    autosaveFailureBanner.value ||
      showOsReadOnlyInterceptBar.value ||
      showBlockedRemoteImagesBanner.value ||
      showAllowedRemoteImagesBanner.value
  )
)

const handleAllowRemoteImagesOnce = () => {
  const id = currentFile.value?.id
  if (!id) return
  editorStore.allowRemoteImagesForTab(id)
}

const handleRestoreRemoteImagesBlock = () => {
  const id = currentFile.value?.id
  if (!id) return
  editorStore.revokeRemoteImageTabSession(id)
}

const handleDismissRemoteImagesBanner = () => {
  const id = currentFile.value?.id
  if (!id) return
  editorStore.dismissRemoteImageBanner(id)
}
const { splitEditor, splitTabId, splitMode, splitSyncScroll, splitRatio } = storeToRefs(layoutStore)
const splitPaneRef = ref<{
  setSourceScrollRatio: (ratio: number) => void
  scrollSourceToLine: (topLine: number, lineFrac?: number) => void
  applySyncedMarkdown: (markdown: string) => void
} | null>(null)
const windowWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 1280)
const isDraggingSplitter = ref(false)

const activeKernel = resolveActiveKernel()
const isExtremeDocument = computed(() =>
  shouldUseDegradedLargeDocumentMode(props.markdown, activeKernel)
)
const hasFrontmatterBar = computed(
  () =>
    !props.sourceCode &&
    !isExtremeDocument.value &&
    !isPlainTextDocument.value &&
    Boolean(currentFile.value) &&
    /^(\uFEFF)?---[ \t]*\r?\n/.test(props.markdown)
)

const handleFrontmatterUpdate = (nextMarkdown: string): void => {
  const file = currentFile.value
  if (!file || file.isReadOnly) return
  editorStore.LISTEN_FOR_CONTENT_CHANGE({
    id: file.id,
    markdown: nextMarkdown,
    preserveTrailingNewlines: true
  })
  bus.emit('file-loaded', { id: file.id, markdown: nextMarkdown })
}

const handleFrontmatterSwitchSource = (): void => {
  bus.emit('view:request-source-code-toggle')
}
const isCurrentTabEncryptedLocked = computed(() =>
  Boolean(currentFile.value?.isEncrypted && currentFile.value?.isLocked)
)

const openUnlockModal = (): void => {
  if (!currentFile.value?.id) return
  bus.emit('encryption:open-modal', { mode: 'unlock', tabId: currentFile.value.id })
}

const isPlainTextDocument = computed(() => isPlainTextDocumentPath(currentFile.value?.pathname))
const degradedEditorRef = ref<HTMLElement | null>(null)
let degradedPerformanceGeneration = 0

interface PendingSourceModeIntent {
  documentId: string
  target: boolean
}

let composingDocumentId: string | null = null
let pendingSourceModeIntent: PendingSourceModeIntent | null = null

const reconcileSourceModeMenu = (): void => {
  preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: props.sourceCode })
}

const cancelPendingSourceModeIntent = (): void => {
  pendingSourceModeIntent = null
  composingDocumentId = null
  reconcileSourceModeMenu()
}

const sourceSnapshotCanEnterWysiwyg = (documentId: string): boolean => {
  let resolved = false
  let safe = false
  bus.emit('source-mode-exit-readiness', {
    documentId,
    resolve: (value) => {
      resolved = true
      safe = value
    }
  })
  return resolved && safe
}

const applySourceModeIntent = (intent: PendingSourceModeIntent): void => {
  const file = currentFile.value
  if (!file || file.id !== intent.documentId) return

  if (isExtremeDocument.value || (isPlainTextDocument.value && !intent.target)) {
    reconcileSourceModeMenu()
    return
  }

  if (intent.target === props.sourceCode) {
    reconcileSourceModeMenu()
    return
  }

  if (!intent.target && !sourceSnapshotCanEnterWysiwyg(intent.documentId)) {
    file.sourceCodeMode = true
    preferencesStore.SET_MODE({ type: 'sourceCode', checked: true })
    preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: true })
    return
  }

  file.sourceCodeMode = intent.target
  preferencesStore.SET_MODE({ type: 'sourceCode', checked: intent.target })
  preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: intent.target })
}

const handleSourceModeToggleRequest = (): void => {
  const documentId = currentFile.value?.id
  if (!documentId) return

  const baseTarget =
    pendingSourceModeIntent?.documentId === documentId
      ? pendingSourceModeIntent.target
      : props.sourceCode
  const intent: PendingSourceModeIntent = {
    documentId,
    target: !baseTarget
  }

  if (composingDocumentId === documentId) {
    pendingSourceModeIntent = intent
    return
  }

  applySourceModeIntent(intent)
}

const handleCompositionStart = (): void => {
  composingDocumentId = currentFile.value?.id ?? null
}

const handleCompositionEnd = (): void => {
  const documentId = currentFile.value?.id
  if (!documentId || composingDocumentId !== documentId) return

  composingDocumentId = null
  const intent = pendingSourceModeIntent
  pendingSourceModeIntent = null
  if (intent?.documentId === documentId) {
    applySourceModeIntent(intent)
  }
}

watch(
  () => currentFile.value?.id,
  (documentId, previousDocumentId) => {
    if (documentId === previousDocumentId) return
    if (
      pendingSourceModeIntent?.documentId === previousDocumentId ||
      composingDocumentId === previousDocumentId
    ) {
      pendingSourceModeIntent = null
      composingDocumentId = null
    }
  },
  { flush: 'sync' }
)

const degradedOperationId = (documentId?: string): string =>
  documentId ? `document-${documentId}` : 'document-initial'

const markDegradedFirstScreen = (documentId?: string): void => {
  const element = degradedEditorRef.value
  if (element) element.dataset.editorFirstScreenAt = String(performance.now())
  rendererPerformance.mark('document_first_screen', {
    phase: 'document-open',
    operationId: degradedOperationId(documentId),
    documentId
  })
}

const markDegradedInteractive = (documentId?: string): void => {
  const element = degradedEditorRef.value
  if (element) element.dataset.editorInteractiveAt = String(performance.now())
  rendererPerformance.mark('first_editor_interactive', {
    phase: 'editor',
    operationId: degradedOperationId(documentId),
    documentId
  })
}

const markDegradedEditable = (documentId?: string): void => {
  const element = degradedEditorRef.value
  if (element) element.dataset.editorEditableAt = String(performance.now())
  rendererPerformance.mark('document_editable', {
    phase: 'startup',
    operationId: degradedOperationId(documentId),
    documentId
  })
}

const beginDegradedEditorPerformance = (): void => {
  const generation = ++degradedPerformanceGeneration
  const element = degradedEditorRef.value
  if (!element) return
  const documentId = currentFile.value?.id ?? undefined
  element.dataset.editorOperationId = degradedOperationId(documentId)
  element.dataset.editorOpenStartAt = String(performance.now())
  delete element.dataset.editorFirstScreenAt
  delete element.dataset.editorInteractiveAt
  delete element.dataset.editorEditableAt
  rendererPerformance.mark('document_open_start', {
    phase: 'document-open',
    operationId: degradedOperationId(documentId),
    documentId
  })
  scheduleDegradedEditorPerformanceMilestones({
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    isCurrent: () => generation === degradedPerformanceGeneration && isExtremeDocument.value,
    hasEditorSurface: () => !!degradedEditorRef.value?.querySelector('.cm-editor'),
    markFirstScreen: () => markDegradedFirstScreen(documentId),
    markInteractive: () => markDegradedInteractive(documentId),
    markEditable: () => markDegradedEditable(documentId),
    notifyMainProcess: () => window.electron.ipcRenderer.send('mt::document-editable')
  })
}

watch(
  [isExtremeDocument, () => currentFile.value?.id],
  ([isDegraded]) => {
    if (isDegraded) beginDegradedEditorPerformance()
    else degradedPerformanceGeneration += 1
  },
  { immediate: true, flush: 'post' }
)

const handleFileLoaded = (): void => {
  if (isExtremeDocument.value) beginDegradedEditorPerformance()
}

onMounted(() => {
  bus.on('file-loaded', handleFileLoaded)
  bus.on('view:request-source-code-toggle', handleSourceModeToggleRequest)
  bus.on('TABS::drag-state', handleTabDragState)
  bus.on('plugin-write:cancelled', handlePluginWriteCancelled)
  window.addEventListener('keydown', handleSplitDragKeydown)
  window.addEventListener('blur', cancelPendingSourceModeIntent)
  if (isExtremeDocument.value) beginDegradedEditorPerformance()
})

onBeforeUnmount(() => {
  degradedPerformanceGeneration += 1
  bus.off('file-loaded', handleFileLoaded)
  bus.off('view:request-source-code-toggle', handleSourceModeToggleRequest)
  bus.off('TABS::drag-state', handleTabDragState)
  bus.off('plugin-write:cancelled', handlePluginWriteCancelled)
  cancelDedupCounts.clear()
  pluginWriteCancelToast.value = null
  window.removeEventListener('keydown', handleSplitDragKeydown)
  window.removeEventListener('blur', cancelPendingSourceModeIntent)
  pendingSourceModeIntent = null
  composingDocumentId = null
})

const editorWithTabsRef = ref<HTMLElement | null>(null)
const draggingTabId = ref<string | null>(null)
const splitGuideActive = ref(false)
const splitDropZone = ref<TabSplitDropZoneResult>({
  canSplit: false,
  target: null,
  splitTabId: null
})

const resetSplitDropState = (): void => {
  splitGuideActive.value = false
  splitDropZone.value = { canSplit: false, target: null, splitTabId: null }
}

const handleTabDragState = ({ draggingId }: { draggingId: string | null }): void => {
  draggingTabId.value = draggingId
  if (!draggingId) {
    resetSplitDropState()
  }
}

const handleSplitDragKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape' && draggingTabId.value) {
    draggingTabId.value = null
    resetSplitDropState()
  }
}

const handleSplitDragOver = (event: DragEvent): void => {
  const draggedId = draggingTabId.value
  const container = editorWithTabsRef.value
  if (!draggedId || !container) return
  if (window.innerWidth < SPLIT_DROP_MIN_WINDOW_WIDTH || tabs.value.length <= 1) {
    resetSplitDropState()
    return
  }
  event.preventDefault()
  splitGuideActive.value = true
  const rect = container.getBoundingClientRect()
  splitDropZone.value = evaluateTabSplitDropZone({
    clientX: event.clientX,
    containerRect: { left: rect.left, right: rect.right, width: rect.width },
    windowWidth: window.innerWidth,
    tabCount: tabs.value.length,
    draggedId
  })
}

const handleSplitDragLeave = (event: DragEvent): void => {
  const container = editorWithTabsRef.value
  if (container && event.relatedTarget && container.contains(event.relatedTarget as Node)) {
    return
  }
  resetSplitDropState()
}

const handleSplitDrop = (event: DragEvent): void => {
  if (!draggingTabId.value) return
  event.preventDefault()
  const action = resolveTabDropAction({
    zone: splitDropZone.value,
    isEscPressed: false
  })
  if (action?.type === 'split-right-preview') {
    layoutStore.SET_LAYOUT(action.layoutPatch)
  }
  draggingTabId.value = null
  resetSplitDropState()
}

const splitActive = computed(() => splitEditor.value && !!currentFile.value)
const isNarrowSplitSuspended = computed(
  () => splitActive.value && shouldSuspendSplitForWidth(windowWidth.value)
)
const secondaryFile = computed<IFileState | null>(() => {
  if (!splitActive.value) return null
  const id = normalizeSplitTabId(splitTabId.value, currentFile.value?.id, tabs.value)
  return tabs.value.find((tab) => tab.id === id) ?? null
})
const effectiveSecondaryFile = computed<IFileState | null>(() => {
  if (!splitActive.value) return null
  if (splitMode.value === 'wysiwyg-source') {
    return currentFile.value ?? null
  }
  return secondaryFile.value
})
const primaryPaneStyle = computed(() => {
  if (!splitActive.value || isNarrowSplitSuspended.value || !effectiveSecondaryFile.value) {
    return undefined
  }
  return {
    flex: `0 0 ${splitRatio.value}%`
  }
})

const editSyncCoordinator = new SplitEditSyncCoordinator({
  initialMarkdown: splitActive.value ? props.markdown : '',
  onSync: (target, nextMarkdown) => {
    const file = currentFile.value
    if (!file || !splitActive.value || splitMode.value !== 'wysiwyg-source') return
    if (target === 'wysiwyg') {
      bus.emit('split-sync-to-wysiwyg', { id: file.id, markdown: nextMarkdown })
    } else if (target === 'source') {
      splitPaneRef.value?.applySyncedMarkdown(nextMarkdown)
    }
  }
})

const scrollSyncLock = new SplitScrollSyncLock(splitSyncScroll.value)

watch(
  splitSyncScroll,
  (enabled) => {
    scrollSyncLock.setEnabled(enabled)
  },
  { immediate: true }
)

watch(
  () => [splitActive.value, splitMode.value, isExtremeDocument.value, props.sourceCode] as const,
  ([active, mode, extreme, isSource]) => {
    if (!active || mode !== 'wysiwyg-source') return
    if (extreme) {
      layoutStore.SET_SPLIT_MODE('dual-document')
      return
    }
    if (isSource) {
      if (currentFile.value) currentFile.value.sourceCodeMode = false
      preferencesStore.SET_MODE({ type: 'sourceCode', checked: false })
      preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: false })
    }
  },
  { immediate: true }
)

watch(
  () => currentFile.value?.id,
  () => {
    if (!splitActive.value || splitMode.value !== 'wysiwyg-source') return
    editSyncCoordinator.reset(props.markdown)
  }
)

watch(
  splitActive,
  (active) => {
    if (!active) return
    if (typeof window !== 'undefined') {
      windowWidth.value = window.innerWidth
    }
    if (splitMode.value === 'wysiwyg-source') {
      editSyncCoordinator.reset(props.markdown)
    }
  }
)

watch(
  () => props.markdown,
  (nextMarkdown) => {
    if (!splitActive.value || splitMode.value !== 'wysiwyg-source') return
    if (editSyncCoordinator.shouldIgnoreExternalUpdate('wysiwyg', nextMarkdown)) return
    editSyncCoordinator.notifyEdit('wysiwyg', nextMarkdown)
  }
)

const handleSecondarySourceEdit = (nextMarkdown: string): void => {
  const file = currentFile.value
  if (!file || !splitActive.value || splitMode.value !== 'wysiwyg-source') return
  if (editSyncCoordinator.shouldIgnoreExternalUpdate('source', nextMarkdown)) return
  editSyncCoordinator.notifyEdit('source', nextMarkdown)
}

const handleSecondarySourceScroll = (payload: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  topLine?: number
  lineFrac?: number
}): void => {
  if (!splitActive.value || splitMode.value !== 'wysiwyg-source') return
  if (!scrollSyncLock.acquire('secondary')) return
  const ratio = SplitScrollSyncLock.computeScrollRatio(
    payload.scrollTop,
    payload.scrollHeight,
    payload.clientHeight
  )
  bus.emit('split-sync-scroll-wysiwyg', {
    ratio,
    ...(typeof payload.topLine === 'number'
      ? { topLine: payload.topLine, lineFrac: payload.lineFrac ?? 0 }
      : {})
  })
}

const handleWysiwygScroll = (payload: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  topLine?: number
  lineFrac?: number
}): void => {
  if (!splitActive.value || splitMode.value !== 'wysiwyg-source') return
  if (!scrollSyncLock.acquire('primary')) return
  if (typeof payload.topLine === 'number') {
    splitPaneRef.value?.scrollSourceToLine(payload.topLine, payload.lineFrac ?? 0)
    return
  }
  const ratio = SplitScrollSyncLock.computeScrollRatio(
    payload.scrollTop,
    payload.scrollHeight,
    payload.clientHeight
  )
  splitPaneRef.value?.setSourceScrollRatio(ratio)
}

const handleSelectSecondaryTab = (tabId: string): void => {
  layoutStore.SET_SPLIT_TAB(tabId)
}

const resetSplitRatio = (): void => {
  layoutStore.SET_SPLIT_RATIO(SPLIT_RATIO_DEFAULT)
}

const handleSplitterKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    layoutStore.SET_SPLIT_RATIO(adjustSplitRatioByStep(splitRatio.value, -SPLIT_RATIO_KEYBOARD_STEP))
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    layoutStore.SET_SPLIT_RATIO(adjustSplitRatioByStep(splitRatio.value, SPLIT_RATIO_KEYBOARD_STEP))
  }
}

const handleSplitterPointerMove = (event: PointerEvent): void => {
  const container = editorWithTabsRef.value?.querySelector('.container') as HTMLElement | null
  if (!container) return
  const rect = container.getBoundingClientRect()
  layoutStore.SET_SPLIT_RATIO(computeRatioFromPointer(event.clientX, rect.left, rect.width))
}

const stopSplitterDrag = (): void => {
  if (!isDraggingSplitter.value) return
  isDraggingSplitter.value = false
  window.removeEventListener('pointermove', handleSplitterPointerMove)
  window.removeEventListener('pointerup', stopSplitterDrag)
  window.removeEventListener('pointercancel', stopSplitterDrag)
}

const handleSplitterPointerDown = (event: PointerEvent): void => {
  event.preventDefault()
  isDraggingSplitter.value = true
  window.addEventListener('pointermove', handleSplitterPointerMove)
  window.addEventListener('pointerup', stopSplitterDrag)
  window.addEventListener('pointercancel', stopSplitterDrag)
}

const handleWindowResize = (): void => {
  if (!splitActive.value) return
  windowWidth.value = window.innerWidth
}

onMounted(() => {
  window.addEventListener('resize', handleWindowResize, { passive: true })
  bus.on('split-wysiwyg-scroll', handleWysiwygScroll)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleWindowResize)
  bus.off('split-wysiwyg-scroll', handleWysiwygScroll)
  stopSplitterDrag()
  editSyncCoordinator.dispose()
})

watch(
  [splitActive, () => currentFile.value?.id, tabs, splitTabId],
  () => {
    if (!splitActive.value) return
    const nextId = getDefaultSplitTabId(currentFile.value?.id, tabs.value)
    const normalizedId = normalizeSplitTabId(splitTabId.value, currentFile.value?.id, tabs.value)
    if (normalizedId && normalizedId !== splitTabId.value) {
      layoutStore.SET_SPLIT_TAB(normalizedId)
    } else if (!splitTabId.value && nextId) {
      layoutStore.SET_SPLIT_TAB(nextId)
    }
  },
  { immediate: true }
)

const activateSecondary = (): void => {
  const state = promoteSplitTab(currentFile.value?.id, secondaryFile.value?.id, tabs.value)
  if (!state) return
  const nextFile = tabs.value.find((tab) => tab.id === state.primaryId)
  if (!nextFile) return
  editorStore.UPDATE_CURRENT_FILE(nextFile)
  layoutStore.SET_SPLIT_TAB(state.secondaryId)
}
</script>

<style scoped>
.editor-with-tabs {
  position: relative;
  height: 100%;
  flex: 1;
  min-width: 0;
  /* The in-flow sidebar is already accounted for by the flex parent. When
     the sidebar becomes an overlay it leaves that flow, so an explicit
     `100vw - sidebarWidth` cap would incorrectly shrink the editor. */
  display: flex;
  flex-direction: column;

  overflow: hidden;
  background: var(--editorBgColor);
  & > .container {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
}

.primary-editor-pane {
  position: relative;
  display: flex;
  flex: 1 1 50%;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.primary-editor-pane.has-frontmatter-bar :deep(pre.mu-frontmatter) {
  display: none !important;
}

.primary-editor-pane > :deep(.editor-wrapper),
.primary-editor-pane > :deep(.source-code),
.primary-editor-pane > .degraded-editor-component {
  min-width: 0;
  min-height: 0;
}

.degraded-editor-component {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.degraded-editor-component > :deep(.source-code) {
  flex: 1;
  min-height: 0;
}

.degraded-editor-notice {
  flex: 0 0 auto;
  padding: var(--space-2) var(--space-4);
  color: var(--text-tertiary);
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--font-size-shortcut);
}

.editor-with-tabs.is-resizing-split {
  user-select: none;
}

.split-narrow-notice {
  flex: 0 0 auto;
  width: 100%;
  padding: var(--space-2, 8px) var(--space-4, 16px);
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--font-size-shortcut, 12px);
}

.is-split .primary-editor-pane {
  min-width: 360px;
}

.split-resizer {
  position: relative;
  flex: 0 0 4px;
  width: 4px;
  cursor: col-resize;
  display: flex;
  align-items: stretch;
  justify-content: center;
  background: transparent;
  outline: none;
  z-index: 2;
}

.split-resizer-line {
  width: 1px;
  background: var(--border-subtle);
  transition: width 120ms ease, background-color 120ms ease;
}

.split-resizer:hover .split-resizer-line,
.split-resizer:focus-visible .split-resizer-line,
.is-resizing-split .split-resizer-line {
  width: 2px;
  background: var(--color-accent);
}

.split-dropzone-guide {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 4px;
  background: var(--color-accent);
  pointer-events: none;
  z-index: var(--z-floating, 100);
}

.split-dropzone-preview {
  position: absolute;
  top: 8px;
  right: 8px;
  bottom: 8px;
  width: calc(25% - 8px);
  background: var(--split-dropzone-bg, rgb(11 99 229 / 9%));
  border: 2px dashed var(--split-dropzone-border, rgb(11 99 229 / 55%));
  border-radius: var(--radius-md, 6px);
  pointer-events: none;
  z-index: var(--z-floating, 100);
}

.remote-image-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-2, 8px) var(--space-3, 12px);
  padding: var(--space-2, 8px) var(--space-4, 16px);
  border-bottom: 1px solid var(--border-subtle, #E7E9ED);
  font-family: var(--font-family-ui, system-ui, sans-serif);
  font-size: var(--font-ui-sm, 12px);
  line-height: 1.4;
  flex-shrink: 0;
}

.remote-image-banner--blocked {
  border-left: 3px solid var(--color-info, #3978b8);
  background: var(--surface-elevated, #ffffff);
  color: var(--text-primary, #1f2329);
}

.remote-image-banner--allowed {
  border-left: 3px solid var(--color-success, #1f9d62);
  background: var(--color-success-soft, rgb(31 157 98 / 10%));
  color: var(--color-success-text, #16794b);
}

.remote-image-banner__main {
  display: flex;
  align-items: center;
  gap: var(--space-2, 8px);
  min-width: 0;
  flex: 1;
}

.remote-image-banner__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.remote-image-banner__icon--info {
  color: var(--color-info, #3978b8);
}

.remote-image-banner__text {
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.remote-image-banner__meta {
  color: var(--text-secondary, #59636e);
  margin-left: 4px;
  font-size: 11px;
}

.remote-image-banner__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.remote-image-banner__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm, 4px);
  font-size: var(--font-ui-sm, 12px);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--motion-fast, 120ms), border-color var(--motion-fast, 120ms);
}

.remote-image-banner__btn:focus-visible,
.remote-image-banner__dismiss:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.remote-image-banner__btn--primary {
  background: var(--color-accent-solid, #0B63E5);
  color: #ffffff;
  border: 1px solid var(--color-accent-solid, #0B63E5);
}

.remote-image-banner__btn--primary:hover {
  background: var(--color-accent-solid-hover, #0959D0);
  border-color: var(--color-accent-solid-hover, #0959D0);
}

.remote-image-banner__btn--secondary {
  background: var(--surface-editor, #ffffff);
  color: var(--text-primary, #1f2329);
  border: 1px solid var(--border-default, #DADDE3);
}

.remote-image-banner__btn--secondary:hover {
  background: var(--surface-hover, #F0F2F5);
}

.remote-image-banner__dismiss {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--icon-secondary, #7b8794);
  font-size: 15px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.remote-image-banner__dismiss:hover {
  background: var(--surface-hover, #F0F2F5);
  color: var(--icon-primary, #3d4650);
}

.os-ro-intercept-bar {
  border-left: 3px solid var(--color-warning);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}
.os-ro-intercept-cta {
  background: var(--color-warning-solid);
  border: 1px solid var(--color-warning-solid);
  color: var(--text-on-accent);
}
.os-ro-intercept-cta:hover { filter: brightness(0.94); }
.os-ro-intercept-sec {
  border: 0;
  background: transparent;
  color: var(--color-warning-text);
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
  white-space: nowrap;
}
.os-ro-intercept-sec:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.as-fail { background: var(--color-danger-soft); border-left: 3px solid var(--color-danger); }
.as-fail.is-conflict { background: var(--color-warning-soft); border-left-color: var(--color-warning); }
.as-fail__i {
  width: 20px; height: 20px; border-radius: 50%; background: var(--color-danger-solid); color: var(--text-on-accent); font: 700 12px/1 sans-serif;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.as-fail.is-conflict .as-fail__i { background: var(--color-warning-solid); }
.as-fail b { color: var(--color-danger-text); font-weight: 500; }
.as-fail.is-conflict b { color: var(--color-warning-text); }
.as-fail__s { color: var(--text-secondary); font-size: 11.5px; margin-left: 6px; }
.as-fail__cta { background: var(--color-danger-solid); border: 1px solid var(--color-danger-solid); color: var(--text-on-accent); }
.as-fail.is-conflict .as-fail__cta { background: var(--color-accent-solid); border-color: var(--color-accent-solid); }
.as-fail__cta:hover { filter: brightness(0.95); }
@media (max-width: 600px) {
  .as-fail__s { display: block; margin-left: 0; margin-top: 2px; }
  .remote-image-banner__actions { flex-wrap: wrap; }
}
</style>
