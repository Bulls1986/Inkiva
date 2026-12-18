<template>
  <div class="editor-container">
    <title-bar
      :project="projectTree"
      :pathname="pathname"
      :filename="filename"
      :active="windowActive"
      :word-count="wordCount"
      :platform="platform"
      :is-saved="isSaved"
      :durability-status="durabilityStatus"
    />

    <div class="editor-workspace">
      <side-bar v-if="init" />

      <div
        class="editor-middle"
        :style="{ '--markdown-content-side-padding': `${dualLayout.editorSidePadding}px` }"
      >
        <recovery-center />
        <sandbox-sticky-bar v-if="init && onboardingStore.sandboxActive" />
        <multi-chapter-read-bar v-else-if="hasCurrentFile && init && outlineMultiReadOpen" />
        <inline-review-bar v-else-if="hasCurrentFile && init && inlineReviewBarOpen" />
        <!--
          The sidebar navigation and document tabs share this workspace header
          band. Keeping the tab strip inside the editor column preserves the
          single-sidebar reading frame from the reference design instead of
          making the tabs look like a second, full-width application toolbar.
        -->
        <div
          v-if="hasCurrentFile && init && !onboardingStore.sandboxActive"
          v-show="showTabBar"
          class="document-tabs-row"
          data-testid="document-tabs-row"
        >
          <tabs />
        </div>
        <div
          v-if="!init"
          class="editor-placeholder"
        />
        <sandbox-playground-pane v-if="init && onboardingStore.sandboxActive" />
        <view-morph-sticky-bar v-if="init && !onboardingStore.sandboxActive && viewMorphStore.isMainCanvasMode && projectTree" />
        <recent
          v-if="!hasCurrentFile && init"
          v-show="!onboardingStore.sandboxActive && (!viewMorphStore.isMainCanvasMode || !projectTree)"
        />
        <editor-with-tabs
          v-if="hasCurrentFile && init"
          v-show="!onboardingStore.sandboxActive && (!viewMorphStore.isMainCanvasMode || !projectTree)"
          :markdown="markdown"
          :cursor="cursor"
          :muya-index-cursor="muyaIndexCursor"
          :source-code="sourceCode"
          :text-direction="textDirection"
          :platform="platform"
        />
        <view-morph-canvas v-if="init && !onboardingStore.sandboxActive && viewMorphStore.isMainCanvasMode && projectTree" />
        <relation-vein-bar v-if="hasCurrentFile && init && !onboardingStore.sandboxActive && projectTree && !viewMorphStore.isMainCanvasMode" />
        <review-annotation-overlay v-if="hasCurrentFile && init && !onboardingStore.sandboxActive && !viewMorphStore.isMainCanvasMode" />
      </div>

      <review-annotation-panel v-if="init && reviewPanelOpen" />
      <agents-lint-panel v-else-if="init && agentsLintPanelOpen" />
      <aside
        v-else-if="init && dualLayout.showRightOutline"
        class="right-pinned-outline"
        data-testid="right-pinned-outline"
        :style="{ width: `${dualLayout.effectiveRightWidth}px` }"
        :aria-label="t('sideBar.toc.pinnedTitle')"
      >
        <toc :pinned-right="true" />
      </aside>
    </div>

    <command-palette />
    <about-dialog />
    <export-setting-dialog />
    <rename />
    <orphan-images-dialog />
    <batch-export-dialog />
    <book-export-dialog />
    <web-clipper-dialog />
    <assets-rename-dialog />
    <link-refactor-dialog v-if="linkRefactorStore.dialogVisible" />
    <image-rename-prompt-dialog />
    <import-modal />
    <batch-replace-confirm-modal />
    <save-failure-recovery-modal />
    <document-encryption-modal
      v-if="encryptionModalOpen"
      ref="encryptionModalRef"
      :mode="encryptionModalMode"
      :filename="encryptionModalFilename"
      :submitting="encryptionModalSubmitting"
      :server-error="encryptionModalError"
      @close="closeEncryptionModal"
      @close-tab="handleEncryptionCloseTab"
      @submit="handleEncryptionSubmit"
    />
    <history-diff-dialog
      v-if="diffDialogState && diffDialogState.entry && diffDialogState.snapshot"
      :mode="diffDialogState.mode"
      :left-title="diffDialogState.leftTitle"
      :right-title="diffDialogState.rightTitle"
      :is-read-only="Boolean(editorStore.currentFile?.isReadOnly)"
      :document-title="diffDialogState.documentTitle"
      :formatted-date="diffDialogState.formattedDate"
      :reason-label="diffDialogState.reasonLabel"
      :current-markdown="diffDialogState.rightMarkdown"
      :entry="diffDialogState.entry"
      :snapshot="diffDialogState.snapshot"
      :can-restore="canRestore"
      :restoring="restoringSnapshotId === diffDialogState.entry.id"
      @close="documentIntelligenceStore.CLOSE_DIFF_DIALOG()"
      @open-copy="handleDiffOpenCopy"
      @restore="handleDiffRestore"
      @adopt-disk="handleDiffAdoptDisk"
      @keep-local="handleDiffKeepLocal"
    />
    <context-bundle-drawer
      v-if="showContextBundleDrawer"
      :visible="showContextBundleDrawer"
      :active-relative-path="activeContextRelativePath"
      :preselected-paths="contextBundlePreselectedPaths"
      @close="closeContextBundleDrawer"
    />
    <batch-refactor-dialog v-if="viewMorphStore.batchRefactorOpen" />
    <portable-bundle-dialog v-if="viewMorphStore.portableBundleOpen" />
    <workspace-switcher-dialog v-if="viewMorphStore.workspaceSwitcherOpen" />
    <slideshow-overlay
      v-if="slideshowVisible && editorStore.currentFile"
      :markdown="editorStore.currentFile.markdown"
      :cursor-line="slideshowCursorLine"
      :pathname="editorStore.currentFile.pathname"
      @close="closeSlideshow"
    />
    <template-picker-modal
      v-if="templateModalVisible"
      @close="templateModalVisible = false"
      @create="handleCreateFromTemplate"
    />
    <document-export-overlay :controller="documentExportController" />
    <typst-export-dialog />
    <publish-copy-dialog v-if="publishCopyStore.dialogVisible" />
    <blog-draft-confirm-dialog v-if="publishCopyStore.draftDialogVisible" />
    <preflight-drawer v-if="preflightDrawerOpen" />
    <outline-intelligence-drawer v-if="init && outlineIntelligenceOpen" />
    <outline-corkboard-modal v-if="init && outlineCorkboardOpen" />
    <delivery-hub-modal v-if="init && outlineDeliveryOpen" />
    <prompt-runner-drawer v-if="init && liveLinksPromptOpen" />
    <pdf-split-pane-drawer v-if="init && liveLinksPdfSplitOpen" />
    <live-link-card-overlay v-if="hasCurrentFile && init && (liveLinksHasTargets || liveLinksHasPromptVars || liveLinksPanelOpen)" />
    <live-whiteboard-modal v-if="init && liveLinksWhiteboardOpen" />
    <contextual-hint-capsule v-if="init && onboardingStore.activeHint" />
    <shortcut-cheatsheet-modal v-if="init && onboardingStore.cheatsheetOpen" />
    <whats-new-modal v-if="init && onboardingStore.whatsNewOpen" />
    <update-card />
    <editor-status-bar v-if="hasCurrentFile && init && showStatusBar" />
    <update-status-bar v-else />
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  watch,
  nextTick,
  onMounted,
  onBeforeUnmount,
  ref,
  shallowRef,
  defineAsyncComponent
} from 'vue'
import { useMainStore } from '@/store'
import { storeToRefs } from 'pinia'
import { addStyles, addThemeStyle, addCustomStyle, syncCssSnippetStyles, type AddStylesOptions } from '@/util/theme'
import Recent from '@/components/recent/index.vue'
import EditorWithTabs from '@/components/editorWithTabs/index.vue'
import Tabs from '@/components/editorWithTabs/tabs.vue'
import TitleBar from '@/components/titleBar/index.vue'
import SideBar from '@/components/sideBar/index.vue'
import UpdateCard from '@/components/updater/UpdateCard.vue'
import UpdateStatusBar from '@/components/updater/UpdateStatusBar.vue'
import EditorStatusBar from '@/components/statusBar/EditorStatusBar.vue'
import SaveFailureRecoveryModal from '@/components/editorWithTabs/SaveFailureRecoveryModal.vue'
import bus from '@/bus'
import notice from '@/services/notification'
import { DEFAULT_STYLE } from '@/config'
import { computeDualSidebarGeometry, useLayoutStore } from '@/store/layout'
import { useI18n } from 'vue-i18n'
import { useListenForMainStore } from '@/store/listenForMain'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { useCommandCenterStore } from '@/store/commandCenter'
import { useProjectStore } from '@/store/project'
import { useRecentDocumentsStore } from '@/store/recentDocuments'
import { useNotificationStore } from '@/store/notification'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import { useGitStore } from '@/store/git'
import { useReviewAnnotationsStore } from '@/store/reviewAnnotations'
import { useAgentsLintStore } from '@/store/agentsLint'
import { useUpdaterStore } from '@/store/updater'
import { usePreflightStore } from '@/store/preflight'
import { useLiveLinksStore } from '@/store/liveLinks'
import { useInlineReviewStore } from '@/store/inlineReview'
import { useLinkRefactorStore } from '@/store/linkRefactor'
import { usePublishCopyStore } from '@/store/publishCopy'
import { useViewMorphStore } from '@/store/viewMorph'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'
import { rendererPerformance } from '@/services/performance/runtime'
import { Context } from '@inkiva/kernel'
import { createSlideshowPlugin } from '@/services/slideshow/slideshowPlugin'
import { createFrontmatterTemplatesPlugin } from '@/services/frontmatterTemplates/frontmatterTemplatesPlugin'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import { initDocumentExportController } from '@/services/documentExport'
import type { DocumentExportFormat } from '@shared/types/documentExport'
import { detectEditedMarkdownHint } from '@shared/onboardingDiscovery/contextualHintEngine'
import type { ContextualHintId, SandboxStageId } from '@shared/types/onboardingDiscovery'
import DocumentExportOverlay from '@/components/documentExport/DocumentExportOverlay.vue'

