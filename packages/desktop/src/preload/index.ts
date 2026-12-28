// Sandboxed preload: only `electron` can be required, and only a tiny subset of
// `process` is available (platform, versions, env). Everything else lives in
// the main process and is reached via IPC.
//
// All IPC traffic is funneled through the typed generics in
// `@shared/types/ipc` so channel names, argument tuples and return shapes
// are checked at the call site.

import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import pathe from 'pathe'
import { getInitialAppearanceFromSearch } from 'common/theme'
import {
  exposeBridgeApi,
  exposeBridgeEntries,
  type PreloadExposeError,
  type PreloadExposeErrorReport
} from './exposeBridge'
import {
  BUFFERED_RENDERER_CHANNELS,
  createStartupEventBuffer,
  type BufferedRendererListener
} from './startupChannels'

import {
  SESSION_V2_CHANNELS,
  WINDOW_INITIAL_SHELL_READY_CHANNEL,
  WINDOW_PRELOAD_READY_CHANNEL,
  type IpcInvokeChannels,
  type IpcSendChannels,
  type IpcSyncChannels,
  type IpcMainEventChannels,
  type BootInfo,
  type PreferencePatch,
  type RipgrepRequest
} from '@shared/types/ipc'
import {
  COLLAPSE_STATE_CHANNELS,
  type CollapseHeadingRecordPayload
} from '@shared/types/collapseState'
import {
  REVIEW_ANNOTATION_CHANNELS,
  type ReviewAnnotation,
  type ReviewPromptOptions
} from '@shared/types/reviewAnnotation'
import { WORKSPACE_READ_CHANNELS } from '@shared/types/workspaceRead'
import {
  TAGS_TASKS_CHANNELS,
  type TagsTasksScanRequest,
  type TaskToggleRequest
} from '@shared/types/tagsTasks'
import {
  VIEW_STATE_CHANNELS,
  type ViewStateLoadContext,
  type ViewStateSaveInput
} from '@shared/types/viewState'
import {
  DOCUMENT_INTELLIGENCE_CHANNELS,
  type ApplyRenameRepairRequest,
  type LocalHistoryCreateRequest,
  type LocalHistoryRenameRequest,
  type LocalHistoryRestoreRequest,
  type MoveHistoryPathRequest,
  type PrepareRenameRepairRequest
} from '@shared/types/documentIntelligence'
import {
  CITATION_CHANNELS,
  type CitationLibrarySnapshot,
  type CitationLoadRequest,
  type CitationOpenDoiRequest,
  type CitationPickFileRequest
} from '@shared/types/citation'
import type {
  CustomCliTestRequest,
  PicListTestRequest,
  PickExecutableRequest
} from '@shared/types/uploader'
import type { UpdateStatus } from '@shared/types/update'
import {
  PDF_PREVIEW_CHANNELS,
  type PdfImageDimensionLookupRequest,
  type PdfImageDimensionReport,
  type PdfPreviewCommitSaveRequest,
  type PdfPreviewGenerateRequest,
  type PdfPreviewInvalidateReason,
  type PdfPreviewSaveRequest
} from '@shared/types/pdfPreview'
import {
  ORPHAN_IMAGES_CHANNELS,
  type OrphanImageScanRequest,
  type OrphanImageTrashRequest
} from '@shared/types/orphanImages'
import {
  ASSETS_RENAME_CHANNELS,
  type AssetsRenameExecuteRequest,
  type AssetsRenameInspectRequest,
  type AssetsRenameOpenTabInput
} from '@shared/types/assetsRename'
import {
  BATCH_REPLACE_CHANNELS,
  type BatchReplaceApplyRequest,
  type BatchReplacePreviewRequest,
  type BatchReplaceSearchOptions
} from '@shared/types/batchReplace'
import type { CssSnippetSaveInput } from '@shared/types/cssSnippets'
import {
  HTML_EXPORT_CHANNELS,
  type HtmlExportInspectRequest
} from '@shared/types/htmlExport'
import {
  BATCH_EXPORT_CHANNELS,
  type BatchExportProgress,
  type BatchExportRenderRequest,
  type BatchExportRenderResponse,
  type BatchExportStartRequest
} from '@shared/types/batchExport'
import {
  BOOK_EXPORT_CHANNELS,
  type BookExportPickSaveRequest,
  type BookExportProgress,
  type BookExportRenderRequest,
  type BookExportRenderResponse,
  type BookExportStartRequest
} from '@shared/types/bookExport'
import {
  WEB_CLIPPER_CHANNELS,
  type WebClipperRequest
} from '@shared/types/webClipper'
import {
  DIAGRAM_CLI_CHANNELS,
  type DiagramCliProbeRequest,
  type DiagramCliRenderRequest
} from '@shared/types/diagramCli'
import {
  TYPST_EXPORT_CHANNELS,
  toPlainTypstPdfExportRequest,
  type TypstPdfExportRequest
} from '@shared/types/typstExport'
import {
  PUBLISH_COPY_CHANNELS,
  toPlainBlogDraftPushRequest,
  toPlainRichClipboardRequest,
  type BlogDraftPushRequest,
  type BlogPublishPlatform,
  type RichClipboardWriteRequest
} from '@shared/types/publishCopy'
import {
  LIGHTBOX_REDACT_CHANNELS,
  toPlainLightboxRedactClearTabRequest,
  toPlainLightboxRedactOverwriteRequest,
  toPlainLightboxRedactRevertRequest,
  type LightboxRedactClearTabRequest,
  type LightboxRedactOverwriteRequest,
  type LightboxRedactRevertRequest
} from '@shared/types/lightboxRedact'
import {
  LANGUAGETOOL_CHANNELS,
  type LanguagetoolCheckRequest,
  type LanguagetoolTestConnectionRequest
} from '@shared/types/languagetool'
import {
  CODE_RUN_CHANNELS,
  toPlainCodeRunAbortRequest,
  toPlainCodeRunExecuteRequest,
  type CodeRunAbortRequest,
  type CodeRunExecuteRequest
} from '@shared/types/codeRun'
import {
  LIVE_LINKS_CHANNELS,
  toPlainLiveLinkReadTargetRequest,
  type LiveLinkReadTargetRequest
} from '@shared/types/liveLinks'
import {
  toPlainDeleteStarredViewRequest,
  toPlainSaveStarredViewRequest,
  toPlainWorkspaceFrontmatterUpdateRequest,
  toPlainWorkspaceIndexScanRequest,
  WORKSPACE_INDEX_CHANNELS,
  type DeleteStarredViewRequest,
  type SaveStarredViewRequest,
  type WorkspaceFrontmatterUpdateRequest,
  type WorkspaceIndexScanRequest
} from '@shared/types/workspaceIndex'
import {
  toPlainBatchFrontmatterUpdateRequest,
  toPlainBatchRefactorRequest,
  toPlainCreateTodayNoteRequest,
  toPlainExportMocPageRequest,
  toPlainExportPortableBundleRequest,
  toPlainWorkspaceMemoryRecordRequest,
  toPlainWriteCanvasFileRequest,
  WORKSPACE_EXT_CHANNELS,
  type BatchRefactorRequest,
  type BatchRefactorRollbackRequest,
  type CreateTodayNoteRequest,
  type ExportMocPageRequest,
  type ExportPortableBundleRequest,
  type ReadCanvasFileRequest,
  type WorkspaceBatchFrontmatterUpdateRequest,
  type WorkspaceMemoryRecordRequest,
  type WriteCanvasFileRequest
} from '@shared/types/workspaceExt'
import {
  NATIVE_OCR_CHANNELS,
  toPlainNativeOcrRecognizeRequest,
  type NativeOcrRecognizeRequest
} from '@shared/types/nativeOcr'
import {
  PREFLIGHT_EXT_CHANNELS,
  toPlainClipboardHtmlConvertRequest,
  toPlainCreateCleanCopyRequest,
  toPlainLocalHookRunRequest,
  toPlainNotebookImportRequest,
  toPlainStripImageExifRequest,
  type ClipboardHtmlConvertRequest,
  type CreateCleanCopyRequest,
  type LocalHookRunRequest,
  type NotebookImportRequest,
  type StripImageExifRequest
} from '@shared/types/preflightExt'
import {
  OUTLINE_STUDIO_CHANNELS,
  toPlainCompileManuscriptRequest,
  toPlainGetHeatmapRequest,
  toPlainOutlineTtsSpeakRequest,
  toPlainRecordWritingDeltaRequest,
  type CompileManuscriptRequest,
  type GetHeatmapRequest,
  type OutlineTtsSpeakRequest,
  type RecordWritingDeltaRequest
} from '@shared/types/outlineStudio'
import {
  ENCRYPTION_CHANNELS,
  toPlainChangePasswordRequest,
  toPlainEncryptDocumentRequest,
  toPlainLockDocumentRequest,
  toPlainRemoveEncryptionRequest,
  toPlainUnlockDocumentRequest,
  type ChangePasswordRequest,
  type EncryptDocumentRequest,
  type LockDocumentRequest,
  type RemoveEncryptionRequest,
  type UnlockDocumentRequest
} from '@shared/types/encryption'
import type { ImageExportRequest } from '@shared/types/imageExport'
import {
  IMAGE_LOCALIZE_CHANNELS,
  type ExtractBase64ImageRequest,
  type LocalizeRemoteImageRequest,
  type ReadLocalImageForBase64Request
} from '@shared/types/imageLocalize'
import {
  IMAGE_ASSETS_CHANNELS,
  type CheckImageTargetExistsRequest,
  type CheckMissingLocalImagesRequest,
  type CleanupStaleTempImagesRequest,
  type CleanupTempImagesRequest,
  type CopyMatchedImageRequest,
  type DeleteCreatedAssetCopyRequest,
  type MigrateTempImagesRequest,
  type SaveImageToTempRequest,
  type ScanFolderMissingImagesRequest
} from '@shared/types/imageAssets'
import {
  DOCUMENT_EXPORT_CHANNELS,
  type DocumentExportProgress,
  type DocumentExportRequest
} from '@shared/types/documentExport'
import {
  TEXTBUNDLE_CHANNELS,
  type TextBundleImportRequest
} from '@shared/types/textBundle'
import type { CliInstallOptions } from '@shared/types/cli'
import {
  SIDEBAR_STATE_CHANNELS,
  type SidebarWorkspaceStateSaveInput
} from '@shared/types/sidebarState'
import { GIT_CHANNELS, type GitHeadChangedEvent } from '@shared/types/git'
import {
  AUTHORSHIP_CHANNELS,
  type AuthorshipClearOptions,
  type AuthorshipExportReportRequest,
  type AuthorshipSaveInput
} from '@shared/types/authorship'
import {
  toPlainAuthorshipExportRequest,
  toPlainAuthorshipSaveInput
} from '@shared/authorship/authorshipEngine'
import {
  PREFLIGHT_CHANNELS,
  toPlainPreflightLoadGlossaryRequest,
  type PreflightLoadGlossaryRequest,
  type PreflightLocalTargetCheckRequest
} from '@shared/types/preflight'
import { toPlainPreflightTargetRequest } from '@shared/preflight/preflightEngine'
import {
  LINK_REFACTOR_CHANNELS,
  type LinkRefactorApplyRequest,
  type LinkRefactorInspectRequest
} from '@shared/types/linkRefactor'
import {
  toPlainLinkRefactorApplyRequest,
  toPlainLinkRefactorInspectRequest
} from '@shared/linkRefactor/linkRefactorEngine'
import { WORD_GOAL_CHANNELS, type WordGoalSaveInput } from '@shared/types/wordGoal'
import { toPlainWordGoalSaveInput } from '@shared/wordGoal/wordGoalEngine'
import {
  INLINE_REVIEW_CHANNELS,
  toPlainInlineReviewSidecarSaveInput,
  type InlineReviewSidecarSaveInput
} from '@shared/types/inlineReview'
import {
  EMBED_CHANNELS,
  type EmbedResolveRequest
} from '@shared/types/embed'
import { INKIVA_BENCH_CHANNELS } from '@shared/types/inkivaBench'
import { MEDIA_DIMENSION_CHANNELS } from '@shared/types/mediaDimension'
import {
  PERFORMANCE_EVENT_CHANNEL,
  PERFORMANCE_FRAME_SAMPLE_CHANNEL
} from '@shared/types/performance'
import { toPlainEmbedResolveRequest } from '@shared/embed/markdownEmbedEngine'

