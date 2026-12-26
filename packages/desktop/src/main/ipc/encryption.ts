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
import {
  WriteFileConflictError,
  WriteScopeRetiredError,
  getActiveDocumentWriteWindowGeneration,
  isDocumentWriteGenerationActive,
  isDocumentWriteScopeRetired,
  resolveEncryptionWriteScope,
  runExclusiveDocumentPaths,
  writeFile
} from '../filesystem'
import { guessEncoding } from '../filesystem/encoding'
import { encodeMarkdownBuffer, type MarkdownDocumentOptions } from '../filesystem/markdown'
import { getPath, getRecommendTitleFromMarkdownString } from '../utils'
import {
  decryptDocumentEnvelope,
  encryptDocumentEnvelope,
  verifyPasswordForSession
} from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { getSessionV2DraftStore } from './sessionV2'

const registeredWindows = new Set<number>()
const senderWindowIds = new Map<number, number>()

const trackSenderLifecycle = (event: IpcMainInvokeEvent): number => {
  const win = BrowserWindow.fromWebContents(event.sender)
  const windowId = win?.id ?? -1
  const senderId = event.sender.id
  if (windowId >= 0) {
    senderWindowIds.set(senderId, windowId)
  }
  if (!registeredWindows.has(senderId)) {
    registeredWindows.add(senderId)
    event.sender.once('destroyed', () => {
      registeredWindows.delete(senderId)
      const trackedWinId = senderWindowIds.get(senderId) ?? windowId
      senderWindowIds.delete(senderId)
      // Strictly clear only this window's sessions; never lock identical tabIds in other windows.
      documentEncryptionSessions.clearWindowSessions(trackedWinId)
    })
  }
  return windowId
}

