import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, ipcMain } from 'electron'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const isSameOrWithinTrustedRoot = (
  trustedRoot: string,
  candidatePath: string,
  platform: NodeJS.Platform = process.platform
): boolean => {
  const resolveReal = (target: string): string => {
    try {
      return fs.realpathSync(target)
    } catch {
      return path.resolve(target)
    }
  }
  const caseFold = platform === 'win32' || platform === 'darwin'
  const normalizedRoot = caseFold ? resolveReal(trustedRoot).toLowerCase() : resolveReal(trustedRoot)
  const normalizedCandidate = caseFold
    ? resolveReal(candidatePath).toLowerCase()
    : resolveReal(candidatePath)
  return (
    normalizedCandidate === normalizedRoot ||
    isPathWithinRealRoot(normalizedRoot, normalizedCandidate)
  )
}
import {
  ASSETS_RENAME_CHANNELS,
  type AssetsRenameExecuteRequest,
  type AssetsRenameInspectRequest,
  type AssetsRenameOpenTabInput
} from '@shared/types/assetsRename'
import {
  AssetsRenameService,
  rewriteDocumentAssetLinks,
  type OpenTabsProbeResult
} from '../assetsRename/assetsRenameService'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  getCommittedDocumentPath,
  getDocumentFileCommitVersion,
  isDocumentFileVersionConflict,
  isDocumentPathOpStale,
  isDocumentTabWriteRetired,
  isDocumentWriteGenerationActive,
  recordCommittedAssetRelocation,
  recordDocumentFileCommit,
  resolveBoundDocumentWriteScope,
  runExclusiveDocumentPathMutation,
  runInDocumentWriteQueue,
  tryCommitDocumentPathOp,
  writeFileDirect
} from '../filesystem'
import { loadMarkdownFile, writeMarkdownFileDirect } from '../filesystem/markdown'

const TABS_PROBE_TIMEOUT_MS = 1500

interface PendingProbe {
  resolve: (tabs: AssetsRenameOpenTabInput[]) => void
  reject: (err: Error) => void
  dispose: () => void
}

let sequence = 0
const pendingProbes = new Map<string, PendingProbe>()