// Set the application appearance before the renderer module starts. This lets
// the inline loading shell select the persisted Light/Dark/Paper surface
// without waiting for Vue's mount cycle and avoids a white flash on startup.
// Keep a parser-timing fallback for alternate Electron/document lifecycles.
const applyInitialAppearance = (): boolean => {
  const root = document.documentElement
  if (!root) return false
  root.setAttribute(
    'data-inkiva-appearance',
    getInitialAppearanceFromSearch(window.location.search)
  )
  return true
}

const setInitialAppearance = (): void => {
  // Electron can execute the sandboxed preload while the parser is still
  // constructing the document, and some document lifecycles expose the final
  // URL one turn after the preload starts. Apply immediately when possible,
  // then retry at both parser and task boundaries before the native window is
  // revealed.
  applyInitialAppearance()

  const retry = (): void => {
    if (!applyInitialAppearance()) return
    if (document.readyState !== 'loading') {
      document.removeEventListener('readystatechange', retry)
      document.removeEventListener('DOMContentLoaded', retry)
    }
  }

  document.addEventListener('readystatechange', retry)
  document.addEventListener('DOMContentLoaded', retry)
  queueMicrotask(retry)
  globalThis.setTimeout(retry, 0)
}

setInitialAppearance()

type RendererEventListener<K extends keyof IpcMainEventChannels> = (
  event: IpcRendererEvent,
  ...args: IpcMainEventChannels[K]
) => void

// Electron can finish the document load while a slow renderer is still
// evaluating its application bundle. Keep startup-sensitive messages until the
// Vue listeners are registered instead of losing them in that gap.
const startupEventBuffer = createStartupEventBuffer(BUFFERED_RENDERER_CHANNELS, ipcRenderer)

const registerRendererListener = (
  channel: string,
  listener: BufferedRendererListener,
  once: boolean
): void => {
  startupEventBuffer.registerListener(channel, listener, once)
}

