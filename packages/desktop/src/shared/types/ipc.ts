/**
 * IPC channel contract — single source of truth for renderer↔main messaging.
 *
 * Four channel categories:
 *   - IpcInvokeChannels      : renderer → main, returns Promise<T>
 *   - IpcSendChannels        : renderer → main, fire-and-forget
 *   - IpcSyncChannels        : renderer → main, synchronous
 *   - IpcMainEventChannels   : main → renderer, push events (renderer .on)
 *
 * Channel names are typed strictly; argument and return shapes are concrete
 * per channel (PR-A-Q10). Only intentionally opaque pass-through payloads
 * use `unknown` (e.g. user-data broadcasts, uploader requests).
 *
 * To register a new channel:
 *   1. Add an entry to the appropriate interface here.
 *   2. Wire the handler in src/main (ipcMain.handle / ipcMain.on / webContents.send).
 *   3. Wire the caller via the typed preload bridge in src/preload/index.ts.
 */

import type { RecoveredCopy } from '../recoveredCopy'
import type {
  CustomCliTestRequest,
  PicListStatusResult,
  PicListTestRequest,
  PickExecutableRequest,
  UploaderTestResult
} from './uploader'
import type { IKeyboardLayoutInfo, IKeyboardMapping } from 'native-keymap'
import type {
  MarkdownDocument,
  TabOptions,
  BootstrapEditorConfig,
  PageOptions,
  ExportType,
  SaveOptions,
  SerializedStat,
  LineEnding,
  FileChangeDetail,
  UnsavedFile,
  SaveFailureDetail,
  WriteScopeMeta
} from './files'
import type {
  CITATION_CHANNELS,
  CitationLibrarySnapshot,
  CitationLoadRequest,
  CitationOpenDoiRequest,
  CitationPickFileRequest
} from './citation'
import type { BufferedState as BufferedStateType } from './bufferedState'
import type { RecoveryCenterState, RecoveryOpenResult, RecoveryReplaceResult } from './recovery'
import type { TextTransformKind } from './snippets'
import type {
  CollapseHeadingRecordPayload,
  CollapseStateRecordPayload
} from './collapseState'
import type {
  ReviewAnnotation,
  ReviewAnnotationDocumentRecord,
  ReviewPromptBuildResult,
  ReviewPromptOptions
} from './reviewAnnotation'
import type {
  TAGS_TASKS_CHANNELS,
  TagsTasksScanRequest,
  TagsTasksScanResult,
  TaskToggleRequest,
  TaskToggleResult
} from './tagsTasks'
import type {
  ENCRYPTION_CHANNELS,
  EncryptDocumentRequest,
  EncryptDocumentResult,
  UnlockDocumentRequest,
  UnlockDocumentResult,
  ChangePasswordRequest,
  RemoveEncryptionRequest,
  LockDocumentRequest,
  EncryptionActionResult,
  EncryptionMenuState
} from './encryption'
import type {
  WorkspaceFileReadResult,
  WorkspaceMarkdownListResult,
  WorkspacePathCheckResult
} from './workspaceRead'
import type {
  ViewStateLoadContext,
  ViewStateRecord,
  ViewStateSaveInput
} from './viewState'
import type {
  PdfImageDimensionLookupRequest,
  PdfImageDimensionReport,
  PdfPreviewCommitSaveRequest,
  PdfPreviewGenerateRequest,
  PdfPreviewGenerateResponse,
  PdfPreviewInvalidateReason,
  PdfPreviewPrepareSaveResponse,
  PdfPreviewSaveRequest,
  PdfPreviewSaveResponse,
  PdfResolvedImageDimension
} from './pdfPreview'
import type {
  CssSnippetImportResult,
  CssSnippetItem,
  CssSnippetSaveInput
} from './cssSnippets'
import type { LocalTemplateEntry } from './templates'
import type {
  HTML_EXPORT_CHANNELS,
  HtmlExportInspectRequest,
  HtmlExportInspectResult
} from './htmlExport'
import type {
  BATCH_EXPORT_CHANNELS,
  BatchExportProgress,
  BatchExportRenderRequest,
  BatchExportRenderResponse,
  BatchExportResult,
  BatchExportScanRequest,
  BatchExportScanResult,
  BatchExportStartRequest
} from './batchExport'
import type {
  BOOK_EXPORT_CHANNELS,
  BookExportFileEntry,
  BookExportPickSaveRequest,
  BookExportProgress,
  BookExportRenderRequest,
  BookExportRenderResponse,
  BookExportResult,
  BookExportScanRequest,
  BookExportScanResult,
  BookExportStartRequest
} from './bookExport'
import type {
  WEB_CLIPPER_CHANNELS,
  WebClipperRequest,
  WebClipperResult
} from './webClipper'
import type {
  DIAGRAM_CLI_CHANNELS,
  DiagramCliProbeRequest,
  DiagramCliProbeResult,
  DiagramCliRenderRequest,
  DiagramCliRenderResponse
} from './diagramCli'
import type {
  TYPST_EXPORT_CHANNELS,
  TypstCliProbeResult,
  TypstPdfExportRequest,
  TypstPdfExportResponse
} from './typstExport'
import type {
  LIGHTBOX_REDACT_CHANNELS,
  LightboxRedactClearTabRequest,
  LightboxRedactOverwriteRequest,
  LightboxRedactOverwriteResult,
  LightboxRedactRevertRequest,
  LightboxRedactRevertResult
} from './lightboxRedact'
import type {
  CODE_RUN_CHANNELS,
  CodeRunAbortRequest,
  CodeRunExecuteRequest,
  CodeRunExecuteResult,
  CodeRunProbeResponse
} from './codeRun'
import type {
  LIVE_LINKS_CHANNELS,
  LiveLinkReadTargetRequest,
  LiveLinkReadTargetResult
} from './liveLinks'
import type {
  DeleteStarredViewRequest,
  SaveStarredViewRequest,
  SaveStarredViewResult,
  StarredDynamicView,
  WORKSPACE_INDEX_CHANNELS,
  WorkspaceFrontmatterUpdateRequest,
  WorkspaceFrontmatterUpdateResult,
  WorkspaceIndexScanRequest,
  WorkspaceIndexSnapshot
} from './workspaceIndex'
import type {
  BatchRefactorExecuteResult,
  BatchRefactorRequest,
  BatchRefactorRollbackRequest,
  BatchRefactorRollbackResult,
  CreateTodayNoteRequest,
  CreateTodayNoteResult,
  ExportMocPageRequest,
  ExportMocPageResult,
  ExportPortableBundleRequest,
  ExportPortableBundleResult,
  ReadCanvasFileRequest,
  ReadCanvasFileResult,
  WORKSPACE_EXT_CHANNELS,
  WorkspaceBatchFrontmatterUpdateRequest,
  WorkspaceBatchFrontmatterUpdateResult,
  WorkspaceMemoryRecordRequest,
  WorkspaceSwitchRecordSummary,
  WriteCanvasFileRequest,
  WriteCanvasFileResult
} from './workspaceExt'
import type {
  NATIVE_OCR_CHANNELS,
  NativeOcrCapabilityResult,
  NativeOcrRecognizeRequest,
  NativeOcrRecognizeResult
} from './nativeOcr'
import type {
  ClipboardHtmlConvertRequest,
  ClipboardHtmlConvertResult,
  CreateCleanCopyRequest,
  CreateCleanCopyResponse,
  InkivaRcLoadResult,
  LocalHookRunRequest,
  LocalHookRunResult,
  NotebookConvertResult,
  NotebookImportRequest,
  PREFLIGHT_EXT_CHANNELS,
  StripImageExifRequest,
  StripImageExifResponse,
  TrustedHookDirEntry
} from './preflightExt'
import type {
  CompileManuscriptRequest,
  CompileManuscriptResult,
  GetHeatmapRequest,
  Heatmap12WeekMatrix,
  OUTLINE_STUDIO_CHANNELS,
  OutlineTtsCapabilityResult,
  OutlineTtsSpeakRequest,
  OutlineTtsSpeakResult,
  RecordWritingDeltaRequest
} from './outlineStudio'
import type {
  LANGUAGETOOL_CHANNELS,
  LanguagetoolCheckRequest,
  LanguagetoolCheckResponse,
  LanguagetoolTestConnectionRequest,
  LanguagetoolTestConnectionResponse
} from './languagetool'
import type {
  ImageExportEstimate,
  ImageExportRequest,
  ImageExportResult
} from './imageExport'
import type {
  DOCUMENT_EXPORT_CHANNELS,
  DocumentExportFormat,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResponse,
  PandocStatusResult
} from './documentExport'
import type {
  TEXTBUNDLE_CHANNELS,
  TextBundleImportRequest,
  TextBundleImportResult
} from './textBundle'
import type {
  ExtractBase64ImageRequest,
  ExtractBase64ImageResult,
  IMAGE_LOCALIZE_CHANNELS,
  LocalizeRemoteImageRequest,
  LocalizeRemoteImageResult,
  ReadLocalImageForBase64Request,
  ReadLocalImageForBase64Result
} from './imageLocalize'
import type {
  CheckImageTargetExistsRequest,
  CheckImageTargetExistsResult,
  CheckMissingLocalImagesRequest,
  CheckMissingLocalImagesResult,
  CleanupStaleTempImagesRequest,
  CleanupStaleTempImagesResult,
  CleanupTempImagesRequest,
  CleanupTempImagesResult,
  CopyMatchedImageRequest,
  CopyMatchedImageResult,
  DeleteCreatedAssetCopyRequest,
  DeleteCreatedAssetCopyResult,
  IMAGE_ASSETS_CHANNELS,
  MigrateTempImagesRequest,
  MigrateTempImagesResult,
  SaveImageToTempRequest,
  SaveImageToTempResult,
  ScanFolderMissingImagesRequest,
  ScanFolderMissingImagesResult
} from './imageAssets'
import type { MenuTemplate, MenuPopupPosition } from './menu'
import type { ShortcutStyle } from './preferences'
import type { UpdateStatus } from './update'
import type { CliActionResult, CliInstallOptions, CliInstallStatus } from './cli'
import type {
  SIDEBAR_STATE_CHANNELS,
  SidebarWorkspaceStateEntry,
  SidebarWorkspaceStateSaveInput
} from './sidebarState'
import type {
  GIT_CHANNELS,
  CompareFileReadResult,
  ComparePairReadResult,
  GitHeadChangedEvent,
  GitHeadContentResult,
  GitRepoInfo,
  GitStatusResult
} from './git'
import type {
  AUTHORSHIP_CHANNELS,
  AuthorshipClearOptions,
  AuthorshipExportReportRequest,
  AuthorshipExportReportResult,
  AuthorshipSaveInput,
  AuthorshipSidecarRecord
} from './authorship'
import type {
  PREFLIGHT_CHANNELS,
  PreflightLoadGlossaryRequest,
  PreflightLoadGlossaryResult,
  PreflightLocalTargetCheckRequest,
  PreflightLocalTargetCheckResult
} from './preflight'
import type {
  LINK_REFACTOR_CHANNELS,
  LinkRefactorApplyRequest,
  LinkRefactorApplyResult,
  LinkRefactorInspectRequest,
  LinkRefactorInspectResult
} from './linkRefactor'
import type {
  WORD_GOAL_CHANNELS,
  WordGoalRecord,
  WordGoalSaveInput
} from './wordGoal'
import type {
  INLINE_REVIEW_CHANNELS,
  InlineReviewSidecarRecord,
  InlineReviewSidecarSaveInput,
  InlineReviewSidecarSaveResult
} from './inlineReview'
import type {
  EMBED_CHANNELS,
  EmbedResolveRequest,
  EmbedResolveResult
} from './embed'
import type {
  PUBLISH_COPY_CHANNELS,
  BlogDraftPushRequest,
  BlogDraftPushResult,
  BlogTokenSaveRequest,
  BlogTokenSaveResult,
  BlogTokenStatus,
  BlogTokenStatusRequest,
  RichClipboardWriteRequest,
  RichClipboardWriteResult,
  RichTextCopyPlatform
} from './publishCopy'
import type {
  AssetsRenameExecuteRequest,
  AssetsRenameExecuteResult,
  AssetsRenameInspectRequest,
  AssetsRenameInspectResult,
  AssetsRenameOpenTabInput
} from './assetsRename'
import {
  type PERFORMANCE_EVENT_CHANNEL,
  type PERFORMANCE_FRAME_SAMPLE_CHANNEL
} from './performance'
import type {
  PerformanceEvent,
  PerformanceBootInfo,
  PerformanceFrameSampleBatch
} from './performance'
import type { INKIVA_BENCH_CHANNELS } from './inkivaBench'
import type {
  MEDIA_DIMENSION_CHANNELS,
  MediaDimension,
  MediaProbeRequest,
  MediaRecordRequest
} from './mediaDimension'
import type {
  ApplyRenameRepairRequest,
  ApplyRenameRepairResult,
  LocalHistoryCreateRequest,
  LocalHistoryEntry,
  LocalHistoryPruneResult,
  LocalHistoryRenameRequest,
  LocalHistoryRestoreRequest,
  LocalHistorySnapshot,
  MoveHistoryPathRequest,
  BrokenMarkdownLinksResult,
  MarkdownBacklink,
  MarkdownLinkCandidate,
  PrepareRenameRepairRequest,
  RenameRepairPlan,
  WorkspaceLinkIndexResult
} from './documentIntelligence'
import type {
  OrphanImageScanRequest,
  OrphanImageScanResult,
  OrphanImageTrashRequest,
  OrphanImageTrashResult
} from './orphanImages'
import type {
  BatchReplaceApplyRequest,
  BatchReplaceApplyResult,
  BatchReplacePatternValidation,
  BatchReplacePreviewRequest,
  BatchReplacePreviewResult,
  BatchReplaceSearchOptions
} from './batchReplace'