const AboutDialog = defineAsyncComponent(() => import('@/components/about/index.vue'))
const OrphanImagesDialog = defineAsyncComponent(() => import('@/components/orphanImages/OrphanImagesDialog.vue'))
const BatchExportDialog = defineAsyncComponent(() => import('@/components/batchExport/BatchExportDialog.vue'))
const BookExportDialog = defineAsyncComponent(() => import('@/components/bookExport/BookExportDialog.vue'))
const TypstExportDialog = defineAsyncComponent(() => import('@/components/typstExport/TypstExportDialog.vue'))
const PublishCopyDialog = defineAsyncComponent(() => import('@/components/publishCopy/PublishCopyDialog.vue'))
const BlogDraftConfirmDialog = defineAsyncComponent(() => import('@/components/publishCopy/BlogDraftConfirmDialog.vue'))
const PreflightDrawer = defineAsyncComponent(() => import('@/components/preflight/PreflightDrawer.vue'))
const MultiChapterReadBar = defineAsyncComponent(() => import('@/components/outlineStudio/MultiChapterReadBar.vue'))
const OutlineIntelligenceDrawer = defineAsyncComponent(() => import('@/components/outlineStudio/OutlineIntelligenceDrawer.vue'))
const OutlineCorkboardModal = defineAsyncComponent(() => import('@/components/outlineStudio/OutlineCorkboardModal.vue'))
const DeliveryHubModal = defineAsyncComponent(() => import('@/components/outlineStudio/DeliveryHubModal.vue'))
const LiveLinkCardOverlay = defineAsyncComponent(() => import('@/components/liveLinks/LiveLinkCardOverlay.vue'))
const PromptRunnerDrawer = defineAsyncComponent(() => import('@/components/liveLinks/PromptRunnerDrawer.vue'))
const PdfSplitPaneDrawer = defineAsyncComponent(() => import('@/components/liveLinks/PdfSplitPaneDrawer.vue'))
const LiveWhiteboardModal = defineAsyncComponent(() => import('@/components/liveLinks/LiveWhiteboardModal.vue'))
const SandboxStickyBar = defineAsyncComponent(() => import('@/components/onboarding/SandboxStickyBar.vue'))
const SandboxPlaygroundPane = defineAsyncComponent(() => import('@/components/onboarding/SandboxPlaygroundPane.vue'))
const ContextualHintCapsule = defineAsyncComponent(() => import('@/components/onboarding/ContextualHintCapsule.vue'))
const ShortcutCheatsheetModal = defineAsyncComponent(() => import('@/components/onboarding/ShortcutCheatsheetModal.vue'))
const WhatsNewModal = defineAsyncComponent(() => import('@/components/onboarding/WhatsNewModal.vue'))
const InlineReviewBar = defineAsyncComponent(
  () => import('@/components/inlineReview/InlineReviewBar.vue')
)
const ViewMorphStickyBar = defineAsyncComponent(() => import('@/components/viewMorph/ViewMorphStickyBar.vue'))
const ViewMorphCanvas = defineAsyncComponent(() => import('@/components/viewMorph/ViewMorphCanvas.vue'))
const RelationVeinBar = defineAsyncComponent(() => import('@/components/viewMorph/RelationVeinBar.vue'))
const BatchRefactorDialog = defineAsyncComponent(() => import('@/components/viewMorph/BatchRefactorDialog.vue'))
const PortableBundleDialog = defineAsyncComponent(() => import('@/components/viewMorph/PortableBundleDialog.vue'))
const WorkspaceSwitcherDialog = defineAsyncComponent(() => import('@/components/viewMorph/WorkspaceSwitcherDialog.vue'))
const WebClipperDialog = defineAsyncComponent(() => import('@/components/webClipper/WebClipperDialog.vue'))
const CommandPalette = defineAsyncComponent(() => import('@/components/commandPalette/index.vue'))
const ExportSettingDialog = defineAsyncComponent(
  () => import('@/components/exportSettings/index.vue')
)
const Rename = defineAsyncComponent(() => import('@/components/rename/index.vue'))
const Toc = defineAsyncComponent(() => import('@/components/sideBar/toc.vue'))
const AssetsRenameDialog = defineAsyncComponent(
  () => import('@/components/rename/AssetsRenameDialog.vue')
)
const LinkRefactorDialog = defineAsyncComponent(
  () => import('@/components/linkRefactor/LinkRefactorDialog.vue')
)
const ImageRenamePromptDialog = defineAsyncComponent(
  () => import('@/components/rename/ImageRenamePromptDialog.vue')
)
const ImportModal = defineAsyncComponent(() => import('@/components/import/index.vue'))
const BatchReplaceConfirmModal = defineAsyncComponent(
  () => import('@/components/sideBar/BatchReplaceConfirmModal.vue')
)
const SlideshowOverlay = defineAsyncComponent(
  () => import('@/components/slideshow/SlideshowOverlay.vue')
)

