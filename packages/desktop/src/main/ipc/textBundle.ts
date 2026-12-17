import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import {
  TEXTBUNDLE_CHANNELS,
  type TextBundleImportRequest,
  type TextBundleImportResult
} from '@shared/types/textBundle'
import {
  importTextBundleOrTextPack,
  type TextBundleImportOptions
} from '../export/textBundleService'
import { t } from '../i18n'

export interface TextBundleIpcDeps {
  pickSource: (
    win: BrowserWindow | null
  ) => Promise<{ canceled: boolean; filePaths: string[] }>
  importBundle: (options: TextBundleImportOptions) => Promise<TextBundleImportResult>
  openImportedMarkdown: (win: BrowserWindow, markdownPath: string) => void
  notifyResult: (win: BrowserWindow, result: TextBundleImportResult) => void
}

const notifyImportOutcome = (win: BrowserWindow, result: TextBundleImportResult): void => {
  if (win.isDestroyed() || win.webContents.isDestroyed()) return
  if (result.ok && result.markdownPath) {
    win.webContents.send('mt::show-notification', {
      title: t('textBundle.importSuccessTitle'),
      type: 'info',
      message: t('textBundle.importSuccessMessage', {
        name: path.basename(result.markdownPath),
        count: result.imageCount
      }),
      time: 5000
    })
  } else if (!result.canceled) {
    win.webContents.send('mt::show-notification', {
      title: t('textBundle.importFailureTitle'),
      type: 'error',
      message: result.message || t('textBundle.importFailureMessage'),
      time: 7000
    })
  }
}

export const runTextBundleImport = async(
  win: BrowserWindow | null,
  sourcePath: string,
  deps: Omit<TextBundleIpcDeps, 'pickSource'>,
  outputParentDir?: string
): Promise<TextBundleImportResult> => {
  const result = await deps.importBundle({
    sourcePath,
    outputParentDir
  })

  if (win && !win.isDestroyed()) {
    if (result.ok && result.markdownPath) {
      deps.openImportedMarkdown(win, result.markdownPath)
    }
    deps.notifyResult(win, result)
  }

  return {
    ok: result.ok,
    canceled: result.canceled,
    sourcePath: result.sourcePath,
    markdownPath: result.markdownPath,
    outputDir: result.outputDir,
    imageCount: result.imageCount,
    errorCode: result.errorCode,
    message: result.message
  }
}

const defaultDeps = (): TextBundleIpcDeps => ({
  pickSource: async(win) => {
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile', 'openDirectory'],
      filters: [
        {
          name: 'TextBundle / TextPack',
          extensions: ['textbundle', 'textpack']
        },
        {
          name: 'All Files',
          extensions: ['*']
        }
      ]
    }
    return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)
  },
  importBundle: importTextBundleOrTextPack,
  openImportedMarkdown: (win, markdownPath) => {
    ipcMain.emit('app-open-file-by-id', win.id, markdownPath, {})
  },
  notifyResult: notifyImportOutcome
})

export const registerTextBundleHandlers = (
  overrides: Partial<TextBundleIpcDeps> = {}
): void => {
  const deps: TextBundleIpcDeps = {
    ...defaultDeps(),
    ...overrides
  }

  ipcMain.handle(
    TEXTBUNDLE_CHANNELS.pickAndImport,
    async(event): Promise<TextBundleImportResult> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const picked = await deps.pickSource(win)
      if (picked.canceled || !Array.isArray(picked.filePaths) || picked.filePaths.length === 0) {
        return {
          ok: false,
          canceled: true,
          imageCount: 0
        }
      }
      return runTextBundleImport(win, picked.filePaths[0], deps)
    }
  )

  ipcMain.handle(
    TEXTBUNDLE_CHANNELS.importPath,
    async(event, request: TextBundleImportRequest): Promise<TextBundleImportResult> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!request || typeof request.sourcePath !== 'string' || !request.sourcePath.trim()) {
        return {
          ok: false,
          imageCount: 0,
          errorCode: 'invalid-bundle',
          message: 'A TextBundle or TextPack path is required.'
        }
      }
      return runTextBundleImport(win, request.sourcePath, deps, request.outputParentDir)
    }
  )
}