export const WINDOW_INITIAL_SHELL_READY_CHANNEL = 'mt::window-initial-shell-ready'
export const WINDOW_PRELOAD_READY_CHANNEL = 'mt::window-preload-ready'

export const SESSION_V2_CHANNELS = {
  commitManifest: 'mt::session-v2::commit-manifest',
  readManifest: 'mt::session-v2::read-manifest',
  saveDraft: 'mt::session-v2::save-draft',
  readDraft: 'mt::session-v2::read-draft',
  cancelDraft: 'mt::session-v2::cancel-draft',
  discardDraft: 'mt::session-v2::discard-draft',
  reopenDraft: 'mt::session-v2::reopen-draft',
  invalidateSavedDraft: 'mt::session-v2::invalidate-saved-draft',
  clearEncryptedDraft: 'mt::session-v2::clear-encrypted-draft',
  drain: 'mt::session-v2::drain'
} as const

export interface SpellcheckerDictionaryStatus {
  isOsx: boolean
  availableLanguages: string[]
  cachedLanguages: string[]
  activeLanguages: string[]
}

export interface SpellcheckerSetLanguagesResult {
  ok: boolean
  applied: string[]
  error?: string
}

export interface SpellcheckerDictionaryEventPayload {
  type: 'download-begin' | 'download-success' | 'download-failure'
  languageCode: string
  revertedTo?: string[]
}

export interface KeybindingPreferences {
  defaultKeybindings: Map<string, string>
  userKeybindings: Map<string, string>
  shortcutStyle: ShortcutStyle
}

export interface RipgrepSearchOptions {
  isRegexp?: boolean
  isCaseSensitive?: boolean
  isWholeWord?: boolean
  followSymlinks?: boolean
  maxFileSize?: number | string
  includeHidden?: boolean
  noIgnore?: boolean
  leadingContextLineCount?: number
  trailingContextLineCount?: number
  inclusions?: string[]
  exclusions?: string[]
  maxMatches?: number
}

export interface RipgrepProgressPayload {
  searchId: string
  num: number
  scannedFiles?: number
  totalFiles?: number
  excludedCount?: number
  hasInkivaIgnore?: boolean
  truncated?: boolean
}

export interface RipgrepDonePayload {
  searchId: string
  excludedCount?: number
  hasInkivaIgnore?: boolean
  truncated?: boolean
  partial?: boolean
}

export interface RipgrepRequest {
  searchId: string
  mode: 'files' | 'text'
  directories: string[]
  pattern: string
  options: RipgrepSearchOptions
}

export interface RipgrepStartResult {
  searchId: string
}

export type PreferencePatch = Record<string, unknown>

export type PreferenceMutationResult =
  | { ok: true; applied: PreferencePatch }
  | { ok: false; error: string }

// =================================================================
// Invoke channels (renderer → main, returns Promise<T>)
// =================================================================