const ALLOWED_INVOKE_CHANNELS = new Set<string>([
  'mt::recovery-center::get-state',
  'mt::templates::list',
  'mt::templates::read',
  'mt::templates::open-dir',
  'mt::recovery-center::open-copy',
  'mt::recovery-center::replace-file',
  'mt::recovery-center::discard',
  'mt::recovery-center::discard-workspace',
  'mt::recovery-center::retry',
  'mt::collapse-state::load',
  'mt::collapse-state::save',
  'mt::collapse-state::clear',
  'mt::collapse-state::stage',
  SIDEBAR_STATE_CHANNELS.load,
  SIDEBAR_STATE_CHANNELS.save,
  SIDEBAR_STATE_CHANNELS.clear,
  'mt::review-annotation::load',
  'mt::review-annotation::save',
  'mt::review-annotation::reanchor',
  'mt::review-annotation::clear',
  'mt::review-annotation::build-prompt',
  'mt::preferences::set',
  'mt::pdf-preview::generate',
  'mt::pdf-preview::read',
  'mt::pdf-preview::save',
  'mt::pdf-preview::prepare-save',
  'mt::pdf-preview::commit-save',
  'mt::pdf-preview::resolve-image-dimensions',
  'mt::document-intelligence::index-workspace',
  'mt::document-intelligence::refresh-workspace-file',
  'mt::document-intelligence::index-document',
  'mt::document-intelligence::remove-document',
  'mt::document-intelligence::backlinks',
  'mt::document-intelligence::broken-markdown-links',
  'mt::document-intelligence::link-candidates',
  'mt::document-intelligence::workspace-link-candidates',
  'mt::document-intelligence::prepare-rename-repair',
  'mt::document-intelligence::apply-rename-repair',
  'mt::document-intelligence::history-create',
  'mt::document-intelligence::history-list',
  'mt::document-intelligence::history-get',
  'mt::document-intelligence::history-delete',
  'mt::document-intelligence::history-rename',
  'mt::document-intelligence::history-restore',
  'mt::document-intelligence::history-move-path',
  'mt::document-intelligence::history-prune',
  'mt::orphan-images::scan',
  'mt::orphan-images::trash',
  'mt::batch-replace::validate-pattern',
  'mt::batch-replace::preview',
  'mt::batch-replace::apply',
  'mt::batch-replace::cancel',
  'mt::ask-for-image-path',
  'mt::reload-file-from-disk',
  HTML_EXPORT_CHANNELS.inspect,
  BATCH_EXPORT_CHANNELS.scan,
  BATCH_EXPORT_CHANNELS.start,
  BATCH_EXPORT_CHANNELS.cancel,
  BATCH_EXPORT_CHANNELS.pickFolder,
  BATCH_EXPORT_CHANNELS.pickOutputDir,
  BATCH_EXPORT_CHANNELS.openOutputDir,
  BOOK_EXPORT_CHANNELS.scan,
  BOOK_EXPORT_CHANNELS.pickFolder,
  BOOK_EXPORT_CHANNELS.pickFiles,
  BOOK_EXPORT_CHANNELS.pickSaveTarget,
  BOOK_EXPORT_CHANNELS.start,
  BOOK_EXPORT_CHANNELS.cancel,
  BOOK_EXPORT_CHANNELS.showItemInFolder,
  PREFLIGHT_CHANNELS.checkLocalTargets,
  PREFLIGHT_CHANNELS.loadGlossary,
  LINK_REFACTOR_CHANNELS.inspect,
  LINK_REFACTOR_CHANNELS.apply,
  EMBED_CHANNELS.resolve,
  WEB_CLIPPER_CHANNELS.clip,
  'mt::estimate-long-png',
  'mt::export-long-png',
  DOCUMENT_EXPORT_CHANNELS.checkPandoc,
  DOCUMENT_EXPORT_CHANNELS.run,
  TEXTBUNDLE_CHANNELS.pickAndImport,
  TEXTBUNDLE_CHANNELS.importPath,
  ENCRYPTION_CHANNELS.encrypt,
  ENCRYPTION_CHANNELS.unlock,
  ENCRYPTION_CHANNELS.changePassword,
  ENCRYPTION_CHANNELS.removeEncryption,
  ENCRYPTION_CHANNELS.lock,
  'mt::boot-info-async',
  INKIVA_BENCH_CHANNELS.readFixture,
  MEDIA_DIMENSION_CHANNELS.probe,
  MEDIA_DIMENSION_CHANNELS.record,
  'mt::clipboard::guess-file-path',
  'mt::clipboard::read-text',
  'mt::cmd::exists',
  'mt::cli::get-status',
  'mt::cli::install',
  'mt::cli::uninstall',
  'mt::workspace-read::list-markdown',
  'mt::workspace-read::read-file',
  'mt::workspace-read::check-relative-paths',
  'mt::view-state::get',
  'mt::view-state::save',
  'mt::css-snippets::list',
  'mt::css-snippets::save',
  'mt::css-snippets::toggle',
  'mt::css-snippets::delete',
  'mt::css-snippets::open-dir',
  'mt::css-snippets::open-file',
  'mt::css-snippets::import-typora',
  'mt::fonts::list',
  'mt::import::pick-files',
  'mt::update-get-status',
  'mt::fs-trash-item',
  'mt::fs::copy',
  'mt::fs::copy-new',
  'mt::fs::copy-image-unique',
  'mt::fs::ensure-dir',
  'mt::fs::is-directory',
  'mt::fs::is-executable',
  'mt::fs::is-file',
  'mt::fs::move',
  'mt::fs::output-file',
  'mt::fs::path-exists',
  'mt::fs::read-file',
  'mt::fs::read-compare-file',
  'mt::fs::read-compare-pair',
  'mt::fs::pick-markdown-file',
  GIT_CHANNELS.probeRepo,
  GIT_CHANNELS.getStatus,
  GIT_CHANNELS.showHead,
  GIT_CHANNELS.invalidateCache,
  'mt::fs::readdir',
  'mt::fs::stat',
  'mt::fs::unlink',
  'mt::fs::write-file',
  'mt::fs::write-file-new',
  'mt::fs::save-image-unique',
  IMAGE_LOCALIZE_CHANNELS.localizeRemote,
  IMAGE_LOCALIZE_CHANNELS.readLocalForBase64,
  IMAGE_LOCALIZE_CHANNELS.extractBase64,
  IMAGE_ASSETS_CHANNELS.saveToTemp,
  IMAGE_ASSETS_CHANNELS.migrateTemp,
  IMAGE_ASSETS_CHANNELS.cleanupTemp,
  IMAGE_ASSETS_CHANNELS.cleanupStaleTemp,
  IMAGE_ASSETS_CHANNELS.deleteCreatedCopy,
  IMAGE_ASSETS_CHANNELS.checkTargetExists,
  IMAGE_ASSETS_CHANNELS.pickFolder,
  IMAGE_ASSETS_CHANNELS.scanFolderMatches,
  IMAGE_ASSETS_CHANNELS.copyMatchedImage,
  IMAGE_ASSETS_CHANNELS.checkMissingLocal,
  'mt::pick-move-destination',
  'mt::assets-rename::inspect',
  'mt::assets-rename::execute',
  'mt::i18n::is-supported',
  'mt::i18n::load',
  'mt::i18n::supported',
  'mt::keybinding-get-keyboard-info',
  'mt::keybinding-get-pref-keybindings',
  'mt::keybinding-set-style',
  'mt::keybinding-save-user-keybindings',
  LANGUAGETOOL_CHANNELS.checkText,
  LANGUAGETOOL_CHANNELS.testConnection,
  'mt::paths::is-image',
  'mt::rg::start',
  'mt::shell::open-external',
  'mt::shell::open-path',
  'mt::spellchecker-get-available-dictionaries',
  'mt::spellchecker-get-custom-dictionary-words',
  'mt::spellchecker-get-dictionary-status',
  'mt::spellchecker-remove-word',
  'mt::spellchecker-set-enabled',
  'mt::spellchecker-set-languages',
  'mt::spellchecker-switch-language',
  'mt::uploader::check-piclist',
  'mt::uploader::pick-executable',
  'mt::uploader::pick-picgo-app',
  'mt::uploader::test-custom-cli',
  'mt::uploader::test-picgo-app',
  'mt::uploader::test-piclist',
  'mt::uploader::upload',
  CITATION_CHANNELS.loadLibrary,
  CITATION_CHANNELS.unwatch,
  CITATION_CHANNELS.pickFile,
  CITATION_CHANNELS.openDoi,
  'mt::win::is-fullscreen',
  'mt::win::is-maximized',
  SESSION_V2_CHANNELS.commitManifest,
  SESSION_V2_CHANNELS.readManifest,
  SESSION_V2_CHANNELS.saveDraft,
  SESSION_V2_CHANNELS.readDraft,
  SESSION_V2_CHANNELS.cancelDraft,
  SESSION_V2_CHANNELS.discardDraft,
  SESSION_V2_CHANNELS.reopenDraft,
  SESSION_V2_CHANNELS.invalidateSavedDraft,
  SESSION_V2_CHANNELS.clearEncryptedDraft,
  SESSION_V2_CHANNELS.drain,
  'update-buffer-state',
  'mt::hot-exit-flush-untitled-drafts',
  'mt::select-hot-exit-scratch-directory',
  AUTHORSHIP_CHANNELS.load,
  AUTHORSHIP_CHANNELS.save,
  AUTHORSHIP_CHANNELS.clear,
  AUTHORSHIP_CHANNELS.exportReport,
  TAGS_TASKS_CHANNELS.scan,
  TAGS_TASKS_CHANNELS.toggleTask,
  WORD_GOAL_CHANNELS.load,
  WORD_GOAL_CHANNELS.save,
  WORD_GOAL_CHANNELS.clear,
  INLINE_REVIEW_CHANNELS.loadState,
  INLINE_REVIEW_CHANNELS.saveState,
  INLINE_REVIEW_CHANNELS.clearState,
  DIAGRAM_CLI_CHANNELS.probe,
  DIAGRAM_CLI_CHANNELS.render,
  TYPST_EXPORT_CHANNELS.probe,
  TYPST_EXPORT_CHANNELS.exportPdf,
  PUBLISH_COPY_CHANNELS.writeRichClipboard,
  PUBLISH_COPY_CHANNELS.saveDraftToken,
  PUBLISH_COPY_CHANNELS.clearDraftToken,
  PUBLISH_COPY_CHANNELS.getDraftTokenStatus,
  PUBLISH_COPY_CHANNELS.pushDraft,
  LIGHTBOX_REDACT_CHANNELS.overwrite,
  LIGHTBOX_REDACT_CHANNELS.revert,
  LIGHTBOX_REDACT_CHANNELS.clearTab,
  CODE_RUN_CHANNELS.probe,
  CODE_RUN_CHANNELS.execute,
  CODE_RUN_CHANNELS.abort,
  LIVE_LINKS_CHANNELS.readTarget,
  WORKSPACE_INDEX_CHANNELS.scanWorkspace,
  WORKSPACE_INDEX_CHANNELS.updateFrontmatter,
  WORKSPACE_INDEX_CHANNELS.listStarredViews,
  WORKSPACE_INDEX_CHANNELS.saveStarredView,
  WORKSPACE_INDEX_CHANNELS.deleteStarredView,
  WORKSPACE_EXT_CHANNELS.batchUpdateFrontmatter,
  WORKSPACE_EXT_CHANNELS.exportMocPage,
  WORKSPACE_EXT_CHANNELS.createTodayNote,
  WORKSPACE_EXT_CHANNELS.exportPortableBundle,
  WORKSPACE_EXT_CHANNELS.listCanvasFiles,
  WORKSPACE_EXT_CHANNELS.readCanvasFile,
  WORKSPACE_EXT_CHANNELS.writeCanvasFile,
  WORKSPACE_EXT_CHANNELS.previewBatchRefactor,
  WORKSPACE_EXT_CHANNELS.executeBatchRefactor,
  WORKSPACE_EXT_CHANNELS.rollbackBatchRefactor,
  WORKSPACE_EXT_CHANNELS.listRecentWorkspaces,
  WORKSPACE_EXT_CHANNELS.recordWorkspaceMemory,
  WORKSPACE_EXT_CHANNELS.loadWorkspaceMemory,
  WORKSPACE_EXT_CHANNELS.removeWorkspaceMemory,
  NATIVE_OCR_CHANNELS.recognizeImage,
  NATIVE_OCR_CHANNELS.checkCapability,
  PREFLIGHT_EXT_CHANNELS.convertClipboardHtml,
  PREFLIGHT_EXT_CHANNELS.importNotebook,
  PREFLIGHT_EXT_CHANNELS.stripImageExif,
  PREFLIGHT_EXT_CHANNELS.createCleanCopy,
  PREFLIGHT_EXT_CHANNELS.loadProjectRules,
  PREFLIGHT_EXT_CHANNELS.listTrustedHookDirs,
  PREFLIGHT_EXT_CHANNELS.trustHookDir,
  PREFLIGHT_EXT_CHANNELS.revokeHookDir,
  PREFLIGHT_EXT_CHANNELS.runLocalHook,
  OUTLINE_STUDIO_CHANNELS.compileManuscript,
  OUTLINE_STUDIO_CHANNELS.recordWritingDelta,
  OUTLINE_STUDIO_CHANNELS.getHeatmap,
  OUTLINE_STUDIO_CHANNELS.ttsSpeak,
  OUTLINE_STUDIO_CHANNELS.ttsStop,
  OUTLINE_STUDIO_CHANNELS.ttsCapability,
  'mt::ai-bridge-human-list-proposals',
  'mt::ai-bridge-human-resolve-proposal'
])

const ALLOWED_SEND_CHANNELS = new Set<string>([
  'app-create-editor-window',
  'menu-clear-recently-used',
  WINDOW_INITIAL_SHELL_READY_CHANNEL,
  PERFORMANCE_EVENT_CHANNEL,
  PERFORMANCE_FRAME_SAMPLE_CHANNEL,
  'mt::add-recently-used-document',
  'mt::assets-rename::tabs-probe-response',
  BATCH_EXPORT_CHANNELS.renderResponse,
  BOOK_EXPORT_CHANNELS.renderResponse,
  'mt::app-try-quit',
  'mt::check-for-update',
  'mt::ask-for-image-auto-path',
  'mt::ask-for-modify-image-folder-path',
  'mt::ask-for-open-project-in-sidebar',
  'mt::ask-for-user-data',
  'mt::ask-for-user-preference',
  'mt::clipboard::write-text',
  'mt::close-window',
  'mt::close-window-aborted',
  'mt::close-window-confirm',
  'mt::cmd-close-window',
  'mt::cmd-import-file',
  'mt::cmd-new-editor-window',
  'mt::cmd-open-file',
  'mt::cmd-open-folder',
  'mt::cmd-toggle-autosave',
  'mt::editor-selection-changed',
  'mt::format-link-click',
  'mt::get-current-language',
  'mt::handle-renderer-error',
  'mt::keybinding-debug-dump-keyboard-info',
  'mt::make-screenshot',
  'mt::menu::popup',
  'mt::menu::popup-application',
  'mt::menu::popup-application-submenu',
  'mt::open-file',
  'mt::open-file-by-window-id',
  'mt::open-folder-by-window-id',
  'mt::open-keybindings-config',
  'mt::open-setting-window',
  'mt::rename',
  'mt::request-keybindings',
  'mt::set-editor-format-menus-enabled',
  'mt::response-export',
  'mt::response-file-move-to',
  'mt::response-file-save',
  'mt::response-file-save-as',
  'mt::response-print',
  'mt::rg::ack',
  'mt::rg::cancel',
  'mt::pdf-preview::cancel',
  'mt::pdf-preview::release',
  'mt::pdf-preview::invalidate',
  'mt::pdf-preview::record-image-dimension',
  'mt::remote-image-guard-revoke-tab',
  'mt::remote-image-guard-set-active-tab',
  'mt::remote-image-guard-set-tab-allowed',
  'mt::save-and-close-tabs',
  'mt::save-tabs',
  'mt::select-default-directory-to-open',
  'mt::set-user-data',
  'mt::set-user-preference',
  'mt::shell::open-external',
  'mt::shell::show-item',
  'mt::update-format-menu',
  'mt::restart-to-update',
  'mt::open-update-release',
  'mt::update-start-download',
  'mt::update-cancel-download',
  'mt::update-retry',
  'mt::update-preflight-response',
  'mt::update-line-ending-menu',
  'mt::update-encryption-menu',
  'mt::update-sidebar-menu',
  'mt::view-layout-changed',
  'mt::win::close',
  'mt::win::maximize',
  'mt::win::minimize',
  'mt::win::set-fullscreen',
  'mt::win::toggle-fullscreen',
  'mt::win::toggle-maximize',
  'mt::win::unmaximize',
  'mt::window-initialized',
  WINDOW_PRELOAD_READY_CHANNEL,
  'mt::document-editable',
  'mt::window-tab-closed',
  'mt::reopen-missing-tab',
  'mt::window-tab-write-retired',
  'mt::observe-document-version',
  'mt::window-change-file-path',
  'mt::window-closed-tabs-state',
  'mt::window-toggle-always-on-top',
  'mt::window::drop',
  'set-image-folder-path',
  'set-user-preference',
  'mt::ai-bridge-response'
])

