import path from 'path'
import fsPromises from 'fs/promises'
import { execFile } from 'child_process'
import dayjs from 'dayjs'
import log from 'electron-log'
import { app, BrowserWindow, clipboard, dialog, nativeTheme, session, shell, ipcMain, webContents } from 'electron'
import type { BrowserWindowConstructorOptions } from 'electron'
import { isChildOfDirectory } from 'common/filesystem/paths'
import type { IUserPreferences } from '@shared/types/preferences'
import type { KeybindingPreferences } from '@shared/types/ipc'
import { setOrphanImagesContext } from '../ipc/orphanImages'
import type { BatchReplaceOpenTabInput } from '@shared/types/batchReplace'
import { setBatchReplaceContext } from '../ipc/batchReplace'
import { setDocumentExportCitationConfigProvider } from '../ipc/documentExport'
import { setTagsTasksContext } from '../ipc/tagsTasks'
import { setCodeRunContext } from '../ipc/codeRun'
import { isLinux, isOsx, isWindows } from '../config'
import parseArgs from '../cli/parser'
import { parseCliPathTarget } from '../cli/pathTarget'
import {
  consumeStdinTempFile,
  formatStdinErrorMessage,
  validateCliTextContent
} from '../cli/stdinInput'
import {
  MainWaitSessionManager,
  sendWaitCompletionError,
  type CliAdditionalData
} from '../cli/waitSession'
import { normalizeAndResolvePath } from '../filesystem'
import { normalizeMarkdownPath } from '../filesystem/markdown'
import { registerKeyboardListeners } from '../keyboard'
import { normalizeShortcutStyle } from '../keyboard/shortcutStyles'
import { selectTheme } from '../menu/actions/theme'
import { createDockMenu } from '../menu/templates'
import registerSpellcheckerListeners from '../spellchecker'
import { closeImagePathWatchers } from '../utils/imagePathAutoComplement'
import { disposeGitReadOnlyService } from '../ipc/git'
import { sharedLightboxRedactService } from '../lightboxRedact/lightboxRedactService'
import { readClipboardPngBuffer } from '../utils/clipboard'
import { onInternalChannel } from '../utils/internalIpc'
import { WindowType } from '../windows/base'
import EditorWindow from '../windows/editor'
import SettingWindow from '../windows/setting'
import type { BufferStoreState } from '../editorBufferStore/restore'
import { setLanguage, t } from '../i18n'
import { saveUnsavedFilesForUpdate } from '../menu/actions/file'
import { ShutdownCoordinator } from '../update/ShutdownCoordinator'
import { RendererUpdatePreflight } from '../update/RendererUpdatePreflight'
import { setAssetsRenameEditorWindowsProvider } from '../ipc/assetsRename'
import { MacReleaseChecker } from '../update/MacReleaseChecker'
import { E2EUpdateProvider, isE2EUpdateScenario } from '../update/E2EUpdateProvider'
import { UpdateManager } from '../update/UpdateManager'
import { WindowsUpdateProvider } from '../update/WindowsUpdateProvider'
import { ElectronUpdateCheckStore } from '../update/store'
import type { UpdateStatus } from '../update/types'
import OpenRequestCoordinator, { type OpenRequest } from '../session/openRequestCoordinator'
import { routeStartupOpenRequest } from '../session/startupOpenTarget'
import { canonicalPathKey } from '../session/pathCanonicalizer'
import {
  buildV2RestorePlan,
  createBlankRestorePlan,
  scopeV2RestorePlanToWindow,
  type RestorePlan
} from '../session/restorePlan'
import { migrateLegacyRecoveryStores } from '../session/recoveryMigration'
import { registerSessionV2IpcHandlers } from '../ipc/sessionV2'
import { SafeRestoreGuard } from '../session/safeRestoreGuard'
import { recoveryCenterSession } from '../session/recoveryCenter'
import {
  flushHotExitUntitledDrafts,
  resolveRecoveryCenterRestorePlan,
  validateScratchDirectory,
  type HotExitScratchDraft
} from '../session/hotExitScratch'
import { createSafeRestoreStore } from '../session/safeRestoreStore'
import {
  evaluateSafeRestoreStartup,
  markSafeRestoreStartupReady
} from '../session/safeRestoreStartup'
import { getNativeThemeSource, isDarkApplicationTheme } from './nativeTheme'
import { StartupPhaseCoordinator } from './startup'
import { resolveLiveTabTargetFromWindows, type LiveTabLookupManagerLike } from './liveTabTarget'
import { mainPerformance } from '../performance/runtime'
import { createRemoteImageGuard, type RemoteImageGuard } from '../remoteImageGuard'
import { setMediaDimensionRemoteImageGuard } from '../media/mediaDimensionCache'
import { registerLocalMediaProtocol } from '../protocol/localMediaProtocol'
import { setImageLocalizeContext } from '../ipc/imageLocalize'
import { cleanupStaleTempImageDirs, setImageAssetsContext } from '../ipc/imageAssets'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { setWebClipperContext } from '../webClipper/webClipperService'
import { setLanguageToolContext } from '../ipc/languagetool'
import { setPublishCopyContext } from '../ipc/publishCopy'
import { MainBridgeRuntime } from '../bridge'
import { registerDeferredIpcHandlers } from '../ipc'
import type Accessor from './accessor'
import type WindowManager from './windowManager'

interface CliArgs {
  _: string[]
  [flag: string]: unknown
}

interface PathInfo {
  isDir: boolean
  path: string
  line?: number
  column?: number
}

const DEFAULT_LANGUAGE = 'zh-CN'

type UpdateNotificationType = 'primary' | 'error' | 'warning' | 'info'

interface UpdateNotificationOptions {
  time: number
  title: string
  message: string
  type: UpdateNotificationType
  dedupeKey?: string
}

const UPDATE_NOTIFICATION_TIME = {
  checking: 5000,
  upToDate: 5000,
  disabled: 7000
} as const

class App {
  private _accessor: Accessor
  private _args: CliArgs
  private _openRequestCoordinator: OpenRequestCoordinator
  private _startupOpenTarget: EditorWindow | null
  private _windowManager: WindowManager
  private _themeListenerRegistered: boolean
  private _updateManager: UpdateManager | null = null
  private _updatePreflight: RendererUpdatePreflight
  private readonly _updatePlatform: NodeJS.Platform
  private _backgroundUpdateCheckScheduled: boolean
  private _deferredStartupScheduled: boolean
  private _startupStarted: boolean
  private _startupCompleted: boolean
  private _startupCoordinator: StartupPhaseCoordinator
  private _safeRestoreGuard: SafeRestoreGuard
  private _safeRestoreAttemptSessionId: string | null
  private _waitSessionManager: MainWaitSessionManager
  private _remoteImageGuard: RemoteImageGuard | null = null
  private _bridgeRuntime: MainBridgeRuntime

