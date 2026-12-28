import { ipcMain } from 'electron'
import log from 'electron-log'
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
import { registerAuthorshipHandlers } from './authorship'
import { registerWorkspaceReadHandlers } from './workspaceRead'
import { registerRecoveryHandlers } from './recovery'
import { registerInkivaBenchHandlers } from './inkivaBench'
import { DEFERRED_HANDLE_CHANNELS, DEFERRED_ON_CHANNELS } from './deferredChannels'

type HandleListener = Parameters<typeof ipcMain.handle>[1]
type OnListener = Parameters<typeof ipcMain.on>[1]

let coreHandlersRegistered = false
let deferredProxiesRegistered = false
let deferredHandlersRegistered = false
let deferredLoadPromise: Promise<void> | null = null

const proxiedHandleChannels = new Set<string>()
const proxiedOnListeners = new Map<string, OnListener>()
const capturedHandleHandlers = new Map<string, HandleListener>()
const capturedOnListeners = new Map<string, OnListener[]>()

/**
 * Registers lightweight lazy proxy dispatchers for every deferred IPC channel
 * before the first window is created. If a renderer invokes a deferred channel
 * before `StartupPhaseCoordinator.onEditorInteractive` fires, the proxy shares
 * the single `registerDeferredIpcHandlers()` Promise and forwards the call to
 * the real handler without ever throwing `No handler registered`.
 */
export const registerDeferredIpcProxies = (): void => {
  if (deferredProxiesRegistered || deferredHandlersRegistered) return
  deferredProxiesRegistered = true

  for (const channel of DEFERRED_HANDLE_CHANNELS) {
    proxiedHandleChannels.add(channel)
    ipcMain.handle(channel, async(event, ...args) => {
      await registerDeferredIpcHandlers()
      const realHandler = capturedHandleHandlers.get(channel)
      if (!realHandler) {
        throw new Error(`No handler registered for '${channel}'`)
      }
      return await realHandler(event, ...args)
    })
  }

  for (const channel of DEFERRED_ON_CHANNELS) {
    const proxyListener: OnListener = (event, ...args) => {
      void registerDeferredIpcHandlers()
        .then(() => {
          const listeners = capturedOnListeners.get(channel)
          if (!listeners || listeners.length === 0) return
          for (const realListener of listeners) {
            realListener(event, ...args)
          }
        })
        .catch((error: unknown) => {
          log.error(`Failed to dispatch deferred IPC event '${channel}':`, error)
        })
    }
    proxiedOnListeners.set(channel, proxyListener)
    ipcMain.on(channel, proxyListener)
  }
}

/**
 * Registers the minimal startup-essential IPC handlers needed to paint the
 * editor shell, read workspace files, restore state, report performance, and
 * install zero-overhead lazy proxies for deferred feature channels.
 * `authorship` stays in core because `AUTHORSHIP_CHANNELS.saveSync` is called
 * synchronously via `ipcRenderer.sendSync`.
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
  registerAuthorshipHandlers()
  registerWorkspaceReadHandlers()
  registerRecoveryHandlers()
  registerInkivaBenchHandlers()
  registerDeferredIpcProxies()
}

/**
 * Lazily loads and registers all non-critical feature IPC handlers once the
 * first editor window becomes interactive (or on first early call to a proxied
 * deferred channel). During the synchronous registration pass, each lazy proxy
 * is removed and replaced directly by the real handler with zero ongoing
 * wrapper overhead; in-flight early callers forward via the captured maps.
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
      imageAssets,
      templates,
      citation,
      tagsTasks,
      git,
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
      inlineReview,
      mediaDimension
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
      import('./imageAssets'),
      import('./templates'),
      import('./citation'),
      import('./tagsTasks'),
      import('./git'),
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
      import('./inlineReview'),
      import('./mediaDimension')
    ])

    const originalHandle = ipcMain.handle.bind(ipcMain)
    const originalOn = ipcMain.on.bind(ipcMain)

    const patchedHandle: typeof ipcMain.handle = (channel, listener) => {
      if (proxiedHandleChannels.has(channel)) {
        ipcMain.removeHandler(channel)
        proxiedHandleChannels.delete(channel)
      }
      capturedHandleHandlers.set(channel, listener)
      originalHandle(channel, listener)
    }

    const patchedOn: typeof ipcMain.on = (channel, listener) => {
      const existingProxy = proxiedOnListeners.get(channel)
      if (existingProxy) {
        ipcMain.removeListener(channel, existingProxy)
        proxiedOnListeners.delete(channel)
      }
      const list = capturedOnListeners.get(channel) ?? []
      list.push(listener)
      capturedOnListeners.set(channel, list)
      return originalOn(channel, listener)
    }

    ipcMain.handle = patchedHandle
    ipcMain.on = patchedOn
    try {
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
      imageAssets.registerImageAssetsHandlers()
      templates.registerTemplatesHandlers()
      citation.registerCitationHandlers()
      tagsTasks.registerTagsTasksHandlers()
      git.registerGitHandlers()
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
      mediaDimension.registerMediaDimensionHandlers()
    } finally {
      ipcMain.handle = originalHandle
      ipcMain.on = originalOn
    }

    deferredHandlersRegistered = true
  })().catch((error: unknown) => {
    // Allow a retry if lazy loading fails transiently.
    deferredLoadPromise = null
    throw error
  })

  return deferredLoadPromise
}

export const areDeferredIpcHandlersRegistered = (): boolean => deferredHandlersRegistered

export const registerSandboxIpcHandlers = (): void => {
  registerCoreIpcHandlers()
}
