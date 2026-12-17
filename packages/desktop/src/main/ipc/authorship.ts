import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import {
  AUTHORSHIP_CHANNELS,
  type AuthorshipClearOptions,
  type AuthorshipExportReportRequest,
  type AuthorshipExportReportResult,
  type AuthorshipSaveInput
} from '@shared/types/authorship'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import {
  buildProvenanceReport,
  getAuthorshipStore
} from '../documentState/authorshipStore'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'

export const registerAuthorshipHandlers = (): void => {
  const store = getAuthorshipStore()

  ipcMain.handle(AUTHORSHIP_CHANNELS.load, (_event, pathname: string | null) =>
    store.load(pathname)
  )

  ipcMain.handle(
    AUTHORSHIP_CHANNELS.save,
    (_event, pathname: string | null, input: AuthorshipSaveInput) => store.save(pathname, input)
  )

  ipcMain.on(
    AUTHORSHIP_CHANNELS.saveSync,
    (event, pathname: string | null, input: AuthorshipSaveInput) => {
      event.returnValue = store.saveSync(pathname, input)
    }
  )

  ipcMain.handle(
    AUTHORSHIP_CHANNELS.clear,
    (_event, pathname: string | null, options?: AuthorshipClearOptions) =>
      store.clear(pathname, Boolean(options?.companionEnabled))
  )

  ipcMain.handle(
    AUTHORSHIP_CHANNELS.exportReport,
    async(event, request: AuthorshipExportReportRequest): Promise<AuthorshipExportReportResult> => {
      if (
        isEncryptedDocumentContent(request.markdown) ||
        (request.filePath && documentEncryptionSessions.isEncryptedPath(request.filePath))
      ) {
        return {
          ok: false,
          canceled: false,
          format: request.format,
          content: '',
          error: 'Authorship report export is blocked for encrypted documents.'
        }
      }
      const report = buildProvenanceReport({
        filePath: request.filePath,
        markdown: request.markdown,
        segments: request.segments ?? [],
        format: request.format
      })

      if (!request.saveToFile) {
        return {
          ok: true,
          format: report.format,
          content: report.content
        }
      }

      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const baseName = request.filePath
        ? path.basename(request.filePath, path.extname(request.filePath))
        : 'authorship-provenance'
      const ext = report.format === 'json' ? 'json' : 'md'
      const defaultPath = request.filePath
        ? path.join(path.dirname(request.filePath), `${baseName}.authorship.${ext}`)
        : `${baseName}.authorship.${ext}`

      const saveOptions = {
        defaultPath,
        filters: [
          {
            name: report.format === 'json' ? 'JSON' : 'Markdown',
            extensions: [ext]
          }
        ]
      }
      const dialogRes = win
        ? await dialog.showSaveDialog(win, saveOptions)
        : await dialog.showSaveDialog(saveOptions)

      if (dialogRes.canceled || !dialogRes.filePath) {
        return {
          ok: false,
          canceled: true,
          format: report.format,
          content: report.content
        }
      }

      try {
        await fs.writeFile(dialogRes.filePath, report.content, 'utf8')
        return {
          ok: true,
          format: report.format,
          savedPath: dialogRes.filePath,
          content: report.content
        }
      } catch (err) {
        return {
          ok: false,
          format: report.format,
          content: report.content,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )
}