const slideshowVisible = ref(false)
const slideshowCursorLine = ref<number | undefined>(undefined)
let slideshowKernelCtx: Context | null = null

const closeSlideshow = (): void => {
  slideshowVisible.value = false
  slideshowCursorLine.value = undefined
}

const TemplatePickerModal = defineAsyncComponent(
  () => import('@/components/templates/TemplatePickerModal.vue')
)

const templateModalVisible = ref(false)
let frontmatterKernelCtx: Context | null = null

const handleCreateFromTemplate = (payload: { title: string; markdown: string }): void => {
  templateModalVisible.value = false
  bus.emit('mt::new-untitled-tab', {
    selected: true,
    markdown: payload.markdown
  })
}
const RecoveryCenter = defineAsyncComponent(() => import('@/components/recoveryCenter/index.vue'))
const HistoryDiffDialog = defineAsyncComponent(
  () => import('@/components/sideBar/HistoryDiffDialog.vue')
)
const ReviewAnnotationOverlay = defineAsyncComponent(
  () => import('@/components/reviewAnnotations/ReviewAnnotationOverlay.vue')
)
const ReviewAnnotationPanel = defineAsyncComponent(
  () => import('@/components/reviewAnnotations/ReviewAnnotationPanel.vue')
)
const AgentsLintPanel = defineAsyncComponent(
  () => import('@/components/agentsLint/AgentsLintPanel.vue')
)
const ContextBundleDrawer = defineAsyncComponent(
  () => import('@/components/contextBundle/ContextBundleDrawer.vue')
)
const DocumentEncryptionModal = defineAsyncComponent(
  () => import('@/components/encryption/DocumentEncryptionModal.vue')
)
import type { EncryptionModalMode } from '@/components/encryption/DocumentEncryptionModal.vue'

const encryptionModalOpen = ref(false)
const encryptionModalMode = ref<EncryptionModalMode>('encrypt')
const encryptionModalTabId = ref<string | null>(null)
const encryptionModalSubmitting = ref(false)
const encryptionModalError = ref('')
const encryptionModalRef = ref<{ focusPrimaryInput?: () => void } | null>(null)
const dismissedUnlockTabIds = ref<Set<string>>(new Set())

const encryptionModalFilename = computed(() => {
  const tab = editorStore.tabs.find((item) => item.id === encryptionModalTabId.value) ?? editorStore.currentFile
  return tab?.filename ?? ''
})

const openEncryptionModal = (payload: { mode: EncryptionModalMode; tabId?: string }): void => {
  const tab =
    (payload.tabId ? editorStore.tabs.find((item) => item.id === payload.tabId) : null) ??
    editorStore.currentFile
  if (!tab) return
  let resolvedMode = payload.mode
  if (tab.isEncrypted) {
    if (tab.isLocked) {
      resolvedMode = 'unlock'
    } else if (resolvedMode === 'encrypt' || resolvedMode === 'unlock') {
      resolvedMode = 'change'
    }
  } else if (resolvedMode !== 'encrypt') {
    resolvedMode = 'encrypt'
  }
  encryptionModalMode.value = resolvedMode
  encryptionModalTabId.value = tab.id
  encryptionModalError.value = ''
  encryptionModalSubmitting.value = false
  encryptionModalOpen.value = true
}

const closeEncryptionModal = (): void => {
  if (encryptionModalMode.value === 'unlock' && encryptionModalTabId.value) {
    dismissedUnlockTabIds.value.add(encryptionModalTabId.value)
  }
  encryptionModalOpen.value = false
  encryptionModalError.value = ''
  encryptionModalSubmitting.value = false
}

const handleEncryptionCloseTab = (): void => {
  const tab = editorStore.tabs.find((item) => item.id === encryptionModalTabId.value) ?? editorStore.currentFile
  encryptionModalOpen.value = false
  encryptionModalError.value = ''
  if (tab) {
    editorStore.CLOSE_TAB(tab)
  }
}

const handleEncryptionLockNow = (): void => {
  editorStore.LOCK_ENCRYPTED_TAB().catch(() => undefined)
}

const handleEncryptionSubmit = async (payload: {
  mode: EncryptionModalMode
  password?: string
  currentPassword?: string
  newPassword?: string
}): Promise<void> => {
  const tabId = encryptionModalTabId.value ?? editorStore.currentFile?.id
  if (!tabId) return
  encryptionModalSubmitting.value = true
  encryptionModalError.value = ''
  try {
    if (payload.mode === 'encrypt') {
      const res = await editorStore.ENCRYPT_TAB(tabId, payload.newPassword ?? '')
      if (res.ok) {
        encryptionModalOpen.value = false
        notice.notify({
          title: t('encryption.encryptSuccessTitle'),
          message: t('encryption.encryptSuccessMessage'),
          type: 'info',
          time: 4000,
          showConfirm: false
        })
      } else if (!res.canceled) {
        encryptionModalError.value = res.message || t('encryption.operationFailed')
      } else {
        encryptionModalOpen.value = false
      }
      return
    }
    if (payload.mode === 'unlock') {
      const res = await editorStore.UNLOCK_TAB(tabId, payload.password ?? '')
      if (res.ok) {
        dismissedUnlockTabIds.value.delete(tabId)
        encryptionModalOpen.value = false
      } else {
        encryptionModalError.value =
          res.reason === 'wrong-password'
            ? t('encryption.wrongPassword')
            : res.message || t('encryption.operationFailed')
        encryptionModalRef.value?.focusPrimaryInput?.()
      }
      return
    }
    if (payload.mode === 'change') {
      const res = await editorStore.CHANGE_TAB_PASSWORD(
        tabId,
        payload.currentPassword ?? '',
        payload.newPassword ?? ''
      )
      if (res.ok) {
        encryptionModalOpen.value = false
        notice.notify({
          title: t('encryption.changeSuccessTitle'),
          message: t('encryption.changeSuccessMessage'),
          type: 'info',
          time: 4000,
          showConfirm: false
        })
      } else {
        encryptionModalError.value =
          res.reason === 'wrong-password'
            ? t('encryption.wrongPassword')
            : res.message || t('encryption.operationFailed')
      }
      return
    }
    if (payload.mode === 'decrypt') {
      const res = await editorStore.REMOVE_TAB_ENCRYPTION(tabId, payload.currentPassword ?? '')
      if (res.ok) {
        encryptionModalOpen.value = false
        notice.notify({
          title: t('encryption.decryptSuccessTitle'),
          message: t('encryption.decryptSuccessMessage'),
          type: 'info',
          time: 4000,
          showConfirm: false
        })
      } else {
        encryptionModalError.value =
          res.reason === 'wrong-password'
            ? t('encryption.wrongPassword')
            : res.message || t('encryption.operationFailed')
      }
    }
  } finally {
    encryptionModalSubmitting.value = false
  }
}

