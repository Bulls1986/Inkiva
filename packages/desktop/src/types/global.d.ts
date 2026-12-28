// Renderer-side global declarations: build-time defines (electron-vite
// `define` block in electron.vite.config.ts), the contextBridge surface
// exposed by src/preload/index.ts, and a handful of legacy globals that
// survived the sandbox migration.

import type {
  IpcInvokeChannels,
  IpcSendChannels,
  IpcSyncChannels,
  IpcMainEventChannels,
  BootInfo,
  PreferencePatch,
  RipgrepRequest,
  RipgrepStartResult
} from '@shared/types/ipc'
import type {
  ExtractBase64ImageRequest,
  ExtractBase64ImageResult,
  LocalizeRemoteImageRequest,
  LocalizeRemoteImageResult,
  ReadLocalImageForBase64Request,
  ReadLocalImageForBase64Result
} from '@shared/types/imageLocalize'
import type { ImageAssetsAPI } from '@shared/types/imageAssets'
import type { MenuTemplate, MenuPopupPosition } from '@shared/types/menu'
import type { SerializedStat } from '@shared/types/files'
import type {
  AssetsRenameExecuteRequest,
  AssetsRenameExecuteResult,
  AssetsRenameInspectRequest,
  AssetsRenameInspectResult,
  AssetsRenameOpenTabInput
} from '@shared/types/assetsRename'
import type {
  PerformanceBootInfo,
  PerformancePhase,
  PerformanceSampleUnit
} from '@shared/types/performance'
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
} from '@shared/types/documentIntelligence'
import type {
  CollapseHeadingRecordPayload,
  CollapseStateRecordPayload
} from '@shared/types/collapseState'
import type {
  TagsTasksScanRequest,
  TagsTasksScanResult,
  TaskToggleRequest,
  TaskToggleResult
} from '@shared/types/tagsTasks'
import type {
  ReviewAnnotation,
  ReviewAnnotationDocumentRecord,
  ReviewPromptBuildResult,
  ReviewPromptOptions
} from '@shared/types/reviewAnnotation'
import type {
  WorkspaceFileReadResult,
  WorkspaceMarkdownListResult
} from '@shared/types/workspaceRead'
import type {
  ViewStateLoadContext,
  ViewStateRecord,
  ViewStateSaveInput
} from '@shared/types/viewState'
import type {
  OrphanImageScanRequest,
  OrphanImageScanResult,
  OrphanImageTrashRequest,
  OrphanImageTrashResult
} from '@shared/types/orphanImages'
import type {
  BatchReplaceApplyRequest,
  BatchReplaceApplyResult,
  BatchReplacePatternValidation,
  BatchReplacePreviewRequest,
  BatchReplacePreviewResult,
  BatchReplaceSearchOptions
} from '@shared/types/batchReplace'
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
} from '@shared/types/pdfPreview'
import type {
  CitationLibrarySnapshot,
  CitationLoadRequest,
  CitationOpenDoiRequest,
  CitationPickFileRequest
} from '@shared/types/citation'
import type {
  CustomCliTestRequest,
  PicListStatusResult,
  PicListTestRequest,
  PickExecutableRequest,
  UploaderTestResult
} from '@shared/types/uploader'
import type { UpdateStatus } from '@shared/types/update'
import type {
  HtmlExportInspectRequest,
  HtmlExportInspectResult
} from '@shared/types/htmlExport'
import type {
  BatchExportProgress,
  BatchExportRenderRequest,
  BatchExportRenderResponse,
  BatchExportResult,
  BatchExportScanResult,
  BatchExportStartRequest
} from '@shared/types/batchExport'
import type {
  BookExportFileEntry,
  BookExportPickSaveRequest,
  BookExportProgress,
  BookExportRenderRequest,
  BookExportRenderResponse,
  BookExportResult,
  BookExportScanResult,
  BookExportStartRequest
} from '@shared/types/bookExport'
import type {
  WebClipperRequest,
  WebClipperResult
} from '@shared/types/webClipper'
import type {
  ChangePasswordRequest,
  EncryptDocumentRequest,
  EncryptDocumentResult,
  EncryptionActionResult,
  LockDocumentRequest,
  RemoveEncryptionRequest,
  UnlockDocumentRequest,
  UnlockDocumentResult
} from '@shared/types/encryption'
import type {
  CssSnippetImportResult,
  CssSnippetItem,
  CssSnippetSaveInput
} from '@shared/types/cssSnippets'
import type { LocalTemplateEntry } from '@shared/types/templates'
import type {
  ImageExportEstimate,
  ImageExportRequest,
  ImageExportResult
} from '@shared/types/imageExport'
import type {
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResponse,
  PandocStatusResult
} from '@shared/types/documentExport'
import type {
  TextBundleImportRequest,
  TextBundleImportResult
} from '@shared/types/textBundle'
import type { CliActionResult, CliInstallOptions, CliInstallStatus } from '@shared/types/cli'
import type {
  AuthorshipClearOptions,
  AuthorshipExportReportRequest,
  AuthorshipExportReportResult,
  AuthorshipSaveInput,
  AuthorshipSidecarRecord
} from '@shared/types/authorship'
import type {
  SidebarWorkspaceStateEntry,
  SidebarWorkspaceStateSaveInput
} from '@shared/types/sidebarState'
import type {
  CompareFileReadResult,
  ComparePairReadResult,
  GitHeadChangedEvent,
  GitHeadContentResult,
  GitRepoInfo,
  GitStatusResult
} from '@shared/types/git'
import type {
  LanguagetoolCheckRequest,
  LanguagetoolCheckResponse,
  LanguagetoolTestConnectionRequest,
  LanguagetoolTestConnectionResponse
} from '@shared/types/languagetool'
import type {
  PreflightLoadGlossaryRequest,
  PreflightLoadGlossaryResult,
  PreflightLocalTargetCheckRequest,
  PreflightLocalTargetCheckResult
} from '@shared/types/preflight'
import type { LinkRefactorAPI } from '@shared/types/linkRefactor'
import type { WordGoalAPI } from '@shared/types/wordGoal'
import type { InlineReviewAPI } from '@shared/types/inlineReview'
import type { MarkdownEmbedAPI } from '@shared/types/embed'
import type {
  DiagramCliProbeRequest,
  DiagramCliProbeResult,
  DiagramCliRenderRequest,
  DiagramCliRenderResponse
} from '@shared/types/diagramCli'
import type {
  TypstCliProbeResult,
  TypstPdfExportRequest,
  TypstPdfExportResponse
} from '@shared/types/typstExport'
import type {
  BlogDraftPushRequest,
  BlogDraftPushResult,
  BlogPublishPlatform,
  BlogTokenSaveResult,
  BlogTokenStatus,
  RichClipboardWriteRequest,
  RichClipboardWriteResult
} from '@shared/types/publishCopy'
import type { LightboxRedactAPI } from '@shared/types/lightboxRedact'
import type { CodeRunAPI } from '@shared/types/codeRun'
import type { LiveLinksAPI } from '@shared/types/liveLinks'
import type { WorkspaceIndexAPI } from '@shared/types/workspaceIndex'
import type { WorkspaceExtAPI } from '@shared/types/workspaceExt'
import type { NativeOcrAPI } from '@shared/types/nativeOcr'
import type { PreflightExtAPI } from '@shared/types/preflightExt'
import type { OutlineStudioAPI } from '@shared/types/outlineStudio'

