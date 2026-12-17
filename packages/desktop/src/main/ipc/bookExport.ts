import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import {
  BOOK_EXPORT_CHANNELS,
  type BookEpubEngine,
  type BookExportFileEntry,
  type BookExportFormat,
  type BookExportRenderResponse,
  type BookExportStartRequest
} from '@shared/types/bookExport'
import { countBookWords, scanBookMarkdownFiles } from '../bookExport/bookMergeService'
import { BookExportService } from '../bookExport/bookExportService'
import { ensureExportExtension } from '../utils/exportTarget'
import { checkPandocAvailability } from './documentExport'
import { createIsolatedPrintPage } from './pdfPreview'

const BOOK_RENDER_TIMEOUT_MS = 90_000
const ALLOWED_PICK_EXTENSIONS = new Set(['.md', '.markdown'])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const requireAbsolutePath = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value.length === 0 || !path.isAbsolute(value)) {
    throw new TypeError(`${name} must be an absolute path`)
  }
  return value
}

const validateStartRequest = (payload: unknown): BookExportStartRequest => {
  if (!isRecord(payload)) {
    throw new TypeError('Invalid book export payload')
  }
  if (!Array.isArray(payload.chapters) || payload.chapters.length === 0) {
    throw new TypeError('chapters must be a non-empty array of absolute paths')
  }
  const chapters = payload.chapters.map((item, idx) => requireAbsolutePath(item, `chapters[${idx}]`))
  const targetPath = requireAbsolutePath(payload.targetPath, 'targetPath')
  const format: BookExportFormat = payload.format === 'epub' ? 'epub' : 'pdf'
  const baseDir = typeof payload.baseDir === 'string' && path.isAbsolute(payload.baseDir)
    ? payload.baseDir
    : null
  const title = typeof payload.title === 'string' ? payload.title.slice(0, 240) : 'Untitled Book'
  const author = typeof payload.author === 'string' ? payload.author.slice(0, 240) : ''
  const language = typeof payload.language === 'string' && payload.language.trim()
    ? payload.language.trim().slice(0, 32)
    : 'en'
  const epubEngine: BookEpubEngine =
    payload.epubEngine === 'builtin' || payload.epubEngine === 'pandoc'
      ? payload.epubEngine
      : 'auto'

  return {
    jobId: typeof payload.jobId === 'string' && payload.jobId.length > 0 ? payload.jobId : undefined,
    chapters,
    baseDir,
    targetPath,
    format,
    title,
    author,
    language,
    includeCover: payload.includeCover !== false,
    includeToc: payload.includeToc !== false,
    pageBreakBetweenChapters: payload.pageBreakBetweenChapters !== false,
    blockRemoteImages: Boolean(payload.blockRemoteImages),
    epubEngine,
    pageOptions: isRecord(payload.pageOptions) ? payload.pageOptions : undefined
  }
}

const requestRendererBookHtml = (
  win: BrowserWindow,
  input: {
    markdown: string
    title: string
    tocHtml: string
    baseDir?: string | null
  }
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
      reject(new Error('Timed out rendering book HTML for PDF export'))
    }, BOOK_RENDER_TIMEOUT_MS)

    const onResponse = (_event: Electron.IpcMainEvent, response: BookExportRenderResponse): void => {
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
      reject(new Error('Window closed during book export'))
    }

    const cleanup = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ipcMain.removeListener(BOOK_EXPORT_CHANNELS.renderResponse, onResponse)
      win.removeListener('closed', onClosed)
      win.webContents.removeListener('destroyed', onClosed)
    }

    ipcMain.on(BOOK_EXPORT_CHANNELS.renderResponse, onResponse)
    win.once('closed', onClosed)
    win.webContents.once('destroyed', onClosed)

    win.webContents.send(BOOK_EXPORT_CHANNELS.renderRequest, {
      requestId,
      markdown: input.markdown,
      title: input.title,
      tocHtml: input.tocHtml,
      baseDir: input.baseDir ?? null
    })
  })
}

const activeServicesByJob = new Map<string, BookExportService>()

export const registerBookExportHandlers = (): void => {
  ipcMain.handle(BOOK_EXPORT_CHANNELS.scan, async(_event, payload: unknown) => {
    if (!isRecord(payload)) {
      throw new TypeError('Invalid book scan payload')
    }
    const dirPath = requireAbsolutePath(payload.dirPath, 'dirPath')
    return scanBookMarkdownFiles(dirPath)
  })

  ipcMain.handle(BOOK_EXPORT_CHANNELS.pickFolder, async(event) => {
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

  ipcMain.handle(BOOK_EXPORT_CHANNELS.pickFiles, async(event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return []
    }

    const entries: BookExportFileEntry[] = []
    for (const filePath of result.filePaths) {
      if (!ALLOWED_PICK_EXTENSIONS.has(path.extname(filePath).toLowerCase())) continue
      try {
        const stat = await fs.stat(filePath)
        if (!stat.isFile()) continue
        const content = await fs.readFile(filePath, 'utf8')
        entries.push({
          path: filePath,
          filename: path.basename(filePath),
          sizeBytes: stat.size,
          wordCount: countBookWords(content),
          mtimeMs: stat.mtimeMs
        })
      } catch {
        // Ignore unreadable selections
      }
    }
    return entries
  })

  ipcMain.handle(BOOK_EXPORT_CHANNELS.pickSaveTarget, async(event, payload: unknown) => {
    if (!isRecord(payload)) {
      throw new TypeError('Invalid save dialog payload')
    }
    const format: BookExportFormat = payload.format === 'epub' ? 'epub' : 'pdf'
    const ext = format === 'epub' ? '.epub' : '.pdf'
    const defaultPath = typeof payload.defaultPath === 'string' && payload.defaultPath.length > 0
      ? payload.defaultPath
      : undefined
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.SaveDialogOptions = {
      defaultPath,
      filters: format === 'epub'
        ? [{ name: 'EPUB E-Book', extensions: ['epub'] }]
        : [{ name: 'PDF Document', extensions: ['pdf'] }]
    }
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) {
      return null
    }
    return ensureExportExtension(result.filePath, ext)
  })

  ipcMain.handle(BOOK_EXPORT_CHANNELS.start, async(event, payload: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      throw new Error('No owning window found for book export')
    }
    const request = validateStartRequest(payload)
    const jobId = request.jobId || randomUUID()
    const service = new BookExportService({
      renderBookToHtml: (input) => requestRendererBookHtml(win, input),
      createPrintPage: () => createIsolatedPrintPage(request.pageOptions),
      checkPandoc: checkPandocAvailability
    })

    activeServicesByJob.set(jobId, service)
    try {
      return await service.exportBook({ ...request, jobId }, (progress) => {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(BOOK_EXPORT_CHANNELS.progress, progress)
        }
      })
    } finally {
      activeServicesByJob.delete(jobId)
    }
  })

  ipcMain.handle(BOOK_EXPORT_CHANNELS.cancel, async(_event, jobId: unknown) => {
    if (typeof jobId !== 'string' || jobId.length === 0) return false
    const service = activeServicesByJob.get(jobId)
    return service ? service.cancel(jobId) : false
  })

  ipcMain.handle(BOOK_EXPORT_CHANNELS.showItemInFolder, async(_event, filePath: unknown) => {
    const validPath = requireAbsolutePath(filePath, 'filePath')
    shell.showItemInFolder(validPath)
    return true
  })
}
