import { rename as fsRename } from 'fs-extra'
import fsPromises from 'node:fs/promises'
import path from 'path'
import {
  BrowserWindow,
  app,
  dialog,
  shell,
  ipcMain,
  type IpcMainEvent,
  type MenuItem
} from 'electron'
import log from 'electron-log'
import { isDirectory, isFile, exists } from 'common/filesystem'
import {
  MARKDOWN_EXTENSIONS,
  hasMarkdownExtension,
  isDangerousExecutableFile,
  isMarkdownFile
} from 'common/filesystem/paths'
import { userSetting } from './inkiva'
import { showTabBar } from './view'
import { COMMANDS } from '../../commands'
import type { CommandManager } from '../../commands'
import { EXTENSION_HASN, PANDOC_EXTENSIONS, URL_REG } from '../../config'
import {
  WriteFileConflictError,
  WriteFileExternalConflictError,
  WritePathOpSupersededError,
  applyCommittedAssetRelocations,
  clearDocumentDiskDigest,
  getAssetRelocationVersion,
  getCommittedDocumentPath,
  getDocumentFileCommitVersion,
  isDocumentFileVersionConflict,
  isDocumentPathMutationActive,
  isDocumentPathOpStale,
  isDocumentTabWriteRetired,
  isDocumentWriteGenerationActive,
  isDocumentWriteScopeRetired,
  normalizeAndResolvePath,
  observeDocumentDiskDigest,
  observeDocumentFileVersion,
  recordDocumentFileCommit,
  resolveBoundDocumentWriteScope,
  runExclusiveDocumentPathMutation,
  tryCommitDocumentPathOp,
  waitForActiveDocumentPathMutations,
  writeFile
} from '../../filesystem'
import { isCaseOnlyRenameOnVolume } from '../../filesystem/pathCaseSensitivity'
import { areSamePhysicalPathsSync, canonicalPathKey } from '../../session/pathCanonicalizer'
import { getRecoveredCopy, type RecoveredCopy } from '@shared/recoveredCopy'
import { writeSelfContainedHtmlFile } from '../../htmlExport/selfContainedHtml'
import { writeTabMarkdownToDisk } from '../../encryption/encryptedSaveHelper'
import { documentEncryptionSessions } from '../../encryption/encryptionSessionStore'
import type { MarkdownDocumentOptions } from '../../filesystem/markdown'
import { classifySaveError } from '../../filesystem/saveError'
import { getPath, getRecommendTitleFromMarkdownString } from '../../utils'
import pandoc from '../../utils/pandoc'
import { t } from '../../i18n'
import type { UnsavedFile, WriteScopeMeta } from '@shared/types/files'
import type { TabOptions } from '@shared/types/files'
import { parseNavigableMarkdownDestination } from '../../documentIntelligence/markdownLinks'
import {
  getReusableExportPath,
  getWindowLastExportTarget,
  setWindowLastExportTarget
} from '../../utils/exportTarget'
import { importTextBundleOrTextPack } from '../../export/textBundleService'

type Win = BrowserWindow | null | undefined

// TODO(refactor): "save" and "save as" should be moved to the editor window (editor.js) and
// the renderer should communicate only with the editor window for file relevant stuff.
// E.g. "mt::save-tabs" --> "mt::window-save-tabs$wid:<windowId>"

const getExportExtensionFilter = (type: string): Electron.FileFilter[] | undefined => {
  if (type === 'pdf') {
    return [
      {
        name: 'Portable Document Format',
        extensions: ['pdf']
      }
    ]
  } else if (type === 'styledHtml') {
    return [
      {
        name: 'Hypertext Markup Language',
        extensions: ['html']
      }
    ]
  }

  // Allow all extensions.
  return undefined
}

// PDF export no longer travels through this channel: it has its own preview
// artifact pipeline (main/ipc/pdfPreview.ts), so only styled HTML lands here.
interface ExportPayload {
  type: string
  content?: string
  pathname?: string
  title?: string
  reuseLastPath?: boolean
  selfContained?: boolean
  blockRemoteImages?: boolean
}

// Handle the export response from renderer process.
const handleResponseForExport = async(e: IpcMainEvent, payload: ExportPayload): Promise<void> => {
  const {
    type,
    content,
    pathname,
    title,
    reuseLastPath = false,
    selfContained = false,
    blockRemoteImages = false
  } = payload
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const extension = (EXTENSION_HASN as Record<string, string>)[type]
  const dirname = pathname ? path.dirname(pathname) : getPath('documents')
  let nakedFilename = pathname ? path.basename(pathname, '.md') : title
  if (!nakedFilename) {
    nakedFilename = 'Untitled'
  }

  const defaultPath = path.join(dirname, `${nakedFilename}${extension}`)
  let filePath: string | undefined
  let canceled = false

  if (reuseLastPath) {
    filePath = getReusableExportPath(getWindowLastExportTarget(win), type)
    if (!filePath) {
      win.webContents.send('mt::show-notification', {
        title: t('exportSettings.title'),
        type: 'warning',
        message: t('exportSettings.noPreviousExport')
      })
      return
    }
  } else {
    const result = await dialog.showSaveDialog(win, {
      defaultPath,
      filters: getExportExtensionFilter(type)
    })
    filePath = result.filePath
    canceled = result.canceled
  }

  if (filePath && !canceled) {
    try {
      if (!content) {
        throw new Error('No HTML content found.')
      }
      let exportedPath = filePath
      let missingImageCount = 0
      if (type === 'styledHtml' && selfContained) {
        exportedPath = !extension || filePath.endsWith(extension) ? filePath : `${filePath}${extension}`
        const result = await writeSelfContainedHtmlFile({
          filePath: exportedPath,
          html: content,
          selfContained: true,
          baseDir: pathname ? path.dirname(pathname) : null,
          blockRemoteImages: Boolean(blockRemoteImages)
        })
        missingImageCount = result.missingCount
      } else {
        await writeFile(filePath, content, extension!, 'utf8')
      }
      setWindowLastExportTarget(win, { type, filePath: exportedPath })
      win.webContents.send('mt::export-success', { type, filePath: exportedPath, missingImageCount })
    } catch (err) {
      log.error('Error while exporting:', err)
      const ERROR_MSG =
        (err instanceof Error && err.message) || `Error happened when export ${filePath}`
      win.webContents.send('mt::show-notification', {
        title: 'Export failure',
        type: 'error',
        message: ERROR_MSG
      })
    }
  }
}

const handleResponseForPrint = async(e: IpcMainEvent): Promise<void> => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  win.webContents.print({ printBackground: true }, () => {
    removePrintServiceFromWindow(win)
  })
}

interface SavedCloseTabInfo {
  id: string
  revision?: number
  pathname?: string
  filename?: string
  windowGeneration?: number
  tabInstanceId?: string
  requestId?: string
  opSeq?: number
}

const sendTabSaveSkipped = (
  win: BrowserWindow,
  id: string,
  revision: number | undefined,
  reason: 'superseded' | 'retired' | 'duplicate' | 'canceled',
  writeMeta?: WriteScopeMeta
): void => {
  if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
    win.webContents.send('mt::tab-save-skipped', id, revision, reason, writeMeta)
  }
}

const recoveredCopySaves = new Set<string>()
const recoveredCopyDestinations = new Set<string>()

class RecoveredCopyTargetError extends Error {
  constructor() {
    super(t('editor.recoveredCopy.chooseNewPath'))
  }
}

const getSuggestedRecoveredCopyPath = (recoveredCopy: RecoveredCopy): string => {
  const source = path.parse(recoveredCopy.pathname)
  const number = recoveredCopy.ordinal > 1 ? `-${recoveredCopy.ordinal}` : ''
  return path.join(source.dir, `${source.name}-recovered${number}${source.ext || '.md'}`)
}

const reserveRecoveredCopyTarget = async(
  targetPath: string,
  recoveredCopy: RecoveredCopy
): Promise<string> => {
  const key = canonicalPathKey(targetPath) ?? path.resolve(targetPath)
  if (
    areSamePhysicalPathsSync(targetPath, recoveredCopy.pathname) ||
    recoveredCopyDestinations.has(key)
  ) {
    throw new RecoveredCopyTargetError()
  }
  recoveredCopyDestinations.add(key)
  try {
    const existsOnDisk = await fsPromises.lstat(targetPath).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false
        throw error
      }
    )
    if (existsOnDisk) {
      throw new RecoveredCopyTargetError()
    }
    return key
  } catch (error) {
    recoveredCopyDestinations.delete(key)
    throw error
  }
}

const getEffectiveBaseFileVersion = (
  targetPath: string,
  writeMeta?: WriteScopeMeta,
  sourcePath?: string
): number | undefined => {
  if (sourcePath && path.resolve(targetPath) === path.resolve(sourcePath)) {
    if (
      typeof writeMeta?.baseFileVersion === 'number' &&
      Number.isSafeInteger(writeMeta.baseFileVersion) &&
      writeMeta.baseFileVersion >= 0
    ) {
      return writeMeta.baseFileVersion
    }
    // Never substitute the latest commit version from another window for an
    // in-place write whose caller has no observed baseline.
    return undefined
  }
  return getDocumentFileCommitVersion(targetPath)
}

