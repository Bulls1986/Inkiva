import path from 'path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { BrowserWindowConstructorOptions, IpcMainEvent } from 'electron'
import log from 'electron-log'
import windowStateKeeper from 'electron-window-state'
import { isChildOfDirectory } from 'common/filesystem/paths'
import BaseWindow, { showWindowWhenRendererReady, WindowLifecycle, WindowType } from './base'
import type Accessor from '../app/accessor'
import { ensureWindowPosition, zoomIn, zoomOut } from './utils'
import { TITLE_BAR_HEIGHT, editorWinOptions, isLinux, isOsx } from '../config'
import { showEditorContextMenu } from '../contextMenu/editor'
import {
  getDocumentFileCommitVersion,
  issueDocumentWriteWindowGeneration,
  retireDocumentWriteWindow
} from '../filesystem'
import { loadMarkdownFile } from '../filesystem/markdown'
import { attachSpellcheckerSessionEvents, setSpellCheckerLanguages } from '../spellchecker'
import type { BufferStoreState } from '../editorBufferStore/restore'
import { mainPerformance, mainProcessPerformanceMonitor } from '../performance/runtime'
import { canonicalPathKey } from '../session/pathCanonicalizer'
import {
  consolidateV2Manifests,
  createBlankRestorePlan,
  handoffV2SavedTabsToWindow,
  type RestorePlan
} from '../session/restorePlan'
import { LinkNavigationIntents } from './linkNavigationIntents'
import { WINDOW_PRELOAD_READY_CHANNEL } from '@shared/types/ipc'

type RawMarkdownDocument = Awaited<ReturnType<typeof loadMarkdownFile>>

interface PendingFile {
  doc: RawMarkdownDocument
  options: Record<string, unknown>
  selected: boolean
  openingKey?: string
  selectionSeq?: number
  rawHadFragment?: boolean
  intentConsumed?: boolean
}

interface BufferStoreInfo {
  id: string
  filePath: string | null
  restoreBufferStores?: Array<{ id: string; filePath: string }>
  restoredState?: BufferStoreState
}

interface CandidateScore {
  id: number | null
  score: number
}

interface RestoredTab {
  pathname: string
  filename?: string
  markdown?: string
  isSaved?: boolean
  [key: string]: unknown
}

interface RestoredBufferState extends Omit<BufferStoreState, 'tabs'> {
  tabs: RestoredTab[]
  restoreWarnings?: unknown[]
  project?: { rootDirectory?: string }
  hotExitAutoRestore?: boolean
}

class EditorWindow extends BaseWindow {
  private _directoryToOpen: string | null
  private _filesToOpen: PendingFile[] | null
  private _markdownToOpen: string[] | null
  private _openedRootDirectory: string | null
  private _openedFiles: string[] | null
  private _openingFiles: Set<string>
  private _openingSelectionIntents: Map<string, { selected: boolean; seq: number; isPlainSelection: boolean }>
  private _selectionIntentSeq = 0
  private _latestSelectionIntentSeq = 0
  private _openingEpoch = 0
  private readonly _linkNavigationIntents = new LinkNavigationIntents()
  private _initialFilePaths: Set<string>
  private _initialRootDirectories: Set<string>
  private _contentDeferred: boolean
  private _deferredRestorePlan: RestorePlan | null
  private _deferredContentReady: Promise<void> | null
  private _deferredContentResolver: (() => void) | null
  private _preloadReady = false
  private _didFinishLoad = false
  private _roundBootstrapped = false
  private _bootstrapRoundKind: 'initial' | 'reload' = 'initial'
  private _writeGeneration: number | null = null
  private _writeWindowInstanceId = ''
  private _initialBootstrapOptions: {
    addBlankTab: boolean
    restoreLayoutState: boolean
    sideBarVisibility: boolean
    tabBarVisibility: boolean
    statusBarVisibility: boolean
    sourceCodeModeEnabled: boolean
    pinOutlineRight: boolean
    openFilesReadOnlyByDefault: boolean
    hotExitEnabled: boolean
  } | null = null

  public bufferStoreInfo: BufferStoreInfo | null

  constructor(accessor: Accessor) {
    super(accessor)
    this.type = WindowType.EDITOR
    this._directoryToOpen = null
    this._filesToOpen = []
    this._markdownToOpen = []
    this._openedRootDirectory = ''
    this._openedFiles = []
    this._openingFiles = new Set()
    this._openingSelectionIntents = new Map()
    this._selectionIntentSeq = 0
    this._latestSelectionIntentSeq = 0
    this._openingEpoch = 0
    this._initialFilePaths = new Set()
    this._initialRootDirectories = new Set()
    this._contentDeferred = false
    this._deferredRestorePlan = null
    this._deferredContentReady = null
    this._deferredContentResolver = null
    this.bufferStoreInfo = null
  }

