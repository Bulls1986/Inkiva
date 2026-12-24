import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import log from 'electron-log'
import { isDangerousExecutableFile } from 'common/filesystem/paths'
import {
  BATCH_EXPORT_CHANNELS,
  type BatchExportFormat,
  type BatchExportRenderResponse,
  type BatchExportStartRequest
} from '@shared/types/batchExport'
import { BatchExportService, type BatchExportRenderInput } from '../batchExport/batchExportService'
import { createIsolatedPrintPage } from './pdfPreview'

const RENDER_TIMEOUT_MS = 60_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const requireAbsolutePath = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value.length === 0 || !path.isAbsolute(value)) {
    throw new TypeError(`${name} must be an absolute path`)
  }
  return value
}

const validateStartRequest = (payload: unknown): BatchExportStartRequest => {
  if (!isRecord(payload)) {
    throw new TypeError('Invalid batch export payload')
  }
  const dirPath = requireAbsolutePath(payload.dirPath, 'dirPath')
  const outputDir = requireAbsolutePath(payload.outputDir, 'outputDir')
  if (!Array.isArray(payload.files) || payload.files.length === 0) {
    throw new TypeError('files must be a non-empty array of absolute paths')
  }
  const files = payload.files.map((item, idx) => requireAbsolutePath(item, `files[${idx}]`))
  const format: BatchExportFormat = payload.format === 'styledHtml' ? 'styledHtml' : 'pdf'
  const blockRemoteImages = Boolean(payload.blockRemoteImages)
  const jobId = typeof payload.jobId === 'string' && payload.jobId.length > 0 ? payload.jobId : undefined
  const pageOptions = isRecord(payload.pageOptions) ? payload.pageOptions : undefined

  return {
    jobId,
    dirPath,
    files,
    outputDir,
    format,
    blockRemoteImages,
    pageOptions
  }
}

const requestRendererHtml = (
  win: BrowserWindow,
  input: BatchExportRenderInput
): Promise<string> => {
  return new Promise((resolve, reject) => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) {
      reject(new Error('Target window is closed'))
      return
    }

    const requestId = randomUUID()
    let settled = false
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('Timed out rendering markdown to HTML'))
    }, RENDER_TIMEOUT_MS)

    const onResponse = (_event: Electron.IpcMainEvent, response: BatchExportRenderResponse): void => {
      if (!response || response.requestId !== requestId) return
      cleanup()
      if (response.error) {
        reject(new Error(response.error))
      } else if (typeof response.html !== 'string') {
        reject(new Error('Renderer returned empty HTML'))
      } else {
        resolve(response.html)
      }
    }

    const onClosed = (): void => {
      cleanup()
      reject(new Error('Window closed during batch export'))
    }

    const cleanup = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ipcMain.removeListener(BATCH_EXPORT_CHANNELS.renderResponse, onResponse)
      win.removeListener('closed', onClosed)
      win.webContents.removeListener('destroyed', onClosed)
    }

    ipcMain.on(BATCH_EXPORT_CHANNELS.renderResponse, onResponse)
    win.once('closed', onClosed)
    win.webContents.once('destroyed', onClosed)

    win.webContents.send(BATCH_EXPORT_CHANNELS.renderRequest, {
      requestId,
      sourcePath: input.sourcePath,
      markdown: input.markdown,
      dirPath: input.dirPath,
      format: input.format
    })
  })
}

const activeServicesByJob = new Map<string, BatchExportService>()

export const registerBatchExportHandlers = (): void => {
  ipcMain.handle(BATCH_EXPORT_CHANNELS.scan, async(_event, payload: unknown) => {
    if (!isRecord(payload)) {
      throw new TypeError('Invalid scan payload')
    }
    const dirPath = requireAbsolutePath(payload.dirPath, 'dirPath')
    const service = new BatchExportService({
      renderMarkdownToHtml: async() => ''
    })
    return service.scanDirectory(dirPath)
  })

  ipcMain.handle(BATCH_EXPORT_CHANNELS.pickFolder, async(event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory']
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) {
      return null
    }
    return result.filePaths[0]
  })

  ipcMain.handle(BATCH_EXPORT_CHANNELS.pickOutputDir, async(event, defaultPath?: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: typeof defaultPath === 'string' && path.isAbsolute(defaultPath) ? defaultPath : undefined
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) {
      return null
    }
    return result.filePaths[0]
  })

  ipcMain.handle(BATCH_EXPORT_CHANNELS.openOutputDir, async(_event, dirPath: unknown) => {
    const validPath = requireAbsolutePath(dirPath, 'dirPath')
    if (validPath.includes('\0')) {
      log.warn('[batch-export] openOutputDir rejected path with null byte')
      return false
    }
    let realPath: string
    try {
      realPath = await fsPromises.realpath(validPath)
      const stat = await fsPromises.stat(realPath)
      if (!stat.isDirectory()) {
        log.warn('[batch-export] openOutputDir target is not a directory:', validPath)
        return false
      }
    } catch (err) {
      log.warn('[batch-export] openOutputDir stat/realpath failed:', err)
      return false
    }
    if (isDangerousExecutableFile(validPath) || isDangerousExecutableFile(realPath)) {
      log.warn('[batch-export] openOutputDir blocked executable bundle:', realPath)
      return false
    }
    const err = await shell.openPath(realPath)
    if (err) {
      log.warn('[batch-export] openOutputDir failed:', err)
      return false
    }
    return true
  })

  ipcMain.handle(BATCH_EXPORT_CHANNELS.start, async(event, payload: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      throw new Error('No owning window found for batch export')
    }
    const request = validateStartRequest(payload)
    const jobId = request.jobId || randomUUID()
    const service = new BatchExportService({
      renderMarkdownToHtml: (input) => requestRendererHtml(win, input),
      createPrintPage: () => createIsolatedPrintPage(request.pageOptions)
    })

    activeServicesByJob.set(jobId, service)
    try {
      return await service.start({ ...request, jobId }, (progress) => {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(BATCH_EXPORT_CHANNELS.progress, progress)
        }
      })
    } finally {
      activeServicesByJob.delete(jobId)
    }
  })

  ipcMain.handle(BATCH_EXPORT_CHANNELS.cancel, async(_event, jobId: unknown) => {
    if (typeof jobId !== 'string' || jobId.length === 0) {
      return false
    }
    const service = activeServicesByJob.get(jobId)
    return service ? service.cancel(jobId) : false
  })
}