const isRenameSourceCurrent = (
  windowId: number,
  tabId: string,
  fromPath: string,
  writeMeta?: WriteScopeMeta
): boolean => {
  const fromResolved = path.resolve(fromPath)
  const committedPath = getCommittedDocumentPath(windowId, tabId, writeMeta)
  if (committedPath && path.resolve(committedPath) !== fromResolved) {
    return false
  }
  const session = documentEncryptionSessions.getSessionForWindow(tabId, windowId)
  if (session && path.resolve(session.pathname) !== fromResolved) {
    return false
  }
  return true
}

const areAllFilesInActiveGeneration = (win: BrowserWindow, files: UnsavedFile[]): number | null => {
  if (!Array.isArray(files) || files.length === 0) return null
  const firstGen = files[0]?.writeMeta?.windowGeneration
  if (typeof firstGen !== 'number' || !isDocumentWriteGenerationActive(win.id, firstGen)) {
    return null
  }
  for (const file of files) {
    if (file.writeMeta?.windowGeneration !== firstGen) {
      return null
    }
  }
  return firstGen
}

const saveFileForResponse = async(
  e: IpcMainEvent,
  id: string,
  filename: string,
  pathname: string | undefined,
  markdown: string,
  options: UnsavedFile['options'],
  defaultPath?: string,
  revision?: number,
  writeMeta?: WriteScopeMeta
): Promise<SavedCloseTabInfo | void> => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win || win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
    return Promise.resolve()
  }
  // Bind strictly to sender-provided main-issued generation & tab instance.
  // Never allocate or look up the current window generation on arrival.
  const revisionScope = resolveBoundDocumentWriteScope(win.id, id, writeMeta)
  if (!revisionScope || (pathname && isDocumentWriteScopeRetired(pathname, revisionScope))) {
    sendTabSaveSkipped(win, id, revision, 'retired', writeMeta)
    return Promise.resolve()
  }
  const recoveredCopy = getRecoveredCopy(options?.recoveredCopy)
  const saveKey = `${win.id}:${id}`
  if (recoveredCopy) {
    if (recoveredCopySaves.has(saveKey)) {
      sendTabSaveSkipped(win, id, revision, 'duplicate', writeMeta)
      return Promise.resolve()
    }
    recoveredCopySaves.add(saveKey)
  }
  try {
    // If the file doesn't exist on disk add it to the recently used documents later
    // and execute file from filesystem watcher for a short time. The file may exists
    // on disk nevertheless but is already tracked by Inkiva.
    const alreadyExistOnDisk = !recoveredCopy && !!pathname
    const enforcesPathOpOrder = !alreadyExistOnDisk || writeMeta !== undefined
    if (enforcesPathOpOrder && isDocumentPathOpStale(win.id, id, writeMeta)) {
      sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
      return Promise.resolve()
    }

    let filePath = recoveredCopy ? undefined : pathname

    if (!filePath) {
      let suggestedPath: string
      if (recoveredCopy) {
        suggestedPath = getSuggestedRecoveredCopyPath(recoveredCopy)
      } else {
        let recommendFilename = getRecommendTitleFromMarkdownString(markdown)
        if (!recommendFilename) {
          recommendFilename = filename || 'Untitled'
        }
        suggestedPath = path.join(defaultPath || getPath('documents'), `${recommendFilename}.md`)
      }
      const { filePath: dialogPath, canceled } = await dialog.showSaveDialog(win, {
        defaultPath: suggestedPath
      })

      if (dialogPath && !canceled) {
        filePath = dialogPath
      }
    }

    // Save dialog canceled by user - no error.
    if (!filePath) {
      sendTabSaveSkipped(win, id, revision, 'canceled', writeMeta)
      return Promise.resolve()
    }

    const rawResolvedPath = path.resolve(filePath)
    const extension = path.extname(rawResolvedPath) || '.md'
    const resolvedTargetPath = !rawResolvedPath.endsWith(extension)
      ? `${rawResolvedPath}${extension}`
      : rawResolvedPath
    const baseFileVersion = getEffectiveBaseFileVersion(resolvedTargetPath, writeMeta, pathname)
    const baseAssetRelocationVersion = getAssetRelocationVersion()
    const performSaveCommit = async(): Promise<SavedCloseTabInfo | void> => {
      if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
        return undefined
      }
      if (isDocumentWriteScopeRetired(resolvedTargetPath, revisionScope)) {
        sendTabSaveSkipped(win, id, revision, 'retired', writeMeta)
        return undefined
      }
      if (enforcesPathOpOrder && isDocumentPathOpStale(win.id, id, writeMeta)) {
        sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
        return undefined
      }
      let reservedDestination: string | undefined
      if (recoveredCopy) {
        try {
          reservedDestination = await reserveRecoveredCopyTarget(resolvedTargetPath, recoveredCopy)
        } catch (err) {
          if (err instanceof RecoveredCopyTargetError) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                err.message,
                revision,
                { code: 'UNKNOWN', summary: err.message },
                writeMeta
              )
            }
            return undefined
          }
          throw err
        }
      }
      if (isDocumentFileVersionConflict(resolvedTargetPath, revisionScope, baseFileVersion)) {
        if (reservedDestination) recoveredCopyDestinations.delete(reservedDestination)
        win.webContents.send(
          'mt::tab-save-failure',
          id,
          'Save blocked because the file was modified in another window.',
          revision,
          { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
          writeMeta
        )
        return undefined
      }
      const relocated = applyCommittedAssetRelocations({
        windowId: win.id,
        tabId: id,
        writeMeta,
        markdown,
        fromDocPath: pathname || resolvedTargetPath,
        toDocPath: resolvedTargetPath,
        baseAssetRelocationVersion
      })
      const effectiveMarkdown = relocated.rewrittenCount > 0 ? relocated.markdown : markdown
      let pathOpCommitResult: boolean | undefined
      let previousCommittedPath: string | undefined
      const assertPathOpCurrent = (): void => {
        if (enforcesPathOpOrder && isDocumentPathOpStale(win.id, id, writeMeta)) {
          throw new WritePathOpSupersededError(resolvedTargetPath, id)
        }
        if (!holdsPathMutationLock && isDocumentPathMutationActive(resolvedTargetPath)) {
          throw new WriteFileConflictError(resolvedTargetPath, revisionScope)
        }
      }
      const commitPathOpOnce = (): boolean => {
        if (!enforcesPathOpOrder) return true
        if (pathOpCommitResult === undefined) {
          previousCommittedPath = getCommittedDocumentPath(win.id, id, writeMeta)
          pathOpCommitResult = tryCommitDocumentPathOp(win.id, id, writeMeta, resolvedTargetPath)
        }
        return pathOpCommitResult
      }
      // The IPC `SaveOptions` has every field optional, but writeMarkdownFile
      // requires the strict `MarkdownDocumentOptions` shape — the renderer always
      // populates every field for the unsaved-file dialog payload, so the cast
      // is safe at this seam.
      return writeTabMarkdownToDisk({
        tabId: id,
        windowId: win.id,
        revisionScope,
        filePath: resolvedTargetPath,
        markdown: effectiveMarkdown,
        options: options as MarkdownDocumentOptions,
        revision,
        baseFileVersion,
        beforeCommit: enforcesPathOpOrder ? assertPathOpCurrent : undefined,
        onBeforePathnameUpdate: enforcesPathOpOrder ? commitPathOpOnce : undefined
      })
        .then(({ expectedWatcherContent, writeResult }) => {
          if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
            return undefined
          }
          if (writeResult && !writeResult.written) {
            if (writeResult.conflict) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                'Save blocked because the file was modified in another window.',
                revision,
                { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
                writeMeta
              )
              return undefined
            }
            // Skipped (superseded, retired, or duplicate) writes must never report
            // saved, clear dirty flags, update watcher state, or close tabs/windows.
            const reason = writeResult.retired
              ? 'retired'
              : (writeResult.superseded ? 'superseded' : 'duplicate')
            sendTabSaveSkipped(win, id, revision, reason, writeMeta)
            return undefined
          }
          if (isDocumentWriteScopeRetired(resolvedTargetPath, revisionScope)) {
            // Scope retired strictly after atomic commit: do not mutate watcher or
            // recently-used state for the replacement generation/tab.
            return undefined
          }
          if (!commitPathOpOnce()) {
            sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
            return undefined
          }
          if (!alreadyExistOnDisk) {
            const effectiveOldPathname = previousCommittedPath || pathname
            if (!effectiveOldPathname) {
              ipcMain.emit('window-add-file-path', win.id, resolvedTargetPath)
              ipcMain.emit('menu-add-recently-used', resolvedTargetPath)
            } else if (effectiveOldPathname !== resolvedTargetPath) {
              ipcMain.emit('window-change-file-path', win.id, resolvedTargetPath, effectiveOldPathname)
            }
            ipcMain.emit('window-file-saved', win.id, resolvedTargetPath, expectedWatcherContent)

            const newFilename = path.basename(resolvedTargetPath)
            win.webContents.send('mt::set-pathname', {
              id,
              pathname: resolvedTargetPath,
              filename: newFilename,
              revision,
              ...(relocated.rewrittenCount > 0 ? { rewrittenMarkdown: effectiveMarkdown } : {}),
              writeMeta
            })
            return {
              id,
              pathname: resolvedTargetPath,
              filename: newFilename,
              revision,
              windowGeneration: writeMeta?.windowGeneration,
              tabInstanceId: writeMeta?.tabInstanceId,
              requestId: writeMeta?.requestId,
              opSeq: writeMeta?.opSeq
            }
          } else {
            ipcMain.emit('window-file-saved', win.id, resolvedTargetPath, expectedWatcherContent)
            win.webContents.send('mt::tab-saved', id, revision, writeMeta)
            return {
              id,
              revision,
              windowGeneration: writeMeta?.windowGeneration,
              tabInstanceId: writeMeta?.tabInstanceId,
              requestId: writeMeta?.requestId,
              opSeq: writeMeta?.opSeq
            }
          }
        })
        .catch((err: unknown) => {
          if (err instanceof WriteFileConflictError) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                'Save blocked because the file was modified in another window.',
                revision,
                { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
                writeMeta
              )
            }
            return undefined
          }
          if (err instanceof WriteFileExternalConflictError) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                'Save blocked because the file was updated externally on disk.',
                revision,
                { code: 'CONFLICT_EXTERNAL', summary: 'This file was updated externally on disk.' },
                writeMeta
              )
            }
            return undefined
          }
          if (
            err instanceof WritePathOpSupersededError ||
            (enforcesPathOpOrder && isDocumentPathOpStale(win.id, id, writeMeta))
          ) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
            }
            return undefined
          }
          log.error('Error while saving:', err)
          if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
            const msg = err instanceof Error ? err.message : String(err)
            win.webContents.send('mt::tab-save-failure', id, msg, revision, classifySaveError(err), writeMeta)
          }
          throw err
        })
        .finally(() => {
          if (reservedDestination) recoveredCopyDestinations.delete(reservedDestination)
        })
    }
    // Path-mutating / sequenced writes hold both the tab mutex and sorted path
    // locks; ordinary already-pathed saves wait for any active path mutation and
    // re-check `isDocumentPathMutationActive` synchronously before `renameSync`
    // so rename/assetsRename/rollback can never race with an ordinary save, while
    // a stalled autosave can never deadlock an explicit Save As or Rename (R7-01).
    const holdsPathMutationLock = !alreadyExistOnDisk || typeof writeMeta?.opSeq === 'number'
    return await (holdsPathMutationLock
      ? runExclusiveDocumentPathMutation(
        win.id,
        id,
        writeMeta,
        performSaveCommit,
        [pathname, resolvedTargetPath]
      )
      : waitForActiveDocumentPathMutations([resolvedTargetPath]).then(performSaveCommit))
  } finally {
    if (recoveredCopy) recoveredCopySaves.delete(saveKey)
  }
}