declare global {
  // ---- Build-time defines (electron-vite `define`) ----
  const INKIVA_VERSION: string
  const INKIVA_VERSION_STRING: string
  const __static: string

  // ---- contextBridge surface ----

  interface ElectronIpcRenderer {
    send<K extends keyof IpcSendChannels>(channel: K, ...args: IpcSendChannels[K]): void
    sendSync<K extends keyof IpcSyncChannels>(
      channel: K,
      ...args: IpcSyncChannels[K]['args']
    ): IpcSyncChannels[K]['ret']
    invoke<K extends keyof IpcInvokeChannels>(
      channel: K,
      ...args: IpcInvokeChannels[K]['args']
    ): Promise<IpcInvokeChannels[K]['ret']>
    on<K extends keyof IpcMainEventChannels>(
      channel: K,
      listener: (event: unknown, ...args: IpcMainEventChannels[K]) => void
    ): () => void
    once<K extends keyof IpcMainEventChannels>(
      channel: K,
      listener: (event: unknown, ...args: IpcMainEventChannels[K]) => void
    ): () => void
    removeAllListeners(channel: keyof IpcMainEventChannels | string): void
  }

  interface ElectronCommandAPI {
    newEditorWindow(): void
    openFileDialog(): void
    openFolderDialog(): void
    closeWindow(): void
    toggleAutoSave(): void
    importFile(): void
    pickImportFiles(): Promise<string[]>
    askForImagePath(): Promise<string>
    toggleAlwaysOnTop(): void
    setPreference(partial: PreferencePatch): void
    openSettings(category?: string): void
    tryQuit(): void
    makeScreenshot(): void
    openFileByWindowId(windowId: number, filePath: string): void
    openFolderByWindowId(windowId: number, folderPath: string): void
  }

  interface ElectronShellAPI {
    openExternal(url: string): Promise<void>
    showItemInFolder(fullPath: string): void
    openPath(fullPath: string): Promise<string>
  }

  interface ElectronClipboardAPI {
    writeText(text: string): void
    writeRich(request: RichClipboardWriteRequest): Promise<RichClipboardWriteResult>
    readText(): Promise<string>
    guessFilePath(): Promise<string | null>
  }

  interface ElectronWebFrameAPI {
    setZoomFactor(factor: number): void
    setZoomLevel(level: number): void
  }

  interface ElectronWebUtilsAPI {
    getPathForFile(file: File): string
  }

  interface ElectronUpdaterAPI {
    getStatus(): Promise<UpdateStatus>
    checkForUpdates(): void
    startDownload(): void
    cancelDownload(): void
    retry(): void
    restartToUpdate(): void
    openReleasePage(): void
    onStateChanged(listener: (status: UpdateStatus) => void): () => void
    onReopenCard(listener: () => void): () => void
  }

  interface ElectronWindowControlAPI {
    minimize(): void
    maximize(): void
    unmaximize(): void
    toggleMaximize(): void
    close(): void
    setFullScreen(flag: boolean): void
    toggleFullScreen(): void
    isMaximized(): Promise<boolean>
    isFullScreen(): Promise<boolean>
    popupMenu(template: MenuTemplate, position?: MenuPopupPosition): void
    popupApplicationMenu(position?: MenuPopupPosition): void
    popupApplicationSubmenu(menuId: string, position?: MenuPopupPosition): void
  }

  interface ElectronAPI {
    ipcRenderer: ElectronIpcRenderer
    commands: ElectronCommandAPI
    shell: ElectronShellAPI
    clipboard: ElectronClipboardAPI
    webFrame: ElectronWebFrameAPI
    webUtils: ElectronWebUtilsAPI
    updater: ElectronUpdaterAPI
    process: {
      platform: NodeJS.Platform
      arch?: string
      versions: Record<string, string>
      env: Record<string, string>
      resourcesPath?: string
      cwd?: string
    }
    paths: Partial<BootInfo['paths']>
    performance?: PerformanceBootInfo
    windowControl: ElectronWindowControlAPI
  }

  interface WindowPerformanceGate {
    recordSample(
      metric: string,
      unit: PerformanceSampleUnit,
      value: number,
      options?: {
        phase?: PerformancePhase
        metadata?: Record<string, unknown>
      }
    ): void
  }

  interface FileUtilsAPI {
    isFile(p: string): Promise<boolean>
    isDirectory(p: string): Promise<boolean>
    copy(src: string, dest: string): Promise<void>
    copyNew(src: string, dest: string): Promise<void>
    copyImageUnique(input: {
      outputDir: string
      baseName: string
      ext?: string
      srcPath: string
    }): Promise<{ filePath: string; fileName: string }>
    ensureDir(p: string): Promise<void>
    outputFile(p: string, data: string | Uint8Array): Promise<void>
    move(src: string, dest: string): Promise<void>
    stat(p: string): Promise<SerializedStat>
    writeFile(p: string, data: string | Uint8Array): Promise<void>
    writeFileNew(p: string, data: string | Uint8Array): Promise<void>
    saveImageUnique(input: {
      outputDir: string
      baseName: string
      ext?: string
      data: unknown
    }): Promise<{ filePath: string; fileName: string }>
    pickMoveDestination(defaultPath: string): Promise<string | null>
    readFile(p: string, encoding?: string): Promise<string | Uint8Array>
    readCompareFile(filePath: string): Promise<CompareFileReadResult>
    readComparePair(leftPath: string, rightPath: string): Promise<ComparePairReadResult>
    pickMarkdownFile(defaultPath?: string): Promise<string | null>
    pathExists(p: string): Promise<boolean>
    unlink(p: string): Promise<void>
    readdir(p: string): Promise<string[]>
    isExecutable(p: string): Promise<boolean>
    isChildOfDirectory(dir: string, child: string): boolean
    hasMarkdownExtension(filename: string): boolean
    isSamePathSync(a: string, b: string, isNormalized?: boolean): boolean
    isImageFile(p: string): Promise<boolean>
    MARKDOWN_INCLUSIONS: string[]
  }

  interface PathAPI {
    basename(path: string, ext?: string): string
    dirname(path: string): string
    extname(path: string): string
    join(...paths: string[]): string
    resolve(...paths: string[]): string
    relative(from: string, to: string): string
    isAbsolute(path: string): boolean
    normalize(path: string): string
    parse(path: string): { root: string; dir: string; base: string; ext: string; name: string }
    format(pathObject: {
      root?: string
      dir?: string
      base?: string
      ext?: string
      name?: string
    }): string
    sep: string
    delimiter: string
  }

  interface CommandExistsAPI {
    exists(name: string): Promise<boolean>
  }

  interface I18nUtilsAPI {
    loadTranslations(language: string): Promise<Record<string, unknown>>
  }

  interface RipgrepAPI {
    start(req: RipgrepRequest): Promise<RipgrepStartResult>
    cancel(searchId: string): void
    ack(searchId: string, batchId: number): void
    onMatch(handler: (payload: unknown) => void): () => void
    onProgress(handler: (payload: unknown) => void): () => void
    onDone(handler: (payload: unknown) => void): () => void
    onError(handler: (payload: unknown) => void): () => void
    onCancelled(handler: (payload: unknown) => void): () => void
  }

  interface UploaderAPI {
    uploadImage(req: unknown): Promise<unknown>
    testPicgoApp(picgoAppPath: string): Promise<string>
    pickPicgoAppPath(): Promise<string>
    testPiclist(req: PicListTestRequest): Promise<UploaderTestResult>
    checkPiclist(req: PicListTestRequest): Promise<PicListStatusResult>
    testCustomCli(req: CustomCliTestRequest): Promise<UploaderTestResult>
    pickExecutable(req?: PickExecutableRequest): Promise<string>
  }

  interface FontsAPI {
    list(): Promise<string[]>
  }

  interface AssetsRenameAPI {
    inspect(request: AssetsRenameInspectRequest): Promise<AssetsRenameInspectResult>
    execute(request: AssetsRenameExecuteRequest & { tabId?: string }): Promise<AssetsRenameExecuteResult>
    onTabsProbeRequest(listener: (requestId: string) => void): () => void
    respondTabsProbe(requestId: string, tabs: AssetsRenameOpenTabInput[]): void
  }

  interface CollapseStateAPI {
    load(pathname: string): Promise<CollapseStateRecordPayload | null>
    save(pathname: string, headings: CollapseHeadingRecordPayload[]): Promise<void>
    clear(pathname: string): Promise<void>
    /** Synchronous; only the window's unload handler may call it. */
    saveSync(pathname: string, headings: CollapseHeadingRecordPayload[]): boolean
    stage(pathname: string, headings: CollapseHeadingRecordPayload[]): Promise<void>
  }

  interface PdfPreviewAPI {
    generate(request: PdfPreviewGenerateRequest): Promise<PdfPreviewGenerateResponse>
    read(previewId: string): Promise<Uint8Array | null>
    save(request: PdfPreviewSaveRequest): Promise<PdfPreviewSaveResponse>
    prepareSave(request: PdfPreviewSaveRequest): Promise<PdfPreviewPrepareSaveResponse>
    commitSave(request: PdfPreviewCommitSaveRequest): Promise<PdfPreviewSaveResponse>
    cancel(): void
    release(previewId: string): void
    invalidate(reason: PdfPreviewInvalidateReason): void
    recordImageDimension(report: PdfImageDimensionReport): void
    resolveImageDimensions(request: PdfImageDimensionLookupRequest): Promise<Array<PdfResolvedImageDimension | null>>
  }

  interface DocumentIntelligenceAPI {
    indexWorkspace(rootPath: string | null): Promise<WorkspaceLinkIndexResult>
    refreshWorkspaceFile(pathname: string): Promise<void>
    indexDocument(pathname: string, markdown: string): Promise<void>
    removeDocument(pathname: string): Promise<void>
    getBacklinks(targetPath: string): Promise<MarkdownBacklink[]>
    getBrokenMarkdownLinks(): Promise<BrokenMarkdownLinksResult>
    getLinkCandidates(sourcePath: string, pathnames: string[]): Promise<MarkdownLinkCandidate[]>
    searchWorkspaceLinkCandidates(sourcePath: string, query: string): Promise<MarkdownLinkCandidate[]>
    prepareRenameRepair(request: PrepareRenameRepairRequest): Promise<RenameRepairPlan>
    applyRenameRepair(request: ApplyRenameRepairRequest): Promise<ApplyRenameRepairResult>
    createSnapshot(request: LocalHistoryCreateRequest): Promise<LocalHistoryEntry>
    listSnapshots(filePath: string): Promise<LocalHistoryEntry[]>
    getSnapshot(filePath: string, id: string): Promise<LocalHistorySnapshot | null>
    deleteSnapshot(filePath: string, id: string): Promise<boolean>
    renameSnapshot(request: LocalHistoryRenameRequest): Promise<LocalHistoryEntry>
    restoreSnapshot(request: LocalHistoryRestoreRequest): Promise<LocalHistorySnapshot>
    moveHistoryPath(request: MoveHistoryPathRequest): Promise<number>
    pruneHistory(): Promise<LocalHistoryPruneResult>
  }

  interface OrphanImagesAPI {
    scan(request: OrphanImageScanRequest): Promise<OrphanImageScanResult>
    trash(request: OrphanImageTrashRequest): Promise<OrphanImageTrashResult>
  }

  interface BatchReplaceAPI {
    validatePattern(
      options: Pick<
        BatchReplaceSearchOptions,
        'query' | 'replacement' | 'isCaseSensitive' | 'isWholeWord' | 'isRegexp'
      >
    ): Promise<BatchReplacePatternValidation>
    preview(request: BatchReplacePreviewRequest): Promise<BatchReplacePreviewResult>
    apply(request: BatchReplaceApplyRequest): Promise<BatchReplaceApplyResult>
    cancel(planId: string): Promise<boolean>
  }

  interface HtmlExportAPI {
    inspect(request: HtmlExportInspectRequest): Promise<HtmlExportInspectResult>
  }

  interface BatchExportAPI {
    scan(dirPath: string): Promise<BatchExportScanResult>
    start(request: BatchExportStartRequest): Promise<BatchExportResult>
    cancel(jobId: string): Promise<boolean>
    pickFolder(): Promise<string | null>
    pickOutputDir(defaultPath?: string): Promise<string | null>
    openOutputDir(dirPath: string): Promise<boolean>
    onProgress(listener: (progress: BatchExportProgress) => void): () => void
    onRenderRequest(listener: (request: BatchExportRenderRequest) => void): () => void
    respondRender(response: BatchExportRenderResponse): void
  }

  interface BookExportAPI {
    scan(dirPath: string): Promise<BookExportScanResult>
    pickFolder(): Promise<string | null>
    pickFiles(): Promise<BookExportFileEntry[]>
    pickSaveTarget(request: BookExportPickSaveRequest): Promise<string | null>
    start(request: BookExportStartRequest): Promise<BookExportResult>
    cancel(jobId: string): Promise<boolean>
    showItemInFolder(filePath: string): Promise<boolean>
    onProgress(listener: (progress: BookExportProgress) => void): () => void
    onRenderRequest(listener: (request: BookExportRenderRequest) => void): () => void
    respondRender(response: BookExportRenderResponse): void
  }

  interface WebClipperAPI {
    clip(request: WebClipperRequest): Promise<WebClipperResult>
  }

  interface CssSnippetsAPI {
    list(): Promise<CssSnippetItem[]>
    save(input: CssSnippetSaveInput): Promise<CssSnippetItem>
    toggle(id: string, enabled: boolean): Promise<CssSnippetItem | null>
    remove(id: string): Promise<boolean>
    openDir(): Promise<string>
    openFile(fileName: string): Promise<string>
    importTypora(): Promise<CssSnippetImportResult>
  }

  interface TemplatesAPI {
    list(): Promise<LocalTemplateEntry[]>
    read(fileName: string): Promise<string>
    openDir(): Promise<string>
  }

  interface ImageExportAPI {
    estimateLongPng(request: {
      html: string
      baseDir?: string | null
      options: ImageExportRequest['options']
    }): Promise<ImageExportEstimate>
    exportLongPng(request: ImageExportRequest): Promise<ImageExportResult>
  }

  interface ImageLocalizeAPI {
    localizeRemote(request: LocalizeRemoteImageRequest): Promise<LocalizeRemoteImageResult>
    readLocalForBase64(request: ReadLocalImageForBase64Request): Promise<ReadLocalImageForBase64Result>
    extractBase64(request: ExtractBase64ImageRequest): Promise<ExtractBase64ImageResult>
  }

  interface DocumentExportAPI {
    checkPandoc(): Promise<PandocStatusResult>
    run(request: DocumentExportRequest): Promise<DocumentExportResponse>
    onProgress(listener: (progress: DocumentExportProgress) => void): () => void
  }

  interface TextBundleAPI {
    pickAndImport(): Promise<TextBundleImportResult>
    importPath(request: TextBundleImportRequest): Promise<TextBundleImportResult>
  }

  interface CitationAPI {
    loadLibrary(request: CitationLoadRequest): Promise<CitationLibrarySnapshot>
    unwatch(): Promise<void>
    pickFile(request: CitationPickFileRequest): Promise<string>
    openDoi(request: CitationOpenDoiRequest): Promise<boolean>
    onLibraryUpdated(listener: (snapshot: CitationLibrarySnapshot) => void): () => void
  }

  interface CliAPI {
    getStatus(options?: CliInstallOptions): Promise<CliInstallStatus>
    install(options?: CliInstallOptions): Promise<CliActionResult>
    uninstall(options?: CliInstallOptions): Promise<CliActionResult>
  }

  interface WorkspaceReadAPI {
    listMarkdown(): Promise<WorkspaceMarkdownListResult>
    readFile(relativePath: string): Promise<WorkspaceFileReadResult>
    checkRelativePaths(baseFilePath: string, relativePaths: string[]): Promise<Record<string, boolean>>
  }

  interface ViewStateAPI {
    getViewState(pathname: string, context?: ViewStateLoadContext): Promise<ViewStateRecord | null>
    saveViewState(pathname: string, input: ViewStateSaveInput): Promise<ViewStateRecord | null>
  }

  interface TagsTasksAPI {
    scan(request: TagsTasksScanRequest): Promise<TagsTasksScanResult>
    toggleTask(request: TaskToggleRequest): Promise<TaskToggleResult>
  }

  interface ReviewAnnotationsAPI {
    load(pathname: string, currentContent?: string): Promise<ReviewAnnotationDocumentRecord | null>
    save(
      pathname: string,
      annotations: ReviewAnnotation[],
      currentContent?: string
    ): Promise<ReviewAnnotationDocumentRecord | null>
    reanchor(pathname: string, currentContent: string): Promise<ReviewAnnotationDocumentRecord | null>
    clear(pathname: string): Promise<boolean>
    buildPrompt(
      annotations: ReviewAnnotation[],
      options?: ReviewPromptOptions
    ): Promise<ReviewPromptBuildResult>
  }

  interface ProcessShim {
    platform: NodeJS.Platform
    arch?: string
    versions: Record<string, string>
    env: Record<string, string>
    resourcesPath?: string
    cwd: () => string | undefined
    nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) => void
  }

  interface SidebarStateAPI {
    load(workspaceRoot?: string | null): Promise<SidebarWorkspaceStateEntry | null>
    save(
      workspaceRoot: string | null,
      input: SidebarWorkspaceStateSaveInput
    ): Promise<SidebarWorkspaceStateEntry | null>
    saveSync(workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput): boolean
    clear(workspaceRoot?: string | null): Promise<boolean>
  }

  interface GitAPI {
    probeRepo(dirPath?: string | null): Promise<GitRepoInfo>
    getStatus(dirPath?: string | null): Promise<GitStatusResult>
    showHead(filePath: string, dirPath?: string | null): Promise<GitHeadContentResult>
    invalidateCache(dirPath?: string | null): Promise<void>
    onHeadChanged(listener: (event: GitHeadChangedEvent) => void): () => void
  }

  interface AuthorshipAPI {
    load(pathname: string | null): Promise<AuthorshipSidecarRecord | null>
    save(pathname: string | null, input: AuthorshipSaveInput): Promise<AuthorshipSidecarRecord | null>
    saveSync(pathname: string | null, input: AuthorshipSaveInput): boolean
    clear(pathname: string | null, options?: AuthorshipClearOptions): Promise<boolean>
    exportReport(request: AuthorshipExportReportRequest): Promise<AuthorshipExportReportResult>
  }

  interface LanguageToolAPI {
    checkText(request: LanguagetoolCheckRequest): Promise<LanguagetoolCheckResponse>
    testConnection(
      request: LanguagetoolTestConnectionRequest
    ): Promise<LanguagetoolTestConnectionResponse>
  }

  interface PreflightAPI {
    checkLocalTargets(
      request: PreflightLocalTargetCheckRequest
    ): Promise<PreflightLocalTargetCheckResult>
    loadGlossary(
      request: PreflightLoadGlossaryRequest
    ): Promise<PreflightLoadGlossaryResult>
  }

  interface DocumentEncryptionAPI {
    encryptDocument(request: EncryptDocumentRequest): Promise<EncryptDocumentResult>
    unlockDocument(request: UnlockDocumentRequest): Promise<UnlockDocumentResult>
    changePassword(request: ChangePasswordRequest): Promise<EncryptionActionResult>
    removeEncryption(request: RemoveEncryptionRequest): Promise<EncryptionActionResult>
    lockDocument(request: LockDocumentRequest): Promise<boolean>
  }

  interface DiagramCliAPI {
    probe(request: DiagramCliProbeRequest): Promise<DiagramCliProbeResult>
    render(request: DiagramCliRenderRequest): Promise<DiagramCliRenderResponse>
  }

  interface TypstExportAPI {
    probe(refresh?: boolean): Promise<TypstCliProbeResult>
    exportPdf(request: TypstPdfExportRequest): Promise<TypstPdfExportResponse>
  }

  interface BlogPublishAPI {
    saveToken(platform: BlogPublishPlatform, token: string): Promise<BlogTokenSaveResult>
    clearToken(platform: BlogPublishPlatform): Promise<{ ok: boolean }>
    getTokenStatus(platform: BlogPublishPlatform): Promise<BlogTokenStatus>
    pushDraft(request: BlogDraftPushRequest): Promise<BlogDraftPushResult>
  }

  interface Window {
    electron: ElectronAPI
    fileUtils: FileUtilsAPI
    path: PathAPI
    commandExists: CommandExistsAPI
    i18nUtils: I18nUtilsAPI
    ripgrep: RipgrepAPI
    uploader: UploaderAPI
    documentIntelligence: DocumentIntelligenceAPI
    orphanImages: OrphanImagesAPI
    batchReplace: BatchReplaceAPI
    collapseState: CollapseStateAPI
    reviewAnnotations: ReviewAnnotationsAPI
    pdfPreview: PdfPreviewAPI
    fonts: FontsAPI
    assetsRename: AssetsRenameAPI
    htmlExport: HtmlExportAPI
    batchExport: BatchExportAPI
    bookExport: BookExportAPI
    webClipper: WebClipperAPI
    cssSnippets: CssSnippetsAPI
    templates: TemplatesAPI
    imageExport: ImageExportAPI
    imageLocalize: ImageLocalizeAPI
    imageAssets?: ImageAssetsAPI
    documentExport: DocumentExportAPI
    textBundle: TextBundleAPI
    citation: CitationAPI
    cli: CliAPI
    workspaceRead: WorkspaceReadAPI
    viewState: ViewStateAPI
    tagsTasks: TagsTasksAPI
    sidebarState: SidebarStateAPI
    git: GitAPI
    authorship: AuthorshipAPI
    languagetool: LanguageToolAPI
    documentEncryption: DocumentEncryptionAPI
    preflight: PreflightAPI
    linkRefactor: LinkRefactorAPI
    wordGoal: WordGoalAPI
    inlineReview?: InlineReviewAPI
    diagramCli: DiagramCliAPI
    markdownEmbed: MarkdownEmbedAPI
    typstExport: TypstExportAPI
    blogPublish: BlogPublishAPI
    lightboxRedact?: LightboxRedactAPI
    codeRun?: CodeRunAPI
    liveLinks?: LiveLinksAPI
    workspaceIndex?: WorkspaceIndexAPI
    workspaceExt?: WorkspaceExtAPI
    nativeOcr?: NativeOcrAPI
    preflightExt?: PreflightExtAPI
    outlineStudio?: OutlineStudioAPI
    process: ProcessShim
    rgPath: string
    __inkivaPerformanceGate?: WindowPerformanceGate
    __inkivaPreloadReady?: boolean
    __inkivaPreloadErrors?: Array<{ key: string; message: string; stack?: string }>
    // Set by the legacy editor store at runtime; consumed by muya internals.
    DIRNAME: string
    inkiva?: {
      env?: { windowId: number; [key: string]: unknown }
      initialState?: {
        codeFontFamily?: string | null
        codeFontSize?: string | null
        hideScrollbar?: boolean
        theme?: string | null
        titleBarStyle?: string | null
        [key: string]: unknown
      }
      paths?: { ripgrepBinaryPath?: string; [key: string]: unknown }
      [key: string]: unknown
    }
  }
}

export {}
