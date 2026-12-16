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
        data-testid="primary-editor-pane"
        :style="primaryPaneStyle"
        :data-tab-lifecycle="currentFile ? tabLifecycle[currentFile.id] ?? 'active' : 'none'"
      >
        <div
          v-if="blockedRemoteImagesCount > 0"
          class="remote-image-blocked-banner"
          data-testid="remote-image-blocked-banner"
          role="status"
          aria-live="polite"
        >
          <span class="remote-image-blocked-banner__text">
            {{ t('editor.remoteImagesBlocked.banner', { count: blockedRemoteImagesCount }) }}
          </span>
          <button
            type="button"
            class="remote-image-blocked-banner__action"
            data-testid="remote-image-allow-once-btn"
            @click="handleAllowRemoteImagesOnce"
          >
            {{ t('editor.remoteImagesBlocked.allowOnce') }}
          </button>
        </div>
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
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { shouldUseDegradedLargeDocumentMode } from '@/util/largeDocumentMode'
import { isPlainTextDocumentPath } from '@shared/plainTextFiles'
import { rendererPerformance } from '@/services/performance/runtime'
import bus from '../../bus'
import { scheduleDegradedEditorPerformanceMilestones } from './degradedEditorPerformance'
import Editor from './editor.vue'
import TabNotifications from './notifications.vue'
import SplitDocumentPane from './splitDocumentPane.vue'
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

// Source mode is optional and disabled by default. Keep CodeMirror and its
// language/runtime dependencies out of the WYSIWYG first-paint path.
const SourceCode = defineAsyncComponent(() => import('./sourceCode.vue'))
const EditorSearch = defineAsyncComponent(() => import('../search/index.vue'))
const FrontmatterPropertyBar = defineAsyncComponent(
  () => import('../frontmatter/FrontmatterPropertyBar.vue')
)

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
const { currentFile, tabs, tabLifecycle, blockedRemoteImagesByTab, temporarilyAllowedRemoteImageTabs } = storeToRefs(editorStore)
const { blockRemoteImages } = storeToRefs(preferencesStore)

const blockedRemoteImagesCount = computed(() => {
  const id = currentFile.value?.id
  if (!id || !blockRemoteImages.value || temporarilyAllowedRemoteImageTabs.value[id]) {
    return 0
  }
  return blockedRemoteImagesByTab.value[id]?.length ?? 0
})

const handleAllowRemoteImagesOnce = () => {
  const id = currentFile.value?.id
  if (!id) return
  editorStore.allowRemoteImagesForTab(id)
}
const { splitEditor, splitTabId, splitMode, splitSyncScroll, splitRatio } = storeToRefs(layoutStore)
const splitPaneRef = ref<{
  setSourceScrollRatio: (ratio: number) => void
  applySyncedMarkdown: (markdown: string) => void
} | null>(null)
const windowWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 1280)
const isDraggingSplitter = ref(false)

const isExtremeDocument = computed(() => shouldUseDegradedLargeDocumentMode(props.markdown))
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
  window.addEventListener('keydown', handleSplitDragKeydown)
  window.addEventListener('blur', cancelPendingSourceModeIntent)
  if (isExtremeDocument.value) beginDegradedEditorPerformance()
})

onBeforeUnmount(() => {
  degradedPerformanceGeneration += 1
  bus.off('file-loaded', handleFileLoaded)
  bus.off('view:request-source-code-toggle', handleSourceModeToggleRequest)
  bus.off('TABS::drag-state', handleTabDragState)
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
}): void => {
  if (!splitActive.value || splitMode.value !== 'wysiwyg-source') return
  if (!scrollSyncLock.acquire('secondary')) return
  const ratio = SplitScrollSyncLock.computeScrollRatio(
    payload.scrollTop,
    payload.scrollHeight,
    payload.clientHeight
  )
  bus.emit('split-sync-scroll-wysiwyg', { ratio })
}

const handleWysiwygScroll = (payload: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}): void => {
  if (!splitActive.value || splitMode.value !== 'wysiwyg-source') return
  if (!scrollSyncLock.acquire('primary')) return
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
  display: flex;
  flex: 1 1 50%;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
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

.remote-image-blocked-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 12px);
  padding: var(--space-2, 8px) var(--space-4, 16px);
  background: var(--color-warning-soft, rgb(183 121 31 / 10%));
  border-bottom: 1px solid var(--border-subtle, #E7E9ED);
  color: var(--color-warning-text, #9a4d0c);
  font-family: var(--font-family-ui, system-ui, sans-serif);
  font-size: var(--font-ui-sm, 12px);
  line-height: 1.4;
  flex-shrink: 0;
}

.remote-image-blocked-banner__action {
  padding: 4px 10px;
  border: 1px solid var(--border-default, #DADDE3);
  border-radius: var(--radius-sm, 4px);
  background: var(--surface-elevated, #ffffff);
  color: var(--text-primary, #1f2329);
  font-size: var(--font-ui-sm, 12px);
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
}

.remote-image-blocked-banner__action:hover {
  background: var(--surface-hover, #F0F2F5);
}
</style>