export interface IpcInvokeChannels {
  'mt::recovery-center::get-state': { args: []; ret: RecoveryCenterState }
  [SESSION_V2_CHANNELS.commitManifest]: {
    args: [input: SessionManifestInput]
    ret: SessionManifestV2 | null
  }
  [SESSION_V2_CHANNELS.readManifest]: {
    args: []
    ret: SessionManifestV2 | null
  }
  [SESSION_V2_CHANNELS.saveDraft]: {
    args: [input: DraftCommitInput, options?: { mustPersist?: boolean }]
    ret: DraftCommitResult | null
  }
  [SESSION_V2_CHANNELS.readDraft]: {
    args: [documentId: string]
    ret: DraftRecordV2 | null
  }
  [SESSION_V2_CHANNELS.cancelDraft]: {
    args: [documentId: string, expectedGeneration?: number]
    ret: boolean
  }
  [SESSION_V2_CHANNELS.discardDraft]: {
    args: [documentId: string]
    ret: number | null
  }
  [SESSION_V2_CHANNELS.reopenDraft]: {
    args: [documentId: string]
    ret: number | null
  }
  [SESSION_V2_CHANNELS.invalidateSavedDraft]: {
    args: [documentId: string, savedRevision: number, expectedGeneration?: number]
    ret: boolean
  }
  [SESSION_V2_CHANNELS.clearEncryptedDraft]: {
    args: [documentId: string, expectedGeneration?: number]
    ret: boolean
  }
  [SESSION_V2_CHANNELS.drain]: {
    args: [options?: { budgetMs?: number; requiredDocumentIds?: string[] }]
    ret: DraftDrainResult | null
  }
  'mt::templates::list': { args: []; ret: LocalTemplateEntry[] }
  'mt::templates::read': { args: [fileName: string]; ret: string }
  'mt::templates::open-dir': { args: []; ret: string }
  'mt::recovery-center::open-copy': { args: [itemId: string]; ret: RecoveryOpenResult | null }
  'mt::recovery-center::replace-file': {
    args: [itemId: string, expectedDiskRevision: string | null]
    ret: RecoveryReplaceResult
  }
  'mt::recovery-center::discard': { args: [itemId: string]; ret: boolean }
  'mt::recovery-center::discard-workspace': { args: []; ret: boolean }
  'mt::recovery-center::retry': { args: [itemId: string]; ret: RecoveryCenterState }
  'mt::collapse-state::load': {
    args: [pathname: string]
    ret: CollapseStateRecordPayload | null
  }
  'mt::collapse-state::save': {
    args: [pathname: string, headings: CollapseHeadingRecordPayload[]]
    ret: void
  }
  'mt::collapse-state::clear': { args: [pathname: string]; ret: void }
  // Deferred write handed to main; merged into the record when the app quits.
  'mt::collapse-state::stage': {
    args: [pathname: string, headings: CollapseHeadingRecordPayload[]]
    ret: void
  }
  [SIDEBAR_STATE_CHANNELS.load]: {
    args: [workspaceRoot?: string | null]
    ret: SidebarWorkspaceStateEntry | null
  }
  [SIDEBAR_STATE_CHANNELS.save]: {
    args: [workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput]
    ret: SidebarWorkspaceStateEntry | null
  }
  [SIDEBAR_STATE_CHANNELS.clear]: {
    args: [workspaceRoot?: string | null]
    ret: boolean
  }
  'mt::review-annotation::load': {
    args: [pathname: string, currentContent?: string]
    ret: ReviewAnnotationDocumentRecord | null
  }
  'mt::review-annotation::save': {
    args: [pathname: string, annotations: ReviewAnnotation[], currentContent?: string]
    ret: ReviewAnnotationDocumentRecord | null
  }
  'mt::review-annotation::reanchor': {
    args: [pathname: string, currentContent: string]
    ret: ReviewAnnotationDocumentRecord | null
  }
  'mt::review-annotation::clear': {
    args: [pathname: string]
    ret: boolean
  }
  'mt::review-annotation::build-prompt': {
    args: [annotations: ReviewAnnotation[], options?: ReviewPromptOptions]
    ret: ReviewPromptBuildResult
  }
  'mt::preferences::set': {
    args: [partial: PreferencePatch]
    ret: PreferenceMutationResult
  }
  'mt::pdf-preview::generate': {
    args: [request: PdfPreviewGenerateRequest]
    ret: PdfPreviewGenerateResponse
  }
  'mt::pdf-preview::read': { args: [previewId: string]; ret: Uint8Array | null }
  'mt::pdf-preview::save': {
    args: [request: PdfPreviewSaveRequest]
    ret: PdfPreviewSaveResponse
  }
  'mt::pdf-preview::prepare-save': {
    args: [request: PdfPreviewSaveRequest]
    ret: PdfPreviewPrepareSaveResponse
  }
  'mt::pdf-preview::commit-save': {
    args: [request: PdfPreviewCommitSaveRequest]
    ret: PdfPreviewSaveResponse
  }
  'mt::pdf-preview::resolve-image-dimensions': {
    args: [request: PdfImageDimensionLookupRequest]
    ret: Array<PdfResolvedImageDimension | null>
  }
  'mt::document-intelligence::index-workspace': {
    args: [rootPath: string | null]
    ret: WorkspaceLinkIndexResult
  }
  'mt::document-intelligence::refresh-workspace-file': {
    args: [pathname: string]
    ret: void
  }
  'mt::document-intelligence::index-document': {
    args: [pathname: string, markdown: string]
    ret: void
  }
  'mt::document-intelligence::remove-document': { args: [pathname: string]; ret: void }
  'mt::document-intelligence::backlinks': {
    args: [targetPath: string]
    ret: MarkdownBacklink[]
  }
  'mt::document-intelligence::broken-markdown-links': {
    args: []
    ret: BrokenMarkdownLinksResult
  }
  'mt::document-intelligence::link-candidates': {
    args: [sourcePath: string, pathnames: string[]]
    ret: MarkdownLinkCandidate[]
  }
  'mt::document-intelligence::workspace-link-candidates': {
    args: [sourcePath: string, query: string]
    ret: MarkdownLinkCandidate[]
  }
  'mt::document-intelligence::prepare-rename-repair': {
    args: [request: PrepareRenameRepairRequest]
    ret: RenameRepairPlan
  }
  'mt::document-intelligence::apply-rename-repair': {
    args: [request: ApplyRenameRepairRequest]
    ret: ApplyRenameRepairResult
  }
  'mt::document-intelligence::history-create': {
    args: [request: LocalHistoryCreateRequest]
    ret: LocalHistoryEntry
  }
  'mt::document-intelligence::history-list': {
    args: [filePath: string]
    ret: LocalHistoryEntry[]
  }
  'mt::document-intelligence::history-get': {
    args: [filePath: string, id: string]
    ret: LocalHistorySnapshot | null
  }
  'mt::document-intelligence::history-delete': {
    args: [filePath: string, id: string]
    ret: boolean
  }
  'mt::document-intelligence::history-rename': {
    args: [request: LocalHistoryRenameRequest]
    ret: LocalHistoryEntry
  }
  'mt::document-intelligence::history-restore': {
    args: [request: LocalHistoryRestoreRequest]
    ret: LocalHistorySnapshot
  }
  'mt::document-intelligence::history-move-path': {
    args: [request: MoveHistoryPathRequest]
    ret: number
  }
  'mt::document-intelligence::history-prune': {
    args: []
    ret: LocalHistoryPruneResult
  }
  'mt::orphan-images::scan': {
    args: [request: OrphanImageScanRequest]
    ret: OrphanImageScanResult
  }
  'mt::orphan-images::trash': {
    args: [request: OrphanImageTrashRequest]
    ret: OrphanImageTrashResult
  }
  'mt::batch-replace::validate-pattern': {
    args: [
      options: Pick<
        BatchReplaceSearchOptions,
        'query' | 'replacement' | 'isCaseSensitive' | 'isWholeWord' | 'isRegexp'
      >
    ]
    ret: BatchReplacePatternValidation
  }
  'mt::batch-replace::preview': {
    args: [request: BatchReplacePreviewRequest]
    ret: BatchReplacePreviewResult
  }
  'mt::batch-replace::apply': {
    args: [request: BatchReplaceApplyRequest]
    ret: BatchReplaceApplyResult
  }
  'mt::batch-replace::cancel': {
    args: [planId: string]
    ret: boolean
  }
  'mt::ask-for-image-path': { args: []; ret: string }
  'mt::reload-file-from-disk': {
    args: [pathname: string]
    ret: { pathname: string; data: unknown; mtimeMs?: number } | null
  }
  [HTML_EXPORT_CHANNELS.inspect]: {
    args: [request: HtmlExportInspectRequest]
    ret: HtmlExportInspectResult
  }
  [BATCH_EXPORT_CHANNELS.scan]: {
    args: [request: BatchExportScanRequest]
    ret: BatchExportScanResult
  }
  [BATCH_EXPORT_CHANNELS.start]: {
    args: [request: BatchExportStartRequest]
    ret: BatchExportResult
  }
  [BATCH_EXPORT_CHANNELS.cancel]: {
    args: [jobId: string]
    ret: boolean
  }
  [BATCH_EXPORT_CHANNELS.pickFolder]: {
    args: []
    ret: string | null
  }
  [BATCH_EXPORT_CHANNELS.pickOutputDir]: {
    args: [defaultPath?: string]
    ret: string | null
  }
  [BATCH_EXPORT_CHANNELS.openOutputDir]: {
    args: [dirPath: string]
    ret: boolean
  }
  [BOOK_EXPORT_CHANNELS.scan]: {
    args: [request: BookExportScanRequest]
    ret: BookExportScanResult
  }
  [BOOK_EXPORT_CHANNELS.pickFolder]: {
    args: []
    ret: string | null
  }
  [BOOK_EXPORT_CHANNELS.pickFiles]: {
    args: []
    ret: BookExportFileEntry[]
  }
  [BOOK_EXPORT_CHANNELS.pickSaveTarget]: {
    args: [request: BookExportPickSaveRequest]
    ret: string | null
  }
  [BOOK_EXPORT_CHANNELS.start]: {
    args: [request: BookExportStartRequest]
    ret: BookExportResult
  }
  [BOOK_EXPORT_CHANNELS.cancel]: {
    args: [jobId: string]
    ret: boolean
  }
  [BOOK_EXPORT_CHANNELS.showItemInFolder]: {
    args: [filePath: string]
    ret: boolean
  }
  [PREFLIGHT_CHANNELS.checkLocalTargets]: {
    args: [request: PreflightLocalTargetCheckRequest]
    ret: PreflightLocalTargetCheckResult
  }
  [PREFLIGHT_CHANNELS.loadGlossary]: {
    args: [request: PreflightLoadGlossaryRequest]
    ret: PreflightLoadGlossaryResult
  }
  [LINK_REFACTOR_CHANNELS.inspect]: {
    args: [request: LinkRefactorInspectRequest]
    ret: LinkRefactorInspectResult
  }
  [LINK_REFACTOR_CHANNELS.apply]: {
    args: [request: LinkRefactorApplyRequest]
    ret: LinkRefactorApplyResult
  }
  [EMBED_CHANNELS.resolve]: {
    args: [request: EmbedResolveRequest]
    ret: EmbedResolveResult
  }
  [WEB_CLIPPER_CHANNELS.clip]: {
    args: [request: WebClipperRequest]
    ret: WebClipperResult
  }
  'mt::estimate-long-png': {
    args: [request: { html: string; baseDir?: string | null; options: ImageExportRequest['options'] }]
    ret: ImageExportEstimate
  }
  'mt::export-long-png': {
    args: [request: ImageExportRequest]
    ret: ImageExportResult
  }
  [DOCUMENT_EXPORT_CHANNELS.checkPandoc]: {
    args: []
    ret: PandocStatusResult
  }
  [DOCUMENT_EXPORT_CHANNELS.run]: {
    args: [request: DocumentExportRequest]
    ret: DocumentExportResponse
  }
  [TEXTBUNDLE_CHANNELS.pickAndImport]: {
    args: []
    ret: TextBundleImportResult
  }
  [TEXTBUNDLE_CHANNELS.importPath]: {
    args: [request: TextBundleImportRequest]
    ret: TextBundleImportResult
  }
  [ENCRYPTION_CHANNELS.encrypt]: {
    args: [request: EncryptDocumentRequest]
    ret: EncryptDocumentResult
  }
  [ENCRYPTION_CHANNELS.unlock]: {
    args: [request: UnlockDocumentRequest]
    ret: UnlockDocumentResult
  }
  [ENCRYPTION_CHANNELS.changePassword]: {
    args: [request: ChangePasswordRequest]
    ret: EncryptionActionResult
  }
  [ENCRYPTION_CHANNELS.removeEncryption]: {
    args: [request: RemoveEncryptionRequest]
    ret: EncryptionActionResult
  }
  [ENCRYPTION_CHANNELS.lock]: {
    args: [request: LockDocumentRequest]
    ret: boolean
  }
  'mt::boot-info-async': { args: []; ret: BootInfo }
  [INKIVA_BENCH_CHANNELS.readFixture]: { args: [absPath: string]; ret: string }
  [MEDIA_DIMENSION_CHANNELS.probe]: { args: [request: MediaProbeRequest]; ret: MediaDimension | null }
  [MEDIA_DIMENSION_CHANNELS.record]: { args: [request: MediaRecordRequest]; ret: boolean }
  'mt::clipboard::guess-file-path': { args: []; ret: string | null }
  'mt::clipboard::read-text': { args: []; ret: string }
  'mt::cmd::exists': { args: [name: string]; ret: boolean }
  'mt::cli::get-status': { args: [options?: CliInstallOptions]; ret: CliInstallStatus }
  'mt::cli::install': { args: [options?: CliInstallOptions]; ret: CliActionResult }
  'mt::cli::uninstall': { args: [options?: CliInstallOptions]; ret: CliActionResult }
  'mt::workspace-read::list-markdown': { args: []; ret: WorkspaceMarkdownListResult }
  'mt::workspace-read::read-file': { args: [relativePath: string]; ret: WorkspaceFileReadResult }
  'mt::workspace-read::check-relative-paths': {
    args: [baseFilePath: string, relativePaths: string[]]
    ret: WorkspacePathCheckResult
  }
  'mt::view-state::get': {
    args: [pathname: string, context?: ViewStateLoadContext]
    ret: ViewStateRecord | null
  }
  'mt::view-state::save': {
    args: [pathname: string, input: ViewStateSaveInput]
    ret: ViewStateRecord | null
  }
  'mt::css-snippets::list': { args: []; ret: CssSnippetItem[] }
  'mt::css-snippets::save': { args: [input: CssSnippetSaveInput]; ret: CssSnippetItem }
  'mt::css-snippets::toggle': { args: [id: string, enabled: boolean]; ret: CssSnippetItem | null }
  'mt::css-snippets::delete': { args: [id: string]; ret: boolean }
  'mt::css-snippets::open-dir': { args: []; ret: string }
  'mt::css-snippets::open-file': { args: [fileName: string]; ret: string }
  'mt::css-snippets::import-typora': { args: []; ret: CssSnippetImportResult }
  'mt::fonts::list': { args: []; ret: string[] }
  'mt::import::pick-files': { args: []; ret: string[] }
  'mt::update-get-status': { args: []; ret: UpdateStatus }
  'mt::fs-trash-item': { args: [pathname: string]; ret: void }
  'mt::fs::copy': { args: [src: string, dest: string]; ret: void }
  'mt::fs::copy-new': { args: [src: string, dest: string]; ret: void }
  'mt::fs::copy-image-unique': {
    args: [input: { outputDir: string; baseName: string; ext?: string; srcPath: string }]
    ret: { filePath: string; fileName: string }
  }
  'mt::fs::ensure-dir': { args: [path: string]; ret: void }
  'mt::fs::is-directory': { args: [path: string]; ret: boolean }
  'mt::fs::is-executable': { args: [path: string]; ret: boolean }
  'mt::fs::is-file': { args: [path: string]; ret: boolean }
  'mt::fs::move': { args: [src: string, dest: string]; ret: void }
  'mt::fs::output-file': { args: [path: string, data: string | Uint8Array]; ret: void }
  'mt::fs::path-exists': { args: [path: string]; ret: boolean }
  'mt::fs::read-file': { args: [path: string, encoding?: string]; ret: string | Uint8Array }
  'mt::fs::read-compare-file': { args: [filePath: string]; ret: CompareFileReadResult }
  'mt::fs::read-compare-pair': {
    args: [leftPath: string, rightPath: string]
    ret: ComparePairReadResult
  }
  'mt::fs::pick-markdown-file': { args: [defaultPath?: string]; ret: string | null }
  [GIT_CHANNELS.probeRepo]: { args: [dirPath?: string | null]; ret: GitRepoInfo }
  [GIT_CHANNELS.getStatus]: { args: [dirPath?: string | null]; ret: GitStatusResult }
  [GIT_CHANNELS.showHead]: {
    args: [filePath: string, dirPath?: string | null]
    ret: GitHeadContentResult
  }
  [GIT_CHANNELS.invalidateCache]: { args: [dirPath?: string | null]; ret: void }
  'mt::fs::readdir': { args: [path: string]; ret: string[] }
  'mt::fs::stat': { args: [path: string]; ret: SerializedStat }
  'mt::fs::unlink': { args: [path: string]; ret: void }
  'mt::fs::write-file': { args: [path: string, data: string | Uint8Array]; ret: void }
  'mt::fs::write-file-new': { args: [path: string, data: string | Uint8Array]; ret: void }
  'mt::fs::save-image-unique': {
    args: [input: { outputDir: string; baseName: string; ext?: string; data: unknown }]
    ret: { filePath: string; fileName: string }
  }
  [IMAGE_LOCALIZE_CHANNELS.localizeRemote]: {
    args: [request: LocalizeRemoteImageRequest]
    ret: LocalizeRemoteImageResult
  }
  [IMAGE_LOCALIZE_CHANNELS.readLocalForBase64]: {
    args: [request: ReadLocalImageForBase64Request]
    ret: ReadLocalImageForBase64Result
  }
  [IMAGE_LOCALIZE_CHANNELS.extractBase64]: {
    args: [request: ExtractBase64ImageRequest]
    ret: ExtractBase64ImageResult
  }
  [IMAGE_ASSETS_CHANNELS.saveToTemp]: {
    args: [request: SaveImageToTempRequest]
    ret: SaveImageToTempResult
  }
  [IMAGE_ASSETS_CHANNELS.migrateTemp]: {
    args: [request: MigrateTempImagesRequest]
    ret: MigrateTempImagesResult
  }
  [IMAGE_ASSETS_CHANNELS.cleanupTemp]: {
    args: [request: CleanupTempImagesRequest]
    ret: CleanupTempImagesResult
  }
  [IMAGE_ASSETS_CHANNELS.cleanupStaleTemp]: {
    args: [request?: CleanupStaleTempImagesRequest]
    ret: CleanupStaleTempImagesResult
  }
  [IMAGE_ASSETS_CHANNELS.deleteCreatedCopy]: {
    args: [request: DeleteCreatedAssetCopyRequest]
    ret: DeleteCreatedAssetCopyResult
  }
  [IMAGE_ASSETS_CHANNELS.checkTargetExists]: {
    args: [request: CheckImageTargetExistsRequest]
    ret: CheckImageTargetExistsResult
  }
  [IMAGE_ASSETS_CHANNELS.pickFolder]: {
    args: []
    ret: string | null
  }
  [IMAGE_ASSETS_CHANNELS.scanFolderMatches]: {
    args: [request: ScanFolderMissingImagesRequest]
    ret: ScanFolderMissingImagesResult
  }
  [IMAGE_ASSETS_CHANNELS.copyMatchedImage]: {
    args: [request: CopyMatchedImageRequest]
    ret: CopyMatchedImageResult
  }
  [IMAGE_ASSETS_CHANNELS.checkMissingLocal]: {
    args: [request: CheckMissingLocalImagesRequest]
    ret: CheckMissingLocalImagesResult
  }
  'mt::pick-move-destination': { args: [defaultPath: string]; ret: string | null }
  'mt::assets-rename::inspect': {
    args: [request: AssetsRenameInspectRequest]
    ret: AssetsRenameInspectResult
  }
  'mt::assets-rename::execute': {
    args: [request: AssetsRenameExecuteRequest & { tabId?: string }]
    ret: AssetsRenameExecuteResult
  }
  'mt::i18n::is-supported': { args: [lang: string]; ret: boolean }
  'mt::i18n::load': { args: [language: string]; ret: Record<string, unknown> }
  'mt::i18n::supported': { args: []; ret: string[] }
  'mt::keybinding-get-keyboard-info': { args: []; ret: KeyboardInfo }
  'mt::keybinding-get-pref-keybindings': {
    args: []
    ret: KeybindingPreferences
  }
  'mt::keybinding-set-style': { args: [style: ShortcutStyle]; ret: KeybindingPreferences }
  'mt::keybinding-save-user-keybindings': { args: [bindings: unknown]; ret: boolean }
  [LANGUAGETOOL_CHANNELS.checkText]: {
    args: [request: LanguagetoolCheckRequest]
    ret: LanguagetoolCheckResponse
  }
  [LANGUAGETOOL_CHANNELS.testConnection]: {
    args: [request: LanguagetoolTestConnectionRequest]
    ret: LanguagetoolTestConnectionResponse
  }
  'mt::paths::is-image': { args: [path: string]; ret: boolean }
  'mt::rg::start': { args: [req: RipgrepRequest]; ret: RipgrepStartResult }
  'mt::shell::open-external': { args: [url: string]; ret: void }
  'mt::shell::open-path': { args: [fullPath: string]; ret: string }
  'mt::spellchecker-get-available-dictionaries': { args: []; ret: string[] }
  'mt::spellchecker-get-custom-dictionary-words': { args: []; ret: string[] }
  'mt::spellchecker-get-dictionary-status': { args: []; ret: SpellcheckerDictionaryStatus }
  'mt::spellchecker-remove-word': { args: [word: string]; ret: boolean }
  'mt::spellchecker-set-enabled': { args: [enabled: boolean]; ret: boolean | void }
  'mt::spellchecker-set-languages': { args: [languages: string[]]; ret: SpellcheckerSetLanguagesResult }
  'mt::spellchecker-switch-language': { args: [language: string]; ret: void }
  'mt::uploader::check-piclist': { args: [req: PicListTestRequest]; ret: PicListStatusResult }
  'mt::uploader::pick-executable': { args: [req?: PickExecutableRequest]; ret: string }
  'mt::uploader::pick-picgo-app': { args: []; ret: string }
  'mt::uploader::test-custom-cli': { args: [req: CustomCliTestRequest]; ret: UploaderTestResult }
  'mt::uploader::test-picgo-app': { args: [picgoAppPath: string]; ret: string }
  'mt::uploader::test-piclist': { args: [req: PicListTestRequest]; ret: UploaderTestResult }
  'mt::uploader::upload': { args: [req: unknown]; ret: unknown }
  [CITATION_CHANNELS.loadLibrary]: { args: [request: CitationLoadRequest]; ret: CitationLibrarySnapshot }
  [CITATION_CHANNELS.unwatch]: { args: []; ret: void }
  [CITATION_CHANNELS.pickFile]: { args: [request: CitationPickFileRequest]; ret: string }
  [CITATION_CHANNELS.openDoi]: { args: [request: CitationOpenDoiRequest]; ret: boolean }
  'mt::win::is-fullscreen': { args: []; ret: boolean }
  'mt::win::is-maximized': { args: []; ret: boolean }
  // Main derives the BrowserWindow via BrowserWindow.fromWebContents(e.sender);
  // no need to pass windowId. Payload is the editor+project+layout snapshot.
  'update-buffer-state': { args: [payload: BufferedStateType]; ret: boolean }
  'mt::hot-exit-flush-untitled-drafts': {
    args: [
      payload: {
        drafts: Array<{
          id: string
          filename: string
          pathname?: string
          markdown: string
          isEncrypted?: boolean
          isLocked?: boolean
        }>
      }
    ]
    ret: {
      saved: Array<{ id: string; pathname: string; filename: string }>
      skipped: Array<{ id: string; reason: string }>
      errors: Array<{ id: string; reason: string; error: string }>
    }
  }
  'mt::select-hot-exit-scratch-directory': {
    args: []
    ret: { ok: boolean; path?: string; canceled?: boolean; reason?: string }
  }
  [AUTHORSHIP_CHANNELS.load]: { args: [pathname: string | null]; ret: AuthorshipSidecarRecord | null }
  [AUTHORSHIP_CHANNELS.save]: {
    args: [pathname: string | null, input: AuthorshipSaveInput]
    ret: AuthorshipSidecarRecord | null
  }
  [AUTHORSHIP_CHANNELS.clear]: {
    args: [pathname: string | null, options?: AuthorshipClearOptions]
    ret: boolean
  }
  [AUTHORSHIP_CHANNELS.exportReport]: {
    args: [request: AuthorshipExportReportRequest]
    ret: AuthorshipExportReportResult
  }
  [TAGS_TASKS_CHANNELS.scan]: { args: [request: TagsTasksScanRequest]; ret: TagsTasksScanResult }
  [TAGS_TASKS_CHANNELS.toggleTask]: { args: [request: TaskToggleRequest]; ret: TaskToggleResult }
  [WORD_GOAL_CHANNELS.load]: { args: [pathname: string | null]; ret: WordGoalRecord | null }
  [WORD_GOAL_CHANNELS.save]: {
    args: [pathname: string | null, input: WordGoalSaveInput]
    ret: WordGoalRecord | null
  }
  [WORD_GOAL_CHANNELS.clear]: { args: [pathname: string | null]; ret: boolean }
  [INLINE_REVIEW_CHANNELS.loadState]: {
    args: [pathname: string]
    ret: InlineReviewSidecarRecord | null
  }
  [INLINE_REVIEW_CHANNELS.saveState]: {
    args: [pathname: string, input: InlineReviewSidecarSaveInput]
    ret: InlineReviewSidecarSaveResult
  }
  [INLINE_REVIEW_CHANNELS.clearState]: {
    args: [pathname: string]
    ret: boolean
  }
  [DIAGRAM_CLI_CHANNELS.probe]: {
    args: [request: DiagramCliProbeRequest]
    ret: DiagramCliProbeResult
  }
  [DIAGRAM_CLI_CHANNELS.render]: {
    args: [request: DiagramCliRenderRequest]
    ret: DiagramCliRenderResponse
  }
  [TYPST_EXPORT_CHANNELS.probe]: {
    args: [request?: { refresh?: boolean }]
    ret: TypstCliProbeResult
  }
  [TYPST_EXPORT_CHANNELS.exportPdf]: {
    args: [request: TypstPdfExportRequest]
    ret: TypstPdfExportResponse
  }
  [PUBLISH_COPY_CHANNELS.writeRichClipboard]: {
    args: [request: RichClipboardWriteRequest]
    ret: RichClipboardWriteResult
  }
  [PUBLISH_COPY_CHANNELS.saveDraftToken]: {
    args: [request: BlogTokenSaveRequest]
    ret: BlogTokenSaveResult
  }
  [PUBLISH_COPY_CHANNELS.clearDraftToken]: {
    args: [request: BlogTokenStatusRequest]
    ret: { ok: boolean }
  }
  [PUBLISH_COPY_CHANNELS.getDraftTokenStatus]: {
    args: [request: BlogTokenStatusRequest]
    ret: BlogTokenStatus
  }
  [PUBLISH_COPY_CHANNELS.pushDraft]: {
    args: [request: BlogDraftPushRequest]
    ret: BlogDraftPushResult
  }
  [LIGHTBOX_REDACT_CHANNELS.overwrite]: {
    args: [request: LightboxRedactOverwriteRequest]
    ret: LightboxRedactOverwriteResult
  }
  [LIGHTBOX_REDACT_CHANNELS.revert]: {
    args: [request: LightboxRedactRevertRequest]
    ret: LightboxRedactRevertResult
  }
  [LIGHTBOX_REDACT_CHANNELS.clearTab]: {
    args: [request: LightboxRedactClearTabRequest]
    ret: number
  }
  [CODE_RUN_CHANNELS.probe]: {
    args: [refresh?: boolean]
    ret: CodeRunProbeResponse
  }
  [CODE_RUN_CHANNELS.execute]: {
    args: [request: CodeRunExecuteRequest]
    ret: CodeRunExecuteResult
  }
  [CODE_RUN_CHANNELS.abort]: {
    args: [request: CodeRunAbortRequest]
    ret: boolean
  }
  [LIVE_LINKS_CHANNELS.readTarget]: {
    args: [request: LiveLinkReadTargetRequest]
    ret: LiveLinkReadTargetResult
  }
  [WORKSPACE_INDEX_CHANNELS.scanWorkspace]: {
    args: [request?: WorkspaceIndexScanRequest]
    ret: WorkspaceIndexSnapshot
  }
  [WORKSPACE_INDEX_CHANNELS.updateFrontmatter]: {
    args: [request: WorkspaceFrontmatterUpdateRequest]
    ret: WorkspaceFrontmatterUpdateResult
  }
  [WORKSPACE_INDEX_CHANNELS.listStarredViews]: {
    args: [workspaceRoot?: string | null]
    ret: StarredDynamicView[]
  }
  [WORKSPACE_INDEX_CHANNELS.saveStarredView]: {
    args: [request: SaveStarredViewRequest]
    ret: SaveStarredViewResult
  }
  [WORKSPACE_INDEX_CHANNELS.deleteStarredView]: {
    args: [request: DeleteStarredViewRequest]
    ret: boolean
  }
  [WORKSPACE_EXT_CHANNELS.batchUpdateFrontmatter]: {
    args: [request: WorkspaceBatchFrontmatterUpdateRequest]
    ret: WorkspaceBatchFrontmatterUpdateResult
  }
  [WORKSPACE_EXT_CHANNELS.exportMocPage]: {
    args: [request: ExportMocPageRequest]
    ret: ExportMocPageResult
  }
  [WORKSPACE_EXT_CHANNELS.createTodayNote]: {
    args: [request?: CreateTodayNoteRequest]
    ret: CreateTodayNoteResult
  }
  [WORKSPACE_EXT_CHANNELS.exportPortableBundle]: {
    args: [request: ExportPortableBundleRequest]
    ret: ExportPortableBundleResult
  }
  [WORKSPACE_EXT_CHANNELS.listCanvasFiles]: {
    args: []
    ret: string[]
  }
  [WORKSPACE_EXT_CHANNELS.readCanvasFile]: {
    args: [request: ReadCanvasFileRequest]
    ret: ReadCanvasFileResult
  }
  [WORKSPACE_EXT_CHANNELS.writeCanvasFile]: {
    args: [request: WriteCanvasFileRequest]
    ret: WriteCanvasFileResult
  }
  [WORKSPACE_EXT_CHANNELS.previewBatchRefactor]: {
    args: [request: BatchRefactorRequest]
    ret: BatchRefactorExecuteResult
  }
  [WORKSPACE_EXT_CHANNELS.executeBatchRefactor]: {
    args: [request: BatchRefactorRequest]
    ret: BatchRefactorExecuteResult
  }
  [WORKSPACE_EXT_CHANNELS.rollbackBatchRefactor]: {
    args: [request: BatchRefactorRollbackRequest]
    ret: BatchRefactorRollbackResult
  }
  [WORKSPACE_EXT_CHANNELS.listRecentWorkspaces]: {
    args: []
    ret: WorkspaceSwitchRecordSummary[]
  }
  [WORKSPACE_EXT_CHANNELS.recordWorkspaceMemory]: {
    args: [request: WorkspaceMemoryRecordRequest]
    ret: WorkspaceSwitchRecordSummary | null
  }
  [WORKSPACE_EXT_CHANNELS.loadWorkspaceMemory]: {
    args: [workspaceRoot?: string | null]
    ret: WorkspaceSwitchRecordSummary | null
  }
  [WORKSPACE_EXT_CHANNELS.removeWorkspaceMemory]: {
    args: [workspaceRoot?: string | null]
    ret: boolean
  }
  [NATIVE_OCR_CHANNELS.recognizeImage]: {
    args: [request: NativeOcrRecognizeRequest]
    ret: NativeOcrRecognizeResult
  }
  [NATIVE_OCR_CHANNELS.checkCapability]: {
    args: []
    ret: NativeOcrCapabilityResult
  }
  [PREFLIGHT_EXT_CHANNELS.convertClipboardHtml]: {
    args: [request: ClipboardHtmlConvertRequest]
    ret: ClipboardHtmlConvertResult
  }
  [PREFLIGHT_EXT_CHANNELS.importNotebook]: {
    args: [request: NotebookImportRequest]
    ret: NotebookConvertResult
  }
  [PREFLIGHT_EXT_CHANNELS.stripImageExif]: {
    args: [request: StripImageExifRequest]
    ret: StripImageExifResponse
  }
  [PREFLIGHT_EXT_CHANNELS.createCleanCopy]: {
    args: [request: CreateCleanCopyRequest]
    ret: CreateCleanCopyResponse
  }
  [PREFLIGHT_EXT_CHANNELS.loadProjectRules]: {
    args: []
    ret: InkivaRcLoadResult
  }
  [PREFLIGHT_EXT_CHANNELS.listTrustedHookDirs]: {
    args: []
    ret: TrustedHookDirEntry[]
  }
  [PREFLIGHT_EXT_CHANNELS.trustHookDir]: {
    args: []
    ret: { ok: boolean; entry?: TrustedHookDirEntry; error?: string }
  }
  [PREFLIGHT_EXT_CHANNELS.revokeHookDir]: {
    args: [dirPath?: string | null]
    ret: boolean
  }
  [PREFLIGHT_EXT_CHANNELS.runLocalHook]: {
    args: [request: LocalHookRunRequest]
    ret: LocalHookRunResult
  }
  [OUTLINE_STUDIO_CHANNELS.compileManuscript]: {
    args: [request: CompileManuscriptRequest]
    ret: CompileManuscriptResult
  }
  [OUTLINE_STUDIO_CHANNELS.recordWritingDelta]: {
    args: [request: RecordWritingDeltaRequest]
    ret: Record<string, number>
  }
  [OUTLINE_STUDIO_CHANNELS.getHeatmap]: {
    args: [request?: GetHeatmapRequest]
    ret: Heatmap12WeekMatrix
  }
  [OUTLINE_STUDIO_CHANNELS.ttsSpeak]: {
    args: [request: OutlineTtsSpeakRequest]
    ret: OutlineTtsSpeakResult
  }
  [OUTLINE_STUDIO_CHANNELS.ttsStop]: {
    args: []
    ret: boolean
  }
  [OUTLINE_STUDIO_CHANNELS.ttsCapability]: {
    args: []
    ret: OutlineTtsCapabilityResult
  }
}

