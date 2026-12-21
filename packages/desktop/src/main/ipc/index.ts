import { registerBootInfo } from './bootInfo'
import { registerFsHandlers } from './fs'
import { registerPathHandlers } from './paths'
import { registerWindowHandlers } from './window'
import { registerCmdHandlers } from './cmd'
import { registerI18nHandlers } from './i18n'
import { registerPerformanceHandlers } from './performance'
import { registerCollapseStateHandlers } from './collapseState'
import { registerViewStateHandlers } from './viewState'
import { registerSidebarStateHandlers } from './sidebarState'
import { registerWorkspaceReadHandlers } from './workspaceRead'
import { registerRecoveryHandlers } from './recovery'
import { registerInkivaBenchHandlers } from './inkivaBench'

let coreHandlersRegistered = false
let deferredHandlersRegistered = false
let deferredLoadPromise: Promise<void> | null = null

/**
 * Registers the minimal startup-essential IPC handlers needed to paint the
 * editor shell, read workspace files, restore state, and report performance.
 * Heavy feature/export/OCR/grammar modules are intentionally excluded.
 */
export const registerCoreIpcHandlers = (): void => {
  if (coreHandlersRegistered) return
  coreHandlersRegistered = true
  registerBootInfo()
  registerFsHandlers()
  registerPathHandlers()
  registerWindowHandlers()
  registerCmdHandlers()
  registerI18nHandlers()
  registerPerformanceHandlers()
  registerCollapseStateHandlers()
  registerViewStateHandlers()
  registerSidebarStateHandlers()
  registerWorkspaceReadHandlers()
  registerRecoveryHandlers()
  registerInkivaBenchHandlers()
}

/**
 * Lazily loads and registers all non-critical feature IPC handlers once the
 * first editor window becomes interactive. Concurrent early callers share the
 * same in-flight Promise readiness gate.
 */
export const registerDeferredIpcHandlers = (): Promise<void> => {
  if (deferredHandlersRegistered) return Promise.resolve()
  if (deferredLoadPromise) return deferredLoadPromise

  deferredLoadPromise = (async() => {
    const [
      ripgrep,
      uploader,
      fonts,
      shell,
      documentIntelligence,
      reviewAnnotation,
      pdfPreview,
      orphanImages,
      assetsRename,
      batchReplace,
      htmlExport,
      batchExport,
      cli,
      cssSnippets,
      imageExport,
      documentExport,
      textBundle,
      imageLocalize,
      templates,
      citation,
      tagsTasks,
      git,
      authorship,
      bookExport,
      preflight,
      webClipper,
      linkRefactor,
      wordGoal,
      diagramCli,
      languagetool,
      embed,
      typstExport,
      encryption,
      publishCopy,
      lightboxRedact,
      codeRun,
      liveLinks,
      workspaceIndex,
      workspaceExt,
      nativeOcr,
      preflightExt,
      outlineStudio,
      inlineReview
    ] = await Promise.all([
      import('./ripgrep'),
      import('./uploader'),
      import('./fonts'),
      import('./shell'),
      import('./documentIntelligence'),
      import('./reviewAnnotation'),
      import('./pdfPreview'),
      import('./orphanImages'),
      import('./assetsRename'),
      import('./batchReplace'),
      import('./htmlExport'),
      import('./batchExport'),
      import('./cli'),
      import('./cssSnippets'),
      import('./imageExport'),
      import('./documentExport'),
      import('./textBundle'),
      import('./imageLocalize'),
      import('./templates'),
      import('./citation'),
      import('./tagsTasks'),
      import('./git'),
      import('./authorship'),
      import('./bookExport'),
      import('./preflight'),
      import('./webClipper'),
      import('./linkRefactor'),
      import('./wordGoal'),
      import('./diagramCli'),
      import('./languagetool'),
      import('./embed'),
      import('./typstExport'),
      import('./encryption'),
      import('./publishCopy'),
      import('./lightboxRedact'),
      import('./codeRun'),
      import('./liveLinks'),
      import('./workspaceIndex'),
      import('./workspaceExt'),
      import('./nativeOcr'),
      import('./preflightExt'),
      import('./outlineStudio'),
      import('./inlineReview')
    ])

    ripgrep.registerRipgrepHandlers()
    uploader.registerUploaderHandlers()
    fonts.registerFontsHandlers()
    shell.registerShellHandlers()
    documentIntelligence.registerDocumentIntelligenceHandlers()
    reviewAnnotation.registerReviewAnnotationHandlers()
    pdfPreview.registerPdfPreviewHandlers()
    orphanImages.registerOrphanImagesHandlers()
    assetsRename.registerAssetsRenameHandlers()
    batchReplace.registerBatchReplaceHandlers()
    htmlExport.registerHtmlExportHandlers()
    batchExport.registerBatchExportHandlers()
    cli.registerCliHandlers()
    cssSnippets.registerCssSnippetsHandlers()
    imageExport.registerImageExportHandlers()
    documentExport.registerDocumentExportHandlers()
    textBundle.registerTextBundleHandlers()
    imageLocalize.registerImageLocalizeHandlers()
    templates.registerTemplatesHandlers()
    citation.registerCitationHandlers()
    tagsTasks.registerTagsTasksHandlers()
    git.registerGitHandlers()
    authorship.registerAuthorshipHandlers()
    bookExport.registerBookExportHandlers()
    preflight.registerPreflightHandlers()
    webClipper.registerWebClipperHandlers()
    linkRefactor.registerLinkRefactorHandlers()
    wordGoal.registerWordGoalHandlers()
    diagramCli.registerDiagramCliHandlers()
    languagetool.registerLanguageToolHandlers()
    embed.registerEmbedHandlers()
    typstExport.registerTypstExportHandlers()
    encryption.registerEncryptionHandlers()
    publishCopy.registerPublishCopyHandlers()
    lightboxRedact.registerLightboxRedactHandlers()
    codeRun.registerCodeRunHandlers()
    liveLinks.registerLiveLinksHandlers()
    workspaceIndex.registerWorkspaceIndexHandlers()
    workspaceExt.registerWorkspaceExtHandlers()
    nativeOcr.registerNativeOcrHandlers()
    preflightExt.registerPreflightExtHandlers()
    outlineStudio.registerOutlineStudioHandlers()
    inlineReview.registerInlineReviewHandlers()

    deferredHandlersRegistered = true
  })().catch((error: unknown) => {
    // Allow a retry if lazy loading fails transiently.
    deferredLoadPromise = null
    throw error
  })

  return deferredLoadPromise
}

export const areDeferredIpcHandlersRegistered = (): boolean => deferredHandlersRegistered

/**
 * Promise readiness gate ensuring early-arriving calls wait safely until
 * deferred IPC handlers finish registering.
 */
export const runWithDeferredIpcGate = async<T>(
  operation: () => T | Promise<T>,
  waitForReady: () => Promise<void> = registerDeferredIpcHandlers
): Promise<T> => {
  await waitForReady()
  return await operation()
}

export const registerSandboxIpcHandlers = (): void => {
  registerCoreIpcHandlers()
}