const ALLOWED_SYNC_CHANNELS = new Set<string>([
  'mt::boot-info',
  'mt::paths::is-same-sync',
  'mt::collapse-state::save-sync',
  AUTHORSHIP_CHANNELS.saveSync,
  SIDEBAR_STATE_CHANNELS.saveSync
])

const invoke = <K extends keyof IpcInvokeChannels>(
  channel: K,
  ...args: IpcInvokeChannels[K]['args']
): Promise<IpcInvokeChannels[K]['ret']> => {
  if (!ALLOWED_INVOKE_CHANNELS.has(channel as string)) {
    return Promise.reject(new Error(`Blocked disallowed IPC invoke channel: ${String(channel)}`))
  }
  return ipcRenderer.invoke(channel, ...args)
}

const send = <K extends keyof IpcSendChannels>(channel: K, ...args: IpcSendChannels[K]): void => {
  if (!ALLOWED_SEND_CHANNELS.has(channel as string)) {
    throw new Error(`Blocked disallowed IPC send channel: ${String(channel)}`)
  }
  ipcRenderer.send(channel, ...args)
}

const preloadErrors: PreloadExposeError[] = []
const reportPreloadError = (report: PreloadExposeErrorReport): void => {
  send('mt::handle-renderer-error', report)
}

// Expose a Node-`path`-compatible API to the renderer. `pathe` is a
// cross-platform reimplementation that always uses `/` separators and works
// inside a sandboxed renderer. Because it has no dependency on `bootInfo`, expose
// it before the synchronous `mt::boot-info` handshake so `window.path.sep` is
// ready as early as possible.
const pathAPI = {
  basename: (...args: Parameters<typeof pathe.basename>) => pathe.basename(...args),
  dirname: (...args: Parameters<typeof pathe.dirname>) => pathe.dirname(...args),
  extname: (...args: Parameters<typeof pathe.extname>) => pathe.extname(...args),
  join: (...args: string[]) => pathe.join(...args),
  resolve: (...args: string[]) => pathe.resolve(...args),
  relative: (...args: Parameters<typeof pathe.relative>) => pathe.relative(...args),
  isAbsolute: (...args: Parameters<typeof pathe.isAbsolute>) => pathe.isAbsolute(...args),
  normalize: (...args: Parameters<typeof pathe.normalize>) => pathe.normalize(...args),
  parse: (...args: Parameters<typeof pathe.parse>) => pathe.parse(...args),
  format: (...args: Parameters<typeof pathe.format>) => pathe.format(...args),
  sep: pathe.sep,
  delimiter: pathe.delimiter
  // Note: `pathe.posix` / `pathe.win32` are intentionally not exposed.
  // Each contains a self-reference (`pathe.posix.posix === pathe.posix`),
  // which breaks structured cloning inside `contextBridge.exposeInMainWorld`.
  // No code in this repo reads `window.path.posix` / `window.path.win32`.
}

exposeBridgeApi(contextBridge, 'path', pathAPI, preloadErrors, reportPreloadError)

// One synchronous handshake at startup so the renderer can read platform/env
// without an `await` from inside Vue computed properties etc.
const bootInfo = ipcRenderer.sendSync('mt::boot-info') as BootInfo | undefined

// Notify the main process as soon as the HTML parser has built the document.
// `interactive` happens before deferred/module scripts run, so the native
// window can reveal the inline loading shell while the Vue bundle is loading.
const notifyInitialShellReady = (): void => {
  send(WINDOW_INITIAL_SHELL_READY_CHANNEL)
}

if (document.readyState === 'loading') {
  const onReadyStateChange = (): void => {
    if (document.readyState !== 'interactive' && document.readyState !== 'complete') return

    document.removeEventListener('readystatechange', onReadyStateChange)
    notifyInitialShellReady()
  }
  document.addEventListener('readystatechange', onReadyStateChange)
} else {
  notifyInitialShellReady()
}

const ipcWrapper = {
  send,
  sendSync: <K extends keyof IpcSyncChannels>(
    channel: K,
    ...args: IpcSyncChannels[K]['args']
  ): IpcSyncChannels[K]['ret'] => {
    if (!ALLOWED_SYNC_CHANNELS.has(channel as string)) {
      throw new Error(`Blocked disallowed IPC sendSync channel: ${String(channel)}`)
    }
    return ipcRenderer.sendSync(channel, ...args)
  },
  invoke,
  on: <K extends keyof IpcMainEventChannels>(
    channel: K,
    listener: RendererEventListener<K>
  ): (() => void) => {
    const subscription = (event: IpcRendererEvent, ...args: unknown[]): void => {
      listener(event, ...(args as IpcMainEventChannels[K]))
    }
    registerRendererListener(channel, subscription, false)
    return () => ipcRenderer.removeListener(channel, subscription)
  },
  once: <K extends keyof IpcMainEventChannels>(
    channel: K,
    listener: RendererEventListener<K>
  ): (() => void) => {
    const subscription = (event: IpcRendererEvent, ...args: unknown[]): void => {
      listener(event, ...(args as IpcMainEventChannels[K]))
    }
    registerRendererListener(channel, subscription, true)
    return () => ipcRenderer.removeListener(channel, subscription)
  },
  removeAllListeners: (channel: keyof IpcMainEventChannels | string): void => {
    ipcRenderer.removeAllListeners(channel as string)
  }
}

const rendererCommandAPI = {
  newEditorWindow: () => send('mt::cmd-new-editor-window'),
  openFileDialog: () => send('mt::cmd-open-file'),
  openFolderDialog: () => send('mt::cmd-open-folder'),
  closeWindow: () => send('mt::cmd-close-window'),
  toggleAutoSave: () => send('mt::cmd-toggle-autosave'),
  importFile: () => send('mt::cmd-import-file'),
  pickImportFiles: () => invoke('mt::import::pick-files'),
  askForImagePath: () => invoke('mt::ask-for-image-path'),
  toggleAlwaysOnTop: () => send('mt::window-toggle-always-on-top'),
  setPreference: (partial: PreferencePatch) => send('mt::set-user-preference', partial),
  openSettings: (category?: string) => send('mt::open-setting-window', category),
  tryQuit: () => send('mt::app-try-quit'),
  makeScreenshot: () => send('mt::make-screenshot'),
  openFileByWindowId: (windowId: number, filePath: string) =>
    send('mt::open-file-by-window-id', windowId, filePath),
  openFolderByWindowId: (windowId: number, folderPath: string) =>
    send('mt::open-folder-by-window-id', windowId, folderPath)
}

const shellAPI = {
  openExternal: (url: string) => invoke('mt::shell::open-external', url),
  showItemInFolder: (fullPath: string) => send('mt::shell::show-item', fullPath),
  openPath: (fullPath: string) => invoke('mt::shell::open-path', fullPath)
}

const clipboardAPI = {
  writeText: (text: string) => send('mt::clipboard::write-text', text),
  writeRich: (request: RichClipboardWriteRequest) =>
    invoke(PUBLISH_COPY_CHANNELS.writeRichClipboard, toPlainRichClipboardRequest(request)),
  readText: () => invoke('mt::clipboard::read-text'),
  guessFilePath: () => invoke('mt::clipboard::guess-file-path')
}

const webFrameAPI = {
  setZoomFactor: (factor: number): void => {
    if (typeof factor === 'number' && factor > 0) webFrame.setZoomFactor(factor)
  },
  setZoomLevel: (level: number): void => {
    if (typeof level === 'number') webFrame.setZoomLevel(level)
  }
}

const webUtilsAPI = {
  getPathForFile: (file: File): string => webUtils.getPathForFile(file)
}

const windowControlAPI = {
  minimize: () => send('mt::win::minimize'),
  maximize: () => send('mt::win::maximize'),
  unmaximize: () => send('mt::win::unmaximize'),
  toggleMaximize: () => send('mt::win::toggle-maximize'),
  close: () => send('mt::win::close'),
  setFullScreen: (flag: boolean) => send('mt::win::set-fullscreen', flag),
  toggleFullScreen: () => send('mt::win::toggle-fullscreen'),
  isMaximized: () => invoke('mt::win::is-maximized'),
  isFullScreen: () => invoke('mt::win::is-fullscreen'),
  popupMenu: (template: unknown, position?: { x: number; y: number }) =>
    send('mt::menu::popup', template as never, position),
  popupApplicationMenu: (position?: { x: number; y: number }) =>
    send('mt::menu::popup-application', position),
  popupApplicationSubmenu: (menuId: string, position?: { x: number; y: number }) =>
    send('mt::menu::popup-application-submenu', menuId, position)
}

// These three predicates are pure path-string operations: implementing them
// in the preload keeps them synchronous so existing call sites like
// `tabs.find(t => isSamePathSync(t.pathname, ...))` keep returning the right
// item instead of a truthy Promise.
const MARKDOWN_EXTENSIONS = [
  'markdown',
  'mdown',
  'mkdn',
  'md',
  'mkd',
  'mdwn',
  'mdtxt',
  'mdtext',
  'mdx',
  'text',
  'txt',
  'json',
  'yaml',
  'yml',
  'toml'
] as const

const hasMarkdownExtension = (filename: string): boolean => {
  if (!filename || typeof filename !== 'string') return false
  return MARKDOWN_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
}

const isChildOfDirectory = (dir: string, child: string): boolean => {
  if (!dir || !child) return false
  const relative = pathe.relative(dir, child)
  return !!relative && !relative.startsWith('..') && !pathe.isAbsolute(relative)
}

const isSamePathSync = (pathA: string, pathB: string, isNormalized: boolean = false): boolean => {
  if (!pathA || !pathB) return false
  const a = isNormalized ? pathA : pathe.normalize(pathA)
  const b = isNormalized ? pathB : pathe.normalize(pathB)
  if (a.length !== b.length) return false
  if (a === b) return true
  if (a.toLowerCase() === b.toLowerCase()) {
    // Case-insensitive filesystem fallback — block briefly on a sync IPC
    // because callers (tab matching) need a boolean answer right now.
    try {
      return ipcRenderer.sendSync('mt::paths::is-same-sync', a, b)
    } catch {
      return false
    }
  }
  return false
}