// =================================================================
// Send channels (renderer → main, fire-and-forget)
// =================================================================

export interface IpcSendChannels {
  [WINDOW_INITIAL_SHELL_READY_CHANNEL]: []
  [PERFORMANCE_EVENT_CHANNEL]: [payload: PerformanceEvent | PerformanceEvent[]]
  [PERFORMANCE_FRAME_SAMPLE_CHANNEL]: [payload: PerformanceFrameSampleBatch]
  'app-create-editor-window': [config?: unknown]
  'app-create-settings-window': [category?: string]
  'app-open-directory-by-id': [windowId: number, dirPath: string]
  'app-open-file-by-id': [windowId: number, filePath: string, options?: unknown]
  'app-open-files-by-id': [windowId: number, filePaths: string[], options?: unknown]
  'app-open-markdown-by-id': [windowId: number, markdown: string, options?: unknown]
  'broadcast-preferences-changed': [partial: PreferencePatch]
  'broadcast-user-data-changed': [partial: unknown]
  'menu-add-recently-used': [filePath: string]
  'menu-clear-recently-used': []
  'mt::add-recently-used-document': [filePath: string]
  'mt::assets-rename::tabs-probe-response': [requestId: string, tabs: AssetsRenameOpenTabInput[]]
  [BATCH_EXPORT_CHANNELS.renderResponse]: [response: BatchExportRenderResponse]
  [BOOK_EXPORT_CHANNELS.renderResponse]: [response: BookExportRenderResponse]
  'mt::app-try-quit': []
  'mt::check-for-update': []
  'mt::ask-for-image-auto-path': [payload: { pathname: string; src: string; id: string }]
  'mt::ask-for-modify-image-folder-path': [imagePath?: string]
  'mt::ask-for-open-project-in-sidebar': []
  'mt::ask-for-user-data': []
  'mt::ask-for-user-preference': []
  'mt::clipboard::write-text': [text: string]
  'mt::close-window': [options?: { hotExitPreserve?: boolean; windowGeneration?: number }]
  'mt::close-window-aborted': []
  'mt::close-window-confirm': [unsavedFiles: UnsavedFile[], closeRequestId?: string]
  'mt::cmd-close-window': []
  'mt::cmd-import-file': []
  'mt::cmd-new-editor-window': []
  'mt::cmd-open-file': []
  'mt::cmd-open-folder': []
  'mt::cmd-toggle-autosave': []
  'mt::editor-selection-changed': [windowId: number, state: unknown]
  'mt::format-link-click': [payload: {
    data: unknown
    dirname: string
    sourceDocumentId?: string
    sourceRevision?: number
    sourceInteractionRevision?: number
  }]
  'mt::get-current-language': []
  'mt::handle-renderer-error': [error: unknown]
  'mt::keybinding-debug-dump-keyboard-info': []
  'mt::make-screenshot': []
  'mt::menu::popup': [template: MenuTemplate, position?: MenuPopupPosition]
  'mt::menu::popup-application': [position?: MenuPopupPosition]
  'mt::menu::popup-application-submenu': [menuId: string, position?: MenuPopupPosition]
  'mt::open-file': [filePath: string, options?: TabOptions]
  'mt::open-file-by-window-id': [windowId: number, filePath: string, options?: TabOptions]
  'mt::open-folder-by-window-id': [windowId: number, folderPath: string]
  'mt::open-keybindings-config': []
  'mt::open-setting-window': [category?: string]
  'mt::rename': [
    payload: { id: string; pathname: string; newPathname: string; writeMeta?: WriteScopeMeta }
  ]
  'mt::request-keybindings': []
  'mt::set-editor-format-menus-enabled': [windowId: number, enabled: boolean]
  'mt::response-export': [
    payload: {
      type: ExportType
      title: string
      content: string
      filename: string
      pathname: string
      pageOptions: PageOptions
      reuseLastPath?: boolean
      selfContained?: boolean
      blockRemoteImages?: boolean
    }
  ]
  'mt::response-file-move-to': [payload: { id: string; pathname: string; writeMeta?: WriteScopeMeta }]
  'mt::response-file-save': [
    id: string,
    filename: string,
    pathname: string,
    markdown: string,
    options: SaveOptions,
    defaultPath: string,
    revision?: number,
    writeMeta?: WriteScopeMeta
  ]
  'mt::response-file-save-as': [
    id: string,
    filename: string,
    pathname: string,
    markdown: string,
    options: SaveOptions,
    defaultPath: string,
    revision?: number,
    writeMeta?: WriteScopeMeta
  ]
  'mt::response-print': []
  'mt::rg::ack': [searchId: string, batchId: number]
  'mt::rg::cancel': [searchId: string]
  'mt::pdf-preview::cancel': []
  'mt::pdf-preview::release': [previewId: string]
  'mt::pdf-preview::invalidate': [reason: PdfPreviewInvalidateReason]
  'mt::pdf-preview::record-image-dimension': [report: PdfImageDimensionReport]
  'mt::remote-image-guard-revoke-tab': [tabId: string]
  'mt::remote-image-guard-set-active-tab': [tabId: string | null]
  'mt::remote-image-guard-set-tab-allowed': [payload: { tabId: string; allowed: boolean }]
  'mt::save-and-close-tabs': [tabs: UnsavedFile[], closeRequestId?: string]
  'mt::save-tabs': [tabs: UnsavedFile[]]
  'mt::select-default-directory-to-open': []
  'mt::set-user-data': [partial: unknown]
  'mt::set-user-preference': [partial: PreferencePatch]
  'mt::shell::open-external': [url: string]
  'mt::shell::show-item': [fullPath: string]
  'mt::update-format-menu': [windowId: number, state: Record<string, boolean>]
  'mt::restart-to-update': []
  'mt::open-update-release': []
  'mt::update-start-download': []
  'mt::update-cancel-download': []
  'mt::update-retry': []
  'mt::update-preflight-response': [requestId: string, files: UnsavedFile[]]
  'mt::update-line-ending-menu': [windowId: number, lineEnding: LineEnding]
  'mt::update-encryption-menu': [windowId: number, state: EncryptionMenuState]
  'mt::update-sidebar-menu': [windowId: number, visible: boolean]
  'mt::view-layout-changed': [windowId: number, layout: unknown]
  'mt::win::close': []
  'mt::win::maximize': []
  'mt::win::minimize': []
  'mt::win::set-fullscreen': [flag: boolean]
  'mt::win::toggle-fullscreen': []
  'mt::win::toggle-maximize': []
  'mt::win::unmaximize': []
  'mt::window-initialized': []
  [WINDOW_PRELOAD_READY_CHANNEL]: []
  'mt::document-editable': []
  'mt::window-tab-closed': [pathname: string, tabId?: string, writeMeta?: WriteScopeMeta]
  'mt::reopen-missing-tab': [
    payload: {
      pathname: string
      navigationFragment?: string
      navigationSourceId?: string
      navigationSourceRevision?: number
      navigationSourceInteractionRevision?: number
    }
  ]
  'mt::window-tab-write-retired': [pathname: string, tabId?: string, writeMeta?: WriteScopeMeta]
  'mt::observe-document-version': [
    payload: {
      id: string
      pathname: string
      version?: number
      reset?: boolean
      diskDigest?: string
      writeMeta?: WriteScopeMeta
    }
  ]
  'mt::window-change-file-path': [payload: { src: string; dest: string; pathKind?: 'file' | 'directory' }]
  'mt::window-closed-tabs-state': [hasClosedTabs: boolean]
  'mt::window-toggle-always-on-top': []
  'mt::window::drop': [payload: unknown]
  'screen-capture': [payload: unknown]
  'set-image-folder-path': [path: string]
  'set-user-preference': [partial: PreferencePatch]
  'watcher-unwatch-all-by-id': [windowId: number]
  'watcher-unwatch-directory': [windowId: number, path: string]
  'watcher-unwatch-file': [windowId: number, path: string]
  'watcher-watch-directory': [windowId: number, path: string]
  'watcher-watch-file': [windowId: number, path: string]
  'window-add-file-path': [windowId: number, filePath: string]
  'window-change-file-path': [windowId: number, pathname: string, oldPathname: string]
  'window-close-by-id': [windowId: number]
  'window-file-saved': [windowId: number, pathname: string, expectedContent?: string]
  'window-reload-by-id': [windowId: number]
  'window-toggle-always-on-top': [windowId: number]
}