const showContextBundleDrawer = ref(false)
const contextBundlePreselectedPaths = ref<string[] | undefined>(undefined)
const closeContextBundleDrawer = (): void => {
  showContextBundleDrawer.value = false
  contextBundlePreselectedPaths.value = undefined
}
const handleOpenContextBundleWithPaths = (payload: { paths: string[] }): void => {
  contextBundlePreselectedPaths.value = Array.isArray(payload?.paths) ? payload.paths : undefined
  showContextBundleDrawer.value = true
}
const handleOpenWorkspaceSwitcher = (): void => {
  viewMorphStore.openWorkspaceSwitcher().catch(() => undefined)
}
let disposeDocumentExportProgress: (() => void) | null = null

const { t } = useI18n()
const mainStore = useMainStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const layoutStore = useLayoutStore()
const projectStore = useProjectStore()
const recentDocumentsStore = useRecentDocumentsStore()
const listenForMainStore = useListenForMainStore()
const commandCenterStore = useCommandCenterStore()
const notificationStore = useNotificationStore()
const documentIntelligenceStore = useDocumentIntelligenceStore()
const gitStore = useGitStore()
const reviewAnnotationsStore = useReviewAnnotationsStore()
const reviewPanelOpen = computed(() => reviewAnnotationsStore.panelOpen)
const agentsLintStore = useAgentsLintStore()
const agentsLintPanelOpen = computed(() => agentsLintStore.panelOpen)
const linkRefactorStore = useLinkRefactorStore()
const publishCopyStore = usePublishCopyStore()
const viewMorphStore = useViewMorphStore()
const preflightStore = usePreflightStore()
const preflightDrawerOpen = computed(() => preflightStore.drawerOpen)
type OutlineStudioStore = ReturnType<typeof import('@/store/outlineStudio')['useOutlineStudioStore']>
const outlineStudioStoreRef = shallowRef<OutlineStudioStore | null>(null)
let outlineStudioStorePromise: Promise<OutlineStudioStore> | null = null
const ensureOutlineStudioStore = (): Promise<OutlineStudioStore> => {
  if (outlineStudioStoreRef.value) return Promise.resolve(outlineStudioStoreRef.value)
  if (!outlineStudioStorePromise) {
    outlineStudioStorePromise = import('@/store/outlineStudio')
      .then(({ useOutlineStudioStore }) => {
        const store = useOutlineStudioStore()
        outlineStudioStoreRef.value = store
        return store
      })
      .finally(() => {
        outlineStudioStorePromise = null
      })
  }
  return outlineStudioStorePromise
}
const outlineMultiReadOpen = computed(() => outlineStudioStoreRef.value?.multiReadOpen ?? false)
const outlineIntelligenceOpen = computed(() => outlineStudioStoreRef.value?.intelligenceDrawerOpen ?? false)
const outlineCorkboardOpen = computed(() => outlineStudioStoreRef.value?.corkboardOpen ?? false)
const outlineDeliveryOpen = computed(() => outlineStudioStoreRef.value?.deliveryModalOpen ?? false)
const handleToggleOutlineCorkboard = (): void => {
  ensureOutlineStudioStore().then((store) => store.toggleCorkboard()).catch(() => undefined)
}
const handleToggleOutlineIntelligence = (): void => {
  ensureOutlineStudioStore().then((store) => store.toggleIntelligenceDrawer()).catch(() => undefined)
}
const handleToggleMultiRead = (): void => {
  ensureOutlineStudioStore().then((store) => store.toggleMultiRead()).catch(() => undefined)
}
const handleOpenDeliveryHub = (): void => {
  ensureOutlineStudioStore().then((store) => store.openDeliveryHub('article')).catch(() => undefined)
}
const liveLinksStore = useLiveLinksStore()
const liveLinksHasTargets = computed(() => liveLinksStore.hasEngine2Targets)
const liveLinksHasPromptVars = computed(() => liveLinksStore.hasPromptVariables)
const liveLinksPanelOpen = computed(() => liveLinksStore.livePanelOpen)
const liveLinksPromptOpen = computed(() => liveLinksStore.promptRunnerOpen)
const liveLinksPdfSplitOpen = computed(() => liveLinksStore.pdfSplitOpen)
const liveLinksWhiteboardOpen = computed(() => liveLinksStore.whiteboardModalOpen)
const handleToggleLiveLinksPanel = (): void => {
  liveLinksStore.toggleLivePanel()
}
const handleTogglePromptRunner = (): void => {
  liveLinksStore.togglePromptRunner()
}
const handleOpenLiveWhiteboard = (): void => {
  liveLinksStore.openWhiteboard()
}
const handleOpenPreflight = (): void => {
  preflightStore.openAndRun().catch(() => undefined)
}
const inlineReviewStore = useInlineReviewStore()
const onboardingStore = useOnboardingDiscoveryStore()
const inlineReviewBarOpen = computed(() => inlineReviewStore.reviewBarOpen)
const handleToggleInlineReview = (): void => {
  if (inlineReviewStore.reviewBarOpen) {
    inlineReviewStore.closeReviewBar()
  } else {
    inlineReviewStore.openReviewBar({
      currentMarkdown: editorStore.currentFile?.markdown ?? ''
    })
  }
}
const handleOpenStyleLinter = (): void => {
  preflightStore.openAndRun().catch(() => undefined)
}
const handleOpenPublishCopy = (payload?: { openDraftConfirm?: boolean }): void => {
  if (payload?.openDraftConfirm) {
    publishCopyStore.openDraftConfirmDialog()
    return
  }
  publishCopyStore.openDialog()
}
const handleCopyAsPlatformRich = (platform: import('@shared/types/publishCopy').RichTextCopyPlatform): void => {
  publishCopyStore.copyRichTextForPlatform(platform).then((result) => {
    notice.notify({
      title: t('publishCopy.dialogTitle'),
      message: result.ok
        ? t('publishCopy.copySuccess', { platform: t(`publishCopy.platforms.${platform}`) })
        : (result.error ?? t('publishCopy.emptyDocHint')),
      type: result.ok ? 'primary' : 'warning'
    })
  }).catch(() => undefined)
}