const fileUtilsAPI = {
  isFile: (p: string) => invoke('mt::fs::is-file', p),
  isDirectory: (p: string) => invoke('mt::fs::is-directory', p),
  copy: (src: string, dest: string) => invoke('mt::fs::copy', src, dest),
  copyNew: (src: string, dest: string) => invoke('mt::fs::copy-new', src, dest),
  copyImageUnique: (input: {
    outputDir: string
    baseName: string
    ext?: string
    srcPath: string
  }) => invoke('mt::fs::copy-image-unique', input),
  ensureDir: (p: string) => invoke('mt::fs::ensure-dir', p),
  outputFile: (p: string, data: string | Uint8Array) => invoke('mt::fs::output-file', p, data),
  move: (src: string, dest: string) => invoke('mt::fs::move', src, dest),
  stat: (p: string) => invoke('mt::fs::stat', p),
  writeFile: (p: string, data: string | Uint8Array) => invoke('mt::fs::write-file', p, data),
  writeFileNew: (p: string, data: string | Uint8Array) => invoke('mt::fs::write-file-new', p, data),
  saveImageUnique: (input: {
    outputDir: string
    baseName: string
    ext?: string
    data: unknown
  }) => invoke('mt::fs::save-image-unique', input),
  pickMoveDestination: (defaultPath: string) => invoke('mt::pick-move-destination', defaultPath),
  readFile: (p: string, encoding?: string) => invoke('mt::fs::read-file', p, encoding),
  readCompareFile: (filePath: string) => invoke('mt::fs::read-compare-file', filePath),
  readComparePair: (leftPath: string, rightPath: string) =>
    invoke('mt::fs::read-compare-pair', leftPath, rightPath),
  pickMarkdownFile: (defaultPath?: string) => invoke('mt::fs::pick-markdown-file', defaultPath),
  pathExists: (p: string) => invoke('mt::fs::path-exists', p),
  unlink: (p: string) => invoke('mt::fs::unlink', p),
  readdir: (p: string) => invoke('mt::fs::readdir', p),
  isExecutable: (p: string) => invoke('mt::fs::is-executable', p),
  // Pure-string predicates — synchronous, no IPC for the common case.
  isChildOfDirectory,
  hasMarkdownExtension,
  isSamePathSync,
  // isImageFile needs an fs.statSync; keep it async via IPC.
  isImageFile: (p: string) => invoke('mt::paths::is-image', p),
  MARKDOWN_INCLUSIONS: bootInfo?.MARKDOWN_INCLUSIONS || []
}

const commandAPI = {
  exists: (name: string) => invoke('mt::cmd::exists', name)
}

const i18nAPI = {
  loadTranslations: (language: string) => invoke('mt::i18n::load', language)
}

type RipgrepHandler = (payload: unknown) => void
const ripgrepAPI = {
  start: (req: RipgrepRequest) => invoke('mt::rg::start', req),
  cancel: (searchId: string) => send('mt::rg::cancel', searchId),
  ack: (searchId: string, batchId: number) => send('mt::rg::ack', searchId, batchId),
  onMatch: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::match', sub)
    return () => ipcRenderer.removeListener('mt::rg::match', sub)
  },
  onProgress: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::progress', sub)
    return () => ipcRenderer.removeListener('mt::rg::progress', sub)
  },
  onDone: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::done', sub)
    return () => ipcRenderer.removeListener('mt::rg::done', sub)
  },
  onError: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::error', sub)
    return () => ipcRenderer.removeListener('mt::rg::error', sub)
  },
  onCancelled: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::cancelled', sub)
    return () => ipcRenderer.removeListener('mt::rg::cancelled', sub)
  }
}

const uploaderAPI = {
  uploadImage: (req: unknown) => invoke('mt::uploader::upload', req),
  testPicgoApp: (picgoAppPath: string) => invoke('mt::uploader::test-picgo-app', picgoAppPath),
  pickPicgoAppPath: () => invoke('mt::uploader::pick-picgo-app'),
  testPiclist: (req: PicListTestRequest) => invoke('mt::uploader::test-piclist', req),
  checkPiclist: (req: PicListTestRequest) => invoke('mt::uploader::check-piclist', req),
  testCustomCli: (req: CustomCliTestRequest) => invoke('mt::uploader::test-custom-cli', req),
  pickExecutable: (req?: PickExecutableRequest) => invoke('mt::uploader::pick-executable', req)
}

const documentIntelligenceAPI = {
  indexWorkspace: (rootPath: string | null) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.indexWorkspace, rootPath),
  refreshWorkspaceFile: (pathname: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.refreshWorkspaceFile, pathname),
  indexDocument: (pathname: string, markdown: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.indexDocument, pathname, markdown),
  removeDocument: (pathname: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.removeDocument, pathname),
  getBacklinks: (targetPath: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.getBacklinks, targetPath),
  getBrokenMarkdownLinks: () => invoke(DOCUMENT_INTELLIGENCE_CHANNELS.getBrokenMarkdownLinks),
  getLinkCandidates: (sourcePath: string, pathnames: string[]) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.getLinkCandidates, sourcePath, pathnames),
  searchWorkspaceLinkCandidates: (sourcePath: string, query: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.searchWorkspaceLinkCandidates, sourcePath, query),
  prepareRenameRepair: (request: PrepareRenameRepairRequest) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.prepareRenameRepair, request),
  applyRenameRepair: (request: ApplyRenameRepairRequest) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.applyRenameRepair, request),
  createSnapshot: (request: LocalHistoryCreateRequest) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.createSnapshot, request),
  listSnapshots: (filePath: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.listSnapshots, filePath),
  getSnapshot: (filePath: string, id: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.getSnapshot, filePath, id),
  deleteSnapshot: (filePath: string, id: string) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.deleteSnapshot, filePath, id),
  renameSnapshot: (request: LocalHistoryRenameRequest) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.renameSnapshot, request),
  restoreSnapshot: (request: LocalHistoryRestoreRequest) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.restoreSnapshot, request),
  moveHistoryPath: (request: MoveHistoryPathRequest) =>
    invoke(DOCUMENT_INTELLIGENCE_CHANNELS.moveHistoryPath, request),
  pruneHistory: () => invoke(DOCUMENT_INTELLIGENCE_CHANNELS.pruneHistory)
}

const collapseStateAPI = {
  load: (pathname: string) => invoke(COLLAPSE_STATE_CHANNELS.load, pathname),
  save: (pathname: string, headings: CollapseHeadingRecordPayload[]) =>
    invoke(COLLAPSE_STATE_CHANNELS.save, pathname, headings),
  clear: (pathname: string) => invoke(COLLAPSE_STATE_CHANNELS.clear, pathname),
  // Used only from the window's unload handler; nothing can be awaited there.
  saveSync: (pathname: string, headings: CollapseHeadingRecordPayload[]) =>
    ipcWrapper.sendSync(COLLAPSE_STATE_CHANNELS.saveSync, pathname, headings),
  /** Hand a deferred write to main, which merges it when the app quits. */
  stage: (pathname: string, headings: CollapseHeadingRecordPayload[]) =>
    invoke(COLLAPSE_STATE_CHANNELS.stage, pathname, headings)
}

const reviewAnnotationsAPI = {
  load: (pathname: string, currentContent?: string) =>
    invoke(REVIEW_ANNOTATION_CHANNELS.load, pathname, currentContent),
  save: (pathname: string, annotations: ReviewAnnotation[], currentContent?: string) =>
    invoke(REVIEW_ANNOTATION_CHANNELS.save, pathname, annotations, currentContent),
  reanchor: (pathname: string, currentContent: string) =>
    invoke(REVIEW_ANNOTATION_CHANNELS.reanchor, pathname, currentContent),
  clear: (pathname: string) => invoke(REVIEW_ANNOTATION_CHANNELS.clear, pathname),
  buildPrompt: (annotations: ReviewAnnotation[], options?: ReviewPromptOptions) =>
    invoke(REVIEW_ANNOTATION_CHANNELS.buildPrompt, annotations, options)
}

const pdfPreviewAPI = {
  generate: (request: PdfPreviewGenerateRequest) =>
    invoke(PDF_PREVIEW_CHANNELS.generate, request),
  read: (previewId: string) => invoke(PDF_PREVIEW_CHANNELS.read, previewId),
  save: (request: PdfPreviewSaveRequest) => invoke(PDF_PREVIEW_CHANNELS.save, request),
  prepareSave: (request: PdfPreviewSaveRequest) =>
    invoke(PDF_PREVIEW_CHANNELS.prepareSave, request),
  commitSave: (request: PdfPreviewCommitSaveRequest) =>
    invoke(PDF_PREVIEW_CHANNELS.commitSave, request),
  cancel: () => send(PDF_PREVIEW_CHANNELS.cancel),
  release: (previewId: string) => send(PDF_PREVIEW_CHANNELS.release, previewId),
  invalidate: (reason: PdfPreviewInvalidateReason) =>
    send(PDF_PREVIEW_CHANNELS.invalidate, reason),
  recordImageDimension: (report: PdfImageDimensionReport) =>
    send(PDF_PREVIEW_CHANNELS.recordImageDimension, report),
  resolveImageDimensions: (request: PdfImageDimensionLookupRequest) =>
    invoke(PDF_PREVIEW_CHANNELS.resolveImageDimensions, request)
}

const orphanImagesAPI = {
  scan: (request: OrphanImageScanRequest) => invoke(ORPHAN_IMAGES_CHANNELS.scan, request),
  trash: (request: OrphanImageTrashRequest) => invoke(ORPHAN_IMAGES_CHANNELS.trash, request)
}

const batchReplaceAPI = {
  validatePattern: (
    options: Pick<
      BatchReplaceSearchOptions,
      'query' | 'replacement' | 'isCaseSensitive' | 'isWholeWord' | 'isRegexp'
    >
  ) => invoke(BATCH_REPLACE_CHANNELS.validatePattern, options),
  preview: (request: BatchReplacePreviewRequest) => invoke(BATCH_REPLACE_CHANNELS.preview, request),
  apply: (request: BatchReplaceApplyRequest) => invoke(BATCH_REPLACE_CHANNELS.apply, request),
  cancel: (planId: string) => invoke(BATCH_REPLACE_CHANNELS.cancel, planId)
}

const fontsAPI = {
  list: () => invoke('mt::fonts::list')
}