// =================================================================
// Sync channels (synchronous renderer → main)
// =================================================================

export interface IpcSyncChannels {
  'mt::boot-info': { args: []; ret: BootInfo }
  'mt::paths::is-same-sync': { args: [a: string, b: string]; ret: boolean }
  // Quit flush: a window that is unloading cannot await, so the last pending
  // collapse write has to land in the same turn.
  'mt::collapse-state::save-sync': {
    args: [pathname: string, headings: CollapseHeadingRecordPayload[]]
    ret: boolean
  }
  [AUTHORSHIP_CHANNELS.saveSync]: {
    args: [pathname: string | null, input: AuthorshipSaveInput]
    ret: boolean
  }
  [SIDEBAR_STATE_CHANNELS.saveSync]: {
    args: [workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput]
    ret: boolean
  }
}

// =================================================================
// Push events (main → renderer, listened on ipcRenderer.on)
// =================================================================

export interface IpcMainEventChannels {
  'language-changed': [language: string]
  'mt::about-dialog': []
  'mt::ask-for-close': []
  'mt::assets-rename::tabs-probe-request': [requestId: string]
  'mt::bootstrap-editor': [config: BootstrapEditorConfig]
  'mt::cm-copy-as-html': []
  'mt::cm-copy-as-markdown': []
  'mt::cm-copy-as-plain-text': []
  'mt::cm-copy-as-rich': []
  'mt::cm-insert-paragraph': [direction: 'before' | 'after']
  'mt::cm-paste-as-plain-text': []
  'mt::cm-transform-text': [kind: TextTransformKind]
  'mt::current-language': [language: string]
  'mt::editor-ask-file-save': []
  'mt::editor-ask-file-save-as': []
  'mt::editor-close-tab': [tabId?: string]
  'mt::editor-reopen-closed-tab': []
  'mt::editor-edit-action': [action: string]
  'mt::editor-format-action': [payload: { type: string }]
  'mt::editor-move-file': []
  'mt::editor-paragraph-action': [payload: { type: string }]
  'mt::editor-rename-file': []
  'mt::execute-command-by-id': [commandId: string]
  'mt::export-success': [payload: { type: string; filePath: string; missingImageCount?: number }]
  'mt::export-canceled': [payload: { type: string }]
  'mt::export-failed': [payload: { type: string; message: string }]
  'mt::css-snippets-updated': [items: CssSnippetItem[]]
  'mt::file-saved': [tabId: string]
  'mt::force-close-tabs-by-id': [
    tabIds: string[],
    discard?: boolean,
    closeMeta?: {
      windowGeneration?: number
      requestId?: string
      tabs?: Array<{ id: string; tabInstanceId?: string; revision?: number }>
    }
  ]
  [GIT_CHANNELS.headChanged]: [event: GitHeadChangedEvent]
  'mt::close-window-cancelled': [closeMeta?: WriteScopeMeta]
  'mt::save-and-close-tabs-cancelled': [closeMeta?: WriteScopeMeta]
  'mt::retain-and-close-tabs-by-id': [tabIds: string[], closeMeta?: WriteScopeMeta]
  'mt::retain-and-close-window': [closeMeta?: WriteScopeMeta]
  'mt::discard-and-close-window': [tabIds: string[], closeMeta?: WriteScopeMeta]
  'mt::flush-saved-and-close-window': [
    savedTabs: Array<{
      id: string
      revision?: number
      pathname?: string
      filename?: string
      windowGeneration?: number
      tabInstanceId?: string
      requestId?: string
      opSeq?: number
    }>,
    closeMeta?: WriteScopeMeta
  ]
  'mt::invalidate-image-cache': []
  'mt::keybindings-response': [bindings: unknown]
  'mt::load-state': [state: BufferedStateType]
  'mt::reconcile-restored-tab': [payload: {
    pathname: string
    markdown: string
    baseFileVersion?: number
    diskDigest?: string
    isEncrypted?: boolean
    isLocked?: boolean
  }]
  'mt::restore-tab-warning': [warning: {
    tabId: string | null
    pathname: string
    msg: string
    showConfirm: boolean
    style: string
    exclusiveType: string
  }]
  'mt::menu::click': [menuId: string]
  'mt::menu::closed': []
  'mt::new-untitled-tab': [selected?: boolean, markdown?: string]
  'mt::open-directory': [directoryPath: string]
  'mt::open-local-history': []
  'mt::open-onboarding-sandbox': []
  'mt::open-shortcut-cheatsheet': []
  'mt::open-whats-new': []
  'mt::open-orphan-images': []
  'mt::open-batch-export': []
  'mt::open-book-export': []
  'mt::open-preflight': []
  'mt::open-typst-export': []
  'mt::open-publish-copy': []
  'mt::copy-as-platform-rich': [platform: RichTextCopyPlatform]
  'mt::open-web-clipper': []
  [BATCH_EXPORT_CHANNELS.progress]: [progress: BatchExportProgress]
  [BATCH_EXPORT_CHANNELS.renderRequest]: [request: BatchExportRenderRequest]
  [BOOK_EXPORT_CHANNELS.progress]: [progress: BookExportProgress]
  [BOOK_EXPORT_CHANNELS.renderRequest]: [request: BookExportRenderRequest]
  'mt::open-recovery-center': []
  'mt::show-import-dialog': []
  'mt::quick-export-pdf': []
  'mt::import-html': [payload: { filename: string; html: string }]
  'mt::open-new-tab': [
    markdownDocument: MarkdownDocument | null,
    options?: TabOptions,
    selected?: boolean
  ]
  'mt::pandoc-not-exists': [opts: Record<string, unknown>]
  'mt::print-service-clearup': []
  'mt::rg::cancelled': [payload: RipgrepDonePayload | unknown]
  'mt::rg::done': [payload: RipgrepDonePayload | unknown]
  'mt::rg::error': [payload: unknown]
  'mt::rg::match': [payload: unknown]
  'mt::rg::progress': [payload: RipgrepProgressPayload | unknown]
  'mt::screenshot-captured': [filePath: string]
  'mt::spellchecker-dictionary-event': [payload: SpellcheckerDictionaryEventPayload]
  'mt::set-line-ending': [lineEnding: LineEnding]
  'mt::set-pathname': [
    payload: {
      id: string
      pathname: string
      filename: string
      revision?: number
      rewrittenMarkdown?: string
      writeMeta?: WriteScopeMeta
      identityMove?: {
        fromPath: string
        pathKind: 'file' | 'directory'
      }
    }
  ]
  'mt::set-view-layout': [layout: unknown]
  'mt::show-command-palette': []
  'mt::show-export-dialog': [type: ExportType]
  'mt::export-document': [format: DocumentExportFormat]
  [DOCUMENT_EXPORT_CHANNELS.progress]: [progress: DocumentExportProgress]
  'mt::export-again': []
  'mt::show-notification': [payload: unknown]
  'mt::spelling-replace-misspelling': [payload: unknown]
  'mt::spelling-show-switch-language': []
  'mt::switch-tab-by-file_path': [
    filePath: string,
    navigationFragment?: string,
    navigationSourceId?: string,
    navigationSourceRevision?: number,
    navigationSourceInteractionRevision?: number
  ]
  [CITATION_CHANNELS.libraryUpdated]: [snapshot: CitationLibrarySnapshot]
  'mt::switch-tab-by-index': [index: number]
  'mt::tab-save-failure': [
    tabId: string,
    message: string,
    revision?: number,
    failure?: SaveFailureDetail,
    writeMeta?: WriteScopeMeta
  ]
  'mt::tab-save-skipped': [
    tabId: string,
    revision?: number,
    reason?: 'superseded' | 'retired' | 'duplicate' | 'canceled',
    writeMeta?: WriteScopeMeta
  ]
  'mt::tab-saved': [tabId: string, revision?: number, writeMeta?: WriteScopeMeta]
  'mt::tabs-cycle-left': []
  'mt::tabs-cycle-right': []
  'mt::toggle-view-layout-entry': [entry: string]
  'mt::toggle-view-mode-entry': [entry: string]
  'mt::update-file': [payload: { type: 'add' | 'change' | 'unlink'; change: FileChangeDetail }]
  'mt::update-preflight-request': [requestId: string]
  'mt::update-state-changed': [status: UpdateStatus]
  'mt::update-reopen-card': []
  'mt::update-object-tree': [payload: unknown]
  'mt::user-preference': [partial: PreferencePatch]
  'mt::window-active-status': [active: boolean]
  'mt::window-enter-full-screen': []
  'mt::window-leave-full-screen': []
  'mt::window-maximize': []
  'mt::window-unmaximize': []
  'mt::window-zoom': [zoomLevel: number]
  'settings::change-tab': [tab: string]
}

