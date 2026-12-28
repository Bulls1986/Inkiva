import { reactive } from 'vue'
import type {
  DocumentExportErrorCode,
  DocumentExportFormat,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResponse,
  PandocStatusResult
} from '@shared/types/documentExport'

import type { MissingImageEntry } from './imageInsertionCoordinator'

export const PANDOC_INSTALL_URL = 'https://pandoc.org/installing.html'

export interface ExportActiveFile {
  id: string
  pathname?: string | null
  filename?: string | null
  markdown?: string
}

export interface DocumentExportToastState {
  kind: 'progress' | 'success'
  tabId: string
  format: DocumentExportFormat
  filePath: string
  imageCount?: number
  skippedRemote?: string[]
  missingImages?: string[]
}

export interface PandocGuideModalState {
  visible: boolean
  status: 'missing' | 'checking' | 'ready'
  checkedOnce: boolean
  version: string | null
  pendingFormat: DocumentExportFormat | null
  pendingReuseLastPath: boolean
}

export interface ExportFailureModalState {
  visible: boolean
  format: DocumentExportFormat
  filePath?: string
  errorCode: DocumentExportErrorCode
  message?: string
  stderr?: string
  stderrTruncated?: boolean
  exitCode?: number | null
}

export interface ExportPreflightModalState {
  visible: boolean
  format: DocumentExportFormat
  missingImages: MissingImageEntry[]
  pendingReuseLastPath: boolean
}

export interface DocumentExportState {
  toast: DocumentExportToastState | null
  pandocModal: PandocGuideModalState
  failureModal: ExportFailureModalState
  preflightModal: ExportPreflightModalState
}

export interface DocumentExportControllerDeps {
  getCurrentFile: () => ExportActiveFile | null
  readLatestMarkdown: (tabId: string, fallback: string) => string
  flushActiveEditor: () => void
  runExport: (request: DocumentExportRequest) => Promise<DocumentExportResponse>
  checkPandoc: () => Promise<PandocStatusResult>
  showItemInFolder: (filePath: string) => void
  openPath?: (filePath: string) => Promise<string> | string | void
  openExternal: (url: string) => Promise<unknown> | void
  writeClipboard: (text: string) => Promise<void> | void
  checkMissingImages?: (markdown: string, pathname: string | null) => Promise<MissingImageEntry[]>
  onLocateFirstMissing?: () => void
  onRecorded?: (tabId: string) => void
}

export const formatExportFailureDetails = (failure: ExportFailureModalState): string => {
  const lines = [
    `Format: ${failure.format}`,
    `Error Code: ${failure.errorCode}${typeof failure.exitCode === 'number' ? ` (exit ${failure.exitCode})` : ''}`
  ]
  if (failure.filePath) {
    lines.push(`Target: ${failure.filePath}`)
  }
  if (failure.message) {
    lines.push(`Message: ${failure.message}`)
  }
  if (failure.stderr) {
    lines.push(`Stderr:\n${failure.stderr}`)
  }
  return lines.join('\n')
}