const handleResponseForSave = async(
  e: IpcMainEvent,
  id: string,
  filename: string,
  pathname: string | undefined,
  markdown: string,
  options: UnsavedFile['options'],
  defaultPath?: string,
  revision?: number,
  writeMeta?: WriteScopeMeta
): Promise<SavedCloseTabInfo | void> => {
  return saveFileForResponse(
    e,
    id,
    filename,
    pathname,
    markdown,
    options,
    defaultPath,
    revision,
    writeMeta
  )
}

/**
 * Save every dirty document as part of an update install preflight.
 *
 * Unlike the normal close flow, update installation has no "don't save"
 * branch. A canceled Save As dialog or a write failure aborts the complete
 * preflight so electron-updater never starts while a document is dirty.
 */
export const saveUnsavedFilesForUpdate = async(
  win: BrowserWindow,
  files: UnsavedFile[]
): Promise<boolean> => {
  for (const file of files) {
    const recoveredCopy = getRecoveredCopy(file.options?.recoveredCopy)
    const saveKey = `${win.id}:${file.id}`
    if (recoveredCopy) {
      if (recoveredCopySaves.has(saveKey)) return false
      recoveredCopySaves.add(saveKey)
    }
    const alreadyExistOnDisk = !recoveredCopy && !!file.pathname
    let filePath = recoveredCopy ? undefined : file.pathname

    try {
      if (!filePath) {
        let suggestedPath: string
        if (recoveredCopy) {
          suggestedPath = getSuggestedRecoveredCopyPath(recoveredCopy)
        } else {
          let recommendFilename = getRecommendTitleFromMarkdownString(file.markdown)
          if (!recommendFilename) recommendFilename = file.filename || 'Untitled'
          suggestedPath = path.join(file.defaultPath || getPath('documents'), `${recommendFilename}.md`)
        }
        const result = await dialog.showSaveDialog(win, {
          defaultPath: suggestedPath
        })
        if (result.canceled || !result.filePath) {
          sendTabSaveSkipped(win, file.id, file.revision, 'canceled', file.writeMeta)
          return false
        }
        filePath = result.filePath
      }

      const resolvedFilePath = path.resolve(filePath)
      const extension = path.extname(resolvedFilePath) || '.md'
      filePath = !resolvedFilePath.endsWith(extension) ? `${resolvedFilePath}${extension}` : resolvedFilePath
      const targetPath = filePath

      const revisionScope = resolveBoundDocumentWriteScope(win.id, file.id, file.writeMeta)
      if (!revisionScope || isDocumentWriteScopeRetired(targetPath, revisionScope)) {
        sendTabSaveSkipped(win, file.id, file.revision, 'retired', file.writeMeta)
        return false
      }
      const enforcesPathOpOrder = !alreadyExistOnDisk || file.writeMeta !== undefined
      if (enforcesPathOpOrder && isDocumentPathOpStale(win.id, file.id, file.writeMeta)) {
        sendTabSaveSkipped(win, file.id, file.revision, 'superseded', file.writeMeta)
        return false
      }
      // Fail fast without blocking if an exclusive rename/assetsRename/rollback
      // currently holds source or target, matching preflight abort semantics.
      if (
        isDocumentPathMutationActive(targetPath) ||
        (file.pathname ? isDocumentPathMutationActive(file.pathname) : false)
      ) {
        throw new WriteFileConflictError(targetPath, revisionScope)
      }
      const baseFileVersion = getEffectiveBaseFileVersion(targetPath, file.writeMeta, file.pathname)
      const saveOutcome = await runExclusiveDocumentPathMutation(
        win.id,
        file.id,
        file.writeMeta,
        async() => {
          if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
            return { ok: false as const }
          }
          if (isDocumentWriteScopeRetired(targetPath, revisionScope)) {
            sendTabSaveSkipped(win, file.id, file.revision, 'retired', file.writeMeta)
            return { ok: false as const }
          }
          if (enforcesPathOpOrder && isDocumentPathOpStale(win.id, file.id, file.writeMeta)) {
            sendTabSaveSkipped(win, file.id, file.revision, 'superseded', file.writeMeta)
            return { ok: false as const }
          }
          let reservedDestination: string | undefined
          if (recoveredCopy) {
            reservedDestination = await reserveRecoveredCopyTarget(targetPath, recoveredCopy)
          }
          try {
            if (isDocumentFileVersionConflict(targetPath, revisionScope, baseFileVersion)) {
              throw new WriteFileConflictError(targetPath, revisionScope)
            }
            let pathOpCommitResult: boolean | undefined
            const assertPathOpCurrent = (): void => {
              if (enforcesPathOpOrder && isDocumentPathOpStale(win.id, file.id, file.writeMeta)) {
                throw new WritePathOpSupersededError(targetPath, file.id)
              }
            }
            const commitPathOpOnce = (): boolean => {
              if (!enforcesPathOpOrder) return true
              if (pathOpCommitResult === undefined) {
                pathOpCommitResult = tryCommitDocumentPathOp(win.id, file.id, file.writeMeta, targetPath)
              }
              return pathOpCommitResult
            }
            const { expectedWatcherContent, writeResult } = await writeTabMarkdownToDisk({
              tabId: file.id,
              windowId: win.id,
              revisionScope,
              filePath: targetPath,
              markdown: file.markdown,
              options: file.options as MarkdownDocumentOptions,
              revision: file.revision,
              baseFileVersion,
              beforeCommit: enforcesPathOpOrder ? assertPathOpCurrent : undefined,
              onBeforePathnameUpdate: enforcesPathOpOrder ? commitPathOpOnce : undefined
            })

            if (writeResult && !writeResult.written) {
              if (writeResult.conflict) {
                throw new WriteFileConflictError(targetPath, revisionScope)
              }
              const reason = writeResult.retired
                ? 'retired'
                : (writeResult.superseded ? 'superseded' : 'duplicate')
              sendTabSaveSkipped(win, file.id, file.revision, reason, file.writeMeta)
              return { ok: false as const }
            }

            if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
              return { ok: false as const }
            }
            if (isDocumentWriteScopeRetired(targetPath, revisionScope)) {
              return { ok: false as const }
            }
            if (!commitPathOpOnce()) {
              sendTabSaveSkipped(win, file.id, file.revision, 'superseded', file.writeMeta)
              return { ok: false as const }
            }
            return { ok: true as const, expectedWatcherContent }
          } finally {
            if (reservedDestination) recoveredCopyDestinations.delete(reservedDestination)
          }
        },
        [file.pathname, targetPath]
      )
      if (!saveOutcome.ok) return false
      const { expectedWatcherContent } = saveOutcome

      if (!alreadyExistOnDisk) {
        ipcMain.emit('window-add-file-path', win.id, filePath)
        ipcMain.emit('menu-add-recently-used', filePath)
        ipcMain.emit('window-file-saved', win.id, filePath, expectedWatcherContent)
        win.webContents.send('mt::set-pathname', {
          id: file.id,
          pathname: filePath,
          filename: path.basename(filePath),
          revision: file.revision,
          writeMeta: file.writeMeta
        })
      } else {
        ipcMain.emit('window-file-saved', win.id, filePath, expectedWatcherContent)
        win.webContents.send('mt::tab-saved', file.id, file.revision, file.writeMeta)
      }
    } catch (error) {
      if (error instanceof RecoveredCopyTargetError) {
        if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
          win.webContents.send(
            'mt::tab-save-failure',
            file.id,
            error.message,
            file.revision,
            { code: 'UNKNOWN', summary: error.message },
            file.writeMeta
          )
        }
        return false
      }
      if (error instanceof WriteFileConflictError) {
        if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
          win.webContents.send(
            'mt::tab-save-failure',
            file.id,
            'Save blocked because the file was modified in another window.',
            file.revision,
            { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
            file.writeMeta
          )
        }
        return false
      }
      if (error instanceof WriteFileExternalConflictError) {
        if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
          win.webContents.send(
            'mt::tab-save-failure',
            file.id,
            'Save blocked because the file was updated externally on disk.',
            file.revision,
            { code: 'CONFLICT_EXTERNAL', summary: 'This file was updated externally on disk.' },
            file.writeMeta
          )
        }
        return false
      }
      if (error instanceof WritePathOpSupersededError) {
        sendTabSaveSkipped(win, file.id, file.revision, 'superseded', file.writeMeta)
        return false
      }
      log.error('Error while saving before update install:', error)
      if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
        const message = error instanceof Error ? error.message : String(error)
        win.webContents.send(
          'mt::tab-save-failure',
          file.id,
          message,
          file.revision,
          classifySaveError(error),
          file.writeMeta
        )
      }
      return false
    } finally {
      if (recoveredCopy) recoveredCopySaves.delete(saveKey)
    }
  }

  return true
}