// =================================================================
// Auxiliary types
// =================================================================

/**
 * Snapshot of the active OS keyboard layout, returned by
 * `mt::keybinding-get-keyboard-info`. Mirrors the runtime shape produced
 * by `native-keymap` (see `src/main/keyboard/index.ts#getKeyboardInfo`).
 */
export interface KeyboardInfo {
  layout: IKeyboardLayoutInfo
  keymap: IKeyboardMapping
}

export interface BootInfo {
  platform: NodeJS.Platform
  arch: string
  versions: Record<string, string>
  env: Record<string, string>
  paths: {
    resources: string
    userData: string
    cwd: string
    ripgrepBinary: string
  }
  MARKDOWN_INCLUSIONS: string[]
  performance: PerformanceBootInfo
}

// =================================================================
// Helper types for the preload bridge generic wrappers
// =================================================================

export type InvokeArgs<K extends keyof IpcInvokeChannels> = IpcInvokeChannels[K]['args']
export type InvokeRet<K extends keyof IpcInvokeChannels> = IpcInvokeChannels[K]['ret']

export type SyncArgs<K extends keyof IpcSyncChannels> = IpcSyncChannels[K]['args']
export type SyncRet<K extends keyof IpcSyncChannels> = IpcSyncChannels[K]['ret']