const documentExportController = initDocumentExportController({
  getCurrentFile: () => {
    const file = editorStore.currentFile
    if (!file) return null
    return {
      id: file.id,
      pathname: file.pathname ?? null,
      filename: file.filename ?? null,
      markdown: file.markdown
    }
  },
  readLatestMarkdown: (tabId, fallback) =>
    documentRevisionSnapshots.readMarkdown(tabId, documentRevisionSnapshots.currentRevision(tabId)) ?? fallback,
  flushActiveEditor: () => editorStore.flushActiveEditorForSave(),
  runExport: (request) => window.documentExport.run(request),
  checkPandoc: () => window.documentExport.checkPandoc(),
  showItemInFolder: (filePath) => window.electron.shell.showItemInFolder(filePath),
  openExternal: (url) => window.electron.shell.openExternal(url),
  writeClipboard: async (text) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      window.electron.clipboard.writeText(text)
    }
  }
})

const handleExportDocument = (format: DocumentExportFormat): void => {
  documentExportController.exportDocument(format).catch(() => undefined)
}

const handleDocumentExportAgain = (): void => {
  const id = editorStore.currentFile?.id
  if (documentExportController.hasLastExport(id)) {
    documentExportController.exportAgain(id).catch(() => undefined)
  }
}

watch(agentsLintPanelOpen, (open) => {
  if (open && reviewAnnotationsStore.panelOpen) {
    reviewAnnotationsStore.closePanel()
  }
})
watch(reviewPanelOpen, (open) => {
  if (open && agentsLintStore.panelOpen) {
    agentsLintStore.closePanel()
  }
})
const updaterStore = useUpdaterStore()

const handleReviewFileChanged = (payload: { id?: string | null; markdown?: string }): void => {
  const file = editorStore.currentFile
  if (!file?.pathname) return
  if (payload?.id && file.id !== payload.id) return
  reviewAnnotationsStore
    .reanchorForDocument(
      file.pathname,
      typeof payload?.markdown === 'string' ? payload.markdown : file.markdown
    )
    .catch(() => undefined)
}

watch(
  () => [editorStore.currentFile?.id ?? null, editorStore.currentFile?.pathname ?? null] as const,
  ([id, pathname]) => {
    reviewAnnotationsStore
      .loadForDocument(pathname, id, editorStore.currentFile?.markdown)
      .catch(() => undefined)
  },
  { immediate: true }
)

watch(
  () => editorStore.currentFile?.isSaved,
  (saved, prevSaved) => {
    const file = editorStore.currentFile
    if (saved && prevSaved === false && file?.pathname) {
      reviewAnnotationsStore
        .reanchorForDocument(file.pathname, file.markdown)
        .catch(() => undefined)
    }
  }
)

const { diffDialogState, canRestore, restoringSnapshotId } = storeToRefs(documentIntelligenceStore)

const handleDiffOpenCopy = async (): Promise<void> => {
  const entryId = diffDialogState.value?.entry?.id
  if (!entryId) return
  const opened = await documentIntelligenceStore.OPEN_SNAPSHOT_COPY(entryId)
  if (opened) documentIntelligenceStore.CLOSE_DIFF_DIALOG()
}

const handleDiffRestore = async (): Promise<void> => {
  const entryId = diffDialogState.value?.entry?.id
  if (!entryId) return
  const restored = await documentIntelligenceStore.RESTORE_SNAPSHOT(entryId)
  if (restored) documentIntelligenceStore.CLOSE_DIFF_DIALOG()
}

const handleDiffAdoptDisk = async (): Promise<void> => {
  const callback = diffDialogState.value?.onAdoptDisk
  documentIntelligenceStore.CLOSE_DIFF_DIALOG()
  if (callback) await callback()
}

const handleDiffKeepLocal = (): void => {
  const callback = diffDialogState.value?.onKeepLocal
  documentIntelligenceStore.CLOSE_DIFF_DIALOG()
  if (callback) callback()
}

const timer = ref<ReturnType<typeof setTimeout> | null>(null)
const windowWidth = ref<number>(window.innerWidth)

const { windowActive, platform, init } = storeToRefs(mainStore)
const { showTabBar, showStatusBar, showSideBar, sideBarWidth, pinOutlineRight, rightOutlineWidth } =
  storeToRefs(layoutStore)

const dualLayout = computed(() =>
  computeDualSidebarGeometry({
    windowWidth: windowWidth.value,
    showSideBar: showSideBar.value,
    leftSideBarWidth: sideBarWidth.value,
    pinOutlineRight: pinOutlineRight.value,
    rightOutlineWidth: rightOutlineWidth.value
  })
)

const handleAppWindowResize = (): void => {
  windowWidth.value = window.innerWidth
  layoutStore.SET_WINDOW_WIDTH(window.innerWidth)
}
const { sourceCode, theme, customCss, textDirection, zoom } = storeToRefs(preferencesStore)
const { projectTree } = storeToRefs(projectStore)
const { currentFile } = storeToRefs(editorStore)

const pathname = computed(() => currentFile.value?.pathname)
const filename = computed(() => currentFile.value?.filename)
const isSaved = computed(() => currentFile.value?.isSaved)
const durabilityStatus = computed(() => {
  const id = currentFile.value?.id
  if (!id) return undefined
  return (
    editorStore.durabilityByTabId[id]?.status ??
    (currentFile.value?.isSaved ? 'saved' : 'unprotected')
  )
})
const markdown = computed<string>(() => currentFile.value?.markdown ?? '')
const cursor = computed(() => currentFile.value?.cursor)
const wordCount = computed(() => currentFile.value?.wordCount)
const muyaIndexCursor = computed<Record<string, unknown> | undefined>(
  () => currentFile.value?.muyaIndexCursor as Record<string, unknown> | undefined
)
const hasCurrentFile = computed<boolean>(() => currentFile.value?.markdown !== undefined)
const activeContextRelativePath = computed<string | null>(() => {
  const root = projectStore.projectTree?.pathname
  const filePath = currentFile.value?.pathname
  if (!root || !filePath) return null
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const normFile = filePath.replace(/\\/g, '/')
  if (!normFile.startsWith(`${normRoot}/`)) return null
  return normFile.slice(normRoot.length + 1)
})

watch(theme, (value, oldValue) => {
  if (value !== oldValue) addThemeStyle(value)
})
watch(customCss, (value, oldValue) => {
  if (value !== oldValue) addCustomStyle({ customCss: value })
})
watch(zoom, (zoomValue) => bus.emit('mt::window-zoom', zoomValue))