const showUnsavedFilesMessage = async(
  win: BrowserWindow,
  files: UnsavedFile[]
): Promise<{ action: 'save' | 'retain' | 'discard' } | null> => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [
      t('dialog.save'),
      t('dialog.keepForRecovery'),
      t('dialog.discardChanges'),
      t('dialog.cancel')
    ],
    defaultId: 0,
    message: t('dialog.saveChanges', {
      count: files.length,
      type: files.length === 1 ? t('dialog.file') : t('dialog.files'),
      files: files.map((f) => f.filename).join('\n')
    }),
    detail: t('dialog.unsavedProtectionDetail'),
    cancelId: 3,
    noLink: true
  })

  switch (response) {
    case 0:
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve({ action: 'save' })
        })
      })
    case 1:
      return { action: 'retain' }
    case 2: {
      const confirmation = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: [t('dialog.discardChanges'), t('dialog.cancel')],
        defaultId: 1,
        cancelId: 1,
        message: t('dialog.confirmDiscardChanges'),
        detail: t('dialog.discardCannotRecover'),
        noLink: true
      })
      return confirmation.response === 0 ? { action: 'discard' } : null
    }
    default:
      return null
  }
}

const noticePandocNotFound = (win: BrowserWindow): void => {
  win.webContents.send('mt::pandoc-not-exists', {
    title: t('dialog.importWarning'),
    type: 'warning',
    message: t('dialog.installPandoc'),
    time: 10000
  })
}

const openPandocFile = async(windowId: number, pathname: string): Promise<void> => {
  try {
    const converter = pandoc(pathname, 'markdown')
    const data = await converter()
    ipcMain.emit('app-open-markdown-by-id', windowId, data)
  } catch (err) {
    log.error('Error while converting file:', err)
  }
}

const removePrintServiceFromWindow = (win: BrowserWindow): void => {
  // remove print service content and restore GUI
  win.webContents.send('mt::print-service-clearup')
}

// --- events -----------------------------------

ipcMain.on('mt::save-tabs', (e, unsavedFiles: UnsavedFile[]) => {
  Promise.all(
    unsavedFiles.map((file) =>
      handleResponseForSave(
        e,
        file.id,
        file.filename,
        file.pathname,
        file.markdown,
        file.options,
        file.defaultPath,
        file.revision,
        file.writeMeta
      )
    )
  ).catch(log.error)
})

ipcMain.on('mt::save-and-close-tabs', async(e, unsavedFiles: UnsavedFile[], closeRequestId?: string) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const boundGeneration = areAllFilesInActiveGeneration(win, unsavedFiles)
  if (boundGeneration === null) {
    return
  }
  const closeMeta: WriteScopeMeta = {
    windowGeneration: boundGeneration,
    requestId: closeRequestId
  }
  const userResult = await showUnsavedFilesMessage(win, unsavedFiles)
  if (!isDocumentWriteGenerationActive(win.id, boundGeneration)) {
    return
  }
  if (!userResult) {
    if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
      win.webContents.send('mt::save-and-close-tabs-cancelled', closeMeta)
    }
    return
  }

  const { action } = userResult
  if (action === 'save') {
    Promise.all(
      unsavedFiles.map((file) =>
        handleResponseForSave(
          e,
          file.id,
          file.filename,
          file.pathname,
          file.markdown,
          file.options,
          file.defaultPath,
          file.revision,
          file.writeMeta
        )
      )
    )
      .then((arr) => {
        if (!isDocumentWriteGenerationActive(win.id, boundGeneration)) return
        const savedTabs = arr.filter((item): item is SavedCloseTabInfo => item != null)
        const tabIds = savedTabs.map((item) => item.id)
        if (tabIds.length > 0) {
          win.webContents.send('mt::force-close-tabs-by-id', tabIds, false, {
            windowGeneration: boundGeneration,
            requestId: closeRequestId,
            tabs: savedTabs.map((item) => ({
              id: item.id,
              tabInstanceId: item.tabInstanceId,
              revision: item.revision
            }))
          })
        } else if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
          win.webContents.send('mt::save-and-close-tabs-cancelled', closeMeta)
        }
      })
      .catch((err: unknown) => {
        log.error('Error while save all:', err)
        if (isDocumentWriteGenerationActive(win.id, boundGeneration) && !win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
          win.webContents.send('mt::save-and-close-tabs-cancelled', closeMeta)
        }
      })
  } else if (action === 'retain') {
    win.webContents.send(
      'mt::retain-and-close-tabs-by-id',
      unsavedFiles.map((file) => file.id),
      closeMeta
    )
  } else {
    const tabIds = unsavedFiles.map((f) => f.id)
    // Explicit discard: do not retain this draft in the renderer's reopen stack.
    win.webContents.send('mt::force-close-tabs-by-id', tabIds, true, {
      windowGeneration: boundGeneration,
      requestId: closeRequestId,
      tabs: unsavedFiles.map((file) => ({
        id: file.id,
        tabInstanceId: file.writeMeta?.tabInstanceId,
        revision: file.revision
      }))
    })
  }
})