const probeWindowTabs = (win: BrowserWindow): Promise<AssetsRenameOpenTabInput[]> => {
  const windowId = win.id
  const sender = win.webContents
  const requestId = `assets-probe-${windowId}-${Date.now()}-${sequence++}`
  return new Promise<AssetsRenameOpenTabInput[]>((resolve, reject) => {
    const fail = (err: Error): void => {
      const pending = pendingProbes.get(requestId)
      if (!pending) return
      pendingProbes.delete(requestId)
      pending.dispose()
      pending.reject(err)
    }
    const onDestroyed = (): void => fail(new Error(`Window ${windowId} destroyed during probe`))
    const timer = setTimeout(
      () => fail(new Error(`Window ${windowId} open-tabs probe timed out`)),
      TABS_PROBE_TIMEOUT_MS
    )
    const dispose = (): void => {
      clearTimeout(timer)
      sender.removeListener('destroyed', onDestroyed)
    }
    sender.once('destroyed', onDestroyed)
    pendingProbes.set(requestId, { resolve, reject, dispose })
    try {
      sender.send('mt::assets-rename::tabs-probe-request', requestId)
    } catch (err) {
      fail(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

export interface RegisterAssetsRenameOptions {
  getEditorWindows?: () => BrowserWindow[]
}

let customEditorWindowsProvider: (() => BrowserWindow[]) | null = null

export const setAssetsRenameEditorWindowsProvider = (
  provider: (() => BrowserWindow[]) | null
): void => {
  customEditorWindowsProvider = provider
}

const getCandidateEditorWindows = (
  options: RegisterAssetsRenameOptions
): BrowserWindow[] => {
  if (options.getEditorWindows) return options.getEditorWindows()
  if (customEditorWindowsProvider) return customEditorWindowsProvider()
  return BrowserWindow.getAllWindows().filter((win) => {
    if (win.isDestroyed()) return false
    const url = win.webContents?.getURL?.() || ''
    return !url.includes('type=setting') && !url.includes('pdfPreview')
  })
}

export const registerAssetsRenameHandlers = (
  options: RegisterAssetsRenameOptions = {}
): void => {
  ipcMain.on(
    'mt::assets-rename::tabs-probe-response',
    (_event, requestId: string, tabs: AssetsRenameOpenTabInput[]) => {
      const pending = pendingProbes.get(requestId)
      if (!pending) return
      pendingProbes.delete(requestId)
      pending.dispose()
      pending.resolve(Array.isArray(tabs) ? tabs : [])
    }
  )

  const probeOpenTabs = async(): Promise<OpenTabsProbeResult> => {
    const editorWins = getCandidateEditorWindows(options).filter((win) => !win.isDestroyed())
    if (editorWins.length === 0) {
      return { ok: true, tabs: [] }
    }
    const collected: AssetsRenameOpenTabInput[] = []
    for (const win of editorWins) {
      try {
        const tabs = await probeWindowTabs(win)
        collected.push(...tabs)
      } catch (err) {
        return {
          ok: false,
          tabs: collected,
          reason: err instanceof Error ? err.message : String(err)
        }
      }
    }
    return { ok: true, tabs: collected }
  }

  const createExecuteService = (ctx: {
    winId?: number
    tabId?: string
    fromPath?: string
    toPath?: string
    boundScope?: string | null
    baseFromFileVersion?: number
    baseToFileVersion?: number
  }) => {
    const resolveUnlockedEncryptedTabId = (filePath: string): string | undefined => {
      const { winId, tabId, fromPath } = ctx
      if (tabId) {
        const byTab = winId !== undefined
          ? documentEncryptionSessions.getSessionForWindow(tabId, winId)
          : documentEncryptionSessions.getSession(tabId)
        if (byTab) return tabId
      }
      if (fromPath) {
        const byFrom = documentEncryptionSessions.findSessionTabIdByPath(fromPath, winId)
        if (byFrom) return byFrom
      }
      return documentEncryptionSessions.findSessionTabIdByPath(filePath, winId)
    }

    const assertCanRewrite = (filePath: string): void => {
      if (
        ctx.fromPath &&
        isDocumentFileVersionConflict(ctx.fromPath, ctx.boundScope ?? undefined, ctx.baseFromFileVersion)
      ) {
        throw new Error('Asset link rewrite blocked because the source file was modified in another window')
      }
      if (
        isDocumentFileVersionConflict(filePath, ctx.boundScope ?? undefined, ctx.baseToFileVersion)
      ) {
        throw new Error('Asset link rewrite blocked because the target file was modified in another window')
      }
    }

    const service = new AssetsRenameService({
      probeOpenTabs,
      rewriteEncryptedAssets: true,
      readTextFile: async(filePath) => {
        const loaded = await loadMarkdownFile(filePath, 'lf', true, 2, false)
        return loaded.markdown
      },
      rewriteDiskFile: async(filePath, transform) => {
        // Strictly serialize read -> transform -> write inside DocumentWriteQueue (Lock 2)
        // under the caller's outer path-mutation mutex (Lock 1) to prevent concurrent save races.
        return runInDocumentWriteQueue(filePath, async() => {
          assertCanRewrite(filePath)
          const rawUtf8 = await fsPromises.readFile(filePath, 'utf8')
          assertCanRewrite(filePath)
          if (isEncryptedDocumentContent(rawUtf8)) {
            const sessionTabId = resolveUnlockedEncryptedTabId(filePath)
            if (!sessionTabId) {
              throw new Error('Encrypted document is locked; cannot rewrite companion asset links.')
            }
            const decrypted = documentEncryptionSessions.decryptForTab(sessionTabId, rawUtf8, ctx.winId)
            if (!decrypted.ok) {
              throw new Error(`Unable to decrypt document for asset link rewrite (${decrypted.reason}).`)
            }
            const hasBom =
              decrypted.plaintextBytes.length >= 3 &&
              decrypted.plaintextBytes[0] === 0xef &&
              decrypted.plaintextBytes[1] === 0xbb &&
              decrypted.plaintextBytes[2] === 0xbf
            const text = hasBom
              ? decrypted.plaintextBytes.subarray(3).toString('utf8')
              : decrypted.plaintext
            decrypted.plaintextBytes.fill(0)
            const rewritten = transform(text)
            if (rewritten.rewrittenCount > 0) {
              assertCanRewrite(filePath)
              const textBuf = Buffer.from(rewritten.markdown, 'utf8')
              const payloadBuf = hasBom
                ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), textBuf])
                : textBuf
              let envelope: string | null
              try {
                envelope = documentEncryptionSessions.encryptForTab(sessionTabId, payloadBuf, ctx.winId)
              } finally {
                textBuf.fill(0)
                payloadBuf.fill(0)
              }
              if (!envelope) {
                throw new Error('Encrypted document session disappeared during asset link rewrite.')
              }
              const ext = path.extname(filePath) || '.md'
              assertCanRewrite(filePath)
              await writeFileDirect(filePath, Buffer.from(envelope, 'utf8'), ext, undefined)
              recordDocumentFileCommit(filePath, ctx.boundScope ?? undefined)
            }
            return rewritten
          }
          const loaded = await loadMarkdownFile(filePath, 'lf', true, 2, false)
          const rewritten = transform(loaded.markdown)
          if (rewritten.rewrittenCount > 0) {
            assertCanRewrite(filePath)
            await writeMarkdownFileDirect(filePath, rewritten.markdown, {
              adjustLineEndingOnSave: loaded.adjustLineEndingOnSave,
              lineEnding: loaded.lineEnding,
              encoding: loaded.encoding
            })
            recordDocumentFileCommit(filePath, ctx.boundScope ?? undefined)
          }
          return rewritten
        })
      }
    })
    return { service, resolveUnlockedEncryptedTabId }
  }

  const inspectService = createExecuteService({}).service

  ipcMain.handle(
    ASSETS_RENAME_CHANNELS.inspect,
    (event, request: AssetsRenameInspectRequest) => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      if (!trustedRoot) {
        throw new Error('No trusted workspace root is associated with this window')
      }
      if (request.rootPath && !isSameOrWithinTrustedRoot(trustedRoot, request.rootPath)) {
        throw new Error('Requested assets rename root escapes trusted workspace')
      }
      return inspectService.inspect({ ...request, rootPath: trustedRoot })
    }
  )

  ipcMain.handle(
    ASSETS_RENAME_CHANNELS.execute,
    async(event, request: AssetsRenameExecuteRequest & { tabId?: string }) => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      if (!trustedRoot) {
        throw new Error('No trusted workspace root is associated with this window')
      }
      if (request.rootPath && !isSameOrWithinTrustedRoot(trustedRoot, request.rootPath)) {
        throw new Error('Requested assets rename root escapes trusted workspace')
      }
      const senderWin = BrowserWindow.fromWebContents(event.sender)
      const { writeMeta } = request
      const boundScope = senderWin && request.tabId
        ? resolveBoundDocumentWriteScope(senderWin.id, request.tabId, writeMeta)
        : null
      const baseFromFileVersion =
        typeof writeMeta?.baseFileVersion === 'number' &&
        Number.isSafeInteger(writeMeta.baseFileVersion) &&
        writeMeta.baseFileVersion >= 0
          ? writeMeta.baseFileVersion
          : getDocumentFileCommitVersion(request.fromPath)
      const baseToFileVersion = getDocumentFileCommitVersion(request.toPath)
      const isSourceStale = (winId: number, tabId: string | undefined, fromPath: string): boolean => {
        if (!tabId) return false
        const fromResolved = path.resolve(fromPath)
        const committed = getCommittedDocumentPath(winId, tabId, writeMeta)
        if (committed && path.resolve(committed) !== fromResolved) return true
        const session = documentEncryptionSessions.getSessionForWindow(tabId, winId)
        if (session && path.resolve(session.pathname) !== fromResolved) return true
        return false
      }
      const makeCancelledResult = (error: string) => ({
        ok: false,
        error,
        assetsRenamed: false,
        actualAssetsDir: null,
        actualDocPath: request.fromPath,
        oldAssetsDir: null,
        newAssetsDir: null,
        fromPath: request.fromPath,
        toPath: request.toPath,
        rewrittenCount: 0,
        isShared: false,
        sharedByDocuments: []
      })
      if (
        !senderWin ||
        senderWin.isDestroyed() ||
        event.sender.isDestroyed?.() ||
        isDocumentTabWriteRetired(senderWin.id, request.tabId, request.fromPath, writeMeta)
      ) {
        if (senderWin && !senderWin.isDestroyed() && !event.sender.isDestroyed?.() && request.tabId && writeMeta) {
          event.sender.send('mt::tab-save-skipped', request.tabId, undefined, 'retired', writeMeta)
        }
        return makeCancelledResult('Document rename cancelled because the tab or window was closed')
      }
      if (
        senderWin &&
        ((writeMeta !== undefined && !isDocumentWriteGenerationActive(senderWin.id, writeMeta.windowGeneration)) ||
          (writeMeta !== undefined && request.tabId && isDocumentPathOpStale(senderWin.id, request.tabId, writeMeta)) ||
          isSourceStale(senderWin.id, request.tabId, request.fromPath))
      ) {
        return makeCancelledResult(
          'Document rename cancelled because the window reloaded or a newer file operation completed'
        )
      }
      let committedInsideHook = false
      const commitSuccess = (res: Awaited<ReturnType<typeof inspectService.execute>>) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.isDestroyed() || event.sender.isDestroyed?.()) {
          return {
            ...res,
            ok: false,
            error: 'Document rename cancelled because the tab or window was closed',
            rewrittenMarkdown: undefined,
            rewrittenCount: 0
          }
        }
        if (isDocumentTabWriteRetired(win.id, request.tabId, res.fromPath, writeMeta)) {
          if (request.tabId && writeMeta) {
            event.sender.send(
              'mt::tab-save-skipped',
              request.tabId,
              undefined,
              'retired',
              writeMeta
            )
          }
          return {
            ...res,
            ok: false,
            error: 'Document rename cancelled because the tab or window was closed',
            rewrittenMarkdown: undefined,
            rewrittenCount: 0
          }
        }
        const previousCommittedPath =
          win && !win.isDestroyed() && request.tabId
            ? getCommittedDocumentPath(win.id, request.tabId, writeMeta)
            : undefined
        const sourceMismatch =
          Boolean(win && !win.isDestroyed() && isSourceStale(win.id, request.tabId, res.fromPath))
        const canCommit =
          !sourceMismatch &&
          (!win ||
            win.isDestroyed() ||
            !request.tabId ||
            writeMeta === undefined ||
            (isDocumentWriteGenerationActive(win.id, writeMeta.windowGeneration) &&
              tryCommitDocumentPathOp(win.id, request.tabId, writeMeta, res.toPath)))
        if (!canCommit) {
          if (win && !win.isDestroyed() && request.tabId && writeMeta) {
            event.sender.send(
              'mt::tab-save-skipped',
              request.tabId,
              undefined,
              'superseded',
              writeMeta
            )
          }
          return {
            ...res,
            ok: !sourceMismatch,
            ...(sourceMismatch ? { error: 'Document rename source no longer matches active file path' } : {}),
            rewrittenMarkdown: undefined,
            rewrittenCount: 0
          }
        }
        const effectiveOldPathname = previousCommittedPath || res.fromPath
        recordDocumentFileCommit(res.fromPath, boundScope ?? undefined)
        recordDocumentFileCommit(res.toPath, boundScope ?? undefined)
        if (win && !win.isDestroyed() && res.assetsRenamed && res.oldAssetsDir && res.newAssetsDir) {
          const oldAssetsDir = res.oldAssetsDir
          const newAssetsDir = res.newAssetsDir
          recordCommittedAssetRelocation({
            windowId: win.id,
            tabId: request.tabId ?? '',
            tabInstanceId: writeMeta?.tabInstanceId,
            opSeq: writeMeta?.opSeq,
            fromDocPath: res.fromPath,
            toDocPath: res.toPath,
            oldAssetsDir,
            newAssetsDir,
            rewrite: (markdown, fromDocPath, toDocPath) =>
              rewriteDocumentAssetLinks({
                markdown,
                fromDocPath,
                toDocPath,
                oldAssetsDir,
                targetAssetsDir: newAssetsDir
              })
          })
        }
        documentEncryptionSessions.movePath(effectiveOldPathname, res.toPath)
        if (win && !win.isDestroyed()) {
          if (effectiveOldPathname !== res.toPath) {
            ipcMain.emit('window-change-file-path', win.id, res.toPath, effectiveOldPathname)
          }
          if (request.tabId) {
            event.sender.send('mt::set-pathname', {
              id: request.tabId,
              pathname: res.toPath,
              filename: path.basename(res.toPath),
              ...(writeMeta ? { writeMeta } : {}),
              identityMove: {
                fromPath: res.fromPath,
                pathKind: 'file'
              }
            })
          }
        }
        return res
      }

      const { service: execService, resolveUnlockedEncryptedTabId } = createExecuteService({
        winId: senderWin.id,
        tabId: request.tabId,
        fromPath: request.fromPath,
        toPath: request.toPath,
        boundScope,
        baseFromFileVersion,
        baseToFileVersion
      })
      const result = await execService.execute(
        { ...request, rootPath: trustedRoot },
        {
          runExclusiveCommit: senderWin && request.tabId
            ? (task) => runExclusiveDocumentPathMutation(
              senderWin.id,
              request.tabId!,
              writeMeta,
              task,
              [request.fromPath, request.toPath]
            )
            : undefined,
          beforeMutate: () => {
            const win = BrowserWindow.fromWebContents(event.sender)
            if (!win || win.isDestroyed() || event.sender.isDestroyed?.()) {
              return 'Document rename cancelled because the tab or window was closed'
            }
            if (!request.tabId) return null
            if (isDocumentTabWriteRetired(win.id, request.tabId, request.fromPath, writeMeta)) {
              if (writeMeta) {
                event.sender.send('mt::tab-save-skipped', request.tabId, undefined, 'retired', writeMeta)
              }
              return 'Document rename cancelled because the tab or window was closed'
            }
            if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, writeMeta.windowGeneration)) {
              return 'Document rename cancelled because the window reloaded'
            }
            if (writeMeta !== undefined && isDocumentPathOpStale(win.id, request.tabId, writeMeta)) {
              event.sender.send('mt::tab-save-skipped', request.tabId, undefined, 'superseded', writeMeta)
              return 'Document rename cancelled because a newer file operation completed'
            }
            if (
              isDocumentFileVersionConflict(request.fromPath, boundScope ?? undefined, baseFromFileVersion) ||
              isDocumentFileVersionConflict(request.toPath, boundScope ?? undefined, baseToFileVersion)
            ) {
              return 'Document rename blocked because the file was modified in another window'
            }
            if (isSourceStale(win.id, request.tabId, request.fromPath)) {
              if (writeMeta) {
                event.sender.send('mt::tab-save-skipped', request.tabId, undefined, 'superseded', writeMeta)
              }
              return 'Document rename source no longer matches active file path'
            }
            return null
          },
          canRollback: ({ fromPath, toPath }) => {
            if (
              isDocumentFileVersionConflict(fromPath, boundScope ?? undefined, baseFromFileVersion) ||
              isDocumentFileVersionConflict(toPath, boundScope ?? undefined, baseToFileVersion)
            ) {
              return 'Concurrent modification detected; refusing to overwrite newer file during rollback.'
            }
            return null
          },
          restoreFileBytes: async(filePath, originalBytes) => {
            await runInDocumentWriteQueue(filePath, async() => {
              if (
                isDocumentFileVersionConflict(filePath, boundScope ?? undefined, baseToFileVersion)
              ) {
                throw new Error('Concurrent modification detected; refusing to restore original bytes.')
              }
              const ext = path.extname(filePath) || '.md'
              await writeFileDirect(filePath, originalBytes, ext, undefined)
            })
          },
          checkBeforeMutate: async({ fromPath, shouldRenameAssets }) => {
            if (!shouldRenameAssets) return null
            const isEncrypted =
              documentEncryptionSessions.isEncryptedPath(fromPath) ||
              (await isEncryptedFileOnDisk(fromPath).catch(() => false))
            if (isEncrypted && !resolveUnlockedEncryptedTabId(fromPath)) {
              return 'Encrypted document is locked; unlock before renaming companion assets directory.'
            }
            return null
          },
          onCommitSuccess: (res) => {
            committedInsideHook = true
            return commitSuccess(res)
          }
        }
      )
      if (result.ok && !committedInsideHook) {
        if (senderWin && request.tabId) {
          return runExclusiveDocumentPathMutation(
            senderWin.id,
            request.tabId,
            writeMeta,
            async() => commitSuccess(result),
            [request.fromPath, request.toPath]
          )
        }
        return commitSuccess(result)
      }
      return result
    }
  )
}