const isEncryptionCallerAlive = (
  event: IpcMainInvokeEvent,
  windowId: number,
  startGen: number | undefined,
  boundScope: string | undefined,
  filePath: string
): boolean => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (event.sender.isDestroyed?.()) {
    return false
  }
  if (win) {
    if (win.isDestroyed?.()) return false
  } else if (windowId >= 0 || startGen !== undefined) {
    return false
  }
  if (startGen !== undefined && !isDocumentWriteGenerationActive(windowId, startGen)) {
    return false
  }
  if (boundScope && filePath && isDocumentWriteScopeRetired(filePath, boundScope)) {
    return false
  }
  return true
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
      const windowId = trackSenderLifecycle(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      const startGen = req?.writeMeta?.windowGeneration ??
        getActiveDocumentWriteWindowGeneration(windowId)?.windowGeneration
      if (!req?.tabId || !req?.password) {
        return { ok: false, reason: 'invalid-input', message: 'Tab ID and password are required.' }
      }
      if (!win || win.isDestroyed?.() || event.sender.isDestroyed?.()) {
        return { ok: false, reason: 'canceled', canceled: true }
      }

      let filePath = typeof req.pathname === 'string' && req.pathname ? req.pathname : ''
      const alreadyExisted = Boolean(filePath)

      if (!filePath) {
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
        const resolved = resolveEncryptionWriteScope(windowId, req.tabId, filePath, req.writeMeta)
        if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, filePath)) {
          return { ok: false, canceled: true, reason: 'canceled' }
        }
        if (resolved.conflict) {
          return {
            ok: false,
            reason: 'conflict',
            message: 'Another window saved a newer version of this file.'
          }
        }
        const encoded = encodeMarkdownBuffer(req.markdown ?? '', toMarkdownOptions(req.options))
        const encrypted = await encryptDocumentEnvelope(encoded, req.password)
        if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, filePath)) {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          return { ok: false, canceled: true, reason: 'canceled' }
        }
        const writeOutcome = await runExclusiveDocumentPaths([filePath], async() => {
          const fresh = resolveEncryptionWriteScope(windowId, req.tabId, filePath, req.writeMeta)
          if (!isEncryptionCallerAlive(event, windowId, startGen, fresh.scope, filePath)) {
            return { kind: 'canceled' as const }
          }
          if (fresh.conflict) {
            return { kind: 'conflict' as const }
          }
          const writeResult = await writeFile(
            filePath,
            Buffer.from(encrypted.envelope, 'utf8'),
            extension,
            undefined,
            undefined,
            fresh.scope,
            undefined,
            fresh.baseFileVersion
          )
          if (!writeResult.written) {
            return writeResult.conflict
              ? { kind: 'conflict' as const }
              : { kind: 'canceled' as const }
          }
          return { kind: 'written' as const, scope: fresh.scope }
        }).catch((err: unknown) => {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          if (err instanceof WriteFileConflictError) {
            return { kind: 'conflict' as const }
          }
          if (err instanceof WriteScopeRetiredError) {
            return { kind: 'canceled' as const }
          }
          throw err
        })

        if (writeOutcome.kind === 'conflict') {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          return {
            ok: false,
            reason: 'conflict',
            message: 'Another window saved a newer version of this file.'
          }
        }
        if (writeOutcome.kind === 'canceled') {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          return { ok: false, canceled: true, reason: 'canceled' }
        }
        if (!isEncryptionCallerAlive(event, windowId, startGen, writeOutcome.scope, filePath)) {
          // Ciphertext is already committed on disk; mark path encrypted but never
          // resurrect a session for a closed or reloaded window.
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          documentEncryptionSessions.markEncryptedPath(filePath)
          return { ok: false, canceled: true, reason: 'canceled' }
        }

        documentEncryptionSessions.setSession({
          tabId: req.tabId,
          windowId,
          pathname: filePath,
          derivedKey: encrypted.derivedKey,
          salt: encrypted.salt,
          scrypt: encrypted.scrypt
        })

        // Purge any pre-existing plaintext V2 draft immediately upon successful
        // encryption so zero plaintext remains in recovery storage (B1).
        if (win && !win.isDestroyed?.()) {
          const restoreBufferId = (win as unknown as { restoreBufferId?: string })?.restoreBufferId
          if (typeof restoreBufferId === 'string' && restoreBufferId.length > 0) {
            try {
              getSessionV2DraftStore()?.clearEncryptedDraft(restoreBufferId, req.tabId)
            } catch {
              // Best-effort purge; renderer also invokes clearEncryptedDraft with generation.
            }
          }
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
      const windowId = trackSenderLifecycle(event)
      const startGen = req?.writeMeta?.windowGeneration ??
        getActiveDocumentWriteWindowGeneration(windowId)?.windowGeneration
      if (!req?.tabId || !req?.pathname || !req?.password) {
        return { ok: false, reason: 'invalid-input', message: 'Path and password are required.' }
      }

      const resolvedPath = path.resolve(req.pathname)
      const resolved = resolveEncryptionWriteScope(windowId, req.tabId, resolvedPath, req.writeMeta)
      if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
        return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
      }
      try {
        const envelope = await fsPromises.readFile(resolvedPath, 'utf8')
        if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
          return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
        }
        const decrypted = await decryptDocumentEnvelope(envelope, req.password)
        if (!decrypted.ok) {
          if (decrypted.reason === 'unsupported-params') {
            return {
              ok: false,
              reason: 'unsupported-params',
              message: 'Unsupported encryption KDF parameters (exceeds memory limit).'
            }
          }
          return { ok: false, reason: decrypted.reason }
        }
        if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
          decrypted.plaintextBytes.fill(0)
          decrypted.derivedKey.fill(0)
          decrypted.salt.fill(0)
          return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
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
      const windowId = trackSenderLifecycle(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      const startGen = req?.writeMeta?.windowGeneration ??
        getActiveDocumentWriteWindowGeneration(windowId)?.windowGeneration
      if (!req?.tabId || !req?.pathname || !req?.currentPassword || !req?.newPassword) {
        return { ok: false, reason: 'invalid-input', message: 'Current and new passwords are required.' }
      }

      const resolvedPath = path.resolve(req.pathname)
      const resolved = resolveEncryptionWriteScope(windowId, req.tabId, resolvedPath, req.writeMeta)
      if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
        return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
      }
      if (resolved.conflict) {
        return {
          ok: false,
          reason: 'conflict',
          message: 'Another window saved a newer version of this file.'
        }
      }
      const session = documentEncryptionSessions.getSessionForWindow(req.tabId, windowId)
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
      if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
        return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
      }

      try {
        const encoded = encodeMarkdownBuffer(req.markdown ?? '', toMarkdownOptions(req.options))
        const encrypted = await encryptDocumentEnvelope(encoded, req.newPassword)
        const extension = path.extname(resolvedPath) || '.md'
        const writeOutcome = await runExclusiveDocumentPaths([resolvedPath], async() => {
          const fresh = resolveEncryptionWriteScope(windowId, req.tabId, resolvedPath, req.writeMeta)
          if (!isEncryptionCallerAlive(event, windowId, startGen, fresh.scope, resolvedPath)) {
            return { kind: 'canceled' as const }
          }
          if (fresh.conflict) {
            return { kind: 'conflict' as const }
          }
          const writeResult = await writeFile(
            resolvedPath,
            Buffer.from(encrypted.envelope, 'utf8'),
            extension,
            undefined,
            undefined,
            fresh.scope,
            undefined,
            fresh.baseFileVersion
          )
          if (!writeResult.written) {
            return writeResult.conflict
              ? { kind: 'conflict' as const }
              : { kind: 'canceled' as const }
          }
          return { kind: 'written' as const, scope: fresh.scope }
        }).catch((err: unknown) => {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          if (err instanceof WriteFileConflictError) {
            return { kind: 'conflict' as const }
          }
          if (err instanceof WriteScopeRetiredError) {
            return { kind: 'canceled' as const }
          }
          throw err
        })

        if (writeOutcome.kind === 'conflict') {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          return {
            ok: false,
            reason: 'conflict',
            message: 'Another window saved a newer version of this file.'
          }
        }
        if (writeOutcome.kind === 'canceled') {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
        }
        if (!isEncryptionCallerAlive(event, windowId, startGen, writeOutcome.scope, resolvedPath)) {
          encrypted.derivedKey.fill(0)
          encrypted.salt.fill(0)
          documentEncryptionSessions.markEncryptedPath(resolvedPath)
          return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
        }

        documentEncryptionSessions.setSession({
          tabId: req.tabId,
          windowId,
          pathname: resolvedPath,
          derivedKey: encrypted.derivedKey,
          salt: encrypted.salt,
          scrypt: encrypted.scrypt
        })

        if (win && !win.isDestroyed?.()) {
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
      const windowId = trackSenderLifecycle(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      const startGen = req?.writeMeta?.windowGeneration ??
        getActiveDocumentWriteWindowGeneration(windowId)?.windowGeneration
      if (!req?.tabId || !req?.pathname || !req?.currentPassword) {
        return { ok: false, reason: 'invalid-input', message: 'Current password is required.' }
      }

      const resolvedPath = path.resolve(req.pathname)
      const resolved = resolveEncryptionWriteScope(windowId, req.tabId, resolvedPath, req.writeMeta)
      if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
        return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
      }
      if (resolved.conflict) {
        return {
          ok: false,
          reason: 'conflict',
          message: 'Another window saved a newer version of this file.'
        }
      }
      const session = documentEncryptionSessions.getSessionForWindow(req.tabId, windowId)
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
      if (!isEncryptionCallerAlive(event, windowId, startGen, resolved.scope, resolvedPath)) {
        return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
      }

      try {
        const markdown = req.markdown ?? ''
        const encoded = encodeMarkdownBuffer(markdown, toMarkdownOptions(req.options))
        const extension = path.extname(resolvedPath) || '.md'
        const writeOutcome = await runExclusiveDocumentPaths([resolvedPath], async() => {
          const fresh = resolveEncryptionWriteScope(windowId, req.tabId, resolvedPath, req.writeMeta)
          if (!isEncryptionCallerAlive(event, windowId, startGen, fresh.scope, resolvedPath)) {
            return { kind: 'canceled' as const }
          }
          if (fresh.conflict) {
            return { kind: 'conflict' as const }
          }
          const writeResult = await writeFile(
            resolvedPath,
            encoded,
            extension,
            undefined,
            undefined,
            fresh.scope,
            undefined,
            fresh.baseFileVersion
          )
          if (!writeResult.written) {
            return writeResult.conflict
              ? { kind: 'conflict' as const }
              : { kind: 'canceled' as const }
          }
          return { kind: 'written' as const, scope: fresh.scope }
        }).catch((err: unknown) => {
          if (err instanceof WriteFileConflictError) {
            return { kind: 'conflict' as const }
          }
          if (err instanceof WriteScopeRetiredError) {
            return { kind: 'canceled' as const }
          }
          throw err
        })

        if (writeOutcome.kind === 'conflict') {
          return {
            ok: false,
            reason: 'conflict',
            message: 'Another window saved a newer version of this file.'
          }
        }
        if (writeOutcome.kind === 'canceled') {
          return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
        }
        if (!isEncryptionCallerAlive(event, windowId, startGen, writeOutcome.scope, resolvedPath)) {
          documentEncryptionSessions.unmarkEncryptedPath(resolvedPath)
          return { ok: false, reason: 'canceled', message: 'Window closed or reloaded.' }
        }

        documentEncryptionSessions.lockTab(req.tabId, windowId)
        documentEncryptionSessions.unmarkEncryptedPath(resolvedPath)

        if (win && !win.isDestroyed?.()) {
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
      const windowId = trackSenderLifecycle(event)
      if (!req?.tabId) return false
      return documentEncryptionSessions.lockTab(req.tabId, windowId)
    }
  )
}