ipcMain.on(
  'mt::response-file-save-as',
  async(
    e: IpcMainEvent,
    id: string,
    filename: string,
    pathname: string | undefined,
    markdown: string,
    options: UnsavedFile['options'],
    defaultPath?: string,
    revision?: number,
    writeMeta?: WriteScopeMeta
  ) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
      return
    }
    const revisionScope = resolveBoundDocumentWriteScope(win.id, id, writeMeta)
    if (!revisionScope || (pathname && isDocumentWriteScopeRetired(pathname, revisionScope))) {
      sendTabSaveSkipped(win, id, revision, 'retired', writeMeta)
      return
    }
    if (isDocumentPathOpStale(win.id, id, writeMeta)) {
      sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
      return
    }
    const recoveredCopy = getRecoveredCopy(options?.recoveredCopy)
    const saveKey = `${win.id}:${id}`
    if (recoveredCopy) {
      if (recoveredCopySaves.has(saveKey)) {
        sendTabSaveSkipped(win, id, revision, 'duplicate', writeMeta)
        return
      }
      recoveredCopySaves.add(saveKey)
    }
    try {
      let recommendFilename = getRecommendTitleFromMarkdownString(markdown)
      if (!recommendFilename) {
        recommendFilename = filename || 'Untitled'
      }

      // If the file doesn't exist on disk add it to the recently used documents later
      // and execute file from filesystem watcher for a short time. The file may exists
      // on disk nevertheless but is already tracked by Inkiva.
      const alreadyExistOnDisk = !recoveredCopy && !!pathname
      const baseAssetRelocationVersion = getAssetRelocationVersion()

      const suggestedPath = recoveredCopy
        ? getSuggestedRecoveredCopyPath(recoveredCopy)
        : (pathname || path.join(defaultPath || getPath('documents'), `${recommendFilename}.md`))
      const { filePath, canceled } = await dialog.showSaveDialog(win, {
        defaultPath: suggestedPath
      })

      if (!filePath || canceled) {
        sendTabSaveSkipped(win, id, revision, 'canceled', writeMeta)
        return
      }

      let resolvedTargetPath = path.resolve(filePath)
      if (recoveredCopy && !path.extname(resolvedTargetPath)) {
        resolvedTargetPath += '.md'
      }
      const baseFileVersion = getEffectiveBaseFileVersion(resolvedTargetPath, writeMeta, pathname)
      await runExclusiveDocumentPathMutation(win.id, id, writeMeta, async() => {
        if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
          return
        }
        if (isDocumentWriteScopeRetired(resolvedTargetPath, revisionScope)) {
          sendTabSaveSkipped(win, id, revision, 'retired', writeMeta)
          return
        }
        if (isDocumentPathOpStale(win.id, id, writeMeta)) {
          sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
          return
        }
        let reservedDestination: string | undefined
        if (recoveredCopy) {
          try {
            reservedDestination = await reserveRecoveredCopyTarget(resolvedTargetPath, recoveredCopy)
          } catch (err) {
            if (err instanceof RecoveredCopyTargetError) {
              if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
                win.webContents.send(
                  'mt::tab-save-failure',
                  id,
                  err.message,
                  revision,
                  { code: 'UNKNOWN', summary: err.message },
                  writeMeta
                )
              }
              return
            }
            throw err
          }
        }
        try {
          if (isDocumentFileVersionConflict(resolvedTargetPath, revisionScope, baseFileVersion)) {
            win.webContents.send(
              'mt::tab-save-failure',
              id,
              'Save As blocked because the target file was modified in another window.',
              revision,
              { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
              writeMeta
            )
            return
          }
          const relocated = applyCommittedAssetRelocations({
            windowId: win.id,
            tabId: id,
            writeMeta,
            markdown,
            fromDocPath: pathname || resolvedTargetPath,
            toDocPath: resolvedTargetPath,
            baseAssetRelocationVersion
          })
          const effectiveMarkdown = relocated.rewrittenCount > 0 ? relocated.markdown : markdown
          let pathOpCommitResult: boolean | undefined
          let previousCommittedPath: string | undefined
          const assertPathOpCurrent = (): void => {
            if (isDocumentPathOpStale(win.id, id, writeMeta)) {
              throw new WritePathOpSupersededError(resolvedTargetPath, id)
            }
          }
          const commitPathOpOnce = (): boolean => {
            if (pathOpCommitResult === undefined) {
              previousCommittedPath = getCommittedDocumentPath(win.id, id, writeMeta)
              pathOpCommitResult = tryCommitDocumentPathOp(win.id, id, writeMeta, resolvedTargetPath)
            }
            return pathOpCommitResult
          }
          const { expectedWatcherContent, writeResult } = await writeTabMarkdownToDisk({
            tabId: id,
            windowId: win.id,
            revisionScope,
            filePath: resolvedTargetPath,
            markdown: effectiveMarkdown,
            options: options as MarkdownDocumentOptions,
            revision,
            baseFileVersion,
            beforeCommit: assertPathOpCurrent,
            onBeforePathnameUpdate: commitPathOpOnce
          })
          if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
            return
          }
          if (writeResult && !writeResult.written) {
            if (writeResult.conflict) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                'Save As blocked because the target file was modified in another window.',
                revision,
                { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
                writeMeta
              )
              return
            }
            const reason = writeResult.retired
              ? 'retired'
              : (writeResult.superseded ? 'superseded' : 'duplicate')
            sendTabSaveSkipped(win, id, revision, reason, writeMeta)
            return
          }
          if (isDocumentWriteScopeRetired(resolvedTargetPath, revisionScope)) {
            return
          }
          if (!commitPathOpOnce()) {
            sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
            return
          }
          if (!alreadyExistOnDisk) {
            const effectiveOldPathname = previousCommittedPath || pathname
            if (!effectiveOldPathname) {
              ipcMain.emit('window-add-file-path', win.id, resolvedTargetPath)
              ipcMain.emit('menu-add-recently-used', resolvedTargetPath)
            } else if (effectiveOldPathname !== resolvedTargetPath) {
              ipcMain.emit('window-change-file-path', win.id, resolvedTargetPath, effectiveOldPathname)
            }
            ipcMain.emit('window-file-saved', win.id, resolvedTargetPath, expectedWatcherContent)

            const newFilename = path.basename(resolvedTargetPath)
            win.webContents.send('mt::set-pathname', {
              id,
              pathname: resolvedTargetPath,
              filename: newFilename,
              revision,
              ...(relocated.rewrittenCount > 0 ? { rewrittenMarkdown: effectiveMarkdown } : {}),
              writeMeta
            })
          } else if (
            pathname !== resolvedTargetPath ||
            (previousCommittedPath && previousCommittedPath !== resolvedTargetPath)
          ) {
            // Update window file list and watcher from the last actually-committed path
            // so two concurrent Save As completing in order never leak the intermediate watch.
            const effectiveOldPathname = previousCommittedPath || pathname
            if (effectiveOldPathname && effectiveOldPathname !== resolvedTargetPath) {
              ipcMain.emit('window-change-file-path', win.id, resolvedTargetPath, effectiveOldPathname)
            }
            ipcMain.emit('window-file-saved', win.id, resolvedTargetPath, expectedWatcherContent)

            const newFilename = path.basename(resolvedTargetPath)
            win.webContents.send('mt::set-pathname', {
              id,
              pathname: resolvedTargetPath,
              filename: newFilename,
              revision,
              ...(relocated.rewrittenCount > 0 ? { rewrittenMarkdown: effectiveMarkdown } : {}),
              writeMeta
            })
          } else {
            ipcMain.emit('window-file-saved', win.id, resolvedTargetPath, expectedWatcherContent)
            win.webContents.send('mt::tab-saved', id, revision, writeMeta)
          }
        } catch (err: unknown) {
          if (err instanceof WriteFileConflictError) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                'Save As blocked because the target file was modified in another window.',
                revision,
                { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version of this file.' },
                writeMeta
              )
            }
            return
          }
          if (err instanceof WriteFileExternalConflictError) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              win.webContents.send(
                'mt::tab-save-failure',
                id,
                'Save As blocked because the target file was updated externally on disk.',
                revision,
                { code: 'CONFLICT_EXTERNAL', summary: 'This file was updated externally on disk.' },
                writeMeta
              )
            }
            return
          }
          if (
            err instanceof WritePathOpSupersededError ||
            isDocumentPathOpStale(win.id, id, writeMeta)
          ) {
            if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
              sendTabSaveSkipped(win, id, revision, 'superseded', writeMeta)
            }
            return
          }
          log.error('Error while save as:', err)
          if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
            const msg = err instanceof Error ? err.message : String(err)
            win.webContents.send('mt::tab-save-failure', id, msg, revision, classifySaveError(err), writeMeta)
          }
        } finally {
          if (reservedDestination) recoveredCopyDestinations.delete(reservedDestination)
        }
      }, [pathname, resolvedTargetPath])
    } finally {
      if (recoveredCopy) recoveredCopySaves.delete(saveKey)
    }
  }
)

ipcMain.on('mt::close-window-confirm', async(e, unsavedFiles: UnsavedFile[], closeRequestId?: string) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const boundGeneration = areAllFilesInActiveGeneration(win, unsavedFiles)
  if (boundGeneration === null) {
    return
  }
  const closeMeta: WriteScopeMeta = {
    windowGeneration: boundGeneration,
    requestId: closeRequestId
  }
  const userResult = await showUnsavedFilesMessage(win, unsavedFiles)
  if (!isDocumentWriteGenerationActive(win.id, boundGeneration)) {
    return
  }
  if (!userResult) {
    if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
      win.webContents.send('mt::close-window-cancelled', closeMeta)
    }
    ipcMain.emit('app-quit-cancelled')
    return
  }

  const { action } = userResult
  if (action === 'save') {
    Promise.all(
      unsavedFiles.map((file) =>
        saveFileForResponse(
          e,
          file.id,
          file.filename,
          file.pathname,
          file.markdown,
          file.options,
          file.defaultPath,
          file.revision,
          file.writeMeta
        )
      )
    )
      .then((results) => {
        if (!isDocumentWriteGenerationActive(win.id, boundGeneration)) return
        // A canceled Save As returns no entry. Keep the window open rather than
        // silently discarding an unsaved latest revision.
        const savedTabs = results.filter((saved): saved is SavedCloseTabInfo => saved != null)
        if (savedTabs.length === results.length) {
          win.webContents.send('mt::flush-saved-and-close-window', savedTabs, closeMeta)
        } else {
          if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
            win.webContents.send('mt::close-window-cancelled', closeMeta)
          }
          ipcMain.emit('app-quit-cancelled')
        }
      })
      .catch((err: unknown) => {
        log.error('Error while saving before quit:', err)
        if (!isDocumentWriteGenerationActive(win.id, boundGeneration)) return
        if (!win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
          win.webContents.send('mt::close-window-cancelled', closeMeta)
        }
        ipcMain.emit('app-quit-cancelled')
        const msg = err instanceof Error ? err.message : String(err)
        // A failed latest-revision write is never a license to close the
        // window. Keep every failed document open and explain why.
        void dialog.showMessageBox(win, {
          type: 'error',
          buttons: [t('dialog.keepOpen')],
          defaultId: 0,
          cancelId: 0,
          message: t('dialog.saveFailure'),
          detail: msg
        })
      })
  } else if (action === 'retain') {
    win.webContents.send('mt::retain-and-close-window', closeMeta)
  } else {
    win.webContents.send(
      'mt::discard-and-close-window',
      unsavedFiles.map((file) => file.id),
      closeMeta
    )
  }
})