// BL-132c: lightweight, debounced passive checks for the 5 golden contextual hints.
let markdownHintTimer: ReturnType<typeof setTimeout> | null = null
let baselineTabId: string | null = currentFile.value?.id ?? null
let baselineMarkdown = markdown.value
const clearMarkdownHintTimer = (): void => {
  if (markdownHintTimer) {
    clearTimeout(markdownHintTimer)
    markdownHintTimer = null
  }
}

watch(
  () => inlineReviewStore.reviewBarOpen,
  (open) => {
    if (open && !onboardingStore.suppressAiHotReloadHint) {
      onboardingStore.triggerHint('hint-ai-hot-reload')
    }
  }
)
watch(
  () => [currentFile.value?.id ?? null, markdown.value] as const,
  ([tabId, text]) => {
    clearMarkdownHintTimer()
    if (tabId !== baselineTabId) {
      baselineTabId = tabId
      baselineMarkdown = text
      return
    }
    if (!tabId || !onboardingStore.canTriggerMarkdownHints()) {
      baselineMarkdown = text
      return
    }
    const targetTabId = tabId
    markdownHintTimer = setTimeout(() => {
      markdownHintTimer = null
      const latestTabId = currentFile.value?.id ?? null
      const latestText = markdown.value
      if (!onboardingStore.canTriggerMarkdownHints() || latestTabId !== targetTabId) return
      const pendingHint = detectEditedMarkdownHint(
        baselineTabId,
        latestTabId,
        baselineMarkdown,
        latestText
      )
      baselineMarkdown = latestText
      if (pendingHint) onboardingStore.triggerHint(pendingHint)
    }, 900)
  }
)
watch(
  () => projectTree.value,
  (tree) => {
    if (!tree || !onboardingStore.canTriggerHint('hint-workspace-views')) return
    let mdCount = 0
    const walk = (node: { isFile?: boolean; name?: string; files?: unknown[]; folders?: unknown[] }): void => {
      if (mdCount > 5) return
      if (node.isFile && typeof node.name === 'string' && /\.md$/i.test(node.name)) mdCount += 1
      if (Array.isArray(node.files)) node.files.forEach((f) => walk(f as typeof node))
      if (Array.isArray(node.folders)) node.folders.forEach((d) => walk(d as typeof node))
    }
    walk(tree as unknown as { isFile?: boolean; name?: string; files?: unknown[]; folders?: unknown[] })
    if (mdCount > 5) onboardingStore.triggerHint('hint-workspace-views')
  }
)

const handleOnboardingStartSandbox = (payload?: { stageId?: SandboxStageId }): void => {
  onboardingStore.startSandbox(undefined, payload?.stageId)
}
const handleOnboardingOpenCheatsheet = (): void => {
  onboardingStore.openCheatsheet()
}
const handleOnboardingOpenWhatsNew = (): void => {
  onboardingStore.openWhatsNew()
}
const handleOnboardingTriggerHint = (hintId: ContextualHintId): void => {
  onboardingStore.triggerHint(hintId)
}
const handleOnboardingScreenshotCaptured = (): void => {
  onboardingStore.triggerHint('hint-image-redact-ocr')
}
const hasVisibleModalOverlay = (): boolean =>
  Array.from(document.querySelectorAll('.el-overlay')).some((overlay) => {
    const style = window.getComputedStyle(overlay)
    return style.display !== 'none' && style.visibility !== 'hidden'
  })

const handleOnboardingKeydown = (e: KeyboardEvent): void => {
  if (e.defaultPrevented) return
  const mod = e.metaKey || e.ctrlKey
  if (!mod || e.altKey) return
  if (e.key === '?' || (e.shiftKey && e.key === '/')) {
    e.preventDefault()
    onboardingStore.cheatsheetOpen ? onboardingStore.closeCheatsheet() : onboardingStore.openCheatsheet()
    return
  }
  if (!e.shiftKey && e.key.toLowerCase() === 'k') {
    const activeEl = document.activeElement as HTMLElement | null
    if (
      onboardingStore.cheatsheetOpen ||
      onboardingStore.whatsNewOpen ||
      activeEl?.closest('.el-dialog, .el-overlay-dialog, [role="dialog"], [aria-modal="true"]') ||
      hasVisibleModalOverlay()
    ) {
      return
    }
    const inEditor = Boolean(activeEl?.closest('.editor-component, .cm-editor'))
    if (!hasCurrentFile.value || onboardingStore.sandboxActive || viewMorphStore.isMainCanvasMode || !inEditor) {
      e.preventDefault()
      bus.emit('show-command-palette')
    }
  }
}

const handleDragOver = (e: DragEvent): void => {
  if (!e.dataTransfer || !e.dataTransfer.types.length) return

  if (e.dataTransfer.types.indexOf('Files') >= 0) {
    if (e.dataTransfer.items.length === 1 && e.dataTransfer.items[0]!.type.indexOf('image') > -1) {
      return
    }

    e.preventDefault()
    if (timer.value) clearTimeout(timer.value)
    timer.value = setTimeout(() => {
      bus.emit('importDialog', false)
      timer.value = null
    }, 300)
    bus.emit('importDialog', true)
    e.dataTransfer.dropEffect = 'copy'
  } else if (e.dataTransfer.types.indexOf('text/uri-list') < 0) {
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'none'
  }
}

