import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import log from 'electron-log'
import { getPath } from '../utils'
import { PDF_PRINT_PARTITION } from '../pdfPreview/isolatedPrintShell'
import {
  captureLongPng,
  estimateLongPngDimensions,
  type IsolatedCaptureWindow,
  type LongImageExportDeps
} from '../imageExport/longImageExportService'
import type { ImageExportRequest, ImageExportResult } from '@shared/types/imageExport'

const createElectronCaptureWindow = (width: number, height: number): IsolatedCaptureWindow => {
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    webPreferences: {
      partition: PDF_PRINT_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      backgroundThrottling: false
    }
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault()
  })

  return {
    loadFile: (filePath: string) => win.loadFile(filePath),
    executeJavaScript: <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>,
    attachDebugger: () => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.debugger.isAttached()) {
        win.webContents.debugger.attach('1.3')
      }
    },
    detachDebugger: () => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed() && win.webContents.debugger.isAttached()) {
        win.webContents.debugger.detach()
      }
    },
    sendDebuggerCommand: <T = unknown>(method: string, params?: Record<string, unknown>) =>
      win.webContents.debugger.sendCommand(method, params) as Promise<T>,
    destroy: () => {
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }
  }
}

const getDefaultDeps = (): LongImageExportDeps => ({
  createCaptureWindow: createElectronCaptureWindow
})

export const registerImageExportHandlers = (): void => {
  ipcMain.handle('mt::estimate-long-png', async(_event, payload: {
    html: string
    baseDir?: string | null
    options: ImageExportRequest['options']
  }) => {
    return estimateLongPngDimensions(getDefaultDeps(), payload)
  })

  ipcMain.handle('mt::export-long-png', async(event, payload: ImageExportRequest): Promise<ImageExportResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      throw new Error('Active window not found.')
    }

    const dirname = payload.pathname ? path.dirname(payload.pathname) : getPath('documents')
    const baseName = payload.pathname
      ? path.basename(payload.pathname, path.extname(payload.pathname))
      : (payload.title?.trim() || 'Untitled')
    const defaultPath = path.join(dirname, `${baseName}.png`)

    const saveResult = await dialog.showSaveDialog(win, {
      defaultPath,
      filters: [{ name: 'PNG Image', extensions: ['png'] }]
    })

    if (saveResult.canceled || !saveResult.filePath) {
      return {
        canceled: true,
        widthPx: payload.options.widthPreset,
        heightPx: 0
      }
    }

    try {
      const result = await captureLongPng(getDefaultDeps(), {
        html: payload.html,
        filePath: saveResult.filePath,
        baseDir: payload.baseDir ?? (payload.pathname ? path.dirname(payload.pathname) : null),
        options: payload.options
      })

      event.sender.send('mt::export-success', {
        type: 'longPng',
        filePath: result.filePath ?? saveResult.filePath
      })
      return result
    } catch (err) {
      log.error('Long PNG export failed:', err)
      throw err
    }
  })
}
