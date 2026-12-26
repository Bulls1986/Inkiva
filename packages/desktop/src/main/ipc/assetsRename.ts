import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, ipcMain } from 'electron'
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
  type OpenTabsProbeResult
} from '../assetsRename/assetsRenameService'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  getCommittedDocumentPath,
  isDocumentPathOpStale,
  isDocumentWriteGenerationActive,
  runExclusiveDocumentPathMutation,
  tryCommitDocumentPathOp
} from '../filesystem'
import { loadMarkdownFile, writeMarkdownFile } from '../filesystem/markdown'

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

  const service = new AssetsRenameService({
    probeOpenTabs,
    readTextFile: async(filePath) => {
      const loaded = await loadMarkdownFile(filePath, 'lf', true, 2, false)
      return loaded.markdown
    },
    rewriteDiskFile: async(filePath, transform) => {
      const loaded = await loadMarkdownFile(filePath, 'lf', true, 2, false)
      const rewritten = transform(loaded.markdown)
      if (rewritten.rewrittenCount > 0) {
        await writeMarkdownFile(filePath, rewritten.markdown, {
          adjustLineEndingOnSave: loaded.adjustLineEndingOnSave,
          lineEnding: loaded.lineEnding,
          encoding: loaded.encoding
        })
      }
      return rewritten
    }
  })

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
      return service.inspect({ ...request, rootPath: trustedRoot })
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
      const isSourceStale = (winId: number, tabId: string | undefined, fromPath: string): boolean => {
        if (!tabId) return false
        const fromResolved = path.resolve(fromPath)
        const committed = getCommittedDocumentPath(winId, tabId, writeMeta)
        if (committed && path.resolve(committed) !== fromResolved) return true
        const session = documentEncryptionSessions.getSession(tabId)
        if (session && path.resolve(session.pathname) !== fromResolved) return true
        return false
      }
      if (
        senderWin &&
        ((writeMeta !== undefined && !isDocumentWriteGenerationActive(senderWin.id, writeMeta.windowGeneration)) ||
          (writeMeta !== undefined && request.tabId && isDocumentPathOpStale(senderWin.id, request.tabId, writeMeta)) ||
          isSourceStale(senderWin.id, request.tabId, request.fromPath))
      ) {
        return {
          ok: false,
          error: 'Document rename cancelled because the window reloaded or a newer file operation completed',
          assetsRenamed: false,
          oldAssetsDir: null,
          newAssetsDir: null,
          fromPath: request.fromPath,
          toPath: request.toPath,
          rewrittenCount: 0,
          isShared: false,
          sharedByDocuments: []
        }
      }
      let committedInsideHook = false
      const commitSuccess = (res: Awaited<ReturnType<typeof service.execute>>) => {
        const win = BrowserWindow.fromWebContents(event.sender)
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

      const result = await service.execute(
        { ...request, rootPath: trustedRoot },
        {
          runExclusiveCommit: senderWin && request.tabId
            ? (task) => runExclusiveDocumentPathMutation(senderWin.id, request.tabId!, writeMeta, task)
            : undefined,
          beforeMutate: () => {
            const win = BrowserWindow.fromWebContents(event.sender)
            if (!win || win.isDestroyed() || !request.tabId) return null
            if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, writeMeta.windowGeneration)) {
              return 'Document rename cancelled because the window reloaded'
            }
            if (writeMeta !== undefined && isDocumentPathOpStale(win.id, request.tabId, writeMeta)) {
              event.sender.send('mt::tab-save-skipped', request.tabId, undefined, 'superseded', writeMeta)
              return 'Document rename cancelled because a newer file operation completed'
            }
            if (isSourceStale(win.id, request.tabId, request.fromPath)) {
              if (writeMeta) {
                event.sender.send('mt::tab-save-skipped', request.tabId, undefined, 'superseded', writeMeta)
              }
              return 'Document rename source no longer matches active file path'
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
          return runExclusiveDocumentPathMutation(senderWin.id, request.tabId, writeMeta, async() =>
            commitSuccess(result)
          )
        }
        return commitSuccess(result)
      }
      return result
    }
  )
}