ipcMain.on(
  'mt::observe-document-version',
  (
    e,
    payload: {
      id?: string
      pathname?: string
      version?: number
      reset?: boolean
      diskDigest?: string
      writeMeta?: WriteScopeMeta
    }
  ) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed?.() || win.webContents?.isDestroyed?.()) return
    if (
      typeof payload?.id !== 'string' ||
      !payload.id ||
      typeof payload?.pathname !== 'string' ||
      !payload.pathname
    ) {
      return
    }
    const scope = resolveBoundDocumentWriteScope(win.id, payload.id, payload.writeMeta)
    if (!scope || isDocumentWriteScopeRetired(payload.pathname, scope)) return
    const reset = Boolean(payload.reset)
    if (payload.version !== undefined || reset) {
      observeDocumentFileVersion(payload.pathname, scope, {
        version: payload.version,
        reset
      })
    }
    if (typeof payload.diskDigest === 'string' && /^[0-9a-f]{64}$/i.test(payload.diskDigest)) {
      observeDocumentDiskDigest(payload.pathname, scope, payload.diskDigest, { reset })
    } else if (reset && payload.diskDigest === undefined) {
      clearDocumentDiskDigest(payload.pathname, scope)
    }
  }
)

ipcMain.on('mt::response-file-save', ((...args: Parameters<typeof handleResponseForSave>) =>
  handleResponseForSave(...args).catch(() => undefined)
  // saveFileForResponse already emitted mt::tab-save-failure (or
  // mt::tab-save-skipped when superseded); swallow here so ipcMain never
  // emits an unhandled Promise rejection (e.g. chown ENOENT / ENOTDIR).
) as Parameters<typeof ipcMain.on>[1])

ipcMain.on('mt::response-export', handleResponseForExport as Parameters<typeof ipcMain.on>[1])

ipcMain.on('mt::response-print', handleResponseForPrint as Parameters<typeof ipcMain.on>[1])

const isHtmlImportFile = (filepath: string): boolean =>
  /\.(?:html?|xhtml)$/i.test(filepath)

const importHtmlFile = async(win: BrowserWindow, file: string): Promise<void> => {
  try {
    const html = await fsPromises.readFile(file, 'utf8')
    win.webContents.send('mt::import-html', {
      filename: path.basename(file),
      html
    })
  } catch (err) {
    log.error('Error while reading HTML file for import:', err)
  }
}

const isTextBundlePath = (filepath: string): boolean =>
  /\.(?:textbundle|textpack)$/i.test(filepath)

const importTextBundleFromPath = async(win: BrowserWindow, sourcePath: string): Promise<void> => {
  const result = await importTextBundleOrTextPack({ sourcePath })
  if (result.ok && result.markdownPath) {
    openFileOrFolder(win, result.markdownPath)
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('mt::show-notification', {
        title: t('textBundle.importSuccessTitle'),
        type: 'info',
        message: t('textBundle.importSuccessMessage', {
          name: path.basename(result.markdownPath),
          count: result.imageCount
        }),
        time: 5000
      })
    }
  } else if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send('mt::show-notification', {
      title: t('textBundle.importFailureTitle'),
      type: 'error',
      message: result.message || t('textBundle.importFailureMessage'),
      time: 7000
    })
  }
}

const handleImportFileList = async(win: BrowserWindow, fileList: string[]): Promise<void> => {
  for (const file of fileList) {
    if (isTextBundlePath(file)) {
      await importTextBundleFromPath(win, file)
      continue
    }

    if (isMarkdownFile(file)) {
      openFileOrFolder(win, file)
      continue
    }

    if (isHtmlImportFile(file)) {
      if (pandoc.exists()) {
        await openPandocFile(win.id, file)
      } else {
        await importHtmlFile(win, file)
      }
      continue
    }

    // Try to import other formats via Pandoc
    const lower = file.toLowerCase()
    if (PANDOC_EXTENSIONS.some((ext: string) => lower.endsWith(`.${ext}`))) {
      const existsPandoc = pandoc.exists()
      if (!existsPandoc) {
        noticePandocNotFound(win)
      } else {
        openPandocFile(win.id, file)
      }
      break
    }
  }
}

ipcMain.on('mt::window::drop', async(e, fileList: string[]) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win || !Array.isArray(fileList)) {
    return
  }
  await handleImportFileList(win, fileList)
})

ipcMain.handle('mt::import::pick-files', async(e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return []
  }
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Supported Documents',
        extensions: [...MARKDOWN_EXTENSIONS, ...PANDOC_EXTENSIONS, 'htm', 'xhtml', 'textpack']
      },
      {
        name: 'All Files',
        extensions: ['*']
      }
    ]
  })
  if (canceled || !Array.isArray(filePaths) || filePaths.length === 0) {
    return []
  }
  await handleImportFileList(win, filePaths)
  return filePaths
})

interface RenamePayload {
  id: string
  pathname: string
  newPathname: string
  writeMeta?: WriteScopeMeta
}

ipcMain.handle('mt::pick-move-destination', async(e, defaultPath: string) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return null
  }
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    buttonLabel: 'Move to',
    nameFieldLabel: 'Filename:',
    defaultPath
  })
  if (canceled || !filePath) {
    return null
  }
  return filePath
})

ipcMain.on('mt::rename', async(e, { id, pathname, newPathname, writeMeta }: RenamePayload) => {
  if (pathname === newPathname) return
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const boundGeneration = writeMeta?.windowGeneration
  const boundScope = resolveBoundDocumentWriteScope(win.id, id, writeMeta)
  const baseFromFileVersion = getEffectiveBaseFileVersion(pathname, writeMeta, pathname)
  const baseToFileVersion = getDocumentFileCommitVersion(newPathname)
  if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, boundGeneration)) {
    return
  }
  if (isDocumentTabWriteRetired(win.id, id, pathname, writeMeta)) {
    sendTabSaveSkipped(win, id, undefined, 'retired', writeMeta)
    return
  }
  if (isDocumentPathOpStale(win.id, id, writeMeta) || !isRenameSourceCurrent(win.id, id, pathname, writeMeta)) {
    sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
    return
  }

  const isCaseOnly = isCaseOnlyRenameOnVolume(pathname, newPathname)

  const finishRenameSuccess = (): void => {
    if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
      return
    }
    if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, boundGeneration)) {
      return
    }
    if (isDocumentTabWriteRetired(win.id, id, pathname, writeMeta)) {
      sendTabSaveSkipped(win, id, undefined, 'retired', writeMeta)
      return
    }
    if (!isRenameSourceCurrent(win.id, id, pathname, writeMeta)) {
      sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
      return
    }
    const previousCommittedPath = getCommittedDocumentPath(win.id, id, writeMeta)
    if (!tryCommitDocumentPathOp(win.id, id, writeMeta, newPathname)) {
      sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
      return
    }
    recordDocumentFileCommit(pathname, boundScope ?? undefined)
    recordDocumentFileCommit(newPathname, boundScope ?? undefined)
    const effectiveOldPathname = previousCommittedPath || pathname
    documentEncryptionSessions.movePath(effectiveOldPathname, newPathname)
    if (effectiveOldPathname !== newPathname) {
      ipcMain.emit('window-change-file-path', win.id, newPathname, effectiveOldPathname)
    }
    e.sender.send('mt::set-pathname', {
      id,
      pathname: newPathname,
      filename: path.basename(newPathname),
      ...(writeMeta ? { writeMeta } : {}),
      identityMove: {
        fromPath: pathname,
        pathKind: 'file'
      }
    })
  }

  const assertRenameStillValid = (): boolean => {
    if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
      return false
    }
    if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, boundGeneration)) {
      return false
    }
    if (isDocumentTabWriteRetired(win.id, id, pathname, writeMeta)) {
      sendTabSaveSkipped(win, id, undefined, 'retired', writeMeta)
      return false
    }
    if (isDocumentPathOpStale(win.id, id, writeMeta) || !isRenameSourceCurrent(win.id, id, pathname, writeMeta)) {
      sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
      return false
    }
    if (
      isDocumentFileVersionConflict(pathname, boundScope ?? undefined, baseFromFileVersion) ||
      isDocumentFileVersionConflict(newPathname, boundScope ?? undefined, baseToFileVersion)
    ) {
      sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
      e.sender.send('mt::show-notification', {
        title: t('editor.assetsRename.abortedTitle'),
        type: 'error',
        message: t('editor.assetsRename.crossWindowBlocked')
      })
      return false
    }
    return true
  }

  const doRename = async(confirmedReplace = false): Promise<void> => {
    await runExclusiveDocumentPathMutation(win.id, id, writeMeta, async() => {
      if (!assertRenameStillValid()) {
        return
      }
      if (!isCaseOnly && !confirmedReplace && (await exists(newPathname))) {
        sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
        return
      }
      // Re-verify lifecycle and version synchronously right before invoking fsRename
      // so closing/retiring during the secondary exists() check never moves files.
      if (!assertRenameStillValid()) {
        return
      }
      try {
        if (isCaseOnly) {
          const parsed = path.parse(newPathname)
          const tmpPath = path.join(
            parsed.dir,
            `.inkiva-rename-tmp-${Date.now()}-${process.pid}${parsed.ext}`
          )
          await fsRename(pathname, tmpPath)
          if (!assertRenameStillValid()) {
            await fsRename(tmpPath, pathname).catch(() => {})
            return
          }
          try {
            await fsRename(tmpPath, newPathname)
          } catch (step2Err) {
            try {
              await fsRename(tmpPath, pathname)
            } catch {
              // Best-effort rollback
            }
            throw step2Err
          }
        } else {
          await fsRename(pathname, newPathname)
        }
        finishRenameSuccess()
      } catch (err) {
        const errorObj = err instanceof Error ? err : new Error(String(err))
        log.error(`mt::rename: Cannot rename "${pathname}" to "${newPathname}".\n${errorObj.stack}`)
        sendTabSaveSkipped(win, id, undefined, 'canceled', writeMeta)
        e.sender.send('mt::show-notification', {
          title: 'Rename failed',
          type: 'error',
          message: errorObj.message
        })
      }
    }, [pathname, newPathname])
  }

  if (isCaseOnly || !(await exists(newPathname))) {
    await doRename(false)
  } else {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [t('dialog.replace'), t('dialog.cancel')],
      defaultId: 1,
      message: t('dialog.fileExists', { filename: path.basename(newPathname) }),
      cancelId: 1,
      noLink: true
    })

    if (response === 0) {
      await doRename(true)
    } else {
      sendTabSaveSkipped(win, id, undefined, 'canceled', writeMeta)
    }
  }
})

