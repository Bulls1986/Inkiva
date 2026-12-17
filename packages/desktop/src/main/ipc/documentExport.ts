import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import log from 'electron-log'
import { isFile2 } from 'common/filesystem'
import { resolveEffectiveBibPaths } from '@shared/citation/frontmatterBib'
import {
  DOCUMENT_EXPORT_CHANNELS,
  type DocumentExportFormat,
  type DocumentExportProgress,
  type DocumentExportRequest,
  type DocumentExportResponse,
  type PandocStatusResult
} from '@shared/types/documentExport'
import {
  exportMarkdownViaPandoc,
  resolvePandocCommand,
  type PandocExportOptions,
  type PandocExportResult
} from '../export/pandocExportService'
import {
  exportPortableZip,
  type PortableZipExportOptions,
  type PortableZipExportResult
} from '../export/portableZipService'
import {
  exportTextBundle,
  exportTextPack,
  type TextBundleExportOptions,
  type TextBundleExportResult
} from '../export/textBundleService'
import { getPath } from '../utils'
import pandoc from '../utils/pandoc'
import {
  PANDOC_EXPORT_EXTENSIONS,
  PORTABLE_ZIP_EXTENSION,
  TEXTBUNDLE_EXTENSION,
  TEXTPACK_EXTENSION,
  deriveExportFileName,
  ensureExportExtension,
  getReusableExportPath,
  getWindowLastExportTarget,
  setWindowLastExportTarget,
  type LastExportTarget
} from '../utils/exportTarget'

export interface DocumentExportDeps {
  checkPandoc: () => Promise<PandocStatusResult>
  showSaveDialog: (
    win: BrowserWindow,
    options: Electron.SaveDialogOptions
  ) => Promise<{ canceled: boolean; filePath?: string }>
  exportPandoc: (options: PandocExportOptions) => Promise<PandocExportResult>
  exportZip: (options: PortableZipExportOptions) => Promise<PortableZipExportResult>
  exportTextBundle?: (options: TextBundleExportOptions) => Promise<TextBundleExportResult>
  exportTextPack?: (options: TextBundleExportOptions) => Promise<TextBundleExportResult>
  notifyProgress: (progress: DocumentExportProgress) => void
  getLastTarget: (win: object) => LastExportTarget | undefined
  setLastTarget: (win: object, target: LastExportTarget) => void
  getDocumentsDir: () => string
}

const getFormatExtension = (format: DocumentExportFormat): string => {
  switch (format) {
    case 'portableZip':
      return PORTABLE_ZIP_EXTENSION
    case 'textbundle':
      return TEXTBUNDLE_EXTENSION
    case 'textpack':
      return TEXTPACK_EXTENSION
    default:
      return PANDOC_EXPORT_EXTENSIONS[format]
  }
}

const getSaveDialogFilters = (format: DocumentExportFormat): Electron.FileFilter[] => {
  switch (format) {
    case 'docx':
      return [{ name: 'Word Document', extensions: ['docx'] }]
    case 'odt':
      return [{ name: 'OpenDocument Text', extensions: ['odt'] }]
    case 'portableZip':
      return [{ name: 'Portable Archive', extensions: ['zip'] }]
    case 'textbundle':
      return [{ name: 'TextBundle Package', extensions: ['textbundle'] }]
    case 'textpack':
      return [{ name: 'TextPack Archive', extensions: ['textpack'] }]
  }
}

const probePandocVersion = (command: string): Promise<string | null> =>
  new Promise((resolve) => {
    let settled = false
    const finish = (version: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(version)
    }

    const child = spawn(command, ['--version'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore']
    })

    let stdout = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish(null)
    }, 3000)

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 256) stdout += chunk.toString('utf8')
    })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      if (code !== 0) {
        finish(null)
        return
      }
      const match = /pandoc(?:\.exe)?\s+([^\s\r\n]+)/i.exec(stdout)
      finish(match ? match[1] : null)
    })
  })

export const checkPandocAvailability = async(): Promise<PandocStatusResult> => {
  if (!pandoc.exists()) {
    return { available: false }
  }
  const version = await probePandocVersion(resolvePandocCommand())
  return { available: true, version }
}

const resolveBaseName = (request: DocumentExportRequest): string => {
  if (request.pathname) {
    const ext = path.extname(request.pathname)
    return path.basename(request.pathname, ext)
  }
  return request.title?.trim() || 'Untitled'
}