const assetsRenameAPI = {
  inspect: (request: AssetsRenameInspectRequest) =>
    invoke(ASSETS_RENAME_CHANNELS.inspect, request),
  execute: (request: AssetsRenameExecuteRequest & { tabId?: string }) =>
    invoke(ASSETS_RENAME_CHANNELS.execute, request),
  onTabsProbeRequest: (listener: (requestId: string) => void) =>
    subscribeRendererEvent('mt::assets-rename::tabs-probe-request', listener),
  respondTabsProbe: (requestId: string, tabs: AssetsRenameOpenTabInput[]) =>
    send('mt::assets-rename::tabs-probe-response', requestId, tabs)
}

const htmlExportAPI = {
  inspect: (request: HtmlExportInspectRequest) => invoke(HTML_EXPORT_CHANNELS.inspect, request)
}

const batchExportAPI = {
  scan: (dirPath: string) => invoke(BATCH_EXPORT_CHANNELS.scan, { dirPath }),
  start: (request: BatchExportStartRequest) => invoke(BATCH_EXPORT_CHANNELS.start, request),
  cancel: (jobId: string) => invoke(BATCH_EXPORT_CHANNELS.cancel, jobId),
  pickFolder: () => invoke(BATCH_EXPORT_CHANNELS.pickFolder),
  pickOutputDir: (defaultPath?: string) => invoke(BATCH_EXPORT_CHANNELS.pickOutputDir, defaultPath),
  openOutputDir: (dirPath: string) => invoke(BATCH_EXPORT_CHANNELS.openOutputDir, dirPath),
  onProgress: (listener: (progress: BatchExportProgress) => void) =>
    subscribeRendererEvent(BATCH_EXPORT_CHANNELS.progress, listener),
  onRenderRequest: (listener: (request: BatchExportRenderRequest) => void) =>
    subscribeRendererEvent(BATCH_EXPORT_CHANNELS.renderRequest, listener),
  respondRender: (response: BatchExportRenderResponse) =>
    send(BATCH_EXPORT_CHANNELS.renderResponse, response)
}

const bookExportAPI = {
  scan: (dirPath: string) => invoke(BOOK_EXPORT_CHANNELS.scan, { dirPath }),
  pickFolder: () => invoke(BOOK_EXPORT_CHANNELS.pickFolder),
  pickFiles: () => invoke(BOOK_EXPORT_CHANNELS.pickFiles),
  pickSaveTarget: (request: BookExportPickSaveRequest) =>
    invoke(BOOK_EXPORT_CHANNELS.pickSaveTarget, request),
  start: (request: BookExportStartRequest) => invoke(BOOK_EXPORT_CHANNELS.start, request),
  cancel: (jobId: string) => invoke(BOOK_EXPORT_CHANNELS.cancel, jobId),
  showItemInFolder: (filePath: string) => invoke(BOOK_EXPORT_CHANNELS.showItemInFolder, filePath),
  onProgress: (listener: (progress: BookExportProgress) => void) =>
    subscribeRendererEvent(BOOK_EXPORT_CHANNELS.progress, listener),
  onRenderRequest: (listener: (request: BookExportRenderRequest) => void) =>
    subscribeRendererEvent(BOOK_EXPORT_CHANNELS.renderRequest, listener),
  respondRender: (response: BookExportRenderResponse) =>
    send(BOOK_EXPORT_CHANNELS.renderResponse, response)
}

const webClipperAPI = {
  clip: (request: WebClipperRequest) => invoke(WEB_CLIPPER_CHANNELS.clip, request)
}

const cssSnippetsAPI = {
  list: () => invoke('mt::css-snippets::list'),
  save: (input: CssSnippetSaveInput) => invoke('mt::css-snippets::save', input),
  toggle: (id: string, enabled: boolean) => invoke('mt::css-snippets::toggle', id, enabled),
  remove: (id: string) => invoke('mt::css-snippets::delete', id),
  openDir: () => invoke('mt::css-snippets::open-dir'),
  openFile: (fileName: string) => invoke('mt::css-snippets::open-file', fileName),
  importTypora: () => invoke('mt::css-snippets::import-typora')
}

const templatesAPI = {
  list: () => invoke('mt::templates::list'),
  read: (fileName: string) => invoke('mt::templates::read', fileName),
  openDir: () => invoke('mt::templates::open-dir')
}

const imageExportAPI = {
  estimateLongPng: (request: {
    html: string
    baseDir?: string | null
    options: ImageExportRequest['options']
  }) => invoke('mt::estimate-long-png', request),
  exportLongPng: (request: ImageExportRequest) => invoke('mt::export-long-png', request)
}

const imageLocalizeAPI = {
  localizeRemote: (request: LocalizeRemoteImageRequest) =>
    invoke(IMAGE_LOCALIZE_CHANNELS.localizeRemote, request),
  readLocalForBase64: (request: ReadLocalImageForBase64Request) =>
    invoke(IMAGE_LOCALIZE_CHANNELS.readLocalForBase64, request),
  extractBase64: (request: ExtractBase64ImageRequest) =>
    invoke(IMAGE_LOCALIZE_CHANNELS.extractBase64, request)
}

const imageAssetsAPI = {
  saveToTemp: (request: SaveImageToTempRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.saveToTemp, request),
  migrateTemp: (request: MigrateTempImagesRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.migrateTemp, request),
  cleanupTemp: (request: CleanupTempImagesRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.cleanupTemp, request),
  cleanupStaleTemp: (request?: CleanupStaleTempImagesRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.cleanupStaleTemp, request),
  deleteCreatedCopy: (request: DeleteCreatedAssetCopyRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.deleteCreatedCopy, request),
  checkTargetExists: (request: CheckImageTargetExistsRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.checkTargetExists, request),
  pickFolder: () => invoke(IMAGE_ASSETS_CHANNELS.pickFolder),
  scanFolderMatches: (request: ScanFolderMissingImagesRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.scanFolderMatches, request),
  copyMatchedImage: (request: CopyMatchedImageRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.copyMatchedImage, request),
  checkMissingLocal: (request: CheckMissingLocalImagesRequest) =>
    invoke(IMAGE_ASSETS_CHANNELS.checkMissingLocal, request)
}

const documentExportAPI = {
  checkPandoc: () => invoke(DOCUMENT_EXPORT_CHANNELS.checkPandoc),
  run: (request: DocumentExportRequest) => invoke(DOCUMENT_EXPORT_CHANNELS.run, request),
  onProgress: (listener: (progress: DocumentExportProgress) => void) =>
    subscribeRendererEvent(DOCUMENT_EXPORT_CHANNELS.progress, listener)
}

const textBundleAPI = {
  pickAndImport: () => invoke(TEXTBUNDLE_CHANNELS.pickAndImport),
  importPath: (request: TextBundleImportRequest) =>
    invoke(TEXTBUNDLE_CHANNELS.importPath, {
      sourcePath: request.sourcePath,
      ...(request.outputParentDir ? { outputParentDir: request.outputParentDir } : {})
    })
}

const citationAPI = {
  loadLibrary: (request: CitationLoadRequest) => invoke(CITATION_CHANNELS.loadLibrary, request),
  unwatch: () => invoke(CITATION_CHANNELS.unwatch),
  pickFile: (request: CitationPickFileRequest) => invoke(CITATION_CHANNELS.pickFile, request),
  openDoi: (request: CitationOpenDoiRequest) => invoke(CITATION_CHANNELS.openDoi, request),
  onLibraryUpdated: (listener: (snapshot: CitationLibrarySnapshot) => void) =>
    subscribeRendererEvent(CITATION_CHANNELS.libraryUpdated, listener)
}

const cliAPI = {
  getStatus: (options?: CliInstallOptions) => invoke('mt::cli::get-status', options),
  install: (options?: CliInstallOptions) => invoke('mt::cli::install', options),
  uninstall: (options?: CliInstallOptions) => invoke('mt::cli::uninstall', options)
}

const workspaceReadAPI = {
  listMarkdown: () => invoke(WORKSPACE_READ_CHANNELS.listMarkdown),
  readFile: (relativePath: string) => invoke(WORKSPACE_READ_CHANNELS.readFile, relativePath),
  checkRelativePaths: (baseFilePath: string, relativePaths: string[]) =>
    invoke(WORKSPACE_READ_CHANNELS.checkRelativePaths, baseFilePath, relativePaths)
}

const viewStateAPI = {
  getViewState: (pathname: string, context?: ViewStateLoadContext) =>
    invoke(VIEW_STATE_CHANNELS.get, pathname, context),
  saveViewState: (pathname: string, input: ViewStateSaveInput) =>
    invoke(VIEW_STATE_CHANNELS.save, pathname, input)
}

const tagsTasksAPI = {
  scan: (request: TagsTasksScanRequest) => invoke(TAGS_TASKS_CHANNELS.scan, request),
  toggleTask: (request: TaskToggleRequest) => invoke(TAGS_TASKS_CHANNELS.toggleTask, request)
}

const sidebarStateAPI = {
  load: (workspaceRoot?: string | null) => invoke(SIDEBAR_STATE_CHANNELS.load, workspaceRoot),
  save: (workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput) =>
    invoke(SIDEBAR_STATE_CHANNELS.save, workspaceRoot, input),
  saveSync: (workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput) =>
    ipcWrapper.sendSync(SIDEBAR_STATE_CHANNELS.saveSync, workspaceRoot, input),
  clear: (workspaceRoot?: string | null) => invoke(SIDEBAR_STATE_CHANNELS.clear, workspaceRoot)
}

const gitAPI = {
  probeRepo: (dirPath?: string | null) => invoke(GIT_CHANNELS.probeRepo, dirPath),
  getStatus: (dirPath?: string | null) => invoke(GIT_CHANNELS.getStatus, dirPath),
  showHead: (filePath: string, dirPath?: string | null) =>
    invoke(GIT_CHANNELS.showHead, filePath, dirPath),
  invalidateCache: (dirPath?: string | null) => invoke(GIT_CHANNELS.invalidateCache, dirPath),
  onHeadChanged: (listener: (event: GitHeadChangedEvent) => void) =>
    subscribeRendererEvent(GIT_CHANNELS.headChanged, listener)
}