onMounted(async () => {
  rendererPerformance.mark('editor_shell_mounted', { phase: 'startup' })
  recentDocumentsStore.HYDRATE().catch(() => undefined)
  window.cssSnippets?.list().then((items) => syncCssSnippetStyles(items)).catch(() => undefined)
  window.electron?.ipcRenderer?.on('mt::css-snippets-updated', (_event, items) => {
    if (Array.isArray(items)) {
      syncCssSnippetStyles(items)
    }
  })

  if (window.inkiva?.initialState) {
    preferencesStore.SET_USER_PREFERENCE(window.inkiva.initialState)
  }

  mainStore.LISTEN_WIN_STATUS()

  // LISTEN_COMMAND_CENTER_BUS installs all runtime/keybinding listeners
  // synchronously before it awaits the translated command catalogue. Start it
  // first so editor bootstrap can register runtime commands without timing
  // delays, then await catalogue readiness after every early IPC listener is in
  // place.
  const commandCenterReady = commandCenterStore.LISTEN_COMMAND_CENTER_BUS()

  // These listeners are part of the renderer's startup handshake. Register
  // them before awaiting command descriptions because that async work can be
  // slow on a cold machine; otherwise the main process may send bootstrap,
  // tab-open, or close messages into a gap with no listener attached. Keep the
  // order deterministic: bootstrap -> state replace -> new tab -> switch tab.
  editorStore.LISTEN_FOR_CLOSE()
  editorStore.LISTEN_FOR_BOOTSTRAP_WINDOW()
  editorStore.LISTEN_FOR_STATE_REPLACE()
  editorStore.LISTEN_FOR_NEW_TAB()
  editorStore.LISTEN_FOR_SWITCH_TABS()
  updaterStore.init().catch(() => undefined)

  // Register project, dialog, and notification IPC listeners before awaiting command
  // descriptions so early directory loads, startup warnings, and File menu dialog
  // triggers are not lost.
  projectStore.LISTEN_FOR_UPDATE_PROJECT()
  projectStore.LISTEN_FOR_LOAD_PROJECT()
  projectStore.LISTEN_FOR_SIDEBAR_CONTEXT_MENU()
  listenForMainStore.LISTEN_FOR_SHOW_DIALOG()
  notificationStore.listenForNotification()
  bus.on('export-document', handleExportDocument)
  bus.on('export-again', handleDocumentExportAgain)
  bus.on('encryption:open-modal', openEncryptionModal)
  bus.on('encryption:lock-now', handleEncryptionLockNow)
  watch(
    () => [editorStore.currentFile?.id, editorStore.currentFile?.isEncrypted, editorStore.currentFile?.isLocked] as const,
    ([id, isEncrypted, isLocked]) => {
      if (id && isEncrypted && isLocked && !dismissedUnlockTabIds.value.has(id)) {
        openEncryptionModal({ mode: 'unlock', tabId: id })
      } else if (id && (!isEncrypted || !isLocked)) {
        dismissedUnlockTabIds.value.delete(id)
      }
    },
    { immediate: true }
  )
  disposeDocumentExportProgress =
    window.documentExport?.onProgress((progress) => {
      documentExportController.onProgress(progress)
    }) ?? null

  await commandCenterReady
  reviewAnnotationsStore.registerCommands({
    togglePanel: t('reviewAnnotations.commandTogglePanel'),
    addAnnotation: t('reviewAnnotations.commandAdd')
  })
  bus.on('file-changed', handleReviewFileChanged)
  layoutStore.LISTEN_FOR_LAYOUT()
  listenForMainStore.LISTEN_FOR_EDIT()
  preferencesStore.LISTEN_FOR_VIEW()
  listenForMainStore.LISTEN_FOR_PARAGRAPH_INLINE_STYLE()
  preferencesStore.ASK_FOR_USER_PREFERENCE()
  preferencesStore.LISTEN_TOGGLE_VIEW()
  editorStore.LISTEN_SCREEN_SHOT()
  editorStore.LISTEN_FOR_UPDATE_PREFLIGHT()
  editorStore.LISTEN_FOR_SAVE_AS()
  editorStore.LISTEN_FOR_MOVE_TO()
  editorStore.LISTEN_FOR_SAVE()
  editorStore.LISTEN_FOR_SET_PATHNAME()
  editorStore.LISTEN_FOR_SAVE_CLOSE()
  editorStore.LISTEN_FOR_RENAME()
  editorStore.LISTEN_FOR_SET_LINE_ENDING()
  editorStore.LISTEN_FOR_SET_ENCODING()
  editorStore.LISTEN_FOR_SET_FINAL_NEWLINE()
  editorStore.LISTEN_FOR_CLOSE_TAB()
  editorStore.LISTEN_FOR_TAB_CYCLE()
  editorStore.LISTEN_FOR_PRINT_SERVICE_CLEARUP()
  editorStore.LISTEN_FOR_EXPORT_SUCCESS()
  editorStore.LISTEN_FOR_FILE_CHANGE()
  editorStore.LISTEN_WINDOW_ZOOM()
  editorStore.LISTEN_FOR_RELOAD_IMAGES()
  editorStore.LISTEN_FOR_CONTEXT_MENU()
  documentIntelligenceStore.START()
  gitStore.START()
  commandCenterStore.REGISTER_COMMAND({
    id: 'git.compare-with-head',
    description: t('git.diff.compareHeadCommand'),
    execute: async () => {
      await gitStore.OPEN_VS_HEAD_DIFF()
    }
  })
  commandCenterStore.REGISTER_COMMAND({
    id: 'file.compare-with-file',
    description: t('diff.compareWithFileCommand'),
    execute: async () => {
      const { compareDocumentWithPickedFile } = await import('@/services/compareFiles')
      await compareDocumentWithPickedFile()
    }
  })
  commandCenterStore.REGISTER_COMMAND({
    id: 'context-bundle.open',
    description: t('contextBundle.commandTitle'),
    execute: async () => {
      showContextBundleDrawer.value = true
    }
  })
  slideshowKernelCtx = new Context()
  slideshowKernelCtx.plugin(
    createSlideshowPlugin({
      onStart: ({ fromCursor }) => {
        const file = editorStore.currentFile
        if (!file) return
        const anchorLine = (
          file.muyaIndexCursor as { anchor?: { line?: number } } | undefined
        )?.anchor?.line
        slideshowCursorLine.value =
          fromCursor && typeof anchorLine === 'number' ? anchorLine + 1 : undefined
        slideshowVisible.value = true
      },
      onStop: () => {
        closeSlideshow()
      },
      subscribe: (api) => {
        const handleStart = (payload?: { fromCursor?: boolean }) => {
          if (payload?.fromCursor) api.startFromCursor()
          else api.startFromBeginning()
        }
        const handleStop = () => api.stop()
        bus.on('view:slideshow-start', handleStart)
        bus.on('view:slideshow-stop', handleStop)
        return () => {
          bus.off('view:slideshow-start', handleStart)
          bus.off('view:slideshow-stop', handleStop)
        }
      }
    })
  )
  commandCenterStore.REGISTER_COMMAND({
    id: 'agents-lint.toggle',
    description: t('agentsLint.commandTitle'),
    execute: async () => {
      agentsLintStore.togglePanel()
    }
  })
  commandCenterStore.REGISTER_COMMAND({
    id: 'publish.open-hub',
    description: t('publishCopy.dialogTitle'),
    execute: async () => {
      publishCopyStore.openDialog()
    }
  })
  commandCenterStore.REGISTER_COMMAND({
    id: 'publish.open-draft-dialog',
    description: t('publishCopy.draftConfirmTitle'),
    execute: async () => {
      publishCopyStore.openDraftConfirmDialog()
    }
  })
  for (const platform of ['wechat', 'zhihu', 'juejin', 'medium', 'substack'] as const) {
    commandCenterStore.REGISTER_COMMAND({
      id: `publish.copy-${platform}`,
      description: t(`menu.edit.copyAs${platform.charAt(0).toUpperCase()}${platform.slice(1)}`),
      execute: async () => {
        handleCopyAsPlatformRich(platform)
      }
    })
  }
  frontmatterKernelCtx = new Context()
  frontmatterKernelCtx.plugin(
    createFrontmatterTemplatesPlugin({
      onOpenTemplates: () => {
        templateModalVisible.value = true
      },
      onAddFrontmatter: async () => {
        const file = editorStore.currentFile
        if (!file || file.isReadOnly) return
        const { addFrontmatterHeader } = await import('@shared/markdown/frontmatterProperties')
        const result = addFrontmatterHeader(file.markdown, undefined, {
          readOnly: Boolean(file.isReadOnly)
        })
        if (result.changed) {
          editorStore.LISTEN_FOR_CONTENT_CHANGE({
            id: file.id,
            markdown: result.markdown,
            preserveTrailingNewlines: true
          })
          bus.emit('file-loaded', { id: file.id, markdown: result.markdown })
        }
      },
      subscribe: (api) => {
        const handleOpenTemplates = () => api.openTemplatePicker()
        const handleAddFrontmatter = () => api.addFrontmatter()
        bus.on('file:new-from-template', handleOpenTemplates)
        bus.on('edit:add-frontmatter', handleAddFrontmatter)
        return () => {
          bus.off('file:new-from-template', handleOpenTemplates)
          bus.off('edit:add-frontmatter', handleAddFrontmatter)
        }
      }
    })
  )
  window.addEventListener('dragover', handleDragOver, false)
  window.addEventListener('resize', handleAppWindowResize, false)
  window.addEventListener('keydown', handleOnboardingKeydown, false)
  bus.on('open-preflight', handleOpenPreflight)
  bus.on('inline-review:toggle', handleToggleInlineReview)
  bus.on('open-style-linter', handleOpenStyleLinter)
  bus.on('open-publish-copy', handleOpenPublishCopy)
  bus.on('copy-as-platform-rich', handleCopyAsPlatformRich)
  bus.on('outline-studio:toggle-corkboard', handleToggleOutlineCorkboard)
  bus.on('outline-studio:toggle-intelligence', handleToggleOutlineIntelligence)
  bus.on('outline-studio:toggle-multi-read', handleToggleMultiRead)
  bus.on('outline-studio:open-delivery-hub', handleOpenDeliveryHub)
  bus.on('live-links:toggle-panel', handleToggleLiveLinksPanel)
  bus.on('live-links:toggle-prompt-runner', handleTogglePromptRunner)
  bus.on('live-links:open-whiteboard', handleOpenLiveWhiteboard)
  bus.on('context-bundle:open-with-paths', handleOpenContextBundleWithPaths)
  bus.on('viewMorph:open-switcher', handleOpenWorkspaceSwitcher)
  bus.on('onboarding:start-sandbox', handleOnboardingStartSandbox)
  bus.on('onboarding:open-cheatsheet', handleOnboardingOpenCheatsheet)
  bus.on('onboarding:open-whats-new', handleOnboardingOpenWhatsNew)
  bus.on('onboarding:trigger-hint', handleOnboardingTriggerHint)
  bus.on('screenshot-captured', handleOnboardingScreenshotCaptured)
  handleAppWindowResize()

  nextTick(() => {
    const initial = window.inkiva?.initialState
    const style: AddStylesOptions = {
      theme: initial?.theme ?? DEFAULT_STYLE.theme,
      codeFontFamily: initial?.codeFontFamily ?? DEFAULT_STYLE.codeFontFamily,
      codeFontSize: initial?.codeFontSize ?? DEFAULT_STYLE.codeFontSize,
      hideScrollbar: initial?.hideScrollbar ?? DEFAULT_STYLE.hideScrollbar
    }
    addStyles(style)
  })
})