export type SendArgs<K extends keyof IpcSendChannels> = IpcSendChannels[K]

export type EventArgs<K extends keyof IpcMainEventChannels> = IpcMainEventChannels[K]

// =================================================================
// Session & Draft V2 persistence contracts (decoupled storage)
// =================================================================

export const SESSION_MANIFEST_VERSION = 2 as const
export const DRAFT_RECORD_VERSION = 2 as const
export const RECOVERY_MIGRATION_VERSION = 2 as const

/**
 * Lightweight per-tab metadata persisted in `editorStates/v2/sessions/<windowId>.json`.
 * Document bodies (`markdown`), edit history (`history`), and block trees (`blocks`)
 * are strictly forbidden in the session manifest.
 */
export interface SessionTabEntry {
  id: string
  pathname: string
  pinned?: boolean
  filename?: string
  sourceCodeMode?: boolean
  isReadOnly?: boolean
  readOnlySource?: 'none' | 'user' | 'os-readonly'
  scrollTop?: number
  cursor?: unknown
  muyaIndexCursor?: unknown
  recoveredCopy?: RecoveredCopy
}

export interface SessionManifestV2 {
  version: typeof SESSION_MANIFEST_VERSION
  windowId: string
  revision: number
  activeId: string | null
  tabs: SessionTabEntry[]
  retainedDraftIds: string[]
  project: Record<string, unknown> | null
  layout: Record<string, unknown> | null
  updatedAt?: number
}

