import fs from 'fs-extra'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { constants, type Stats } from 'fs'
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isFile as commonIsFile, isDirectory as commonIsDirectory } from 'common/filesystem'
import { MARKDOWN_EXTENSIONS } from 'common/filesystem/paths'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { onInternalChannel } from '../utils/internalIpc'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'
import {
  readCompareMarkdownFile,
  readCompareMarkdownPair
} from '../filesystem/compareRead'
import {
  copyImageUniqueToDir,
  saveImageUniqueToDir,
  type CopyImageUniqueInput,
  type SaveImageUniqueInput
} from './imageFileOperations'

const SENSITIVE_PATH_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.git-credentials',
  '.netrc',
  '.npmrc'
])

const windowOpenedDirs = new Map<number, Set<string>>()
const windowCloseBound = new Set<number>()
let openedFileTrackingInstalled = false

const ensureOpenedFileTracking = (): void => {
  if (openedFileTrackingInstalled) return
  openedFileTrackingInstalled = true
  if (typeof ipcMain.on !== 'function') return
  const track = (windowId: number, filePath: string): void => {
    if (typeof windowId !== 'number' || typeof filePath !== 'string' || !filePath) return
    const dir = path.dirname(path.resolve(filePath))
    let set = windowOpenedDirs.get(windowId)
    if (!set) {
      set = new Set<string>()
      windowOpenedDirs.set(windowId, set)
    }
    set.add(dir)
    if (!windowCloseBound.has(windowId)) {
      windowCloseBound.add(windowId)
      const win = BrowserWindow.getAllWindows?.().find((w) => w.id === windowId)
      win?.once?.('closed', () => {
        windowOpenedDirs.delete(windowId)
        windowCloseBound.delete(windowId)
      })
    }
  }
  onInternalChannel?.('window-add-file-path', (windowId: number, filePath: string) => {
    track(windowId, filePath)
  })
  onInternalChannel?.('watcher-watch-file', (win: { id?: number }, filePath: string) => {
    if (typeof win?.id === 'number') track(win.id, filePath)
  })
}

const isFilesystemRootPath = (rawPath: string, resolvedPath: string): boolean => {
  const trimmed = rawPath.trim()
  if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) return true
  if (/^[/\\]+$/.test(trimmed)) return true
  return path.parse(resolvedPath).root === resolvedPath
}

const canonicalizeForBoundary = (filePath: string): string => {
  const resolved = path.resolve(filePath)
  const trailing: string[] = []
  let current = resolved
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      const real = realpathSync(current)
      const joined = trailing.length === 0 ? real : path.join(real, ...trailing.reverse())
      return process.platform === 'win32' ? joined.toLowerCase() : joined
    } catch {
      const parent = path.dirname(current)
      if (parent === current) break
      trailing.push(path.basename(current))
      current = parent
    }
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const hasSensitiveSegment = (filePath: string): boolean => {
  const normalized = filePath.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  for (const seg of parts) {
    const lower = seg.toLowerCase()
    if (SENSITIVE_PATH_SEGMENTS.has(lower)) return true
    if (/^\.env(\..+)?$/i.test(lower)) return true
  }
  return false
}

const getAllowedBoundaryRoots = (event: IpcMainInvokeEvent | undefined): string[] => {
  const roots: string[] = []
  const pushRoot = (candidate: string | null | undefined): void => {
    if (!candidate || typeof candidate !== 'string') return
    roots.push(canonicalizeForBoundary(candidate))
  }
  if (event) {
    try {
      pushRoot(resolveWindowWorkspaceRoot(event))
    } catch {
      /* ignore */
    }
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win && typeof win.id === 'number') {
        const dirs = windowOpenedDirs.get(win.id)
        if (dirs) {
          for (const dir of dirs) pushRoot(dir)
        }
      }
    } catch {
      /* ignore */
    }
  }
  try {
    pushRoot(app.getPath('userData'))
  } catch {
    /* non-Electron test environment */
  }
  pushRoot(os.tmpdir())
  return roots
}