const authorshipAPI = {
  load: (pathname: string | null) => invoke(AUTHORSHIP_CHANNELS.load, pathname),
  save: (pathname: string | null, input: AuthorshipSaveInput) =>
    invoke(AUTHORSHIP_CHANNELS.save, pathname, toPlainAuthorshipSaveInput(input)),
  saveSync: (pathname: string | null, input: AuthorshipSaveInput) =>
    ipcWrapper.sendSync(AUTHORSHIP_CHANNELS.saveSync, pathname, toPlainAuthorshipSaveInput(input)),
  clear: (pathname: string | null, options?: AuthorshipClearOptions) =>
    invoke(
      AUTHORSHIP_CHANNELS.clear,
      pathname,
      options ? { companionEnabled: Boolean(options.companionEnabled) } : undefined
    ),
  exportReport: (request: AuthorshipExportReportRequest) =>
    invoke(AUTHORSHIP_CHANNELS.exportReport, toPlainAuthorshipExportRequest(request))
}

const languagetoolAPI = {
  checkText: (request: LanguagetoolCheckRequest) =>
    invoke(LANGUAGETOOL_CHANNELS.checkText, request),
  testConnection: (request: LanguagetoolTestConnectionRequest) =>
    invoke(LANGUAGETOOL_CHANNELS.testConnection, request)
}

const documentEncryptionAPI = {
  encryptDocument: (request: EncryptDocumentRequest) =>
    invoke(ENCRYPTION_CHANNELS.encrypt, toPlainEncryptDocumentRequest(request)),
  unlockDocument: (request: UnlockDocumentRequest) =>
    invoke(ENCRYPTION_CHANNELS.unlock, toPlainUnlockDocumentRequest(request)),
  changePassword: (request: ChangePasswordRequest) =>
    invoke(ENCRYPTION_CHANNELS.changePassword, toPlainChangePasswordRequest(request)),
  removeEncryption: (request: RemoveEncryptionRequest) =>
    invoke(ENCRYPTION_CHANNELS.removeEncryption, toPlainRemoveEncryptionRequest(request)),
  lockDocument: (request: LockDocumentRequest) =>
    invoke(ENCRYPTION_CHANNELS.lock, toPlainLockDocumentRequest(request))
}

const preflightAPI = {
  checkLocalTargets: (request: PreflightLocalTargetCheckRequest) =>
    invoke(PREFLIGHT_CHANNELS.checkLocalTargets, toPlainPreflightTargetRequest(request)),
  loadGlossary: (request: PreflightLoadGlossaryRequest) =>
    invoke(PREFLIGHT_CHANNELS.loadGlossary, toPlainPreflightLoadGlossaryRequest(request))
}

const linkRefactorAPI = {
  inspect: (request: LinkRefactorInspectRequest) =>
    invoke(LINK_REFACTOR_CHANNELS.inspect, toPlainLinkRefactorInspectRequest(request)),
  apply: (request: LinkRefactorApplyRequest) =>
    invoke(LINK_REFACTOR_CHANNELS.apply, toPlainLinkRefactorApplyRequest(request))
}

const wordGoalAPI = {
  load: (pathname: string | null) => invoke(WORD_GOAL_CHANNELS.load, pathname),
  save: (pathname: string | null, input: WordGoalSaveInput) =>
    invoke(WORD_GOAL_CHANNELS.save, pathname, toPlainWordGoalSaveInput(input)),
  clear: (pathname: string | null) => invoke(WORD_GOAL_CHANNELS.clear, pathname)
}

const inlineReviewAPI = {
  loadState: (pathname: string) => invoke(INLINE_REVIEW_CHANNELS.loadState, pathname),
  saveState: (pathname: string, input: InlineReviewSidecarSaveInput) =>
    invoke(INLINE_REVIEW_CHANNELS.saveState, pathname, toPlainInlineReviewSidecarSaveInput(input)),
  clearState: (pathname: string) => invoke(INLINE_REVIEW_CHANNELS.clearState, pathname)
}

const markdownEmbedAPI = {
  resolve: (request: EmbedResolveRequest) =>
    invoke(EMBED_CHANNELS.resolve, toPlainEmbedResolveRequest(request))
}

const diagramCliAPI = {
  probe: (request: DiagramCliProbeRequest) =>
    invoke(DIAGRAM_CLI_CHANNELS.probe, { type: request.type, refresh: request.refresh }),
  render: (request: DiagramCliRenderRequest) =>
    invoke(DIAGRAM_CLI_CHANNELS.render, {
      type: request.type,
      source: request.source,
      refreshProbe: request.refreshProbe,
      timeoutMs: request.timeoutMs
    })
}

const typstExportAPI = {
  probe: (refresh = false) =>
    invoke(TYPST_EXPORT_CHANNELS.probe, { refresh: Boolean(refresh) }),
  exportPdf: (request: TypstPdfExportRequest) =>
    invoke(TYPST_EXPORT_CHANNELS.exportPdf, toPlainTypstPdfExportRequest(request))
}

const blogPublishAPI = {
  saveToken: (platform: BlogPublishPlatform, token: string) =>
    invoke(PUBLISH_COPY_CHANNELS.saveDraftToken, { platform, token }),
  clearToken: (platform: BlogPublishPlatform) =>
    invoke(PUBLISH_COPY_CHANNELS.clearDraftToken, { platform }),
  getTokenStatus: (platform: BlogPublishPlatform) =>
    invoke(PUBLISH_COPY_CHANNELS.getDraftTokenStatus, { platform }),
  pushDraft: (request: BlogDraftPushRequest) =>
    invoke(PUBLISH_COPY_CHANNELS.pushDraft, toPlainBlogDraftPushRequest(request))
}

const lightboxRedactAPI = {
  overwrite: (request: LightboxRedactOverwriteRequest) =>
    invoke(LIGHTBOX_REDACT_CHANNELS.overwrite, toPlainLightboxRedactOverwriteRequest(request)),
  revert: (request: LightboxRedactRevertRequest) =>
    invoke(LIGHTBOX_REDACT_CHANNELS.revert, toPlainLightboxRedactRevertRequest(request)),
  clearTab: (request: LightboxRedactClearTabRequest) =>
    invoke(LIGHTBOX_REDACT_CHANNELS.clearTab, toPlainLightboxRedactClearTabRequest(request))
}

const codeRunAPI = {
  probe: (refresh = false) => invoke(CODE_RUN_CHANNELS.probe, Boolean(refresh)),
  execute: (request: CodeRunExecuteRequest) =>
    invoke(CODE_RUN_CHANNELS.execute, toPlainCodeRunExecuteRequest(request)),
  abort: (request: CodeRunAbortRequest) =>
    invoke(CODE_RUN_CHANNELS.abort, toPlainCodeRunAbortRequest(request))
}

const liveLinksAPI = {
  readTarget: (request: LiveLinkReadTargetRequest) =>
    invoke(LIVE_LINKS_CHANNELS.readTarget, toPlainLiveLinkReadTargetRequest(request))
}

const workspaceIndexAPI = {
  scanWorkspace: (request?: WorkspaceIndexScanRequest) =>
    invoke(WORKSPACE_INDEX_CHANNELS.scanWorkspace, toPlainWorkspaceIndexScanRequest(request)),
  updateFrontmatter: (request: WorkspaceFrontmatterUpdateRequest) =>
    invoke(
      WORKSPACE_INDEX_CHANNELS.updateFrontmatter,
      toPlainWorkspaceFrontmatterUpdateRequest(request)
    ),
  listStarredViews: (workspaceRoot?: string | null) =>
    invoke(WORKSPACE_INDEX_CHANNELS.listStarredViews, workspaceRoot ?? null),
  saveStarredView: (request: SaveStarredViewRequest) =>
    invoke(WORKSPACE_INDEX_CHANNELS.saveStarredView, toPlainSaveStarredViewRequest(request)),
  deleteStarredView: (request: DeleteStarredViewRequest) =>
    invoke(WORKSPACE_INDEX_CHANNELS.deleteStarredView, toPlainDeleteStarredViewRequest(request))
}

const workspaceExtAPI = {
  batchUpdateFrontmatter: (request: WorkspaceBatchFrontmatterUpdateRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.batchUpdateFrontmatter, toPlainBatchFrontmatterUpdateRequest(request)),
  exportMocPage: (request: ExportMocPageRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.exportMocPage, toPlainExportMocPageRequest(request)),
  createTodayNote: (request?: CreateTodayNoteRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.createTodayNote, toPlainCreateTodayNoteRequest(request)),
  exportPortableBundle: (request: ExportPortableBundleRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.exportPortableBundle, toPlainExportPortableBundleRequest(request)),
  listCanvasFiles: () => invoke(WORKSPACE_EXT_CHANNELS.listCanvasFiles),
  readCanvasFile: (request: ReadCanvasFileRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.readCanvasFile, {
      relativePath: String(request?.relativePath ?? '')
    }),
  writeCanvasFile: (request: WriteCanvasFileRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.writeCanvasFile, toPlainWriteCanvasFileRequest(request)),
  previewBatchRefactor: (request: BatchRefactorRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.previewBatchRefactor, toPlainBatchRefactorRequest(request)),
  executeBatchRefactor: (request: BatchRefactorRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.executeBatchRefactor, toPlainBatchRefactorRequest(request)),
  rollbackBatchRefactor: (request: BatchRefactorRollbackRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.rollbackBatchRefactor, {
      snapshotId: String(request?.snapshotId ?? '')
    }),
  listRecentWorkspaces: () => invoke(WORKSPACE_EXT_CHANNELS.listRecentWorkspaces),
  recordWorkspaceMemory: (request: WorkspaceMemoryRecordRequest) =>
    invoke(WORKSPACE_EXT_CHANNELS.recordWorkspaceMemory, toPlainWorkspaceMemoryRecordRequest(request)),
  loadWorkspaceMemory: (workspaceRoot?: string | null) =>
    invoke(WORKSPACE_EXT_CHANNELS.loadWorkspaceMemory, workspaceRoot ?? null),
  removeWorkspaceMemory: (workspaceRoot?: string | null) =>
    invoke(WORKSPACE_EXT_CHANNELS.removeWorkspaceMemory, workspaceRoot ?? null)
}

const nativeOcrAPI = {
  recognizeImage: (request: NativeOcrRecognizeRequest) =>
    invoke(NATIVE_OCR_CHANNELS.recognizeImage, toPlainNativeOcrRecognizeRequest(request)),
  checkCapability: () => invoke(NATIVE_OCR_CHANNELS.checkCapability)
}