export const createDocumentExportController = (deps: DocumentExportControllerDeps) => {
  const inFlightTabs = new Set<string>()
  const lastExportByTab = new Map<string, DocumentExportFormat>()

  const state = reactive<DocumentExportState>({
    toast: null,
    pandocModal: {
      visible: false,
      status: 'missing',
      checkedOnce: false,
      version: null,
      pendingFormat: null,
      pendingReuseLastPath: false
    },
    failureModal: {
      visible: false,
      format: 'docx',
      errorCode: 'unknown'
    },
    preflightModal: {
      visible: false,
      format: 'docx',
      missingImages: [],
      pendingReuseLastPath: false
    }
  })

  const clearProgressToastForTab = (tabId: string): void => {
    if (state.toast?.kind === 'progress' && state.toast.tabId === tabId) {
      state.toast = null
    }
  }

  const isTabExporting = (tabId: string | null | undefined): boolean =>
    Boolean(tabId && inFlightTabs.has(tabId))

  const onProgress = (progress: DocumentExportProgress): void => {
    if (!inFlightTabs.has(progress.tabId)) return
    state.toast = {
      kind: 'progress',
      tabId: progress.tabId,
      format: progress.format,
      filePath: progress.filePath
    }
  }

  const exportDocument = async(
    format: DocumentExportFormat,
    options?: { reuseLastPath?: boolean; skipMissingCheck?: boolean }
  ): Promise<void> => {
    const file = deps.getCurrentFile()
    if (!file?.id) return
    if (inFlightTabs.has(file.id)) return

    if (!options?.skipMissingCheck && deps.checkMissingImages) {
      deps.flushActiveEditor()
      const currentMd = deps.readLatestMarkdown(file.id, file.markdown ?? '')
      const missingImages = await deps.checkMissingImages(currentMd, file.pathname ?? null).catch(() => [])
      if (missingImages.length > 0) {
        state.preflightModal = {
          visible: true,
          format,
          missingImages,
          pendingReuseLastPath: Boolean(options?.reuseLastPath)
        }
        return
      }
    }

    inFlightTabs.add(file.id)
    try {
      deps.flushActiveEditor()
      const markdown = deps.readLatestMarkdown(file.id, file.markdown ?? '')
      const response = await deps.runExport({
        tabId: file.id,
        format,
        markdown,
        pathname: file.pathname ?? null,
        title: file.filename ?? null,
        reuseLastPath: options?.reuseLastPath
      })

      if (response.canceled) {
        clearProgressToastForTab(file.id)
        return
      }

      if (response.ok && response.filePath) {
        lastExportByTab.set(file.id, format)
        deps.onRecorded?.(file.id)
        state.toast = {
          kind: 'success',
          tabId: file.id,
          format,
          filePath: response.filePath,
          imageCount: response.imageCount,
          skippedRemote: response.skippedRemote,
          missingImages: response.missingImages
        }
        return
      }

      clearProgressToastForTab(file.id)

      if (response.errorCode === 'pandoc-missing') {
        state.pandocModal = {
          visible: true,
          status: 'missing',
          checkedOnce: false,
          version: null,
          pendingFormat: format,
          pendingReuseLastPath: Boolean(options?.reuseLastPath)
        }
        return
      }

      state.failureModal = {
        visible: true,
        format,
        filePath: response.filePath,
        errorCode: response.errorCode ?? 'unknown',
        message: response.message,
        stderr: response.stderr,
        stderrTruncated: response.stderrTruncated,
        exitCode: response.exitCode
      }
    } catch (err) {
      clearProgressToastForTab(file.id)
      state.failureModal = {
        visible: true,
        format,
        errorCode: 'unknown',
        message: err instanceof Error ? err.message : String(err)
      }
    } finally {
      inFlightTabs.delete(file.id)
    }
  }

  const recheckPandocAndResume = async(): Promise<void> => {
    if (!state.pandocModal.visible || state.pandocModal.status === 'checking') return
    state.pandocModal.status = 'checking'

    try {
      const status = await deps.checkPandoc()
      if (status.available) {
        const pendingFormat = state.pandocModal.pendingFormat
        const pendingReuseLastPath = state.pandocModal.pendingReuseLastPath
        state.pandocModal.status = 'ready'
        state.pandocModal.version = status.version ?? null
        state.pandocModal.visible = false
        state.pandocModal.pendingFormat = null
        state.pandocModal.pendingReuseLastPath = false
        if (pendingFormat) {
          await exportDocument(pendingFormat, { reuseLastPath: pendingReuseLastPath })
        }
        return
      }
    } catch {
      // Fall through to missing state
    }

    state.pandocModal.status = 'missing'
    state.pandocModal.checkedOnce = true
  }

  const openPandocInstallPage = (): void => {
    void Promise.resolve(deps.openExternal(PANDOC_INSTALL_URL)).catch(() => {})
  }

  const closePandocModal = (): void => {
    state.pandocModal.visible = false
    state.pandocModal.pendingFormat = null
    state.pandocModal.pendingReuseLastPath = false
  }

  const closeFailureModal = (): void => {
    state.failureModal.visible = false
  }

  const dismissToast = (): void => {
    state.toast = null
  }

  const showExportedInFolder = (): void => {
    if (state.toast?.kind === 'success' && state.toast.filePath) {
      deps.showItemInFolder(state.toast.filePath)
    }
  }

  const openExportedFile = async(): Promise<void> => {
    if (state.toast?.kind === 'success' && state.toast.filePath && deps.openPath) {
      await Promise.resolve(deps.openPath(state.toast.filePath))
    }
  }

  const closePreflightModal = (): void => {
    state.preflightModal.visible = false
  }

  const fixMissingBeforeExport = (): void => {
    state.preflightModal.visible = false
    deps.onLocateFirstMissing?.()
  }

  const continueExportIgnoringMissing = async(): Promise<void> => {
    const { format, pendingReuseLastPath } = state.preflightModal
    state.preflightModal.visible = false
    await exportDocument(format, { reuseLastPath: pendingReuseLastPath, skipMissingCheck: true })
  }

  const retryExport = async(): Promise<void> => {
    const format = state.failureModal.format
    state.failureModal.visible = false
    await exportDocument(format, { reuseLastPath: true, skipMissingCheck: true })
  }

  const chooseAnotherLocationAndExport = async(): Promise<void> => {
    const format = state.failureModal.format
    state.failureModal.visible = false
    await exportDocument(format, { reuseLastPath: false, skipMissingCheck: true })
  }

  const copyFailureDetails = async(): Promise<void> => {
    await Promise.resolve(deps.writeClipboard(formatExportFailureDetails(state.failureModal)))
  }

  const hasLastExport = (tabId: string | null | undefined): boolean =>
    Boolean(tabId && lastExportByTab.has(tabId))

  const clearLastExport = (tabId: string | null | undefined): void => {
    if (tabId) lastExportByTab.delete(tabId)
  }

  const exportAgain = async(tabId: string | null | undefined): Promise<boolean> => {
    const format = tabId ? lastExportByTab.get(tabId) : undefined
    if (!format) return false
    await exportDocument(format, { reuseLastPath: true })
    return true
  }

  return {
    state,
    isTabExporting,
    onProgress,
    exportDocument,
    recheckPandocAndResume,
    openPandocInstallPage,
    closePandocModal,
    closeFailureModal,
    dismissToast,
    showExportedInFolder,
    openExportedFile,
    closePreflightModal,
    fixMissingBeforeExport,
    continueExportIgnoringMissing,
    retryExport,
    chooseAnotherLocationAndExport,
    copyFailureDetails,
    hasLastExport,
    clearLastExport,
    exportAgain
  }
}

let singletonController: ReturnType<typeof createDocumentExportController> | null = null

export const initDocumentExportController = (
  deps: DocumentExportControllerDeps
): ReturnType<typeof createDocumentExportController> => {
  singletonController = createDocumentExportController(deps)
  return singletonController
}

export const getDocumentExportController = (): ReturnType<typeof createDocumentExportController> | null =>
  singletonController