const assertAuthorizedFsPath = (
  event: IpcMainInvokeEvent | undefined,
  rawPath: unknown,
  label = 'path',
  options: { checkEncrypted?: boolean } = {}
): string => {
  const resolved = assertValidFsPath(rawPath, label)
  if (hasSensitiveSegment(resolved)) {
    throw new Error(`Invalid filesystem ${label}: access to sensitive path is denied`)
  }
  const canonical = canonicalizeForBoundary(resolved)
  if (hasSensitiveSegment(canonical)) {
    throw new Error(`Invalid filesystem ${label}: symlink target is sensitive`)
  }
  const allowedRoots = getAllowedBoundaryRoots(event)
  const insideAllowed = allowedRoots.some(
    (root) => canonical === root || isPathWithinRealRoot(root, canonical)
  )
  if (!insideAllowed) {
    throw new Error(`Invalid filesystem ${label}: path is outside allowed boundaries`)
  }
  if (options.checkEncrypted && documentEncryptionSessions.isEncryptedPath(resolved)) {
    throw new Error(`Refusing to modify encrypted document path via generic filesystem IPC: ${label}`)
  }
  return resolved
}

export const assertValidFsPath = (rawPath: unknown, label = 'path'): string => {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new Error(`Invalid filesystem ${label}: path must be a non-empty string`)
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Invalid filesystem ${label}: null bytes are not allowed`)
  }
  if (isFilesystemRootPath(rawPath, rawPath)) {
    throw new Error(`Invalid filesystem ${label}: root path is not allowed`)
  }
  if (!path.isAbsolute(rawPath)) {
    throw new Error(`Invalid filesystem ${label}: path must be absolute`)
  }
  const resolved = path.resolve(rawPath)
  if (isFilesystemRootPath(rawPath, resolved)) {
    throw new Error(`Invalid filesystem ${label}: root path is not allowed`)
  }
  return resolved
}

interface SerializedStat {
  size: number
  mtimeMs: number
  ctimeMs: number
  isFile: boolean
  isDirectory: boolean
  isSymbolicLink: boolean
}

const serializeStat = (stats: Stats): SerializedStat => ({
  size: stats.size,
  mtimeMs: stats.mtimeMs,
  ctimeMs: stats.ctimeMs,
  isFile: stats.isFile(),
  isDirectory: stats.isDirectory(),
  isSymbolicLink: stats.isSymbolicLink()
})

const toBuffer = (data: unknown): unknown => {
  if (data == null) return data
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (typeof data === 'string') return data
  if (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: string }).type === 'Buffer' &&
    Array.isArray((data as { data?: unknown }).data)
  ) {
    return Buffer.from((data as { data: number[] }).data)
  }
  return data
}

export const registerFsHandlers = (): void => {
  ensureOpenedFileTracking()
  ipcMain.handle('mt::fs::is-file', (_e, p: string) =>
    commonIsFile(assertValidFsPath(p, 'file path'))
  )
  ipcMain.handle('mt::fs::is-directory', (_e, p: string) =>
    commonIsDirectory(assertValidFsPath(p, 'directory path'))
  )
  ipcMain.handle('mt::fs::copy', async(e, src: string, dest: string) =>
    fs.copy(
      assertAuthorizedFsPath(e, src, 'source path'),
      assertAuthorizedFsPath(e, dest, 'destination path', { checkEncrypted: true })
    )
  )
  // Image imports must not replace existing assets, even if two windows race.
  ipcMain.handle('mt::fs::copy-new', async(e, src: string, dest: string) =>
    fs.copy(
      assertAuthorizedFsPath(e, src, 'source path'),
      assertAuthorizedFsPath(e, dest, 'destination path', { checkEncrypted: true }),
      {
        overwrite: false,
        errorOnExist: true
      }
    )
  )
  ipcMain.handle('mt::fs::ensure-dir', async(e, p: string) =>
    fs.ensureDir(assertAuthorizedFsPath(e, p, 'directory path'))
  )

  ipcMain.handle('mt::fs::output-file', async(e, p: string, data: unknown) =>
    fs.outputFile(
      assertAuthorizedFsPath(e, p, 'file path', { checkEncrypted: true }),
      toBuffer(data) as string | NodeJS.ArrayBufferView
    )
  )
  ipcMain.handle('mt::fs::move', async(e, src: string, dest: string) =>
    fs.move(
      assertAuthorizedFsPath(e, src, 'source path', { checkEncrypted: true }),
      assertAuthorizedFsPath(e, dest, 'destination path', { checkEncrypted: true }),
      {
        overwrite: false
      }
    )
  )
  ipcMain.handle('mt::fs::stat', async(_e, p: string) =>
    serializeStat(await fs.lstat(assertValidFsPath(p, 'path')))
  )

  ipcMain.handle('mt::fs::write-file', async(e, p: string, data: unknown) =>
    fs.writeFile(
      assertAuthorizedFsPath(e, p, 'file path', { checkEncrypted: true }),
      toBuffer(data) as string | NodeJS.ArrayBufferView
    )
  )
  ipcMain.handle('mt::fs::write-file-new', async(e, p: string, data: unknown) =>
    fs.writeFile(
      assertAuthorizedFsPath(e, p, 'file path', { checkEncrypted: true }),
      toBuffer(data) as string | NodeJS.ArrayBufferView,
      { flag: 'wx' }
    )
  )
  ipcMain.handle('mt::fs::save-image-unique', (_e, input: SaveImageUniqueInput) =>
    saveImageUniqueToDir(input)
  )
  ipcMain.handle('mt::fs::copy-image-unique', (_e, input: CopyImageUniqueInput) =>
    copyImageUniqueToDir(input)
  )
  ipcMain.handle('mt::fs::read-file', async(e, p: string, encoding?: BufferEncoding) => {
    const buf = await fs.readFile(assertAuthorizedFsPath(e, p, 'file path'), encoding)
    return buf
  })
  ipcMain.handle('mt::fs::read-compare-file', (_e, filePath: string) =>
    readCompareMarkdownFile(filePath)
  )
  ipcMain.handle('mt::fs::read-compare-pair', (_e, leftPath: string, rightPath: string) =>
    readCompareMarkdownPair(leftPath, rightPath)
  )
  ipcMain.handle('mt::fs::pick-markdown-file', async(e, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      defaultPath: defaultPath || undefined,
      filters: [
        {
          name: 'Markdown',
          extensions: [...MARKDOWN_EXTENSIONS]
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
    if (canceled || !Array.isArray(filePaths) || filePaths.length === 0) {
      return null
    }
    return filePaths[0] ?? null
  })
  ipcMain.handle('mt::fs::path-exists', (_e, p: string) =>
    fs.pathExists(assertValidFsPath(p, 'path'))
  )
  ipcMain.handle('mt::fs::unlink', async(e, p: string) =>
    fs.unlink(assertAuthorizedFsPath(e, p, 'file path', { checkEncrypted: true }))
  )
  ipcMain.handle('mt::fs::readdir', (e, p: string) =>
    fs.readdir(assertAuthorizedFsPath(e, p, 'directory path'))
  )
  ipcMain.handle('mt::fs::is-executable', async(_e, p: string) => {
    const validPath = assertValidFsPath(p, 'file path')
    try {
      const stat = await fs.stat(validPath)
      if (!stat.isFile()) return false
      if (process.platform === 'win32') {
        const ext = path.extname(validPath).toLowerCase()
        const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
          .split(';')
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean)
        return exts.includes(ext)
      }
      return (stat.mode & (constants.S_IXUSR | constants.S_IXGRP | constants.S_IXOTH)) !== 0
    } catch {
      return false
    }
  })
}