  /**
   * @param accessor The application accessor for application instances.
   * @param args Parsed application arguments.
   */
  constructor(accessor: Accessor, args: Partial<CliArgs>) {
    this._accessor = accessor
    this._args = (args as CliArgs) || ({ _: [] } as CliArgs)
    this._windowManager = this._accessor.windowManager
    this._openRequestCoordinator = new OpenRequestCoordinator({
      dispatch: (request) => this._dispatchOpenRequest(request)
    })
    this._startupOpenTarget = null
    this._updatePreflight = new RendererUpdatePreflight()
    this._backgroundUpdateCheckScheduled = false
    this._deferredStartupScheduled = false
    this._startupStarted = false
    this._startupCompleted = false
    this._startupCoordinator = new StartupPhaseCoordinator({
      documentEditableTimeoutMs: 10000,
      onDocumentEditableTimeout: () => {
        log.error('First document did not become editable within the startup budget')
      }
    })
    this._safeRestoreGuard = new SafeRestoreGuard(
      createSafeRestoreStore(this._accessor.paths.userDataPath)
    )
    this._safeRestoreAttemptSessionId = null
    this._waitSessionManager = new MainWaitSessionManager()
    this._bridgeRuntime = new MainBridgeRuntime({
      userDataPath: this._accessor.paths.userDataPath,
      getWorkspaces: () => this._getActiveBridgeWorkspaces(),
      resolveLiveTabTarget: (fileReal) => this._resolveLiveTabTarget(fileReal),
      isTrustedEditorSender: (wcId) => this._isTrustedEditorSender(wcId),
      isEncryptedPath: (fileReal) => documentEncryptionSessions.isEncryptedPath(fileReal),
      onError: (err, source) => {
        log.error(`[ai.bridge] ${source}:`, err)
      }
    })
    this._windowManager.on('tabClosed', (_windowId, pathname) => {
      const key = canonicalPathKey(pathname)
      if (key) {
        this._waitSessionManager.markFileClosed(key)
      }
    })
    this._windowManager.on('windowClosed', (windowId) => {
      this._waitSessionManager.markWindowClosed(windowId, (fileKey) =>
        this._isFileKeyOpenInAnyWindow(fileKey)
      )
    })
    this._accessor.shutdownCoordinator = new ShutdownCoordinator({
      getEditorWindows: () =>
        this._windowManager.getWindowsByType(WindowType.EDITOR).map(({ id }) => ({ id })),
      getActiveEditorId: () => this._windowManager.getActiveEditorId(),
      requestUnsavedFiles: ({ id }) => {
        const win = this._windowManager.getBrowserWindow(id)
        if (!win) return Promise.reject(new Error(`Editor window ${id} is unavailable`))
        return this._updatePreflight.request(win)
      },
      saveDirtyFiles: async({ id }, files) => {
        const win = this._windowManager.getBrowserWindow(id)
        if (!win) return false

        const { response } = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [t('update.later'), t('update.saveAndRestart')],
          defaultId: 1,
          cancelId: 0,
          noLink: true,
          message: t('update.saveRequired'),
          detail: files.map(({ filename }) => filename).join('\n')
        })
        if (response !== 1) return false
        return saveUnsavedFilesForUpdate(win, files)
      }
    })
    const e2eUpdatePlatform = process.env.INKIVA_E2E_UPDATE_PLATFORM
    const updatePlatform =
      e2eUpdatePlatform === 'win32' || e2eUpdatePlatform === 'darwin'
        ? e2eUpdatePlatform
        : process.platform
    this._updatePlatform = updatePlatform
    // UpdateManager is lazily instantiated on onEditorInteractive or on the
    // first user-triggered update action to keep cold boot minimal.
    this._updateManager = null
    // this.launchScreenshotWin = null // The window which call the screenshot.
    // this.shortcutCapture = null

    // Initialize main process language
    this._initializeLanguage()
    this._listenForIpcMain()
    // Initialize theme listener
    this._themeListenerRegistered = false
  }

  /**
   * The entry point into the application.
   */
  init(): void {
    app.on('second-instance', (_event, argv, workingDirectory, additionalData) => {
      void this._handleSecondInstance(argv, workingDirectory, additionalData)
    })

    app.on('will-quit', () => {
      disposeGitReadOnlyService()
      void this._bridgeRuntime.dispose()
      void sharedLightboxRedactService.clearAllBackups()
      this._waitSessionManager.completeAll('app-quit', 0)
    })

    app.on('open-file', this.openFile) // macOS only

    if (isOsx && process.env.INKIVA_E2E_BACKGROUND === '1') {
      app.dock?.hide()
    }

    void app.whenReady().then(() => this.ready())

    app.on('window-all-closed', () => {
      closeImagePathWatchers()
      disposeGitReadOnlyService()
      void sharedLightboxRedactService.clearAllBackups()
      this._windowManager.closeWatcher()
      if (!isOsx) {
        app.quit()
      }
    })

    app.on('activate', () => {
      // macOS only
      // On OS X it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (this._windowManager.windowCount === 0) {
        if (!this._startupStarted || !this._startupCompleted) {
          this.ready()
        } else {
          this._createEditorWindow()
        }
      }
    })

    // Prevent to load webview and opening links or new windows via HTML/JS.
    app.on('web-contents-created', (_event, contents) => {
      contents.on('will-attach-webview', (event) => {
        event.preventDefault()
      })
      contents.on('will-navigate', (event) => {
        event.preventDefault()
      })
      contents.setWindowOpenHandler(() => {
        return { action: 'deny' }
      })
      contents.once('destroyed', () => {
        this._remoteImageGuard?.clearWebContents(contents.id)
      })
    })
  }

  /**
   * Initialize main process language from preferences
   */
  private async _initializeLanguage(): Promise<void> {
    try {
      let currentLanguage = this._accessor.preferences.getItem<string>('language')

      // Keep the private build's first-run language deterministic. Existing
      // user preferences are still respected because this fallback is only
      // used when the preference is missing or empty.
      if (!currentLanguage) {
        currentLanguage = DEFAULT_LANGUAGE
        this._accessor.preferences.setItem('language', currentLanguage)
        log.info(`No language preference found; using default: ${currentLanguage}`)
      }

      setLanguage(currentLanguage)
      log.info(`Main process language initialized to: ${currentLanguage}`)
    } catch (error) {
      log.error('Failed to initialize main process language:', error)
      setLanguage(DEFAULT_LANGUAGE)
    }
  }

  async getScreenshotFileName(): Promise<string> {
    const screenshotFolderPath = (await this._accessor.dataCenter.getItem(
      'screenshotFolderPath'
    )) as string
    const fileName = `${dayjs().format('YYYY-MM-DD-HH-mm-ss')}-screenshot.png`
    return path.join(screenshotFolderPath, fileName)
  }

  ready = (): void => {
    if (this._startupStarted) return
    this._startupStarted = true
    registerLocalMediaProtocol()
    mainPerformance.mark('electron_ready', {
      phase: 'startup'
    })
    this._openRequestCoordinator.beginRestore()

    const { _args: args } = this
    const { preferences, editorBufferStore, sessionManifestStore, draftStore } = this._accessor

    if (!this._remoteImageGuard) {
      this._remoteImageGuard = createRemoteImageGuard({
        getBlockRemoteImages: () => Boolean(preferences.getItem<boolean>('blockRemoteImages')),
        getPageUrl: (wcId) => webContents.fromId(wcId)?.getURL()
      })
      this._remoteImageGuard.attachToSession(session.defaultSession)
      setMediaDimensionRemoteImageGuard(this._remoteImageGuard)
      ipcMain.on('mt::remote-image-guard-set-active-tab', (event, tabId: unknown) => {
        this._remoteImageGuard?.setActiveTab(event.sender.id, typeof tabId === 'string' ? tabId : null)
      })
      ipcMain.on(
        'mt::remote-image-guard-set-tab-allowed',
        (event, payload: { tabId?: unknown, allowed?: unknown } | undefined) => {
          if (payload && typeof payload.tabId === 'string') {
            this._remoteImageGuard?.setTabAllowed(event.sender.id, payload.tabId, Boolean(payload.allowed))
          }
        }
      )
      ipcMain.on('mt::remote-image-guard-revoke-tab', (event, tabId: unknown) => {
        if (typeof tabId === 'string') {
          this._remoteImageGuard?.revokeTab(event.sender.id, tabId)
        }
      })
    }

    // Initialize language settings
    const { startUpAction, defaultDirectoryToOpen, theme, language } = preferences.getAll()
    const followSystemTheme = preferences.getItem<boolean>('followSystemTheme')
    const lastOpenedFolder = preferences.getItem<string>('lastOpenedFolder')
    const lightModeTheme = preferences.getItem<string>('lightModeTheme')
    const darkModeTheme = preferences.getItem<string>('darkModeTheme')

    if (language) {
      setLanguage(language)
    }

    const initialPaths = this._collectOpenPaths(args._, process.cwd(), true)
    if (initialPaths.length) {
      this._openRequestCoordinator.enqueue({
        source: 'argv',
        newWindow: !!args['--new-window'],
        paths: initialPaths
      })
    }

    const initialWait = Boolean(args['--wait'])
    const initialStdinTempPath =
      typeof args.__stdinTempPath === 'string' ? args.__stdinTempPath : null
    let initialDraftContent: string | null =
      initialStdinTempPath !== null ? consumeStdinTempFile(initialStdinTempPath) : null
    let hasInitialDraft = initialDraftContent !== null
    const initialFromClipboard = !hasInitialDraft && Boolean(args['--from-clipboard'])

    // We should NOT restore the previous buffer or open a folder if the user just wants to double click to open a file
    let isRestorePathway = false
    if (!this._openRequestCoordinator.hasPendingPaths() && !hasInitialDraft && !initialFromClipboard) {
      const hotExitEnabled =
        this._accessor.preferences.getItem<boolean>('hotExitEnabled') === true
      if (startUpAction === 'restoreAll') {
        // Restore based off the previous buffer
        isRestorePathway = true
      } else if (startUpAction === 'blank' && hotExitEnabled) {
        // Hot Exit keeps unsaved drafts inside internal recovery storage; resume
        // them on launch even if the startup action was set to blank.
        isRestorePathway = true
      } else if (startUpAction === 'folder' && defaultDirectoryToOpen) {
        if (hotExitEnabled) {
          isRestorePathway = true
        }
        const info = normalizeMarkdownPath(defaultDirectoryToOpen)
        if (info) {
          this._openRequestCoordinator.enqueue({
            source: 'startup-preference',
            newWindow: false,
            paths: [info as PathInfo]
          })
        }
      } else if (startUpAction === 'openLastFolder' && lastOpenedFolder) {
        if (hotExitEnabled) {
          isRestorePathway = true
        }
        const info = normalizeMarkdownPath(lastOpenedFolder)
        if (info) {
          this._openRequestCoordinator.enqueue({
            source: 'startup-preference',
            newWindow: false,
            paths: [info as PathInfo]
          })
        }
      } else if (hotExitEnabled) {
        isRestorePathway = true
      }
    }

    let useSafeRestore = false
    this._safeRestoreAttemptSessionId = null
    if (isRestorePathway) {
      const safeRestoreDecision = evaluateSafeRestoreStartup(this._safeRestoreGuard, true)
      useSafeRestore = safeRestoreDecision.useSafeRestore
      this._safeRestoreAttemptSessionId = safeRestoreDecision.attemptSessionId
    }

    if (isRestorePathway) {
      this._startupCoordinator.beginRestoring()
    }
    this._startupCoordinator.onEditorInteractive(() => {
      if (this._deferredStartupScheduled) return
      this._deferredStartupScheduled = true
      this._scheduleBackgroundUpdateCheck()
      this._getUpdateManager()
      registerSpellcheckerListeners({ preferences: this._accessor.preferences })
      if (isOsx) {
        app.dock?.setMenu(createDockMenu())
      } else if (isWindows) {
        app.setJumpList([
          {
            type: 'recent'
          },
          {
            type: 'tasks',
            items: [
              {
                type: 'task',
                title: 'New Window',
                description: 'Opens a new window',
                program: process.execPath,
                args: '--new-window',
                iconPath: process.execPath,
                iconIndex: 0
              }
            ]
          }
        ])
      }
      void registerDeferredIpcHandlers().catch((error: unknown) => {
        log.error('Failed to register deferred IPC handlers:', error)
      })
      void this._bridgeRuntime.start().catch((error: unknown) => {
        log.error('Failed to start ai.bridge local IPC service:', error)
      })
    })

    nativeTheme.themeSource = getNativeThemeSource({ followSystemTheme, theme })

    // Apply theme at startup if "Follow system theme" is enabled
    const isDarkTheme = isDarkApplicationTheme(theme)
    const systemIsDark = nativeTheme.shouldUseDarkColors

    if (followSystemTheme && isDarkTheme !== systemIsDark) {
      const newTheme = systemIsDark ? darkModeTheme : lightModeTheme
      log.info(
        `Following system theme at startup: ${newTheme} (system ${systemIsDark ? 'dark' : 'light'})`
      )
      selectTheme(newTheme)
    }

    onInternalChannel('broadcast-preferences-changed', (change: Partial<IUserPreferences>) => {
      if (change.shortcutStyle !== undefined) {
        this._applyShortcutStyle(change.shortcutStyle)
      }

      const nextPreferences = {
        ...preferences.getAll(),
        ...change
      }
      nativeTheme.themeSource = getNativeThemeSource(nextPreferences)

      // When followSystemTheme is enabled, immediately switch to match system
      if (change.followSystemTheme === true) {
        const systemIsDark = nativeTheme.shouldUseDarkColors
        const lightModeTheme = preferences.getItem<string>('lightModeTheme')
        const darkModeTheme = preferences.getItem<string>('darkModeTheme')
        const newTheme = systemIsDark ? darkModeTheme : lightModeTheme

        log.info(
          `followSystemTheme enabled, switching to: ${newTheme} (system ${systemIsDark ? 'dark' : 'light'})`
        )
        selectTheme(newTheme)
        preferences.setItem('theme', newTheme)
      }
      // When light/dark mode theme preferences change, apply immediately if following system
      if (
        preferences.getItem<boolean>('followSystemTheme') &&
        (change.lightModeTheme || change.darkModeTheme)
      ) {
        const systemIsDark = nativeTheme.shouldUseDarkColors

        // Get current values, but prefer the NEW values from the change event
        let lightModeTheme = preferences.getItem<string>('lightModeTheme')
        let darkModeTheme = preferences.getItem<string>('darkModeTheme')

        // If these preferences were just changed, use the new values from the change object
        if (change.lightModeTheme !== undefined) {
          lightModeTheme = change.lightModeTheme
        }
        if (change.darkModeTheme !== undefined) {
          darkModeTheme = change.darkModeTheme
        }

        const newTheme = systemIsDark ? darkModeTheme : lightModeTheme

        log.info(`Theme preference changed, applying: ${newTheme}`)
        selectTheme(newTheme)
        preferences.setItem('theme', newTheme)
      }
    })

    // Listen for system theme changes and auto-switch if enabled
    if (!this._themeListenerRegistered) {
      nativeTheme.on('updated', () => {
        const followSystemTheme = preferences.getItem<boolean>('followSystemTheme')
        const lightModeTheme = preferences.getItem<string>('lightModeTheme')
        const darkModeTheme = preferences.getItem<string>('darkModeTheme')

        if (followSystemTheme) {
          const systemIsDark = nativeTheme.shouldUseDarkColors
          const newTheme = systemIsDark ? darkModeTheme : lightModeTheme
          const currentTheme = preferences.getItem<string>('theme')

          // Only switch if the theme actually needs to change
          if (newTheme !== currentTheme) {
            log.info(
              `System theme changed, switching to: ${newTheme} (system ${systemIsDark ? 'dark' : 'light'})`
            )
            selectTheme(newTheme)
            preferences.setItem('theme', newTheme)
          }
        }
      })
      this._themeListenerRegistered = true
    }

    recoveryCenterSession.configure({
      safeMode: useSafeRestore,
      bufferStore: editorBufferStore,
      userDataPath: this._accessor.paths.userDataPath,
      manifestStore: sessionManifestStore,
      draftStore
    })

    const createWindow = async(): Promise<void> => {
      try {
        if (isRestorePathway) {
          // Create an empty, visible shell before touching recovery files. The
          // shell has no content yet, so the completed plan remains the only
          // source allowed to create restore tabs.
          const restoreEditor = this._createEditorWindow(null, [], [], {}, null, true)
          // Wait until the renderer shell has loaded (and the BrowserWindow has
          // been made visible) before touching recovery files. The restore
          // coordinator remains blocked, but recovery I/O cannot delay the
          // first shell frame.
          await restoreEditor.waitUntilReady()

          let restorePlan: RestorePlan
          try {
            // Idempotently migrate legacy V1 `<uuid>_editor_buffer_store.json`
            // files into V2 layout (legacy files stay strictly read-only).
            const migrationReport = await migrateLegacyRecoveryStores({
              editorBufferStorePath: editorBufferStore.editorBufferStorePath,
              manifestStore: sessionManifestStore,
              draftStore
            })
            for (const skipped of migrationReport.skippedSources) {
              log.warn(
                `Skipping legacy editor recovery source ${skipped.sourceId}: ${skipped.message}`
              )
            }
            for (const failed of migrationReport.failedSources) {
              log.error(
                `Legacy editor recovery migration failed for ${failed.sourceId}: ${failed.message}`
              )
            }

            restorePlan = await buildV2RestorePlan({
              manifestStore: sessionManifestStore,
              draftStore
            })
            for (const skippedSource of restorePlan.skippedSources) {
              log.warn(
                `Skipping editor recovery source ${skippedSource.filePath}: ${skippedSource.message}`
              )
            }
            const hotExitEnabled = preferences.getItem<boolean>('hotExitEnabled') === true
            const restoredWindowIds: string[] = []
            if (restorePlan.primarySource) {
              restoredWindowIds.push(restorePlan.primarySource.id)
            }

            // Keep argv/open-file requests queued until this plan has finished
            // loading its files into the shell. This prevents a queued request
            // from being overwritten by the eventual `load-state` message.
            await restoreEditor.applyRestorePlan(useSafeRestore ? createBlankRestorePlan() : restorePlan)

            // C2a: With Hot Exit enabled and multiple V2 windows, restore each
            // secondary window independently. Any secondary window that fails to
            // restore stays excluded from `restoredWindowIds` so its dirty drafts
            // remain visible in Recovery Center instead of being silently dropped.
            if (!useSafeRestore && hotExitEnabled && restorePlan.isV2 && restorePlan.sources.length > 1) {
              for (const secondarySource of restorePlan.sources.slice(1)) {
                const scopedPlan = scopeV2RestorePlanToWindow(restorePlan, secondarySource.id)
                if (!scopedPlan) continue
                try {
                  const secondaryEditor = this._createEditorWindow(null, [], [], {}, null, true)
                  await secondaryEditor.waitUntilReady()
                  await secondaryEditor.applyRestorePlan(scopedPlan)
                  restoredWindowIds.push(secondarySource.id)
                } catch (error) {
                  log.error(
                    `Failed to restore secondary V2 window ${secondarySource.id}; keeping drafts in recovery center:`,
                    error
                  )
                }
              }
            }

            recoveryCenterSession.setRestorePlan(
              resolveRecoveryCenterRestorePlan(restorePlan, {
                hotExitEnabled,
                useSafeRestore,
                restoredWindowIds
              }),
              {
                safeMode: useSafeRestore,
                bufferStore: editorBufferStore,
                userDataPath: this._accessor.paths.userDataPath,
                manifestStore: sessionManifestStore,
                draftStore
              }
            )
          } catch (error) {
            // Recovery is a best-effort feature. A scan, migration or merge
            // error must leave the already-visible shell usable.
            log.error('Failed to build startup restore plan:', error)
            restorePlan = createBlankRestorePlan()
            await restoreEditor.applyRestorePlan(createBlankRestorePlan())
          }
        } else if (this._openRequestCoordinator.hasPendingPaths() || hasInitialDraft || initialFromClipboard) {
          if (initialFromClipboard) {
            const clipRes = await this._readValidatedClipboardText()
            if (!clipRes.ok) {
              log.error(clipRes.errorMessage)
              process.stderr.write(`${clipRes.errorMessage}\n`)
              if (initialWait) {
                app.exit(1)
                return
              }
            } else {
              initialDraftContent = clipRes.content
              hasInitialDraft = true
            }
          }

          // Explicit startup/open-file request takes precedence over recovery.
          // Create the shell before clearing stale recovery files so cleanup
          // cannot delay first paint.
          const startupRequest = this._openRequestCoordinator.getFirstPendingRequest()
          const startupDirectory =
            startupRequest?.paths.find(({ isDir }) => isDir)?.path ?? null
          const startupFiles = (startupRequest?.paths ?? [])
            .filter(({ isDir }) => !isDir)
            .map(({ path: pathname }) => pathname)
          const trackedWindowIds: number[] = []

          if (startupFiles.length > 0 || startupDirectory) {
            const editor = this._createEditorWindow(startupDirectory, startupFiles)
            this._startupOpenTarget = editor
            editor.once('window-shell-visible', () => {
              editorBufferStore.clearBufferStoresWithAllSaved()
            })
            if (hasInitialDraft) {
              const draftEditor = this._createEditorWindow(null, [], [initialDraftContent ?? ''])
              if (initialWait && draftEditor.id != null) {
                trackedWindowIds.push(draftEditor.id)
              }
            }
          } else if (hasInitialDraft) {
            const draftEditor = this._createEditorWindow(null, [], [initialDraftContent ?? ''])
            draftEditor.once('window-shell-visible', () => {
              editorBufferStore.clearBufferStoresWithAllSaved()
            })
            if (initialWait && draftEditor.id != null) {
              trackedWindowIds.push(draftEditor.id)
            }
          } else if (this._windowManager.windowCount === 0) {
            this._createEditorWindow()
          }

          if (initialWait) {
            const fileKeys = startupFiles
              .map((p) => canonicalPathKey(p))
              .filter((k): k is string => Boolean(k))
            if (fileKeys.length > 0 || trackedWindowIds.length > 0) {
              this._waitSessionManager.registerSession({
                fileKeys,
                windowIds: trackedWindowIds,
                onComplete: () => app.quit()
              })
            }
          }
        } else {
          this._createEditorWindow()
        }
      } catch (error) {
        // Recovery is a best-effort feature. A scan, migration or merge error
        // must never prevent a normal blank editor from starting.
        log.error('Failed to build startup restore plan:', error)
        if (this._windowManager.windowCount === 0) this._createEditorWindow()
      } finally {
        this._openRequestCoordinator.completeRestore()
        this._startupCompleted = true
      }
    }

    // The native window background and the renderer's pre-mount appearance
    // are both derived from persisted preferences before the window is
    // created. Waiting for a Linux nativeTheme event only delays the first
    // shell and can still fall back to a timer when the event never arrives.
    // Theme changes continue to be handled by the listener registered above.
    void createWindow()

    // this.shortcutCapture = new ShortcutCapture()
    // if (process.env.NODE_ENV === 'development') {
    //   this.shortcutCapture.dirname = path.resolve(path.join(__dirname, '../../../node_modules/shortcut-capture'))
    // }
    // this.shortcutCapture.on('capture', async ({ dataURL }) => {
    //   const { screenshotFileName } = this
    //   const image = nativeImage.createFromDataURL(dataURL)
    //   const bufferImage = image.toPNG()

    //   if (this.launchScreenshotWin) {
    //     this.launchScreenshotWin.webContents.send('mt::screenshot-captured')
    //     this.launchScreenshotWin = null
    //   }

    //   try {
    //     // write screenshot image into screenshot folder.
    //     await fse.writeFile(screenshotFileName, bufferImage)
    //   } catch (err) {
    //     log.error(err)
    //   }
    // })
  }

  openFile = (event: Electron.Event, pathname: string): void => {
    event.preventDefault()
    const paths = this._collectOpenPaths([pathname], process.cwd())
    if (paths.length) {
      this._openRequestCoordinator.enqueue({
        source: 'open-file',
        newWindow: false,
        paths
      })
    } else if (this._startupCompleted) {
      this._windowManager.getActiveWindow()?.bringToFront()
    }
  }

  // --- private --------------------------------

  private async _handleSecondInstance(
    argv: string[],
    workingDirectory: string,
    additionalData: unknown
  ): Promise<void> {
    const args = parseArgs(argv.slice(1)) as CliArgs
    const cliData = (additionalData ?? {}) as CliAdditionalData
    const positionalArgs = (args._ ?? []).filter((item) => item !== '-')
    const paths = this._collectOpenPaths(positionalArgs, workingDirectory, true)
    const isWait = Boolean(cliData.wait ?? args['--wait'])
    const waitSocketPath = cliData.waitSocketPath

    let draftContent: string | null = null
    let hasDraftRequest = false
    if (cliData.stdinTempPath) {
      const consumed = consumeStdinTempFile(cliData.stdinTempPath)
      if (consumed !== null) {
        draftContent = consumed
        hasDraftRequest = true
      }
    } else if (cliData.fromClipboard || args['--from-clipboard']) {
      const clipRes = await this._readValidatedClipboardText()
      if (!clipRes.ok) {
        log.error(clipRes.errorMessage)
        if (waitSocketPath) {
          sendWaitCompletionError(waitSocketPath, 1)
        }
        return
      }
      draftContent = clipRes.content
      hasDraftRequest = true
    }

    if (isWait && waitSocketPath) {
      const fileKeys = paths
        .filter((p) => !p.isDir)
        .map((p) => canonicalPathKey(p.path))
        .filter((k): k is string => Boolean(k))
      const trackedWindowIds: number[] = []

      if (hasDraftRequest) {
        const draftEditor = this._openDraftContent(draftContent ?? '', true)
        if (draftEditor?.id != null) {
          trackedWindowIds.push(draftEditor.id)
        }
      }

      if (paths.length) {
        this._openRequestCoordinator.enqueue({
          source: 'second-instance',
          newWindow: !!args['--new-window'],
          paths
        })
      }

      this._waitSessionManager.registerSession({
        waitSocketPath,
        fileKeys,
        windowIds: trackedWindowIds
      })
      return
    }

    if (hasDraftRequest) {
      this._openDraftContent(draftContent ?? '', !!args['--new-window'])
    }

    if (paths.length) {
      this._openRequestCoordinator.enqueue({
        source: 'second-instance',
        newWindow: !!args['--new-window'],
        paths
      })
    } else if (!hasDraftRequest && this._startupCompleted) {
      this._windowManager.getActiveWindow()?.bringToFront()
    }
  }

  private _isFileKeyOpenInAnyWindow(fileKey: string): boolean {
    for (const { win } of this._windowManager.getWindowsByType(WindowType.EDITOR)) {
      if ((win as EditorWindow).hasPath(fileKey)) {
        return true
      }
    }
    return false
  }

  private async _readValidatedClipboardText(): Promise<
    { ok: true; hasContent: boolean; content: string } | { ok: false; errorMessage: string }
  > {
    const raw = await clipboard.readText()
    if (!raw) {
      return { ok: true, hasContent: false, content: '' }
    }
    const validated = validateCliTextContent(raw)
    if (!validated.ok) {
      return { ok: false, errorMessage: formatStdinErrorMessage(validated.errorCode) }
    }
    return { ok: true, hasContent: true, content: validated.content }
  }

  private _openDraftContent(content: string, newWindow: boolean): EditorWindow | null {
    if (!newWindow) {
      const activeEditor = this._windowManager.getActiveEditor() as EditorWindow | undefined
      if (activeEditor) {
        activeEditor.openUntitledTab(true, content)
        activeEditor.bringToFront()
        return activeEditor
      }
    }
    const editor = this._createEditorWindow(null, [], [content])
    editor.bringToFront()
    return editor
  }

  private _collectOpenPaths(
    pathnames: readonly string[],
    workingDirectory: string,
    ignoreApplicationPath: boolean = false
  ): PathInfo[] {
    const applicationPathKey = ignoreApplicationPath
      ? canonicalPathKey(path.resolve(app.getAppPath()))
      : null
    const result: PathInfo[] = []

    for (const pathname of pathnames) {
      if (!pathname || pathname.startsWith('--')) continue

      const parsedTarget = parseCliPathTarget(pathname, workingDirectory)
      if (applicationPathKey && canonicalPathKey(parsedTarget.filePath) === applicationPathKey) {
        continue
      }

      const info = normalizeMarkdownPath(parsedTarget.filePath)
      if (info) {
        result.push({
          ...(info as PathInfo),
          ...(parsedTarget.line ? { line: parsedTarget.line } : {}),
          ...(parsedTarget.column ? { column: parsedTarget.column } : {})
        })
      }
    }

    return result
  }

  private _dispatchOpenRequest(request: OpenRequest): void {
    const startupTarget = this._startupOpenTarget
    if (startupTarget) {
      this._startupOpenTarget = null
      routeStartupOpenRequest(startupTarget, request)
      return
    }

    this._openPathList(
      request.paths.map(({ isDir, path: pathname, line, column }) => ({
        isDir,
        path: pathname,
        ...(line ? { line } : {}),
        ...(column ? { column } : {})
      })),
      request.newWindow
    )
  }

  /**
   * Creates a new editor window.
   */
  private _createEditorWindow(
    rootDirectory: string | null = null,
    fileList: string[] = [],
    markdownList: string[] = [],
    options: Partial<BrowserWindowConstructorOptions> = {},
    bufferStoreInfo: {
      id: string
      filePath: string | null
      restoreBufferStores?: Array<{ id: string; filePath: string }>
      restoredState?: BufferStoreState
    } | null = null,
    deferInitialContent: boolean = false
  ): EditorWindow {
    const safeRestoreAttemptSessionId = this._safeRestoreAttemptSessionId
    this._safeRestoreAttemptSessionId = null
    const editor = new EditorWindow(this._accessor)
    editor.on('window-shell-visible', () => {
      this._startupCoordinator.markShellVisible()
    })
    editor.once('window-renderer-ready', () => {
      this._startupCoordinator.markRendererReady()
    })
    editor.once('window-interactive', () => {
      this._startupCoordinator.markDocumentEditable()
      markSafeRestoreStartupReady(this._safeRestoreGuard, safeRestoreAttemptSessionId)
    })
    if (rootDirectory) {
      this._accessor.preferences.setItems({ lastOpenedFolder: rootDirectory })
    }
    editor.createWindow(
      rootDirectory,
      fileList,
      markdownList,
      options,
      bufferStoreInfo,
      deferInitialContent
    )
    this._windowManager.add(editor)
    if (this._windowManager.windowCount === 1) {
      this._accessor.menu.setActiveWindow(editor.id!)
    }
    return editor
  }

  /**
   * Create a new setting window.
   */
  private _createSettingWindow(category?: string | null): void {
    const setting = new SettingWindow(this._accessor)
    setting.createWindow(category ?? null)
    this._windowManager.add(setting)
    if (this._windowManager.windowCount === 1) {
      this._accessor.menu.setActiveWindow(setting.id!)
    }
  }

  /**
   * Open the path list in the best window(s).
   *
   * @param pathsToOpen The path list to open.
   * @param openFilesInSameWindow Open all files in the same window with
   * the first directory and discard other directories.
   */
  private _openPathList(pathsToOpen: PathInfo[], openFilesInSameWindow: boolean = false): void {
    const { _windowManager } = this
    const openFilesInNewWindow = this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')

    const fileSet = new Map<string, string>()
    const fileOptionsByKey = new Map<string, { line?: number; column?: number }>()
    const directorySet = new Map<string, string>()
    for (const { isDir, path: pathname, line, column } of pathsToOpen) {
      const key = canonicalPathKey(pathname)
      if (!key) continue
      if (isDir) {
        if (!directorySet.has(key)) directorySet.set(key, pathname)
      } else {
        if (!fileSet.has(key)) fileSet.set(key, pathname)
        if (line && !fileOptionsByKey.has(key)) {
          fileOptionsByKey.set(key, { line, ...(column ? { column } : {}) })
        }
      }
    }

    // Existing directories and files are activated instead of creating a
    // second window/tab, including when the request came from --new-window.
    for (const [key, pathname] of directorySet) {
      const editor = _windowManager.findEditorWindowWithRoot(pathname)
      if (editor) {
        editor.bringToFront()
        directorySet.delete(key)
      }
    }
    for (const [key, pathname] of fileSet) {
      const editor = _windowManager.findEditorWindowWithPath(pathname)
      if (editor) {
        editor.openTab(pathname, fileOptionsByKey.get(key) ?? {}, true)
        editor.bringToFront()
        fileSet.delete(key)
      }
    }

    if (fileSet.size === 0 && directorySet.size === 0) {
      pathsToOpen.length = 0
      return
    }

    const directoriesToOpen: { rootDirectory: string | null; fileList: string[] }[] = Array.from(
      directorySet.values()
    ).map((dir) => ({
      rootDirectory: dir,
      fileList: []
    }))
    const filesToOpen = Array.from(fileSet.values())

    // Discard all directories except first one and add files.
    if (openFilesInSameWindow) {
      if (directoriesToOpen.length) {
        directoriesToOpen[0].fileList.push(...filesToOpen)
        directoriesToOpen.length = 1
      } else {
        directoriesToOpen.push({ rootDirectory: null, fileList: [...filesToOpen] })
      }
      filesToOpen.length = 0
    }

    // Find the best window(s) to open the files in.
    if (!openFilesInSameWindow && !openFilesInNewWindow) {
      const isFirstWindow = _windowManager.getActiveEditorId() === null

      // Prefer new directories
      for (let i = 0; i < directoriesToOpen.length; ++i) {
        const { fileList, rootDirectory } = directoriesToOpen[i]

        let breakOuterLoop = false
        for (let j = 0; j < filesToOpen.length; ++j) {
          const pathname = filesToOpen[j]
          if (isChildOfDirectory(rootDirectory ?? '', pathname)) {
            if (isFirstWindow) {
              fileList.push(...filesToOpen)
              filesToOpen.length = 0
              breakOuterLoop = true
              break
            }
            fileList.push(pathname)
            filesToOpen.splice(j, 1)
            --j
          }
        }

        if (breakOuterLoop) {
          break
        }
      }

      // Find for the remaining files the best window to open the files in.
      if (isFirstWindow && directoriesToOpen.length && filesToOpen.length) {
        const { fileList } = directoriesToOpen[0]
        fileList.push(...filesToOpen)
        filesToOpen.length = 0
      } else {
        const windowList = _windowManager.findBestWindowToOpenIn(filesToOpen)
        for (const item of windowList) {
          const { windowId, fileList } = item

          // File list is empty when all files are already opened.
          if (fileList.length === 0) {
            continue
          }

          if (windowId !== null) {
            const window = _windowManager.get(windowId) as EditorWindow | undefined
            if (window) {
              const hasLineOptions = fileList.some((p) => {
                const k = canonicalPathKey(p)
                return k ? fileOptionsByKey.has(k) : false
              })
              if (hasLineOptions) {
                window.openTabs(
                  fileList.map((p, index) => {
                    const k = canonicalPathKey(p)
                    return {
                      filePath: p,
                      selected: index === 0,
                      options: (k ? fileOptionsByKey.get(k) : undefined) ?? {}
                    }
                  })
                )
              } else {
                window.openTabsFromPaths(fileList)
              }
              window.bringToFront()
              continue
            }
            // else: fallthrough
          }
          const created = this._createEditorWindow(null, fileList)
          for (const p of fileList) {
            const k = canonicalPathKey(p)
            const opts = k ? fileOptionsByKey.get(k) : undefined
            if (opts?.line) {
              created.once('window-renderer-ready', () => {
                created.openTab(p, opts, true)
              })
            }
          }
        }
      }

      // Directores are always opened in a new window if not already opened.
      for (const item of directoriesToOpen) {
        const { rootDirectory, fileList } = item
        this._createEditorWindow(rootDirectory, fileList)
      }
    } else {
      // Open each file and directory in a new window.

      for (const pathname of filesToOpen) {
        this._createEditorWindow(null, [pathname])
      }

      for (const item of directoriesToOpen) {
        const { rootDirectory, fileList } = item
        this._createEditorWindow(rootDirectory, fileList)
      }
    }

    // Empty the file list
    pathsToOpen.length = 0
  }

  private _openSettingsWindow(category?: string | null): void {
    const settingWins = this._windowManager.getWindowsByType(WindowType.SETTINGS)
    if (settingWins.length >= 1) {
      // A setting window is already created
      const browserSettingWindow = settingWins[0].win.browserWindow!
      browserSettingWindow.webContents.send('settings::change-tab', category)
      if (isLinux) {
        browserSettingWindow.focus()
      } else {
        browserSettingWindow.moveTop()
      }
      return
    }
    this._createSettingWindow(category)
  }

  private _getEditorBrowserWindows(): BrowserWindow[] {
    return this._windowManager
      .getWindowsByType(WindowType.EDITOR)
      .map(({ win }) => win.browserWindow)
      .filter((win): win is BrowserWindow => win != null)
  }

  private _broadcastKeybindings(editorWindows: BrowserWindow[]): void {
    const keybindingMap = Object.fromEntries(this._accessor.keybindings.keys)
    for (const win of editorWindows) {
      win.webContents.send('mt::keybindings-response', keybindingMap)
    }
  }

  private _getKeybindingPreferences(): KeybindingPreferences {
    const { keybindings } = this._accessor
    return {
      defaultKeybindings: keybindings.getDefaultKeybindings(),
      userKeybindings: keybindings.getUserKeybindings(),
      shortcutStyle: keybindings.getShortcutStyle()
    }
  }

  private _applyShortcutStyle(style: unknown): void {
    const { keybindings, menu } = this._accessor
    const editorWindows = this._getEditorBrowserWindows()
    const changed = keybindings.setShortcutStyle(style, editorWindows)
    if (!changed) return

    menu.updateKeybindings()
    this._broadcastKeybindings(editorWindows)
  }

  private _createUpdateProvider():
    | E2EUpdateProvider
    | MacReleaseChecker
    | WindowsUpdateProvider
    | undefined {
    const scenario = process.env.INKIVA_E2E_UPDATE_SCENARIO
    if (isE2EUpdateScenario(scenario)) return new E2EUpdateProvider(scenario)
    if (isWindows) return new WindowsUpdateProvider()
    if (isOsx) return new MacReleaseChecker()
    return undefined
  }

  private _getUpdateManager(): UpdateManager {
    if (!this._updateManager) {
      this._updateManager = new UpdateManager({
        platform: this._updatePlatform,
        currentVersion: process.env.INKIVA_E2E_UPDATE_CURRENT_VERSION ?? app.getVersion(),
        provider: this._createUpdateProvider(),
        store: new ElectronUpdateCheckStore(),
        prepareRestart: () => this._accessor.shutdownCoordinator!.prepareUpdateInstall(),
        onStatusChanged: (status) => this._handleUpdateStatusChanged(status)
      })
    }
    return this._updateManager
  }

  private _scheduleBackgroundUpdateCheck(): void {
    if (this._backgroundUpdateCheckScheduled) return
    this._backgroundUpdateCheckScheduled = true
    const configuredDelay = process.env.INKIVA_E2E_UPDATE_BACKGROUND_DELAY_MS
    const parsedDelay = configuredDelay === undefined ? NaN : Number(configuredDelay)
    const delay = Number.isFinite(parsedDelay) && parsedDelay >= 0 ? parsedDelay : 5000
    setTimeout(() => {
      void this._getUpdateManager().checkForUpdate('background')
    }, delay)
  }

  private _broadcastUpdateStatus(status: UpdateStatus): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('mt::update-state-changed', status)
      }
    }
  }

  private _broadcastUpdateReopenCard(): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('mt::update-reopen-card')
      }
    }
  }

  private _handleUpdateStatusChanged(status: UpdateStatus): void {
    if (isE2EUpdateScenario(process.env.INKIVA_E2E_UPDATE_SCENARIO)) {
      const globalState = globalThis as typeof globalThis & {
        __inkiva_e2e_update_statuses__?: UpdateStatus[]
      }
      ;(globalState.__inkiva_e2e_update_statuses__ ??= []).push({ ...status })
    }
    this._accessor.menu.updateAutoUpdateStatus(status)
    this._broadcastUpdateStatus(status)
    if (status.state === 'checking' && status.checkSource === 'manual') {
      this._sendUpdateNotification({
        time: UPDATE_NOTIFICATION_TIME.checking,
        title: t('update.checking'),
        message: '',
        type: 'info',
        dedupeKey: 'update-check-status'
      })
    } else if (status.state === 'no-update' && status.checkSource === 'manual') {
      this._sendUpdateNotification({
        time: UPDATE_NOTIFICATION_TIME.upToDate,
        title: t('update.upToDate', { version: status.currentVersion }),
        message: '',
        type: 'info',
        dedupeKey: 'update-check-status'
      })
    }
  }

  private _getUpdateDialogWindow(): BrowserWindow | undefined {
    return (
      this._windowManager.getActiveEditor()?.browserWindow ??
      BrowserWindow.getFocusedWindow() ??
      undefined
    )
  }

  private _sendUpdateNotification(options: UpdateNotificationOptions): void {
    const target = this._getUpdateDialogWindow()
    if (target && !target.isDestroyed()) {
      target.webContents.send('mt::show-notification', options)
      return
    }

    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('mt::show-notification', options)
    }
  }

  private _showDisabledUpdateNotification(): void {
    this._sendUpdateNotification({
      time: UPDATE_NOTIFICATION_TIME.disabled,
      title: t('update.disabled'),
      message: '',
      type: 'info',
      dedupeKey: 'update-check-status'
    })
  }

  private async _handleManualUpdateCheck(): Promise<void> {
    const updateManager = this._getUpdateManager()
    const status = await updateManager.checkForUpdate('manual')
    switch (status.state) {
      case 'available':
        if (this._updatePlatform === 'win32') void updateManager.downloadUpdate()
        else if (this._updatePlatform === 'darwin') this._broadcastUpdateReopenCard()
        break
      case 'downloading':
      case 'ready':
      case 'error-recoverable':
        this._broadcastUpdateReopenCard()
        break
      case 'disabled':
        this._showDisabledUpdateNotification()
        break
      default:
        break
    }
  }

  private _listenForIpcMain(): void {
    registerKeyboardListeners()
    setDocumentExportCitationConfigProvider(() => ({
      enabled: Boolean(this._accessor.preferences.getItem<boolean>('bibtexPluginEnabled')),
      globalBibPath: this._accessor.preferences.getItem<string>('bibtexLibraryPath') ?? '',
      globalCslPath: this._accessor.preferences.getItem<string>('bibtexCslPath') ?? ''
    }))
    setImageLocalizeContext({
      getBlockRemoteImages: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('blockRemoteImages')),
      getFallbackImageFolder: () => {
        const raw = this._accessor.dataCenter.getItem('imageFolderPath')
        return typeof raw === 'string' ? raw : ''
      }
    })
    setImageAssetsContext({
      getUserDataPath: () => this._accessor.paths.userDataPath,
      getGlobalImageFolder: () => {
        const raw = this._accessor.dataCenter.getItem('imageFolderPath')
        return typeof raw === 'string' ? raw : ''
      }
    })
    void cleanupStaleTempImageDirs({}, {
      userDataPath: this._accessor.paths.userDataPath,
      globalImageFolder: ''
    }).catch(() => undefined)
    setWebClipperContext({
      getBlockRemoteImages: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('blockRemoteImages')),
      getFallbackAssetsDir: () => {
        const raw: unknown = this._accessor.dataCenter.getItem('imageFolderPath')
        if (typeof raw === 'string' && raw.trim()) return raw
        return path.join(this._accessor.paths.userDataPath, 'clipped-assets')
      }
    })
    setLanguageToolContext({
      getBlockRemoteImages: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('blockRemoteImages')),
      getPluginEnabled: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('languagetoolPluginEnabled'))
    })
    setPublishCopyContext({
      getBlockRemoteImages: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('blockRemoteImages')),
      getBlogPluginEnabled: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('blogPublishPluginEnabled'))
    })
    setCodeRunContext({
      getPluginEnabled: () =>
        Boolean(this._accessor.preferences.getItem<boolean>('codeRunPluginEnabled'))
    })
    setOrphanImagesContext({
      getOtherWindowOpenTabs: async(excludeScopeId) => {
        const { collectOtherWindowOpenTabs } = await import('../orphanImages/orphanImageService')
        return collectOtherWindowOpenTabs(
          this._windowManager.getWindowsByType(WindowType.EDITOR),
          (browserWin) => this._updatePreflight.request(browserWin as BrowserWindow),
          excludeScopeId,
          log
        )
      }
    })
    setAssetsRenameEditorWindowsProvider(() => this._getEditorBrowserWindows())
    const getOtherWindowUnsavedTabs = async(
      excludeScopeId?: number
    ): Promise<BatchReplaceOpenTabInput[]> => {
      const tabs: BatchReplaceOpenTabInput[] = []
      const editors = this._windowManager.getWindowsByType(WindowType.EDITOR)
      for (const { id, win } of editors) {
        const browserWin = win.browserWindow
        if (!browserWin || browserWin.isDestroyed()) continue
        if (excludeScopeId !== undefined && browserWin.webContents.id === excludeScopeId) {
          continue
        }
        try {
          const unsavedFiles = await this._updatePreflight.request(browserWin)
          for (const file of unsavedFiles) {
            if (!file.pathname) continue
            tabs.push({
              windowId: id,
              tabId: file.id,
              pathname: file.pathname,
              markdown: file.markdown,
              isSaved: false
            })
          }
        } catch (error) {
          log.warn(`Unable to query unsaved tabs for editor window ${id}:`, error)
        }
      }
      return tabs
    }
    setBatchReplaceContext({
      getShutdownCoordinator: () => this._accessor.shutdownCoordinator,
      getOtherWindowOpenTabs: getOtherWindowUnsavedTabs
    })
    setTagsTasksContext({
      getOtherWindowOpenTabs: getOtherWindowUnsavedTabs
    })

    // Handle language setting requests
    ipcMain.on('mt::get-current-language', (event) => {
      const { language } = this._accessor.preferences.getAll()
      event.reply('mt::current-language', language || DEFAULT_LANGUAGE)
    })

    ipcMain.on('app-create-editor-window', () => {
      this._createEditorWindow()
    })

    onInternalChannel('screen-capture', async(win: BrowserWindow) => {
      if (isOsx) {
        // Use macOs `screencapture` command line when in macOs system.
        const screenshotFileName = await this.getScreenshotFileName()
        execFile('screencapture', ['-i', '-c'], async(err) => {
          if (err) {
            log.error(err)
            return
          }
          // The renderer can no longer paste the clipboard bitmap via the
          // removed `document.execCommand('paste')`, so persist the capture to a
          // PNG and hand the path to the renderer to insert at the cursor.
          let savedPath = ''
          try {
            const bufferImage = await readClipboardPngBuffer(clipboard)
            // `screencapture` leaves the clipboard untouched when the user
            // cancels (Esc); skip so we don't insert a stale/empty image.
            if (bufferImage) {
              await fsPromises.writeFile(screenshotFileName, bufferImage)
              savedPath = screenshotFileName
            }
          } catch (writeErr) {
            log.error(writeErr)
          }
          if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send('mt::screenshot-captured', savedPath)
          }
        })
      } else {
        // TODO: Do nothing, maybe we'll add screenCapture later on Linux and Windows.
        // if (this.shortcutCapture) {
        //   this.launchScreenshotWin = win
        //   this.shortcutCapture.shortcutCapture()
        // }
      }
    })

    onInternalChannel('app-create-settings-window', (category?: string) => {
      this._openSettingsWindow(category)
    })

    onInternalChannel('app-open-file-by-id', (
      windowId: number,
      filePath: string,
      options: Record<string, unknown> = {}
    ) => {
      const openFilesInNewWindow =
        !options.navigationFragment &&
        this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, [filePath])
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openTab(filePath, options, true)
        }
      }
    })
    onInternalChannel('app-open-files-by-id', (windowId: number, fileList: string[]) => {
      const openFilesInNewWindow =
        this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, fileList)
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openTabsFromPaths(
            fileList
              .map((p) => normalizeMarkdownPath(p))
              .filter((i): i is PathInfo => i !== null && !i.isDir)
              .map((i) => i.path)
          )
        }
      }
    })

    onInternalChannel('app-open-markdown-by-id', (windowId: number, data: string) => {
      const openFilesInNewWindow =
        this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, [], [data])
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openUntitledTab(true, data)
        }
      }
    })

    onInternalChannel(
      'app-open-directory-by-id',
      (windowId: number, pathname: string, openInSameWindow: boolean) => {
        const { openFolderInNewWindow } = this._accessor.preferences.getAll()
        if (openInSameWindow || !openFolderInNewWindow) {
          const editor = this._windowManager.get(windowId) as EditorWindow | undefined
          if (editor) {
            editor.openFolder(pathname)
            return
          }
        }
        this._createEditorWindow(pathname)
      }
    )

    // --- renderer -------------------

    const checkForUpdates = (): void => {
      void this._handleManualUpdateCheck()
    }
    ipcMain.on('app-check-for-updates', checkForUpdates)
    ipcMain.on('mt::check-for-update', checkForUpdates)
    ipcMain.on('app-reopen-update-card', () => {
      this._broadcastUpdateReopenCard()
      this._broadcastUpdateStatus(this._getUpdateManager().status)
    })
    ipcMain.handle('mt::update-get-status', () =>
      this._updateManager?.status ?? {
        state: 'idle',
        currentVersion: process.env.INKIVA_E2E_UPDATE_CURRENT_VERSION ?? app.getVersion()
      }
    )
    ipcMain.on('mt::update-start-download', () => {
      void this._getUpdateManager().downloadUpdate()
    })
    ipcMain.on('mt::update-cancel-download', () => {
      void this._getUpdateManager().cancelDownload()
    })
    ipcMain.on('mt::update-retry', () => {
      void this._getUpdateManager().retryUpdate()
    })
    ipcMain.on('mt::restart-to-update', () => {
      void this._getUpdateManager().requestRestart()
    })
    ipcMain.on('mt::open-update-release', () => {
      void this._getUpdateManager().openUpdateRelease()
    })
    ipcMain.on('mt::update-preflight-response', (_event, requestId, files) => {
      this._updatePreflight.resolve(requestId, files)
    })

    ipcMain.on('mt::app-try-quit', () => {
      app.quit()
    })

    ipcMain.on('mt::open-file-by-window-id', (_e, windowId: number, filePath: string) => {
      const resolvedPath = normalizeAndResolvePath(filePath)
      const openFilesInNewWindow =
        this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, [resolvedPath])
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openTab(resolvedPath, {}, true)
        }
      }
    })

    ipcMain.on('mt::open-folder-by-window-id', (_e, windowId: number, folderPath: string) => {
      const resolvedPath = normalizeAndResolvePath(folderPath)
      ipcMain.emit('app-open-directory-by-id', windowId, resolvedPath)
    })

    ipcMain.on('mt::select-default-directory-to-open', async(e) => {
      const { preferences } = this._accessor
      const { defaultDirectoryToOpen } = preferences.getAll()
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) return

      const { filePaths } = await dialog.showOpenDialog(win, {
        defaultPath: defaultDirectoryToOpen,
        properties: ['openDirectory', 'createDirectory']
      })
      if (filePaths && filePaths[0]) {
        preferences.setItems({ defaultDirectoryToOpen: filePaths[0] })
      }
    })

    ipcMain.handle('mt::select-hot-exit-scratch-directory', async(e) => {
      const { preferences } = this._accessor
      const currentDir = preferences.getItem<string>('hotExitScratchDirectory') || ''
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) return { ok: false, canceled: true }

      const { filePaths, canceled } = await dialog.showOpenDialog(win, {
        defaultPath: currentDir || undefined,
        properties: ['openDirectory', 'createDirectory']
      })
      if (canceled || !filePaths?.[0]) {
        return { ok: false, canceled: true }
      }
      const chosen = filePaths[0]
      const validation = await validateScratchDirectory(chosen)
      if (!validation.ok) {
        return { ok: false, reason: validation.reason }
      }
      preferences.setItems({ hotExitScratchDirectory: validation.resolvedPath })
      return { ok: true, path: validation.resolvedPath }
    })

    ipcMain.handle(
      'mt::hot-exit-flush-untitled-drafts',
      async(_e, payload: { drafts?: HotExitScratchDraft[] } | undefined) => {
        const { preferences } = this._accessor
        if (preferences.getItem<boolean>('hotExitEnabled') !== true) {
          return { saved: [], skipped: [], errors: [] }
        }
        const scratchDir = preferences.getItem<string>('hotExitScratchDirectory') || ''
        if (!scratchDir.trim()) {
          return { saved: [], skipped: [], errors: [] }
        }
        const drafts = Array.isArray(payload?.drafts) ? payload.drafts : []
        return flushHotExitUntitledDrafts(scratchDir, drafts)
      }
    )

    ipcMain.on('mt::open-setting-window', (_e, category?: unknown) => {
      this._openSettingsWindow(typeof category === 'string' && category ? category : undefined)
    })

    ipcMain.on('mt::make-screenshot', (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      ipcMain.emit('screen-capture', win)
    })

    ipcMain.on('mt::request-keybindings', (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) return
      const { keybindings } = this._accessor
      // Convert map to object
      win.webContents.send('mt::keybindings-response', Object.fromEntries(keybindings.keys))
    })

    ipcMain.on('mt::open-keybindings-config', () => {
      const { keybindings } = this._accessor
      keybindings.openConfigInFileManager()
    })

    ipcMain.handle('mt::keybinding-get-pref-keybindings', () => {
      return this._getKeybindingPreferences()
    })

    ipcMain.handle('mt::keybinding-set-style', (_event, style: unknown) => {
      const { preferences } = this._accessor
      const normalizedStyle = normalizeShortcutStyle(style)
      preferences.setItem('shortcutStyle', normalizedStyle)
      // The preference broadcast normally applies the change through the
      // listener in init(). Apply it here as well so the settings window gets
      // a correct response even during early application startup.
      this._applyShortcutStyle(normalizedStyle)
      return this._getKeybindingPreferences()
    })

    ipcMain.handle('mt::keybinding-save-user-keybindings', async(_event, userKeybindings) => {
      const { keybindings, menu } = this._accessor
      const editorWindows = this._getEditorBrowserWindows()
      const saved = await keybindings.setUserKeybindings(userKeybindings, editorWindows)

      menu.updateKeybindings()
      this._broadcastKeybindings(editorWindows)

      return saved
    })

    ipcMain.handle('mt::fs-trash-item', async(_event, fullPath: string) => {
      return shell.trashItem(fullPath)
    })

    this._bridgeRuntime.registerIpc(ipcMain)
    registerSessionV2IpcHandlers(ipcMain, {
      manifestStore: this._accessor.sessionManifestStore,
      draftStore: this._accessor.draftStore,
      resolveWindowId: (event) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.isDestroyed?.()) return null
        const restoreBufferId = (win as unknown as { restoreBufferId?: string })?.restoreBufferId
        return typeof restoreBufferId === 'string' && restoreBufferId.length > 0
          ? restoreBufferId
          : null
      }
    })
  }

  get isBridgeActive(): boolean {
    return this._bridgeRuntime.isStarted
  }

  disposeBridge(): Promise<void> {
    return this._bridgeRuntime.dispose()
  }

  private _getActiveBridgeWorkspaces(): string[] {
    const seen = new Set<string>()
    for (const { win } of this._windowManager.getWindowsByType(WindowType.EDITOR)) {
      const editor = win as EditorWindow
      const root = editor.openedRootDirectory
      if (root && !seen.has(root)) {
        seen.add(root)
      }
    }
    return [...seen]
  }

  private _resolveLiveTabTarget(fileReal: string) {
    return resolveLiveTabTargetFromWindows(
      this._windowManager as unknown as LiveTabLookupManagerLike,
      fileReal,
      WindowType.EDITOR
    )
  }

  private _isTrustedEditorSender(senderWebContentsId: number): boolean {
    for (const { win } of this._windowManager.getWindowsByType(WindowType.EDITOR)) {
      const editor = win as EditorWindow
      const browserWindow = editor.browserWindow
      if (
        browserWindow &&
        !browserWindow.isDestroyed() &&
        !browserWindow.webContents.isDestroyed() &&
        browserWindow.webContents.id === senderWebContentsId
      ) {
        return true
      }
    }
    return false
  }
}

export default App