  createWindow(
    rootDirectory: string | null = null,
    fileList: string[] = [],
    markdownList: string[] = [],
    options: Partial<BrowserWindowConstructorOptions> = {},
    bufferStoreInfo: BufferStoreInfo | null = null,
    deferInitialContent: boolean = false
  ): BrowserWindow {
    const { menu: appMenu, env, preferences, editorBufferStore } = this._accessor
    mainPerformance.mark('create_window_start', {
      phase: 'startup',
      metadata: { windowType: 'editor' }
    })
    const addBlankTab =
      !deferInitialContent &&
      !bufferStoreInfo &&
      !rootDirectory &&
      fileList.length === 0 &&
      markdownList.length === 0

    const {
      titleBarStyle,
      theme,
      sideBarVisibility,
      restoreLayoutState,
      tabBarVisibility,
      statusBarVisibility,
      sourceCodeModeEnabled,
      spellcheckerEnabled,
      spellcheckerLanguage,
      spellcheckerLanguages,
      pinOutlineRight,
      openFilesReadOnlyByDefault,
      hotExitEnabled
    } = preferences.getAll()
    const mainWindowState = windowStateKeeper({ defaultWidth: 1200, defaultHeight: 800 })
    const restoredWindowState = restoreLayoutState
      ? ensureWindowPosition(mainWindowState)
      : { width: 1200, height: 800 }
    const winOptions: BrowserWindowConstructorOptions = Object.assign(
      restoredWindowState,
      editorWinOptions,
      options
    )
    if (isLinux) {
      winOptions.icon = path.join(process.cwd(), 'static', 'logo-96px.png')
    }
    const resolvedSideBarVisibility = restoreLayoutState ? !!sideBarVisibility : true
    const resolvedTabBarVisibility = restoreLayoutState ? !!tabBarVisibility : true
    const resolvedStatusBarVisibility = statusBarVisibility !== false
    // Source-mode preference is a new-document/editor preference, not window
    // layout state. Blank-layout startup must not silently rewrite it.
    const resolvedSourceCodeModeEnabled = !!sourceCodeModeEnabled
    const resolvedPinOutlineRight = !!pinOutlineRight

    if (!isOsx) {
      winOptions.titleBarStyle = 'default'
      if (titleBarStyle === 'native') {
        winOptions.frame = true
      }
    }

    winOptions.backgroundColor = this._getPreferredBackgroundColor(theme)
    if (env.disableSpellcheck) {
      ;(winOptions.webPreferences as { spellcheck: boolean }).spellcheck = false
    }

    let win: BrowserWindow | null = (this.browserWindow = new BrowserWindow(winOptions))
    // BrowserWindow.webContents throws after the native window is destroyed.
    // Keep the already-created WebContents object for lifecycle cleanup.
    const rendererWebContents = win.webContents
    let rendererInitialized = false
    let editorInteractive = false
    this._preloadReady = false
    this._didFinishLoad = false
    this._roundBootstrapped = false
    this._bootstrapRoundKind = 'initial'
    this._initialBootstrapOptions = {
      addBlankTab,
      restoreLayoutState: !!restoreLayoutState,
      sideBarVisibility: resolvedSideBarVisibility,
      tabBarVisibility: resolvedTabBarVisibility,
      statusBarVisibility: resolvedStatusBarVisibility,
      sourceCodeModeEnabled: resolvedSourceCodeModeEnabled,
      pinOutlineRight: resolvedPinOutlineRight,
      openFilesReadOnlyByDefault: !!openFilesReadOnlyByDefault,
      hotExitEnabled: !!hotExitEnabled
    }

    // The bootstrap handshake only means the renderer can receive state. The
    // editor is interactive only after the first Muya document has mounted,
    // painted, and reported the document-editable milestone.
    const onRendererIpcMessage = (event: IpcMainEvent, channel: string): void => {
      if (event.sender !== rendererWebContents) return

      if (channel === WINDOW_PRELOAD_READY_CHANNEL) {
        this._preloadReady = true
        this._tryCompleteBootstrap()
      } else if (channel === 'mt::window-initialized') {
        rendererInitialized = true
        this.emit('window-renderer-ready')
      } else if (channel === 'mt::document-editable' && !editorInteractive) {
        editorInteractive = true
        this.emit('window-interactive')
      }
    }
    rendererWebContents.on('ipc-message', onRendererIpcMessage)

    this.bufferStoreInfo = {
      id: bufferStoreInfo ? bufferStoreInfo.id : editorBufferStore.getUnUsedBufferUUID(),
      filePath: bufferStoreInfo ? bufferStoreInfo.filePath : null,
      restoreBufferStores: bufferStoreInfo?.restoreBufferStores,
      restoredState: bufferStoreInfo?.restoredState
    }
    this._reserveInitialRestoreState(bufferStoreInfo?.restoredState)
    this._contentDeferred = deferInitialContent
    this._deferredRestorePlan = null
    this._deferredContentReady = deferInitialContent
      ? new Promise<void>((resolve) => {
        this._deferredContentResolver = resolve
      })
      : null
    if (!deferInitialContent) this._deferredContentResolver = null
    ;(win as unknown as { restoreBufferId: string }).restoreBufferId = this.bufferStoreInfo.id
    this.id = win.id
    const issued = issueDocumentWriteWindowGeneration(this.id)
    this._writeGeneration = issued.windowGeneration
    this._writeWindowInstanceId = issued.windowInstanceId
    const performanceOperationId = `window-${win.id}`
    mainPerformance.mark('browser_window_created', {
      phase: 'startup',
      operationId: performanceOperationId,
      metadata: { windowType: 'editor' }
    })
    showWindowWhenRendererReady(win, () => {
      // Correlate native window mapping with the first browser paint boundary.
      // A long rAF wait can otherwise be mistaken for slow Muya initialization.
      mainPerformance.mark('window_shell_visible', {
        phase: 'startup',
        operationId: performanceOperationId,
        metadata: { windowVisible: win?.isVisible() ?? false, windowFocused: win?.isFocused() ?? false }
      })
      this.emit('window-shell-visible')
    })

    // Attach load lifecycle handlers before starting navigation, then start the
    // renderer immediately. The lightweight HTML shell can now paint while the
    // rest of the main-process menu/spellcheck/listener setup continues.
    rendererWebContents.on('did-finish-load', () => {
      this._didFinishLoad = true
      this._tryCompleteBootstrap()
    })

    rendererWebContents.on('zoom-changed', (_event, zoomDirection) => {
      if (!win || win.isDestroyed()) return
      if (zoomDirection === 'in') {
        zoomIn(win)
      } else if (zoomDirection === 'out') {
        zoomOut(win)
      }
    })

    win.webContents.once('did-fail-load', (_event, errorCode, errorDescription, url) => {
      log.error(
        `The window failed to load or was cancelled: ${errorCode}; ${errorDescription}; @ ${url}`
      )
    })

    this.lifecycle = WindowLifecycle.LOADING
    mainPerformance.mark('load_url_start', {
      phase: 'startup',
      operationId: performanceOperationId,
      metadata: { windowType: 'editor' }
    })
    void win.loadURL(this._buildUrlString(this.id, env, preferences))

    if (!isOsx) {
      attachSpellcheckerSessionEvents(win)
    }

    if (spellcheckerEnabled && !isOsx) {
      try {
        const initialLangs =
          Array.isArray(spellcheckerLanguages) && spellcheckerLanguages.length > 0
            ? (spellcheckerLanguages as string[])
            : [String(spellcheckerLanguage || 'en-US')]
        setSpellCheckerLanguages(win, initialLangs)
      } catch (error) {
        log.error('Unable to set spell checker language on startup:', error)
      }
    }

    appMenu.addEditorMenu(win, { sourceCodeModeEnabled: sourceCodeModeEnabled as boolean })

    win.webContents.on('context-menu', (event, params) => {
      showEditorContextMenu(win!, event, params, preferences.getItem('spellcheckerEnabled'))
    })

    win.webContents.once('render-process-gone', async(_event, { reason }) => {
      // A dead renderer cannot answer the close-confirmation IPC request.
      // Mark it uninitialized so app.quit() can still tear down the native
      // window instead of waiting forever for a response that cannot arrive.
      rendererInitialized = false
      if (reason === 'clean-exit') return
      mainProcessPerformanceMonitor.recordRendererCrash(reason === 'oom')

      const msg = `The renderer process has crashed unexpected or is killed (${reason}).`
      log.error(msg)
      if (reason === 'abnormal-exit') return

      const { response } = await dialog.showMessageBox(win!, {
        type: 'warning',
        buttons: ['Close', 'Reload', 'Keep It Open'],
        message: 'Inkiva has crashed',
        detail: msg
      })

      if (win!.id) {
        switch (response) {
          case 0:
            return this.destroy()
          case 1:
            return this.reload()
        }
      }
    })

    win.webContents.on('unresponsive', () => {
      mainProcessPerformanceMonitor.recordRendererHang()
    })

    win.on('focus', () => {
      this.emit('window-focus')
      win!.webContents.send('mt::window-active-status', { status: true })
    })

    win.on('blur', () => {
      this.emit('window-blur')
      win!.webContents.send('mt::window-active-status', { status: false })
    })
    ;(['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const).forEach(
      (channel) => {
        ;(win! as { on(event: string, listener: () => void): void }).on(channel, () => {
          win!.webContents.send(`mt::window-${channel}`)
        })
      }
    )

    win.on('close', (event) => {
      this.emit('window-close')
      if (this._accessor.shutdownCoordinator?.isUpdateInstallApproved() || !rendererInitialized) {
        return
      }
      event.preventDefault()
      win!.webContents.send('mt::ask-for-close')
    })

    win.on('closed', () => {
      rendererWebContents.removeListener('ipc-message', onRendererIpcMessage)
      this.lifecycle = WindowLifecycle.QUITTED
      this._contentDeferred = false
      this._deferredRestorePlan = null
      this._initialFilePaths.clear()
      this._initialRootDirectories.clear()
      this._clearOpeningState()
      this._resolveDeferredContent()
      this.emit('window-closed')
      win = null
    })

    win.setSheetOffset(TITLE_BAR_HEIGHT)
    mainWindowState.manage(win)
    win.webContents.setIgnoreMenuShortcuts(true)

    setTimeout(() => {
      if (rootDirectory) this._openInitialFolder(rootDirectory)
      if (fileList.length) this._openInitialTabsFromPaths(fileList)
    }, 0)
    if (rootDirectory) {
      this._initialRootDirectories.add(this._getOpeningPathKey(rootDirectory))
    }
    for (const filePath of fileList) {
      this._initialFilePaths.add(this._getOpeningPathKey(filePath))
    }

    return win
  }

  openTab(filePath: string, options: Record<string, unknown> = {}, selected: boolean = true): void {
    if (this.lifecycle === WindowLifecycle.QUITTED) return
    this.openTabs([{ filePath, options, selected }])
  }

  openTabsFromPaths(filePaths: string[]): void {
    this._openTabsFromPaths(filePaths)
  }

  private _openInitialTabsFromPaths(filePaths: string[]): void {
    this._openTabsFromPaths(filePaths, true)
  }

  private _openTabsFromPaths(filePaths: string[], allowInitialPaths: boolean = false): void {
    if (!filePaths || filePaths.length === 0) return
    const fileList = filePaths.map((p) => ({ filePath: p, options: {}, selected: false }))
    fileList[0].selected = true
    this.openTabs(fileList, allowInitialPaths)
  }

  openTabs(
    fileList: { filePath: string; selected: boolean; options: Record<string, unknown> }[],
    allowInitialPaths: boolean = false
  ): void {
    if (this.lifecycle === WindowLifecycle.QUITTED) return

    const { browserWindow } = this
    const { preferences } = this._accessor
    const eol = preferences.getPreferredEol()
    const { autoGuessEncoding, trimTrailingNewline, autoNormalizeLineEndings } =
      preferences.getAll()

    for (const { filePath, options, selected } of fileList) {
      const openingKey = this._getOpeningPathKey(filePath)
      const requestedFragment =
        selected && typeof options.navigationFragment === 'string'
          ? options.navigationFragment
          : null
      if (requestedFragment) {
        this._linkNavigationIntents.request(openingKey, requestedFragment, {
          documentId: options.navigationSourceId as string | undefined,
          revision: options.navigationSourceRevision as number | undefined,
          interactionRevision: options.navigationSourceInteractionRevision as number | undefined
        })
      } else if (selected) {
        this._linkNavigationIntents.supersede()
      }
      if (allowInitialPaths) this._initialFilePaths.delete(openingKey)
      const openedPath = this._openedFiles!.find(
        (pathname) => this._getOpeningPathKey(pathname) === openingKey
      )
      if (openedPath) {
        if (selected) {
          this._recordSelectionIntent()
        }
        const intent = this._linkNavigationIntents.consumeRequest(openingKey)
        browserWindow!.webContents.send(
          'mt::switch-tab-by-file_path',
          openedPath,
          intent?.fragment,
          intent?.sourceDocumentId,
          intent?.sourceRevision,
          intent?.sourceInteractionRevision
        )
        continue
      }

      // Initial paths are reservations used by App/WindowManager to make a
      // just-created window visible to duplicate open requests. Only the
      // scheduled initial open may consume the reservation; an external
      // request must wait for that operation instead of starting a second
      // load that would produce a duplicate tab.
      if ((!allowInitialPaths && this._initialFilePaths.has(openingKey)) ||
        this._openingFiles.has(openingKey)) {
        // Merge the latest activation intent with a monotonic sequence so
        // out-of-order completions and plain drops after link opens never
        // restore a stale selection.
        if (selected && this._openingFiles.has(openingKey)) {
          const seq = this._recordSelectionIntent()
          this._openingSelectionIntents.set(openingKey, {
            selected: true,
            seq,
            isPlainSelection: !requestedFragment
          })
        }
        continue
      }
      this._openingFiles.add(openingKey)
      const intentSeq = selected ? this._recordSelectionIntent() : 0
      this._openingSelectionIntents.set(openingKey, {
        selected,
        seq: intentSeq,
        isPlainSelection: selected && !requestedFragment
      })
      const loadEpoch = this._openingEpoch

      const baseFileVersion = getDocumentFileCommitVersion(filePath)
      loadMarkdownFile(
        filePath,
        eol,
        autoGuessEncoding,
        trimTrailingNewline,
        autoNormalizeLineEndings
      )
        .then((rawDocument) => {
          if (loadEpoch !== this._openingEpoch || this.lifecycle === WindowLifecycle.QUITTED) {
            return
          }
          rawDocument.baseFileVersion = baseFileVersion
          const intent = this._linkNavigationIntents.consumeRequest(openingKey)
          const selectionIntent = this._openingSelectionIntents.get(openingKey)
          const isSupersededLink =
            !!options.navigationFragment &&
            !intent &&
            !selectionIntent?.isPlainSelection
          const nextOptions = {
            ...options,
            navigationFragment: intent?.fragment,
            navigationSourceId: intent?.sourceDocumentId,
            navigationSourceRevision: intent?.sourceRevision,
            navigationSourceInteractionRevision: intent?.sourceInteractionRevision
          }
          const requestedSelected = selectionIntent?.selected ?? selected
          const effectiveSeq = selectionIntent?.seq ?? intentSeq
          const isLatestSelection = effectiveSeq === this._latestSelectionIntentSeq
          const shouldSelect = requestedSelected && isLatestSelection && !isSupersededLink
          if (this.lifecycle === WindowLifecycle.READY) {
            this._openingSelectionIntents.delete(openingKey)
            this._doOpenTab(rawDocument, nextOptions, shouldSelect)
          } else if (this._filesToOpen) {
            // Keep the selection intent record alive until _doOpenFilesToOpen
            // flushes so a later re-open while the window is still loading can
            // dynamically supersede the queued item's activation state.
            this._filesToOpen.push({
              doc: rawDocument,
              options: nextOptions,
              selected: requestedSelected,
              openingKey,
              selectionSeq: effectiveSeq,
              rawHadFragment: !!options.navigationFragment,
              intentConsumed: Boolean(intent)
            })
          } else {
            this._openingSelectionIntents.delete(openingKey)
            this._openingFiles.delete(openingKey)
          }
        })
        .catch((err: Error) => {
          if (loadEpoch !== this._openingEpoch) {
            return
          }
          this._openingFiles.delete(openingKey)
          this._openingSelectionIntents.delete(openingKey)
          this._linkNavigationIntents.discard(openingKey)
          const { message, stack } = err
          log.error(`[ERROR] Cannot open file or directory: ${message}\n\n${stack}`)
          browserWindow!.webContents.send('mt::show-notification', {
            title: 'Cannot open tab',
            type: 'error',
            message: err.message
          })
        })
    }
  }

  openUntitledTab(selected: boolean = true, markdown: string = ''): void {
    if (this.lifecycle === WindowLifecycle.QUITTED) return

    if (this.lifecycle === WindowLifecycle.READY) {
      this.browserWindow!.webContents.send('mt::new-untitled-tab', selected, markdown)
    } else {
      this._markdownToOpen!.push(markdown)
    }
  }

  openFolder(pathname: string): void {
    const pathKey = this._getOpeningPathKey(pathname)
    if (
      !pathname ||
      this.lifecycle === WindowLifecycle.QUITTED ||
      pathKey === this._getOpeningPathKey(this._openedRootDirectory ?? '') ||
      this._initialRootDirectories.has(pathKey)
    ) {
      return
    }

    if (this.lifecycle === WindowLifecycle.READY) {
      const { browserWindow } = this
      const { menu: appMenu, preferences } = this._accessor

      if (this._openedRootDirectory) {
        ipcMain.emit('watcher-unwatch-directory', browserWindow, this._openedRootDirectory)
      }

      preferences.setItems({ lastOpenedFolder: pathname })
      appMenu.addRecentlyUsedDocument(pathname)
      this._openedRootDirectory = pathname
      ipcMain.emit('watcher-watch-directory', browserWindow, pathname)
      browserWindow!.webContents.send('mt::open-directory', pathname)
    } else {
      this._directoryToOpen = pathname
    }
  }

  addToOpenedFiles(filePath: string): void {
    const { _openedFiles, browserWindow } = this
    if (this.hasPath(filePath)) return
    _openedFiles!.push(filePath)
    ipcMain.emit('watcher-watch-file', browserWindow, filePath)
  }

  changeOpenedFilePath(pathname: string, oldPathname: string): void {
    const { _openedFiles, browserWindow } = this
    const oldPathKey = this._getOpeningPathKey(oldPathname)
    const nextPathKey = this._getOpeningPathKey(pathname)
    const oldIndex = _openedFiles!.findIndex((p) => this._getOpeningPathKey(p) === oldPathKey)
    const nextAlreadyOpen = _openedFiles!.some(
      (p, i) => i !== oldIndex && this._getOpeningPathKey(p) === nextPathKey
    )
    if (oldIndex !== -1) {
      if (nextAlreadyOpen) {
        _openedFiles!.splice(oldIndex, 1)
      } else {
        _openedFiles![oldIndex] = pathname
      }
    } else if (!nextAlreadyOpen) {
      _openedFiles!.push(pathname)
    }
    if (oldPathKey !== nextPathKey) {
      ipcMain.emit('watcher-unwatch-file', browserWindow, oldPathname)
    }
    if (!nextAlreadyOpen) {
      ipcMain.emit('watcher-watch-file', browserWindow, pathname)
    }
  }

  /**
   * Remap already-opened file entries (and descendant entries for directory
   * moves) after a sidebar rename or cut/paste without adding unopened paths.
   */
  changeOpenedFilePaths(src: string, dest: string, pathKind: 'file' | 'directory' = 'file'): void {
    const { _openedFiles, browserWindow } = this
    if (!_openedFiles || !src || !dest) return
    const srcKey = this._getOpeningPathKey(src)
    for (let i = 0; i < _openedFiles.length; i += 1) {
      const current = _openedFiles[i]
      let nextPath: string | null = null
      if (this._getOpeningPathKey(current) === srcKey) {
        nextPath = dest
      } else if (pathKind === 'directory' && isChildOfDirectory(src, current)) {
        nextPath = path.join(dest, path.relative(src, current))
      }
      if (!nextPath || nextPath === current) continue
      _openedFiles[i] = nextPath
      ipcMain.emit('watcher-unwatch-file', browserWindow, current)
      ipcMain.emit('watcher-watch-file', browserWindow, nextPath)
    }
  }

  removeFromOpenedFiles(pathname: string): void {
    const { _openedFiles, browserWindow } = this
    const pathKey = this._getOpeningPathKey(pathname)
    const index = _openedFiles!.findIndex((p) => this._getOpeningPathKey(p) === pathKey)
    if (index !== -1) _openedFiles!.splice(index, 1)
    ipcMain.emit('watcher-unwatch-file', browserWindow, pathname)
  }

  getCandidateScores(fileList: string[]): CandidateScore[] {
    const { _openedFiles, _openedRootDirectory, id } = this
    const buf: CandidateScore[] = []
    for (const pathname of fileList) {
      let score = 0
      if (this.hasPath(pathname)) {
        score = -1
      } else {
        if (isChildOfDirectory(_openedRootDirectory ?? '', pathname)) score += 5
        for (const item of _openedFiles!) {
          if (isChildOfDirectory(path.dirname(item), pathname)) score += 1
        }
      }
      buf.push({ id, score })
    }
    return buf
  }

  private _tryCompleteBootstrap(): void {
    const win = this.browserWindow
    if (
      this._roundBootstrapped ||
      !this._preloadReady ||
      !this._didFinishLoad ||
      !win ||
      win.isDestroyed()
    ) {
      return
    }

    this._roundBootstrapped = true
    this.lifecycle = WindowLifecycle.READY

    const { menu: appMenu, preferences } = this._accessor
    const lineEnding = preferences.getPreferredEol()

    if (this._bootstrapRoundKind === 'initial') {
      this.emit('window-ready')
      this.bringToFront()
      if (this.id !== null) {
        appMenu.updateLineEndingMenu(this.id, lineEnding)
      }

      const initial = this._initialBootstrapOptions as
        | (NonNullable<typeof this._initialBootstrapOptions> & { pinOutlineRight?: boolean })
        | null
      win.webContents.send('mt::bootstrap-editor', {
        addBlankTab: initial?.addBlankTab ?? true,
        markdownList: this.bufferStoreInfo?.filePath ? [] : (this._markdownToOpen ?? []),
        lineEnding,
        restoreLayoutState: initial?.restoreLayoutState ?? false,
        sideBarVisibility: initial?.sideBarVisibility ?? true,
        pinOutlineRight: initial?.pinOutlineRight ?? false,
        tabBarVisibility: initial?.tabBarVisibility ?? true,
        statusBarVisibility: initial?.statusBarVisibility ?? true,
        sourceCodeModeEnabled: initial?.sourceCodeModeEnabled ?? false,
        openFilesReadOnlyByDefault: initial?.openFilesReadOnlyByDefault ?? false,
        hotExitEnabled: initial?.hotExitEnabled ?? false,
        ...(this._writeGeneration !== null
          ? {
            writeGeneration: this._writeGeneration,
            writeWindowInstanceId: this._writeWindowInstanceId
          }
          : {})
      })

      if (this._contentDeferred) {
        this._applyDeferredRestorePlan()
      } else if (this.bufferStoreInfo?.filePath) {
        void this._restoreAllState()
      } else {
        this._doOpenFilesToOpen()
        if (this._markdownToOpen) {
          this._markdownToOpen.length = 0
        }
      }
      return
    }

    const {
      sideBarVisibility,
      pinOutlineRight,
      restoreLayoutState,
      tabBarVisibility,
      statusBarVisibility,
      sourceCodeModeEnabled,
      openFilesReadOnlyByDefault,
      hotExitEnabled
    } = preferences.getAll()
    win.webContents.send('mt::bootstrap-editor', {
      addBlankTab: true,
      markdownList: [],
      lineEnding,
      restoreLayoutState: !!restoreLayoutState,
      sideBarVisibility: restoreLayoutState ? !!sideBarVisibility : true,
      pinOutlineRight: restoreLayoutState ? !!pinOutlineRight : false,
      tabBarVisibility: restoreLayoutState ? !!tabBarVisibility : true,
      statusBarVisibility: statusBarVisibility !== false,
      sourceCodeModeEnabled: !!sourceCodeModeEnabled,
      openFilesReadOnlyByDefault: !!openFilesReadOnlyByDefault,
      hotExitEnabled: !!hotExitEnabled,
      ...(this._writeGeneration !== null
        ? {
          writeGeneration: this._writeGeneration,
          writeWindowInstanceId: this._writeWindowInstanceId
        }
        : {})
    })
  }

  override reload(): void {
    const { id } = this
    if (id != null) {
      retireDocumentWriteWindow(id)
      const issued = issueDocumentWriteWindowGeneration(id)
      this._writeGeneration = issued.windowGeneration
      this._writeWindowInstanceId = issued.windowInstanceId
    }
    ipcMain.emit('watcher-unwatch-all-by-id', id)
    this._directoryToOpen = ''
    this._filesToOpen = []
    this._markdownToOpen = []
    this._openedRootDirectory = ''
    this._openedFiles = []
    this._clearOpeningState()
    this._initialFilePaths.clear()
    this._initialRootDirectories.clear()
    this._contentDeferred = false
    this._deferredRestorePlan = null
    this._resolveDeferredContent()

    this._preloadReady = false
    this._didFinishLoad = false
    this._roundBootstrapped = false
    this._bootstrapRoundKind = 'reload'
    this.lifecycle = WindowLifecycle.LOADING
    super.reload()
  }

  override destroy(): void {
    if (this.id != null) {
      retireDocumentWriteWindow(this.id)
    }
    this._writeGeneration = null
    this._writeWindowInstanceId = ''
    super.destroy()
    this._directoryToOpen = null
    this._filesToOpen = null
    this._markdownToOpen = null
    this._openedRootDirectory = null
    this._openedFiles = null
    this._clearOpeningState()
    this._initialFilePaths.clear()
    this._initialRootDirectories.clear()
    this._contentDeferred = false
    this._deferredRestorePlan = null
    this._resolveDeferredContent()
  }

  private _recordSelectionIntent(): number {
    this._selectionIntentSeq += 1
    this._latestSelectionIntentSeq = this._selectionIntentSeq
    return this._selectionIntentSeq
  }

  private _clearOpeningState(): void {
    this._openingEpoch += 1
    this._openingFiles.clear()
    this._openingSelectionIntents.clear()
    this._latestSelectionIntentSeq = this._selectionIntentSeq
    this._linkNavigationIntents.clear()
  }

  get openedRootDirectory(): string | null {
    return this._openedRootDirectory
  }

  hasPath(filePath: string): boolean {
    const key = this._getOpeningPathKey(filePath)
    return (
      this._openedFiles?.some((pathname) => this._getOpeningPathKey(pathname) === key) ||
      this._openingFiles.has(key) ||
      this._initialFilePaths.has(key)
    )
  }

  hasRootDirectory(pathname: string): boolean {
    const key = this._getOpeningPathKey(pathname)
    return !!key && (
      (this._openedRootDirectory != null &&
        this._getOpeningPathKey(this._openedRootDirectory) === key) ||
      (this._directoryToOpen != null && this._getOpeningPathKey(this._directoryToOpen) === key) ||
      this._initialRootDirectories.has(key)
    )
  }

  waitUntilReady(): Promise<void> {
    if (this.lifecycle === WindowLifecycle.READY) return Promise.resolve()
    if (this.lifecycle === WindowLifecycle.QUITTED) return Promise.resolve()

    return new Promise<void>((resolve) => {
      const onReady = (): void => {
        this.removeListener('window-closed', onClosed)
        resolve()
      }
      const onClosed = (): void => {
        this.removeListener('window-ready', onReady)
        resolve()
      }

      this.once('window-ready', onReady)
      this.once('window-closed', onClosed)
    })
  }

  applyRestorePlan(plan: RestorePlan): Promise<void> {
    if (!this._contentDeferred) return Promise.resolve()

    const hotExitAutoRestore =
      this._accessor.preferences.getItem<boolean>('hotExitEnabled') === true
    const hasPendingRecovery = !hotExitAutoRestore && plan.pendingTabs.length > 0
    const primaryWindowState =
      plan.isV2 && plan.primarySource && plan.windowStates
        ? plan.windowStates[plan.primarySource.id]
        : undefined
    const stateToApply = hasPendingRecovery
      ? plan.automaticState
      : hotExitAutoRestore
        ? (primaryWindowState ?? plan.state)
        : (plan.state ?? primaryWindowState)
    this._deferredRestorePlan = stateToApply
      ? { ...plan, state: stateToApply }
      : createBlankRestorePlan()

    if (plan.kind === 'restore' && stateToApply) {
      if (hasPendingRecovery) {
        // Pending recovery revisions must stay owned by the recovery center.
        // Keep the fresh buffer identity created with this window so normal
        // renderer persistence cannot overwrite the previous-session source.
        const freshWindowId = this.bufferStoreInfo!.id
        this.bufferStoreInfo = {
          ...this.bufferStoreInfo!,
          filePath: null,
          restoreBufferStores: undefined,
          restoredState: stateToApply
        }
        if (plan.isV2 && this._accessor.sessionManifestStore && freshWindowId) {
          this._reserveInitialRestoreState(stateToApply)
          const handoffTask = handoffV2SavedTabsToWindow(
            plan,
            freshWindowId,
            stateToApply,
            this._accessor.sessionManifestStore
          ).catch((error: unknown) => {
            log.warn('Failed to hand off V2 saved tabs to restored window:', error)
          })
          this._applyDeferredRestorePlan()
          return Promise.all([
            handoffTask,
            this._deferredContentReady ?? Promise.resolve()
          ]).then(() => undefined)
        }
      } else if (plan.primarySource) {
        this.bufferStoreInfo = {
          id: plan.primarySource.id,
          filePath: plan.primarySource.filePath,
          restoreBufferStores: plan.sources,
          restoredState: stateToApply
        }
        if (this.browserWindow) {
          ;(this.browserWindow as unknown as { restoreBufferId: string }).restoreBufferId =
            plan.primarySource.id
        }
        if (
          !hotExitAutoRestore &&
          plan.isV2 &&
          plan.sources.length > 1 &&
          this._accessor.sessionManifestStore
        ) {
          this._reserveInitialRestoreState(stateToApply)
          const consolidateTask = consolidateV2Manifests(
            plan,
            stateToApply,
            this._accessor.sessionManifestStore
          ).catch((error: unknown) => {
            log.warn('Failed to consolidate merged V2 session manifests:', error)
          })
          this._applyDeferredRestorePlan()
          return Promise.all([
            consolidateTask,
            this._deferredContentReady ?? Promise.resolve()
          ]).then(() => undefined)
        }
      }
      this._reserveInitialRestoreState(stateToApply)
    }

    this._applyDeferredRestorePlan()
    return this._deferredContentReady ?? Promise.resolve()
  }

  private _openInitialFolder(pathname: string): void {
    this._initialRootDirectories.delete(this._getOpeningPathKey(pathname))
    this.openFolder(pathname)
  }

  private _applyDeferredRestorePlan(): void {
    if (!this._contentDeferred || this.lifecycle !== WindowLifecycle.READY) return
    const plan = this._deferredRestorePlan
    if (!plan) return

    this._deferredRestorePlan = null
    this._contentDeferred = false
    if (plan.kind === 'restore' && plan.state) {
      void this._restoreAllState().then(
        () => this._resolveDeferredContent(),
        (error: unknown) => {
          log.error('Failed to apply deferred restore plan:', error)
          this._resolveDeferredContent()
        }
      )
      return
    }

    try {
      this.browserWindow?.webContents.send('mt::new-untitled-tab', true, '')
    } finally {
      this._resolveDeferredContent()
    }
  }

  private _resolveDeferredContent(): void {
    const resolve = this._deferredContentResolver
    this._deferredContentResolver = null
    resolve?.()
  }

  private _reserveInitialRestoreState(state: BufferStoreState | undefined): void {
    if (!state) return

    for (const tab of state.tabs) {
      if (typeof tab.pathname === 'string' && tab.pathname) {
        this._initialFilePaths.add(this._getOpeningPathKey(tab.pathname))
      }
    }

    const project = state.project
    if (!project || typeof project !== 'object' || Array.isArray(project)) return
    const rootDirectory = (project as { rootDirectory?: unknown }).rootDirectory
    if (typeof rootDirectory === 'string' && rootDirectory) {
      this._initialRootDirectories.add(this._getOpeningPathKey(rootDirectory))
    }
  }

  private _doOpenTab(
    rawDocument: RawMarkdownDocument,
    options: Record<string, unknown>,
    selected: boolean
  ): void {
    const { _accessor, _openedFiles, browserWindow } = this
    const { menu: appMenu } = _accessor
    const { pathname } = rawDocument
    this._openingFiles.delete(this._getOpeningPathKey(pathname))
    ipcMain.emit('watcher-watch-file', browserWindow, pathname)
    appMenu.addRecentlyUsedDocument(pathname)
    if (
      !this._openedFiles!.some(
        (openedPath) => this._getOpeningPathKey(openedPath) === this._getOpeningPathKey(pathname)
      )
    ) {
      _openedFiles!.push(pathname)
    }
    browserWindow!.webContents.send('mt::open-new-tab', rawDocument, options, selected)
  }

  private _getOpeningPathKey(filePath: string): string {
    return canonicalPathKey(filePath) ?? path.normalize(filePath)
  }

  private _doOpenFilesToOpen(): void {
    if (this.lifecycle !== WindowLifecycle.READY) throw new Error('Invalid state.')

    if (this._directoryToOpen) this.openFolder(this._directoryToOpen)
    this._directoryToOpen = null

    for (const entry of this._filesToOpen!) {
      const openingKey = entry.openingKey ?? this._getOpeningPathKey(entry.doc.pathname)
      const latestIntent = this._openingSelectionIntents.get(openingKey)
      this._openingSelectionIntents.delete(openingKey)
      const requestedSelected = latestIntent?.selected ?? entry.selected
      const effectiveSeq = latestIntent?.seq ?? entry.selectionSeq ?? 0
      const isSupersededLink =
        Boolean(entry.rawHadFragment) &&
        !entry.intentConsumed &&
        !latestIntent?.isPlainSelection
      const shouldSelect =
        requestedSelected &&
        effectiveSeq === this._latestSelectionIntentSeq &&
        !isSupersededLink
      this._doOpenTab(entry.doc, entry.options, shouldSelect)
    }
    this._filesToOpen!.length = 0
    this._openingSelectionIntents.clear()
  }

  private async _restoreAllState(): Promise<void> {
    if (this.lifecycle !== WindowLifecycle.READY) throw new Error('Invalid state.')

    const { browserWindow, bufferStoreInfo, _accessor } = this
    const { menu: appMenu, preferences, editorBufferStore } = _accessor

    try {
      const restoreBufferStores = bufferStoreInfo!.restoreBufferStores ?? [
        { id: bufferStoreInfo!.id, filePath: bufferStoreInfo!.filePath! }
      ]
      let bufferState: RestoredBufferState
      if (bufferStoreInfo!.restoredState) {
        bufferState = bufferStoreInfo!.restoredState as RestoredBufferState
      } else {
        const {
          state: restoredState,
          primaryFilePath,
          sourceFilePaths
        } = await editorBufferStore.readAndMergeBufferStoreFilesAsync(restoreBufferStores)
        // Consolidate before loading files. The renderer has no tabs yet, so a
        // slow disk read cannot race with a user edit and overwrite a newer
        // recovery snapshot.
        await editorBufferStore.consolidateBufferStoreFiles(
          primaryFilePath,
          sourceFilePaths,
          restoredState
        )
        bufferState = restoredState as RestoredBufferState
      }
      if (!Array.isArray(bufferState.restoreWarnings)) bufferState.restoreWarnings = []

      const rootDirectory = bufferState.project?.rootDirectory
      if (rootDirectory) this._openInitialFolder(rootDirectory)

      const eol = preferences.getPreferredEol()
      const { autoGuessEncoding, trimTrailingNewline, autoNormalizeLineEndings } =
        preferences.getAll()

      const hotExitAutoRestore = preferences.getItem<boolean>('hotExitEnabled') === true
      bufferState.hotExitAutoRestore = hotExitAutoRestore

      const activeTabId =
        typeof bufferState.currentFileId === 'string' ? bufferState.currentFileId : null
      let activeTab = activeTabId
        ? bufferState.tabs.find((tab) => tab.id === activeTabId)
        : undefined
      if (!activeTab && bufferState.tabs.length > 0) {
        activeTab =
          (!hotExitAutoRestore
            ? bufferState.tabs.find((tab) => Boolean(tab.pathname || tab.isSaved))
            : undefined) ?? bufferState.tabs[0]
        if (activeTab && typeof activeTab.id === 'string' && activeTab.id.length > 0) {
          bufferState.currentFileId = activeTab.id
        }
      }

      const restoreTabFromDisk = async(tab: RestoredTab, publishIncrementally: boolean): Promise<void> => {
        if (!tab.pathname) return
        const openingKey = this._getOpeningPathKey(tab.pathname)

        try {
          const baseFileVersion = getDocumentFileCommitVersion(tab.pathname)
          tab.baseFileVersion = baseFileVersion
          const rawDocument = await loadMarkdownFile(
            tab.pathname,
            eol,
            autoGuessEncoding,
            trimTrailingNewline,
            autoNormalizeLineEndings
          )
          const isDiskEncrypted = Boolean(rawDocument.isEncrypted || rawDocument.isLocked)
          if (isDiskEncrypted) {
            tab.markdown = ''
            tab.isSaved = true
            tab.isEncrypted = true
            tab.isLocked = true
            const winBufferId = bufferStoreInfo?.id
            if (winBufferId && typeof tab.id === 'string' && tab.id) {
              try {
                this._accessor.draftStore?.clearEncryptedDraft(winBufferId, tab.id)
              } catch (clearErr) {
                log.warn('Failed to clear plaintext draft for encrypted file:', clearErr)
              }
            }
          }
          const diskChanged = !isDiskEncrypted && rawDocument.markdown !== tab.markdown && tab.isSaved
          if (diskChanged) {
            tab.markdown = rawDocument.markdown
          }
          if (publishIncrementally && (isDiskEncrypted || diskChanged || tab.isSaved)) {
            browserWindow!.webContents.send('mt::reconcile-restored-tab', {
              pathname: tab.pathname,
              markdown: isDiskEncrypted
                ? ''
                : (diskChanged ? rawDocument.markdown : (tab.markdown ?? rawDocument.markdown)),
              baseFileVersion,
              ...(rawDocument.diskDigest ? { diskDigest: rawDocument.diskDigest } : {}),
              ...(isDiskEncrypted ? { isEncrypted: true, isLocked: true } : {})
            })
          }

          this._initialFilePaths.delete(openingKey)
          if (!this.hasPath(tab.pathname)) {
            this.addToOpenedFiles(tab.pathname)
            appMenu.addRecentlyUsedDocument(tab.pathname)
          }
        } catch (err) {
          this._initialFilePaths.delete(openingKey)
          const error = err instanceof Error ? err : new Error(String(err))
          tab.isSaved = false
          const warning = {
            tabId: typeof tab.id === 'string' ? tab.id : null,
            pathname: tab.pathname,
            msg: `File unavailable: ${tab.pathname}. Your recovered draft is still open. Locate the file, save the draft to a new path, or close this tab.`,
            showConfirm: false,
            style: 'warn',
            exclusiveType: 'restore_unavailable'
          }
          bufferState.restoreWarnings!.push(warning)
          log.error(`[ERROR] Cannot open restored file: ${error.message}\n\n${error.stack ?? ''}`)
          if (publishIncrementally) {
            browserWindow!.webContents.send('mt::restore-tab-warning', warning)
          }
        }
      }

      // US05/AC-27: only the active document may gate first interaction. Inactive
      // tabs keep their buffered Markdown initially and reconcile from disk after
      // the renderer has received the session structure.
      if (activeTab) {
        await restoreTabFromDisk(activeTab, false)
      }
      browserWindow!.webContents.send('mt::load-state', bufferState)

      const inactiveTabs = bufferState.tabs.filter((tab) => tab !== activeTab && !!tab.pathname)
      void Promise.all(inactiveTabs.map((tab) => restoreTabFromDisk(tab, true))).catch((err) => {
        log.error('Failed to reconcile inactive restored tabs:', err)
      })
      if (bufferState.tabs.length === 0) {
        // A corrupt or empty recovery file should leave the editor usable,
        // even though there is no recoverable tab to restore.
        browserWindow!.webContents.send('mt::new-untitled-tab', true, '')
      }
    } catch (err) {
      log.error('Failed to restore editor state:', err)
      const message = err instanceof Error ? err.message : String(err)
      browserWindow!.webContents.send('mt::show-notification', {
        title: 'Failed to restore buffered state',
        type: 'error',
        message
      })
    }
  }
}

export default EditorWindow
