import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, session } from 'electron'
import log from 'electron-log'
import { getPath } from '../utils'
import {
  createPartitionRequestRouter,
  type PartitionRequestRouter
} from '../pdfPreview/isolatedPrintShell'
import {
  captureLongPng,
  estimateLongPngDimensions,
  type IsolatedCaptureWindow,
  type LongImageExportDeps
} from '../imageExport/longImageExportService'
import type { ImageExportRequest, ImageExportResult } from '@shared/types/imageExport'

// Dedicated non-persistent partition avoids overwriting pdfPreview's webRequest router.
const LONG_IMAGE_EXPORT_PARTITION = 'inkiva-long-image-export'
let longImagePartitionRouter: PartitionRequestRouter | null = null

export const getLongImagePartitionRouter = (): PartitionRequestRouter => {
  if (!longImagePartitionRouter) {
    const exportSession = session.fromPartition(LONG_IMAGE_EXPORT_PARTITION, { cache: false })
    longImagePartitionRouter = createPartitionRequestRouter({
      webRequest: {
        onBeforeRequest: (cb) => {
          exportSession.webRequest.onBeforeRequest(cb as Parameters<Electron.WebRequest['onBeforeRequest']>[0])
        },
        onCompleted: (cb) => {
          exportSession.webRequest.onCompleted(cb as Parameters<Electron.WebRequest['onCompleted']>[0])
        },
        onErrorOccurred: (cb) => {
          exportSession.webRequest.onErrorOccurred(cb as Parameters<Electron.WebRequest['onErrorOccurred']>[0])
        }
      }
    })
  }
  return longImagePartitionRouter
}

const createElectronCaptureWindow = (width: number, height: number): IsolatedCaptureWindow => {
  const router = getLongImagePartitionRouter()
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    webPreferences: {
      partition: LONG_IMAGE_EXPORT_PARTITION,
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

  let disposeRoute: (() => void) | null = null

  return {
    loadFile: async(filePath: string) => {
      disposeRoute?.()
      const registration = router.register(win.webContents.id, new Set([filePath]), filePath, {
        blockRemoteImages: false
      })
      disposeRoute = registration.dispose
      await win.loadFile(filePath)
    },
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
      disposeRoute?.()
      disposeRoute = null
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