onBeforeUnmount(() => {
  slideshowKernelCtx?.dispose()
  slideshowKernelCtx = null
  frontmatterKernelCtx?.dispose()
  frontmatterKernelCtx = null
  updaterStore.dispose()
  agentsLintStore.dispose()
  publishCopyStore.disposeKernelPlugin()
  outlineStudioStoreRef.value?.disposeKernelServices()
  liveLinksStore.disposeKernelService()
  documentIntelligenceStore.STOP()
  gitStore.STOP()
  bus.off('file-changed', handleReviewFileChanged)
  bus.off('export-document', handleExportDocument)
  bus.off('export-again', handleDocumentExportAgain)
  bus.off('encryption:open-modal', openEncryptionModal)
  bus.off('encryption:lock-now', handleEncryptionLockNow)
  bus.off('open-preflight', handleOpenPreflight)
  bus.off('inline-review:toggle', handleToggleInlineReview)
  bus.off('open-style-linter', handleOpenStyleLinter)
  bus.off('open-publish-copy', handleOpenPublishCopy)
  bus.off('copy-as-platform-rich', handleCopyAsPlatformRich)
  bus.off('outline-studio:toggle-corkboard', handleToggleOutlineCorkboard)
  bus.off('outline-studio:toggle-intelligence', handleToggleOutlineIntelligence)
  bus.off('outline-studio:toggle-multi-read', handleToggleMultiRead)
  bus.off('outline-studio:open-delivery-hub', handleOpenDeliveryHub)
  bus.off('live-links:toggle-panel', handleToggleLiveLinksPanel)
  bus.off('live-links:toggle-prompt-runner', handleTogglePromptRunner)
  bus.off('live-links:open-whiteboard', handleOpenLiveWhiteboard)
  bus.off('context-bundle:open-with-paths', handleOpenContextBundleWithPaths)
  bus.off('viewMorph:open-switcher', handleOpenWorkspaceSwitcher)
  bus.off('onboarding:start-sandbox', handleOnboardingStartSandbox)
  bus.off('onboarding:open-cheatsheet', handleOnboardingOpenCheatsheet)
  bus.off('onboarding:open-whats-new', handleOnboardingOpenWhatsNew)
  bus.off('onboarding:trigger-hint', handleOnboardingTriggerHint)
  bus.off('screenshot-captured', handleOnboardingScreenshotCaptured)
  clearMarkdownHintTimer()
  disposeDocumentExportProgress?.()
  disposeDocumentExportProgress = null
  window.removeEventListener('dragover', handleDragOver, false)
  window.removeEventListener('resize', handleAppWindowResize, false)
  window.removeEventListener('keydown', handleOnboardingKeydown, false)
  if (timer.value) {
    clearTimeout(timer.value)
    timer.value = null
  }
})
</script>

<style scoped>
.editor-placeholder,
.editor-container {
  display: flex;
  flex-direction: column;
  position: absolute;
  width: 100vw;
  height: 100vh;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
}
.editor-container .hide {
  z-index: -1;
  opacity: 0;
  position: absolute;
  left: -10000px;
}
.editor-placeholder {
  flex: 1;
  background: var(--editorBgColor);
}
.document-tabs-row {
  display: flex;
  flex: 0 0 var(--documentTabsHeight);
  height: var(--documentTabsHeight);
  min-width: 0;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}

.document-tabs-row > :deep(.editor-tabs) {
  flex: 1 1 auto;
  width: 100%;
}

.editor-workspace {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  position: relative;
}
.editor-middle {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
  & > .editor {
    flex: 1;
  }
}

.right-pinned-outline {
  flex: 0 0 auto;
  height: 100%;
  min-width: 200px;
  max-width: 260px;
  box-sizing: border-box;
  background: var(--surface-chrome);
  border-left: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>