ipcMain.on(
  'mt::response-file-move-to',
  async(e, { id, pathname, writeMeta }: { id: string; pathname: string; writeMeta?: WriteScopeMeta }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) {
      return
    }
    const boundGeneration = writeMeta?.windowGeneration
    const boundScope = resolveBoundDocumentWriteScope(win.id, id, writeMeta)
    const baseFromFileVersion = getEffectiveBaseFileVersion(pathname, writeMeta, pathname)
    if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, boundGeneration)) {
      return
    }
    if (isDocumentTabWriteRetired(win.id, id, pathname, writeMeta)) {
      sendTabSaveSkipped(win, id, undefined, 'retired', writeMeta)
      return
    }
    if (isDocumentPathOpStale(win.id, id, writeMeta) || !isRenameSourceCurrent(win.id, id, pathname, writeMeta)) {
      sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
      return
    }
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      buttonLabel: 'Move to',
      nameFieldLabel: 'Filename:',
      defaultPath: pathname
    })

    if (!filePath || canceled) {
      sendTabSaveSkipped(win, id, undefined, 'canceled', writeMeta)
      return
    }
    const baseToFileVersion = getDocumentFileCommitVersion(filePath)
    await runExclusiveDocumentPathMutation(win.id, id, writeMeta, () => new Promise<void>((resolve) => {
      if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
        resolve()
        return
      }
      if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, boundGeneration)) {
        resolve()
        return
      }
      if (isDocumentTabWriteRetired(win.id, id, pathname, writeMeta)) {
        sendTabSaveSkipped(win, id, undefined, 'retired', writeMeta)
        resolve()
        return
      }
      if (isDocumentPathOpStale(win.id, id, writeMeta) || !isRenameSourceCurrent(win.id, id, pathname, writeMeta)) {
        sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
        resolve()
        return
      }
      if (
        isDocumentFileVersionConflict(pathname, boundScope ?? undefined, baseFromFileVersion) ||
        isDocumentFileVersionConflict(filePath, boundScope ?? undefined, baseToFileVersion)
      ) {
        sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
        e.sender.send('mt::show-notification', {
          title: t('editor.assetsRename.abortedTitle'),
          type: 'error',
          message: t('editor.assetsRename.crossWindowBlocked')
        })
        resolve()
        return
      }
      fsRename(pathname, filePath, (err: NodeJS.ErrnoException | null) => {
        try {
          if (err) {
            log.error(`mt::rename: Cannot rename "${pathname}" to "${filePath}".\n${err.stack}`)
            sendTabSaveSkipped(win, id, undefined, 'canceled', writeMeta)
            e.sender.send('mt::show-notification', {
              title: 'Move failed',
              type: 'error',
              message: err.message
            })
            return
          }

          if (win.isDestroyed?.() || win.webContents.isDestroyed?.()) {
            return
          }
          if (writeMeta !== undefined && !isDocumentWriteGenerationActive(win.id, boundGeneration)) {
            return
          }
          if (isDocumentTabWriteRetired(win.id, id, pathname, writeMeta)) {
            sendTabSaveSkipped(win, id, undefined, 'retired', writeMeta)
            return
          }
          if (!isRenameSourceCurrent(win.id, id, pathname, writeMeta)) {
            sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
            return
          }
          const previousCommittedPath = getCommittedDocumentPath(win.id, id, writeMeta)
          if (!tryCommitDocumentPathOp(win.id, id, writeMeta, filePath)) {
            sendTabSaveSkipped(win, id, undefined, 'superseded', writeMeta)
            return
          }
          recordDocumentFileCommit(pathname, boundScope ?? undefined)
          recordDocumentFileCommit(filePath, boundScope ?? undefined)
          const effectiveOldPathname = previousCommittedPath || pathname
          documentEncryptionSessions.movePath(effectiveOldPathname, filePath)
          if (effectiveOldPathname !== filePath) {
            ipcMain.emit('window-change-file-path', win.id, filePath, effectiveOldPathname)
          }
          e.sender.send('mt::set-pathname', {
            id,
            pathname: filePath,
            filename: path.basename(filePath),
            ...(writeMeta ? { writeMeta } : {}),
            identityMove: {
              fromPath: pathname,
              pathKind: 'file'
            }
          })
        } finally {
          resolve()
        }
      })
    }), [pathname, filePath])
  }
)

ipcMain.on('mt::ask-for-open-project-in-sidebar', async(e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory']
  })

  if (filePaths && filePaths[0]) {
    const resolvedPath = normalizeAndResolvePath(filePaths[0])
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath, true)
  }
})

interface FormatLinkPayload {
  data: { href?: string; text?: string }
  dirname?: string
  sourceDocumentId?: string
  sourceRevision?: number
  sourceInteractionRevision?: number
}

ipcMain.on('mt::format-link-click', async(e, { data, dirname, sourceDocumentId, sourceRevision, sourceInteractionRevision }: FormatLinkPayload) => {
  if (!data || (!data.href && !data.text)) {
    return
  }
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }

  const rawUrl = data.href || data.text!
  const urlCandidate = rawUrl.replace(/^<(.+)>$/, '$1') // Replace any <> CommonMark #489
  if (urlCandidate === rawUrl) {
    // No <> found, no spaces should be allowed
    if (/\s/.test(rawUrl)) {
      win.webContents.send('mt::show-notification', {
        title: 'Links cannot contain spaces',
        type: 'error',
        message:
          'Either URI encode: <code>My%20Link.md</code> <br> or wrap it in brackets: <br> <code><./My Link.md></code>. <br> See CommonMark #488 for details.'
      })
      return
    }
  }

  if (URL_REG.test(urlCandidate)) {
    shell.openExternal(urlCandidate)
    return
  } else if (/^[a-z0-9]+:\/\//i.test(urlCandidate)) {
    // Prevent other URLs.
    return
  }

  const destination = parseNavigableMarkdownDestination(urlCandidate)
  if (!destination) {
    win.webContents.send('mt::show-notification', {
      title: 'Cannot follow link',
      type: 'error',
      message: 'The link destination has invalid encoding or an empty path.'
    })
    return
  }

  let pathname = destination.pathname
  if (dirname && !path.isAbsolute(pathname)) {
    pathname = path.join(dirname, pathname)
  }

  if (pathname) {
    if (typeof pathname !== 'string' || !pathname.trim() || pathname.includes('\0')) {
      win.webContents.send('mt::show-notification', {
        title: 'Cannot follow link',
        type: 'error',
        message: 'The link destination has invalid encoding or an empty path.'
      })
      return
    }
    pathname = path.normalize(pathname)
    // isMarkdownFile requires an existing file. A missing .md target must not
    // fall through to shell.openPath (where errors are not surfaced to the editor).
    if (hasMarkdownExtension(pathname) && !isMarkdownFile(pathname)) {
      win.webContents.send('mt::show-notification', {
        title: 'Cannot open linked document',
        type: 'error',
        message: `The link target could not be opened: ${path.basename(pathname)}. Your document was not changed.`
      })
      return
    }
    if (isMarkdownFile(pathname)) {
      const innerWin = BrowserWindow.fromWebContents(e.sender)
      if (innerWin) {
        openFileOrFolder(
          innerWin,
          pathname,
          destination.fragment
            ? {
              navigationFragment: destination.fragment,
              navigationSourceId: sourceDocumentId,
              navigationSourceRevision: sourceRevision,
              navigationSourceInteractionRevision: sourceInteractionRevision
            }
            : {}
        )
      }
    } else {
      const resolvedPath = path.resolve(pathname)
      const realPath = await fsPromises.realpath(resolvedPath).catch(() => resolvedPath)
      // A link in an untrusted document could point at a co-located script or
      // executable (including via a benign-extension symlink); opening it via
      // the OS shell would run code silently (#3575).
      const realIsDangerous = isDangerousExecutableFile(realPath)
      if (
        isDangerousExecutableFile(pathname) ||
        isDangerousExecutableFile(resolvedPath) ||
        realIsDangerous
      ) {
        const displayPath = realIsDangerous ? realPath : resolvedPath
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [t('dialog.cancel'), t('dialog.openAnyway')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: t('dialog.unsafeFileTitle'),
          message: t('dialog.unsafeFileMessage'),
          detail: t('dialog.unsafeFileDetail', { name: path.basename(displayPath) })
        })
        if (response !== 1) {
          return
        }
      }
      shell.openPath(realPath)
    }
  }
})