const preflightExtAPI = {
  convertClipboardHtml: (request: ClipboardHtmlConvertRequest) =>
    invoke(PREFLIGHT_EXT_CHANNELS.convertClipboardHtml, toPlainClipboardHtmlConvertRequest(request)),
  importNotebook: (request: NotebookImportRequest) =>
    invoke(PREFLIGHT_EXT_CHANNELS.importNotebook, toPlainNotebookImportRequest(request)),
  stripImageExif: (request: StripImageExifRequest) =>
    invoke(PREFLIGHT_EXT_CHANNELS.stripImageExif, toPlainStripImageExifRequest(request)),
  createCleanCopy: (request: CreateCleanCopyRequest) =>
    invoke(PREFLIGHT_EXT_CHANNELS.createCleanCopy, toPlainCreateCleanCopyRequest(request)),
  loadProjectRules: () => invoke(PREFLIGHT_EXT_CHANNELS.loadProjectRules),
  listTrustedHookDirs: () => invoke(PREFLIGHT_EXT_CHANNELS.listTrustedHookDirs),
  trustHookDir: () => invoke(PREFLIGHT_EXT_CHANNELS.trustHookDir),
  revokeHookDir: (dirPath?: string | null) =>
    invoke(PREFLIGHT_EXT_CHANNELS.revokeHookDir, typeof dirPath === 'string' ? dirPath : null),
  runLocalHook: (request: LocalHookRunRequest) =>
    invoke(PREFLIGHT_EXT_CHANNELS.runLocalHook, toPlainLocalHookRunRequest(request))
}

const outlineStudioAPI = {
  compileManuscript: (request: CompileManuscriptRequest) =>
    invoke(OUTLINE_STUDIO_CHANNELS.compileManuscript, toPlainCompileManuscriptRequest(request)),
  recordWritingDelta: (request: RecordWritingDeltaRequest) =>
    invoke(OUTLINE_STUDIO_CHANNELS.recordWritingDelta, toPlainRecordWritingDeltaRequest(request)),
  getHeatmap: (request?: GetHeatmapRequest) =>
    invoke(OUTLINE_STUDIO_CHANNELS.getHeatmap, toPlainGetHeatmapRequest(request)),
  ttsSpeak: (request: OutlineTtsSpeakRequest) =>
    invoke(OUTLINE_STUDIO_CHANNELS.ttsSpeak, toPlainOutlineTtsSpeakRequest(request)),
  ttsStop: () => invoke(OUTLINE_STUDIO_CHANNELS.ttsStop),
  ttsCapability: () => invoke(OUTLINE_STUDIO_CHANNELS.ttsCapability)
}

const AI_BRIDGE_CHANNELS = {
  request: 'mt::ai-bridge-request',
  response: 'mt::ai-bridge-response',
  humanListProposals: 'mt::ai-bridge-human-list-proposals',
  humanResolveProposal: 'mt::ai-bridge-human-resolve-proposal'
} as const

const aiBridgeAPI = {
  onRequest: (listener: (payload: unknown) => void): (() => void) => {
    const subscription = (_event: IpcRendererEvent, payload: unknown): void => {
      listener(payload)
    }
    ipcRenderer.on(AI_BRIDGE_CHANNELS.request, subscription)
    return () => {
      ipcRenderer.removeListener(AI_BRIDGE_CHANNELS.request, subscription)
    }
  },
  sendResponse: (payload: unknown): void => {
    ipcRenderer.send(AI_BRIDGE_CHANNELS.response, payload)
  },
  listProposals: (path?: string): Promise<unknown> =>
    ipcRenderer.invoke(AI_BRIDGE_CHANNELS.humanListProposals, path ? { path } : {}),
  resolveProposal: (payload: {
    requestId: string
    docPath: string
    proposalId: string
    decision: 'accept' | 'reject' | 'withdraw'
    baseDocRevision: number
    baseDocFingerprint: string
  }): Promise<unknown> =>
    // Never forward any renderer-supplied actor field; main process constructs human-ui actor.
    ipcRenderer.invoke(AI_BRIDGE_CHANNELS.humanResolveProposal, {
      requestId: String(payload.requestId),
      docPath: String(payload.docPath),
      proposalId: String(payload.proposalId),
      decision: payload.decision,
      baseDocRevision: Number(payload.baseDocRevision),
      baseDocFingerprint: String(payload.baseDocFingerprint)
    })
}

const subscribeRendererEvent = <K extends keyof IpcMainEventChannels>(
  channel: K,
  listener: (...args: IpcMainEventChannels[K]) => void
): (() => void) =>
  ipcWrapper.on(channel, (_event, ...args) => {
    listener(...args)
  })

const updaterAPI = {
  getStatus: () => invoke('mt::update-get-status'),
  checkForUpdates: () => send('mt::check-for-update'),
  startDownload: () => send('mt::update-start-download'),
  cancelDownload: () => send('mt::update-cancel-download'),
  retry: () => send('mt::update-retry'),
  restartToUpdate: () => send('mt::restart-to-update'),
  openReleasePage: () => send('mt::open-update-release'),
  onStateChanged: (listener: (status: UpdateStatus) => void) =>
    subscribeRendererEvent('mt::update-state-changed', listener),
  onReopenCard: (listener: () => void) => subscribeRendererEvent('mt::update-reopen-card', listener)
}

const electronAPI = {
  ipcRenderer: ipcWrapper,
  commands: rendererCommandAPI,
  shell: shellAPI,
  clipboard: clipboardAPI,
  webFrame: webFrameAPI,
  webUtils: webUtilsAPI,
  updater: updaterAPI,
  process: {
    platform: bootInfo?.platform || process.platform,
    arch: bootInfo?.arch,
    versions: bootInfo?.versions || {},
    env: bootInfo?.env || {},
    resourcesPath: bootInfo?.paths?.resources,
    cwd: bootInfo?.paths?.cwd
  },
  paths: bootInfo?.paths || {},
  performance: bootInfo?.performance ?? {
    enabled: false,
    traceId: '',
    mainTimeOriginEpochMs: 0
  },
  windowControl: windowControlAPI
}

// Bundled third-party packages occasionally read `process.platform` at module
// load time (e.g. @hfelix/electron-localshortcut/src/utils.js). Expose a
// minimal browser-safe `process` global so those imports don't throw before
// the Vue app can mount.
const processShim = {
  platform: bootInfo?.platform || process.platform,
  arch: bootInfo?.arch,
  versions: bootInfo?.versions || {},
  env: bootInfo?.env || {},
  resourcesPath: bootInfo?.paths?.resources,
  cwd: () => bootInfo?.paths?.cwd,
  // Some libraries call `process.nextTick`; map it to the microtask queue.
  nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
    Promise.resolve().then(() => fn(...args))
}

exposeBridgeEntries(
  contextBridge,
  [
    ['electron', electronAPI],
    ['process', processShim],
    ['rgPath', bootInfo?.paths?.ripgrepBinary || ''],
    ['fileUtils', fileUtilsAPI],
    ['commandExists', commandAPI],
    ['i18nUtils', i18nAPI],
    ['ripgrep', ripgrepAPI],
    ['uploader', uploaderAPI],
    ['documentIntelligence', documentIntelligenceAPI],
    ['orphanImages', orphanImagesAPI],
    ['batchReplace', batchReplaceAPI],
    ['collapseState', collapseStateAPI],
    ['reviewAnnotations', reviewAnnotationsAPI],
    ['pdfPreview', pdfPreviewAPI],
    ['fonts', fontsAPI],
    ['assetsRename', assetsRenameAPI],
    ['htmlExport', htmlExportAPI],
    ['batchExport', batchExportAPI],
    ['bookExport', bookExportAPI],
    ['webClipper', webClipperAPI],
    ['cssSnippets', cssSnippetsAPI],
    ['templates', templatesAPI],
    ['imageExport', imageExportAPI],
    ['imageLocalize', imageLocalizeAPI],
    ['imageAssets', imageAssetsAPI],
    ['documentExport', documentExportAPI],
    ['textBundle', textBundleAPI],
    ['citation', citationAPI],
    ['cli', cliAPI],
    ['workspaceRead', workspaceReadAPI],
    ['viewState', viewStateAPI],
    ['tagsTasks', tagsTasksAPI],
    ['sidebarState', sidebarStateAPI],
    ['git', gitAPI],
    ['authorship', authorshipAPI],
    ['languagetool', languagetoolAPI],
    ['documentEncryption', documentEncryptionAPI],
    ['preflight', preflightAPI],
    ['diagramCli', diagramCliAPI],
    ['linkRefactor', linkRefactorAPI],
    ['wordGoal', wordGoalAPI],
    ['inlineReview', inlineReviewAPI],
    ['markdownEmbed', markdownEmbedAPI],
    ['typstExport', typstExportAPI],
    ['blogPublish', blogPublishAPI],
    ['lightboxRedact', lightboxRedactAPI],
    ['codeRun', codeRunAPI],
    ['liveLinks', liveLinksAPI],
    ['workspaceIndex', workspaceIndexAPI],
    ['workspaceExt', workspaceExtAPI],
    ['nativeOcr', nativeOcrAPI],
    ['preflightExt', preflightExtAPI],
    ['outlineStudio', outlineStudioAPI],
    ['aiBridge', aiBridgeAPI]
  ],
  preloadErrors,
  reportPreloadError
)

// Expose captured preload bridge failures for pre-mount diagnostics without
// modifying any existing bridge shape.
if (bootInfo?.env?.INKIVA_BENCH_MODE === '1') {
  exposeBridgeApi(
    contextBridge,
    '__inkivaBenchIpc',
    {
      readFixture: (absPath: string) => invoke(INKIVA_BENCH_CHANNELS.readFixture, absPath)
    },
    preloadErrors,
    reportPreloadError
  )
}
exposeBridgeApi(
  contextBridge,
  '__inkivaMediaDimension',
  {
    probeDimension: (req: { source: string; isRemote?: boolean }) =>
      invoke(MEDIA_DIMENSION_CHANNELS.probe, req),
    recordDimension: (req: { url: string; width: number; height: number }) =>
      invoke(MEDIA_DIMENSION_CHANNELS.record, req)
  },
  preloadErrors,
  reportPreloadError
)
exposeBridgeApi(
  contextBridge,
  '__inkivaPreloadErrors',
  preloadErrors.map((entry) => ({ ...entry })),
  preloadErrors,
  reportPreloadError
)
exposeBridgeApi(
  contextBridge,
  '__inkivaPreloadReady',
  true,
  preloadErrors,
  reportPreloadError
)
if (typeof document !== 'undefined') {
  document.documentElement?.setAttribute('data-inkiva-preload-ready', '1')
}
send(WINDOW_PRELOAD_READY_CHANNEL)
