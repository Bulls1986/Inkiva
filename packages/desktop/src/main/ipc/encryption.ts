import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import iconv from 'iconv-lite'
import {
  ENCRYPTION_CHANNELS,
  type ChangePasswordRequest,
  type EncryptDocumentRequest,
  type EncryptDocumentResult,
  type EncryptionActionResult,
  type LockDocumentRequest,
  type RemoveEncryptionRequest,
  type UnlockDocumentRequest,
  type UnlockDocumentResult
} from '@shared/types/encryption'
import { CRLF_LINE_ENDING_REG, LF_LINE_ENDING_REG, LINE_ENDING_REG } from '../config'
import { writeFile } from '../filesystem'
import { guessEncoding } from '../filesystem/encoding'
import { encodeMarkdownBuffer, type MarkdownDocumentOptions } from '../filesystem/markdown'
import { getPath, getRecommendTitleFromMarkdownString } from '../utils'
import {
  decryptDocumentEnvelope,
  encryptDocumentEnvelope,
  verifyPasswordForSession
} from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'

const registeredWindows = new Set<number>()
const senderTabIds = new Map<number, Set<string>>()
const senderWindowIds = new Map<number, number>()

const trackSenderLifecycle = (event: IpcMainInvokeEvent, tabId?: string): number => {
  const win = BrowserWindow.fromWebContents(event.sender)
  const windowId = win?.id ?? -1
  const senderId = event.sender.id
  if (windowId >= 0) {
    senderWindowIds.set(senderId, windowId)
  }
  if (tabId) {
    let tabs = senderTabIds.get(senderId)
    if (!tabs) {
      tabs = new Set<string>()
      senderTabIds.set(senderId, tabs)
    }
    tabs.add(tabId)
  }
  if (!registeredWindows.has(senderId)) {
    registeredWindows.add(senderId)
    event.sender.once('destroyed', () => {
      registeredWindows.delete(senderId)
      const trackedWinId = senderWindowIds.get(senderId) ?? windowId
      senderWindowIds.delete(senderId)
      if (trackedWinId >= 0) {
        documentEncryptionSessions.clearWindowSessions(trackedWinId)
      }
      const tabs = senderTabIds.get(senderId)
      senderTabIds.delete(senderId)
      if (tabs) {
        for (const id of tabs) {
          documentEncryptionSessions.lockTab(id)
        }
      }
    })
  }
  return windowId
}

const toMarkdownOptions = (
  options?: EncryptDocumentRequest['options']
): MarkdownDocumentOptions => ({
  encoding: {
    encoding: options?.encoding?.encoding || 'utf8',
    isBom: Boolean(options?.encoding?.isBom)
  },
  lineEnding: options?.lineEnding === 'crlf' ? 'crlf' : 'lf',
  adjustLineEndingOnSave: Boolean(options?.adjustLineEndingOnSave)
})

const decodeDecryptedMarkdown = (
  bytes: Buffer,
  req: UnlockDocumentRequest
): Omit<UnlockDocumentResult, 'ok' | 'reason' | 'message'> => {
  const encoding = guessEncoding(bytes, req.autoGuessEncoding !== false)
  const encodingName = iconv.encodingExists(encoding.encoding) ? encoding.encoding : 'utf8'
  let markdown = iconv.decode(bytes, encodingName)

  const isLf = LF_LINE_ENDING_REG.test(markdown)
  const isCrlf = CRLF_LINE_ENDING_REG.test(markdown)
  const isMixedLineEndings = isLf && isCrlf
  const isUnknownEnding = !isLf && !isCrlf
  let lineEnding: 'lf' | 'crlf' = req.preferredEol === 'crlf' ? 'crlf' : 'lf'
  if (isLf && !isCrlf) {
    lineEnding = 'lf'
  } else if (isCrlf && !isLf) {
    lineEnding = 'crlf'
  }

  let adjustLineEndingOnSave = false
  if (isMixedLineEndings || isUnknownEnding || lineEnding !== 'lf') {
    markdown = markdown.replace(LINE_ENDING_REG, '\n')
    adjustLineEndingOnSave = !req.autoNormalizeLineEndings && (isMixedLineEndings || lineEnding !== 'lf')
  }

  let trimTrailingNewline =
    typeof req.trimTrailingNewline === 'number' ? req.trimTrailingNewline : 2
  if (trimTrailingNewline === 2) {
    if (!markdown) {
      trimTrailingNewline = 3
    } else if (markdown.endsWith('\n\n')) {
      trimTrailingNewline = 2
    } else if (markdown.endsWith('\n')) {
      trimTrailingNewline = 1
    } else {
      trimTrailingNewline = 0
    }
  }

  return {
    markdown,
    encoding: {
      encoding: encoding.encoding,
      isBom: Boolean(encoding.isBom)
    },
    lineEnding,
    adjustLineEndingOnSave,
    trimTrailingNewline,
    isMixedLineEndings
  }
}