// --- commands -------------------------------------

ipcMain.on('mt::cmd-open-file', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  openFile(win)
})

ipcMain.on('mt::cmd-new-editor-window', () => {
  newEditorWindow()
})

ipcMain.on('mt::cmd-open-folder', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  openFolder(win)
})

ipcMain.on('mt::cmd-close-window', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (win) {
    win.close()
  }
})

ipcMain.on('mt::cmd-import-file', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (win) {
    importFile(win)
  }
})

// --- menu -------------------------------------

export const exportFile = (win: Win, type: string): void => {
  if (win && win.webContents) {
    if (type === 'typstPdf') {
      win.webContents.send('mt::open-typst-export')
      return
    }
    if (
      type === 'docx' ||
      type === 'odt' ||
      type === 'portableZip' ||
      type === 'textbundle' ||
      type === 'textpack'
    ) {
      win.webContents.send('mt::export-document', type)
      return
    }
    win.webContents.send('mt::show-export-dialog', type)
  }
}

export const exportFileAgain = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::export-again')
  }
}

export const quickExportPdf = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::quick-export-pdf')
  }
}

export const importFile = async(win: BrowserWindow | null): Promise<void> => {
  if (!win || !win.webContents) {
    return
  }
  win.webContents.send('mt::show-import-dialog')
}

export const importTextBundle = async(win: BrowserWindow | null): Promise<void> => {
  const options: Electron.OpenDialogOptions = {
    properties: ['openFile', 'openDirectory'],
    filters: [
      {
        name: 'TextBundle / TextPack',
        extensions: ['textbundle', 'textpack']
      },
      {
        name: 'All Files',
        extensions: ['*']
      }
    ]
  }
  const { canceled, filePaths } = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (canceled || !Array.isArray(filePaths) || filePaths.length === 0 || !win) {
    return
  }
  await importTextBundleFromPath(win, filePaths[0])
}

export const printDocument = (win: Win): void => {
  if (win) {
    win.webContents.send('mt::show-export-dialog', 'print')
  }
}

export const openFile = async(win: BrowserWindow | null): Promise<void> => {
  if (!win) {
    return
  }
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Markdown document',
        extensions: [...MARKDOWN_EXTENSIONS]
      }
    ]
  })

  if (Array.isArray(filePaths) && filePaths.length > 0) {
    ipcMain.emit('app-open-files-by-id', win.id, filePaths)
  }
}

export const openFolder = async(win: BrowserWindow | null): Promise<void> => {
  if (!win) {
    return
  }
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory']
  })

  if (filePaths && filePaths[0]) {
    openFileOrFolder(win, filePaths[0])
  }
}

export const openFileOrFolder = (
  win: BrowserWindow,
  pathname: string,
  options: TabOptions = {}
): void => {
  const resolvedPath = normalizeAndResolvePath(pathname)
  if (isFile(resolvedPath)) {
    ipcMain.emit('app-open-file-by-id', win.id, resolvedPath, options)
  } else if (isDirectory(resolvedPath)) {
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath)
  } else {
    console.error(`[ERROR] Cannot open unknown file: "${resolvedPath}"`)
    if (options.navigationFragment) {
      win.webContents.send('mt::show-notification', {
        title: 'Cannot open linked document',
        type: 'error',
        message: `The link target could not be opened: ${path.basename(resolvedPath)}. Your document was not changed.`
      })
    }
  }
}

export const openRecoveryCenter = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-recovery-center')
}

export const openLocalHistory = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-local-history')
}

export const openOrphanImageCleaner = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-orphan-images')
}

export const openBatchExport = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-batch-export')
}

export const openBookExport = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-book-export')
}

export const openPreflightCheck = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-preflight')
}

export const openPublishCopy = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-publish-copy')
}

export const openWebClipper = (win: Win): void => {
  if (win?.webContents) win.webContents.send('mt::open-web-clipper')
}

export const newBlankTab = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::new-untitled-tab')
    showTabBar(win)
  }
}

export const newFromTemplate = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', COMMANDS.FILE_NEW_FROM_TEMPLATE)
  }
}

export const newEditorWindow = (): void => {
  ipcMain.emit('app-create-editor-window')
}

export const closeTab = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-close-tab')
  }
}

export const reopenClosedTab = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-reopen-closed-tab')
  }
}

export const closeWindow = (win: Win): void => {
  if (win) {
    win.close()
  }
}

export const save = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-ask-file-save')
  }
}

export const saveAs = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-ask-file-save-as')
  }
}

export const reloadFromDisk = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', COMMANDS.FILE_RELOAD_FROM_DISK)
  }
}

export const encryptDocument = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', COMMANDS.FILE_ENCRYPT_DOCUMENT)
  }
}

export const lockDocument = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', COMMANDS.FILE_LOCK_DOCUMENT)
  }
}

export const changeDocumentPassword = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', COMMANDS.FILE_CHANGE_DOCUMENT_PASSWORD)
  }
}

export const removeDocumentEncryption = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', COMMANDS.FILE_REMOVE_DOCUMENT_ENCRYPTION)
  }
}

export const exportPDF = (win: Win): void => {
  if (win && win.webContents) {
    exportFile(win, 'pdf')
  }
}

export const autoSave = (menuItem: MenuItem, _browserWindow: BrowserWindow | undefined): void => {
  const { checked } = menuItem
  ipcMain.emit('set-user-preference', { autoSave: checked })
}

export const moveTo = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-move-file')
  }
}

export const rename = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-rename-file')
  }
}

export const clearRecentlyUsed = (): void => {
  ipcMain.emit('menu-clear-recently-used')
}

// --- Commands -------------------------------------------------------------

export const loadFileCommands = (commandManager: CommandManager): void => {
  commandManager.add(COMMANDS.FILE_CLOSE_TAB, closeTab)
  commandManager.add(COMMANDS.FILE_REOPEN_CLOSED_TAB, reopenClosedTab)
  commandManager.add(COMMANDS.FILE_CLOSE_WINDOW, closeWindow)
  commandManager.add(COMMANDS.FILE_EXPORT_FILE, exportFile)
  commandManager.add(COMMANDS.FILE_IMPORT_FILE, importFile)
  commandManager.add(COMMANDS.FILE_MOVE_FILE, moveTo)
  commandManager.add(COMMANDS.FILE_NEW_FILE, newEditorWindow)
  commandManager.add(COMMANDS.FILE_NEW_TAB, newBlankTab)
  commandManager.add(COMMANDS.FILE_NEW_FROM_TEMPLATE, newFromTemplate)
  commandManager.add(COMMANDS.FILE_OPEN_FILE, openFile)
  commandManager.add(COMMANDS.FILE_OPEN_FOLDER, openFolder)
  commandManager.add(COMMANDS.FILE_PREFERENCES, userSetting)
  commandManager.add(COMMANDS.FILE_PRINT, printDocument)
  commandManager.add(COMMANDS.FILE_QUIT, app.quit)
  commandManager.add(COMMANDS.FILE_RENAME_FILE, rename)
  commandManager.add(COMMANDS.FILE_RELOAD_FROM_DISK, reloadFromDisk)
  commandManager.add(COMMANDS.FILE_SAVE, save)
  commandManager.add(COMMANDS.FILE_SAVE_AS, saveAs)
  commandManager.add(COMMANDS.FILE_EXPORT_FILE_PDF, exportPDF)
}