export const runDocumentExport = async(
  win: object,
  request: DocumentExportRequest,
  deps: DocumentExportDeps
): Promise<DocumentExportResponse> => {
  const { format } = request

  if (format === 'docx' || format === 'odt') {
    const status = await deps.checkPandoc()
    if (!status.available) {
      return {
        ok: false,
        format,
        errorCode: 'pandoc-missing',
        message: 'Pandoc was not found. Install Pandoc or set INKIVA_PANDOC to its executable path.'
      }
    }
  }

  const extension = getFormatExtension(format)
  const dirname = request.pathname ? path.dirname(request.pathname) : deps.getDocumentsDir()
  const defaultPath = path.join(dirname, deriveExportFileName(resolveBaseName(request), extension))

  let targetPath: string | undefined
  if (request.reuseLastPath) {
    targetPath = getReusableExportPath(deps.getLastTarget(win), format)
  }
  if (!targetPath) {
    const result = await deps.showSaveDialog(win as BrowserWindow, {
      defaultPath,
      filters: getSaveDialogFilters(format)
    })
    if (result.canceled || !result.filePath) {
      return {
        ok: false,
        canceled: true,
        format
      }
    }
    targetPath = ensureExportExtension(result.filePath, extension)
  }

  deps.notifyProgress({
    tabId: request.tabId,
    format,
    filePath: targetPath
  })

  const docDir = request.pathname ? path.dirname(request.pathname) : null

  if (format === 'portableZip' || format === 'textbundle' || format === 'textpack') {
    const runArchive =
      format === 'portableZip'
        ? deps.exportZip
        : format === 'textbundle'
          ? (deps.exportTextBundle ?? exportTextBundle)
          : (deps.exportTextPack ?? exportTextPack)
    const archiveResult = await runArchive({
      markdown: request.markdown,
      targetPath,
      baseDir: docDir
    })
    if (archiveResult.ok) {
      const exportedPath = archiveResult.filePath ?? targetPath
      deps.setLastTarget(win, { type: format, filePath: exportedPath })
      return {
        ok: true,
        format,
        filePath: exportedPath,
        sizeBytes: archiveResult.sizeBytes,
        imageCount: archiveResult.imageCount,
        skippedRemote: archiveResult.skippedRemote,
        missingImages: archiveResult.missingImages
      }
    }
    return {
      ok: false,
      format,
      filePath: targetPath,
      errorCode: archiveResult.errorCode ?? 'unknown',
      message: archiveResult.message,
      imageCount: archiveResult.imageCount,
      skippedRemote: archiveResult.skippedRemote,
      missingImages: archiveResult.missingImages
    }
  }

  const citationFiles = resolveExportCitationFiles(request)
  const pandocResult = await deps.exportPandoc({
    format,
    targetPath,
    markdown: request.markdown,
    docDir,
    bibliographyPath: citationFiles.bibliographyPath,
    cslPath: citationFiles.cslPath
  })
  if (pandocResult.ok) {
    const exportedPath = pandocResult.filePath ?? targetPath
    deps.setLastTarget(win, { type: format, filePath: exportedPath })
    return {
      ok: true,
      format,
      filePath: exportedPath,
      sizeBytes: pandocResult.sizeBytes
    }
  }

  return {
    ok: false,
    format,
    filePath: targetPath,
    errorCode: pandocResult.errorCode ?? 'unknown',
    message: pandocResult.message,
    stderr: pandocResult.stderr,
    stderrTruncated: pandocResult.stderrTruncated,
    exitCode: pandocResult.exitCode
  }
}

export interface DocumentExportCitationConfig {
  enabled: boolean
  globalBibPath?: string | null
  globalCslPath?: string | null
}

let citationConfigProvider: (() => DocumentExportCitationConfig) | null = null

export const setDocumentExportCitationConfigProvider = (
  provider: (() => DocumentExportCitationConfig) | null
): void => {
  citationConfigProvider = provider
}

const resolveExportCitationFiles = (request: DocumentExportRequest): {
  bibliographyPath?: string
  cslPath?: string
} => {
  const explicitBib = request.bibliographyPath?.trim()
  const explicitCsl = request.cslPath?.trim()
  if (explicitBib) {
    return {
      bibliographyPath: isFile2(explicitBib) ? explicitBib : undefined,
      cslPath: explicitCsl && isFile2(explicitCsl) ? explicitCsl : undefined
    }
  }
  const config = citationConfigProvider?.()
  if (!config?.enabled) return {}
  const resolved = resolveEffectiveBibPaths({
    markdown: request.markdown,
    documentPath: request.pathname ?? null,
    globalBibPath: config.globalBibPath,
    globalCslPath: config.globalCslPath,
    homeDir: os.homedir()
  })
  if (!resolved.bibPath || !isFile2(resolved.bibPath)) return {}
  return {
    bibliographyPath: resolved.bibPath,
    cslPath: resolved.cslPath && isFile2(resolved.cslPath) ? resolved.cslPath : undefined
  }
}

export const registerDocumentExportHandlers = (): void => {
  ipcMain.handle(DOCUMENT_EXPORT_CHANNELS.checkPandoc, async(): Promise<PandocStatusResult> => {
    return checkPandocAvailability()
  })

  ipcMain.handle(
    DOCUMENT_EXPORT_CHANNELS.run,
    async(event, request: DocumentExportRequest): Promise<DocumentExportResponse> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) {
        return {
          ok: false,
          format: request.format,
          errorCode: 'unknown',
          message: 'Active window not found.'
        }
      }

      try {
        return await runDocumentExport(win, request, {
          checkPandoc: checkPandocAvailability,
          showSaveDialog: (targetWin, options) => dialog.showSaveDialog(targetWin, options),
          exportPandoc: exportMarkdownViaPandoc,
          exportZip: exportPortableZip,
          notifyProgress: (progress) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send(DOCUMENT_EXPORT_CHANNELS.progress, progress)
            }
          },
          getLastTarget: getWindowLastExportTarget,
          setLastTarget: setWindowLastExportTarget,
          getDocumentsDir: () => getPath('documents')
        })
      } catch (err) {
        log.error('Document export failed:', err)
        return {
          ok: false,
          format: request.format,
          errorCode: 'unknown',
          message: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )
}
