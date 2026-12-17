import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import {
  TYPST_EXPORT_CHANNELS,
  toPlainTypstPdfExportRequest,
  type TypstCliProbeResult,
  type TypstPdfExportRequest,
  type TypstPdfExportResponse
} from '@shared/types/typstExport'
import {
  exportMarkdownViaTypst,
  probeTypstCli,
  type TypstPdfExportOptions
} from '../export/typstExportService'
import { getPath } from '../utils'
import { deriveExportFileName, ensureExportExtension } from '../utils/exportTarget'

let handlersRegistered = false

export interface TypstExportIpcDeps {
  probeTypst: () => Promise<TypstCliProbeResult>
  showSaveDialog: (
    win: BrowserWindow,
    options: Electron.SaveDialogOptions
  ) => Promise<{ canceled: boolean; filePath?: string }>
  exportTypst: (options: TypstPdfExportOptions) => Promise<TypstPdfExportResponse>
  getDocumentsDir: () => string
}

function resolveBaseName(request: TypstPdfExportRequest): string {
  if (request.pathname) {
    const ext = path.extname(request.pathname)
    return path.basename(request.pathname, ext)
  }
  return request.title?.trim() || 'Untitled'
}

export async function runTypstPdfExport(
  win: BrowserWindow | null | undefined,
  rawRequest: TypstPdfExportRequest,
  deps: TypstExportIpcDeps
): Promise<TypstPdfExportResponse> {
  const request = toPlainTypstPdfExportRequest(rawRequest)
  const probe = await deps.probeTypst()
  if (!probe.available) {
    return {
      ok: false,
      errorCode: 'typst-missing',
      message: 'Local typst CLI was not found on PATH or INKIVA_TYPST.'
    }
  }

  if (!win) {
    return {
      ok: false,
      errorCode: 'unknown',
      message: 'Unable to resolve active window for Typst PDF export.'
    }
  }

  const docDir = request.pathname ? path.dirname(request.pathname) : null
  const baseDir = docDir ?? deps.getDocumentsDir()
  const defaultPath = path.join(baseDir, deriveExportFileName(resolveBaseName(request), '.pdf'))

  const saveRes = await deps.showSaveDialog(win, {
    defaultPath,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  })

  if (saveRes.canceled || !saveRes.filePath) {
    return {
      ok: false,
      canceled: true
    }
  }

  const targetPath = ensureExportExtension(saveRes.filePath, '.pdf')
  return await deps.exportTypst({
    targetPath,
    markdown: request.markdown,
    docDir,
    title: request.title,
    template: request.template,
    paperSize: request.paperSize,
    margin: request.margin,
    fontSizePt: request.fontSizePt,
    fontFamily: request.fontFamily
  })
}

export function registerTypstExportHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  ipcMain.handle(
    TYPST_EXPORT_CHANNELS.probe,
    async(): Promise<TypstCliProbeResult> => {
      return await probeTypstCli()
    }
  )

  ipcMain.handle(
    TYPST_EXPORT_CHANNELS.exportPdf,
    async(event, rawRequest: TypstPdfExportRequest): Promise<TypstPdfExportResponse> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return await runTypstPdfExport(win, rawRequest, {
        probeTypst: () => probeTypstCli(),
        showSaveDialog: (w, opts) => dialog.showSaveDialog(w, opts),
        exportTypst: (opts) => exportMarkdownViaTypst(opts),
        getDocumentsDir: () => getPath('documents')
      })
    }
  )
}