export const registerEncryptionHandlers = (): void => {
  app.on('will-quit', () => {
    documentEncryptionSessions.clearAll()
  })

  ipcMain.handle(
    ENCRYPTION_CHANNELS.encrypt,
    async(event, req: EncryptDocumentRequest): Promise<EncryptDocumentResult> => {
      const windowId = trackSenderLifecycle(event, req?.tabId)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!req?.tabId || !req?.password) {
        return { ok: false, reason: 'invalid-input', message: 'Tab ID and password are required.' }
      }

      let filePath = typeof req.pathname === 'string' && req.pathname ? req.pathname : ''
      const alreadyExisted = Boolean(filePath)

      if (!filePath) {
        if (!win) {
          return { ok: false, reason: 'canceled', canceled: true }
        }
        const recommended = getRecommendTitleFromMarkdownString(req.markdown) || req.filename || 'Untitled'
        const dialogResult = await dialog.showSaveDialog(win, {
          defaultPath: path.join(req.defaultPath || getPath('documents'), `${recommended}.md`)
        })
        if (dialogResult.canceled || !dialogResult.filePath) {
          return { ok: false, canceled: true, reason: 'canceled' }
        }
        filePath = dialogResult.filePath
      }

      filePath = path.resolve(filePath)
      const extension = path.extname(filePath) || '.md'
      if (!filePath.endsWith(extension)) {
        filePath += extension
      }

      try {
        const encoded = encodeMarkdownBuffer(req.markdown ?? '', toMarkdownOptions(req.options))
        const encrypted = await encryptDocumentEnvelope(encoded, req.password)
        try {
          await writeFile(filePath, Buffer.from(encrypted.envelope, 'utf8'), extension, undefined)
        } catch (err) {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          throw err
        }

        documentEncryptionSessions.setSession({
          tabId: req.tabId,
          windowId,
          pathname: filePath,
          derivedKey: encrypted.derivedKey,
          salt: encrypted.salt,
          scrypt: encrypted.scrypt
        })

        if (win) {
          if (!alreadyExisted) {
            ipcMain.emit('window-add-file-path', win.id, filePath)
            ipcMain.emit('menu-add-recently-used', filePath)
          }
          ipcMain.emit('window-file-saved', win.id, filePath, encrypted.envelope)
        }

        return {
          ok: true,
          pathname: filePath,
          filename: path.basename(filePath)
        }
      } catch (err) {
        return {
          ok: false,
          reason: 'io-error',
          message: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  ipcMain.handle(
    ENCRYPTION_CHANNELS.unlock,
    async(event, req: UnlockDocumentRequest): Promise<UnlockDocumentResult> => {
      const windowId = trackSenderLifecycle(event, req?.tabId)
      if (!req?.tabId || !req?.pathname || !req?.password) {
        return { ok: false, reason: 'invalid-input', message: 'Path and password are required.' }
      }

      const resolvedPath = path.resolve(req.pathname)
      try {
        const envelope = await fsPromises.readFile(resolvedPath, 'utf8')
        const decrypted = await decryptDocumentEnvelope(envelope, req.password)
        if (!decrypted.ok) {
          if (decrypted.reason === 'unsupported-params') {
            return {
              ok: false,
              reason: 'unsupported-version',
              message: 'Unsupported encryption KDF parameters (exceeds memory limit).'
            }
          }
          return { ok: false, reason: decrypted.reason }
        }

        const decoded = decodeDecryptedMarkdown(decrypted.plaintextBytes, req)
        decrypted.plaintextBytes.fill(0)

        documentEncryptionSessions.setSession({
          tabId: req.tabId,
          windowId,
          pathname: resolvedPath,
          derivedKey: decrypted.derivedKey,
          salt: decrypted.salt,
          scrypt: decrypted.scrypt
        })

        return {
          ok: true,
          ...decoded
        }
      } catch (err) {
        return {
          ok: false,
          reason: 'io-error',
          message: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  ipcMain.handle(
    ENCRYPTION_CHANNELS.changePassword,
    async(event, req: ChangePasswordRequest): Promise<EncryptionActionResult> => {
      const windowId = trackSenderLifecycle(event, req?.tabId)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!req?.tabId || !req?.pathname || !req?.currentPassword || !req?.newPassword) {
        return { ok: false, reason: 'invalid-input', message: 'Current and new passwords are required.' }
      }

      const resolvedPath = path.resolve(req.pathname)
      const session = documentEncryptionSessions.getSession(req.tabId)
      if (!session) {
        return { ok: false, reason: 'session-missing', message: 'Unlock the document before changing its password.' }
      }

      const verified = await verifyPasswordForSession(
        req.currentPassword,
        session.salt,
        session.derivedKey,
        session.scrypt
      )
      if (!verified) {
        return { ok: false, reason: 'wrong-password' }
      }

      try {
        const encoded = encodeMarkdownBuffer(req.markdown ?? '', toMarkdownOptions(req.options))
        const encrypted = await encryptDocumentEnvelope(encoded, req.newPassword)
        const extension = path.extname(resolvedPath) || '.md'
        try {
          await writeFile(resolvedPath, Buffer.from(encrypted.envelope, 'utf8'), extension, undefined)
        } catch (err) {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          throw err
        }

        documentEncryptionSessions.setSession({
          tabId: req.tabId,
          windowId,
          pathname: resolvedPath,
          derivedKey: encrypted.derivedKey,
          salt: encrypted.salt,
          scrypt: encrypted.scrypt
        })

        if (win) {
          ipcMain.emit('window-file-saved', win.id, resolvedPath, encrypted.envelope)
        }
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          reason: 'io-error',
          message: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  ipcMain.handle(
    ENCRYPTION_CHANNELS.removeEncryption,
    async(event, req: RemoveEncryptionRequest): Promise<EncryptionActionResult> => {
      trackSenderLifecycle(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!req?.tabId || !req?.pathname || !req?.currentPassword) {
        return { ok: false, reason: 'invalid-input', message: 'Current password is required.' }
      }

      const resolvedPath = path.resolve(req.pathname)
      const session = documentEncryptionSessions.getSession(req.tabId)
      if (!session) {
        return { ok: false, reason: 'session-missing', message: 'Unlock the document before removing encryption.' }
      }

      const verified = await verifyPasswordForSession(
        req.currentPassword,
        session.salt,
        session.derivedKey,
        session.scrypt
      )
      if (!verified) {
        return { ok: false, reason: 'wrong-password' }
      }

      try {
        const markdown = req.markdown ?? ''
        const encoded = encodeMarkdownBuffer(markdown, toMarkdownOptions(req.options))
        const extension = path.extname(resolvedPath) || '.md'
        await writeFile(resolvedPath, encoded, extension, undefined)

        documentEncryptionSessions.lockTab(req.tabId)
        documentEncryptionSessions.unmarkEncryptedPath(resolvedPath)

        if (win) {
          ipcMain.emit('window-file-saved', win.id, resolvedPath, markdown)
        }
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          reason: 'io-error',
          message: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  ipcMain.handle(
    ENCRYPTION_CHANNELS.lock,
    async(event, req: LockDocumentRequest): Promise<boolean> => {
      trackSenderLifecycle(event)
      if (!req?.tabId) return false
      return documentEncryptionSessions.lockTab(req.tabId)
    }
  )
}