export interface SessionManifestInput {
  activeId: string | null
  tabs: SessionTabEntry[]
  retainedDraftIds: string[]
  project: Record<string, unknown> | null
  layout: Record<string, unknown> | null
}

/**
 * Independent per-document draft persisted in
 * `editorStates/v2/drafts/<windowId>/<documentId>.json`.
 */
export interface DraftRecordV2 {
  version: typeof DRAFT_RECORD_VERSION
  documentId: string
  generation: number
  revision: number
  pathname: string
  markdown: string
  encoding: string | { encoding: string; isBom: boolean }
  lineEnding: LineEnding | string
  updatedAt: number
  filename?: string
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
  isSaved?: boolean
  recoveredCopy?: RecoveredCopy
}

export interface DraftCommitInput {
  documentId: string
  generation: number
  revision: number
  pathname: string
  markdown: string
  encoding?: string | { encoding: string; isBom: boolean }
  lineEnding?: LineEnding | string
  updatedAt?: number
  filename?: string
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
  isSaved?: boolean
  recoveredCopy?: RecoveredCopy
  isEncrypted?: boolean
  isLocked?: boolean
}

export type DraftCommitStatus =
  | 'committed'
  | 'canceled'
  | 'stale'
  | 'skipped-encrypted'

export interface DraftCommitResult {
  status: DraftCommitStatus
  generation: number
  revision: number
}

export interface DraftDrainResult {
  manifestCommitted: boolean
  completed?: boolean
  committedIds: string[]
  failedIds: string[]
  timedOutIds: string[]
  canceledIds: string[]
  skippedEncryptedIds?: string[]
  pendingIds?: string[]
}

export interface RecoveryMigrationSkippedSource {
  sourceId: string
  reason: 'read-failed' | 'invalid-state'
  message: string
}

export interface RecoveryMigrationMarkV2 {
  version: typeof RECOVERY_MIGRATION_VERSION
  completedAt: number
  migratedSources: string[]
  skippedSources: RecoveryMigrationSkippedSource[]
}
