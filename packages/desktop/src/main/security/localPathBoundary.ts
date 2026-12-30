import { realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { onInternalChannel } from '../utils/internalIpc'
import { getAllWindowWorkspaceRoots, resolveWindowWorkspaceRoot } from '../ipc/workspaceRead'

export const SENSITIVE_PATH_SEGMENTS = new Set([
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
const userSelectedMediaFiles = new Set<string>()
let openedFileTrackingInstalled = false

export const ensureOpenedFileTracking = (): void => {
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

export const isFilesystemRootPath = (rawPath: string, resolvedPath: string): boolean => {
  const trimmed = rawPath.trim()
  if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) return true
  if (/^[/\\]+$/.test(trimmed)) return true
  return path.parse(resolvedPath).root === resolvedPath
}

export const canonicalizeForBoundary = (filePath: string): string => {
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

export const hasSensitiveSegment = (filePath: string): boolean => {
  const normalized = filePath.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  for (const seg of parts) {
    const lower = seg.toLowerCase()
    if (SENSITIVE_PATH_SEGMENTS.has(lower)) return true
    if (/^\.env(\..+)?$/i.test(lower)) return true
  }
  return false
}

const normalizeSelectedMediaCandidate = (filePath: string): string | null => {
  if (typeof filePath !== 'string' || filePath.trim().length === 0 || filePath.includes('\0')) {
    return null
  }
  if (!path.isAbsolute(filePath)) return null
  const resolved = path.resolve(filePath)
  if (isFilesystemRootPath(filePath, resolved)) return null
  if (hasSensitiveSegment(resolved)) return null
  const canonical = canonicalizeForBoundary(resolved)
  if (hasSensitiveSegment(canonical)) return null
  return canonical
}

export const allowUserSelectedMediaFile = (filePath: string): boolean => {
  const canonical = normalizeSelectedMediaCandidate(filePath)
  if (!canonical) return false
  userSelectedMediaFiles.add(canonical)
  return true
}

export const isUserSelectedMediaFile = (filePath: string): boolean => {
  const canonical = normalizeSelectedMediaCandidate(filePath)
  if (!canonical) return false
  return userSelectedMediaFiles.has(canonical)
}

export const clearUserSelectedMediaFiles = (): void => {
  userSelectedMediaFiles.clear()
}

const pushCanonicalRoot = (roots: string[], candidate: string | null | undefined): void => {
  if (!candidate || typeof candidate !== 'string') return
  const canonical = canonicalizeForBoundary(candidate)
  if (!roots.includes(canonical)) {
    roots.push(canonical)
  }
}

export const getAllowedBoundaryRoots = (event: IpcMainInvokeEvent | undefined): string[] => {
  const roots: string[] = []
  if (event) {
    try {
      pushCanonicalRoot(roots, resolveWindowWorkspaceRoot(event))
    } catch {
      /* ignore */
    }
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win && typeof win.id === 'number') {
        const dirs = windowOpenedDirs.get(win.id)
        if (dirs) {
          for (const dir of dirs) pushCanonicalRoot(roots, dir)
        }
      }
    } catch {
      /* ignore */
    }
  }
  try {
    pushCanonicalRoot(roots, app.getPath('userData'))
  } catch {
    /* non-Electron test environment */
  }
  pushCanonicalRoot(roots, os.tmpdir())
  return roots
}

export const getAllAllowedBoundaryRoots = (): string[] => {
  const roots: string[] = []
  try {
    for (const root of getAllWindowWorkspaceRoots()) {
      pushCanonicalRoot(roots, root)
    }
  } catch {
    /* ignore */
  }
  for (const dirs of windowOpenedDirs.values()) {
    for (const dir of dirs) {
      pushCanonicalRoot(roots, dir)
    }
  }
  try {
    pushCanonicalRoot(roots, app.getPath('userData'))
  } catch {
    /* non-Electron test environment */
  }
  pushCanonicalRoot(roots, os.tmpdir())
  return roots
}
