import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  WORKSPACE_READ_CHANNELS,
  type WorkspaceFileReadResult,
  type WorkspaceMarkdownListResult,
  type WorkspacePathCheckResult
} from '@shared/types/workspaceRead'
import { onInternalChannel } from '../utils/internalIpc'
import {
  checkRelativePathsFromDocument,
  listWorkspaceMarkdownFiles,
  readWorkspaceMarkdownFile
} from '../workspaceRead/workspaceReadService'

const windowWorkspaceRoots = new Map<number, string>()
const closedHookBoundWindowIds = new Set<number>()
let internalListenersInstalled = false

function ensureWindowRootTracking(): void {
  if (internalListenersInstalled) return
  internalListenersInstalled = true

  onInternalChannel('watcher-watch-directory', (win: BrowserWindow, pathname: string) => {
    if (win && typeof win.id === 'number' && typeof pathname === 'string' && pathname.length > 0) {
      windowWorkspaceRoots.set(win.id, pathname)
      if (!closedHookBoundWindowIds.has(win.id)) {
        closedHookBoundWindowIds.add(win.id)
        win.once('closed', () => {
          windowWorkspaceRoots.delete(win.id)
          closedHookBoundWindowIds.delete(win.id)
        })
      }
    }
  })

  onInternalChannel('watcher-unwatch-directory', (win: BrowserWindow, pathname: string) => {
    if (win && typeof win.id === 'number') {
      const current = windowWorkspaceRoots.get(win.id)
      if (current === pathname) {
        windowWorkspaceRoots.delete(win.id)
      }
    }
  })

  onInternalChannel('watcher-unwatch-all-by-id', (windowId: number) => {
    if (typeof windowId === 'number') {
      windowWorkspaceRoots.delete(windowId)
    }
  })
}

export function resolveWindowWorkspaceRoot(event: IpcMainInvokeEvent): string | null {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return null
  return windowWorkspaceRoots.get(win.id) ?? null
}

export function getAllWindowWorkspaceRoots(): string[] {
  return Array.from(windowWorkspaceRoots.values())
}

export function registerWorkspaceReadHandlers(
  resolveRoot: (event: IpcMainInvokeEvent) => string | null = resolveWindowWorkspaceRoot
): void {
  ensureWindowRootTracking()

  ipcMain.handle(
    WORKSPACE_READ_CHANNELS.listMarkdown,
    async(event): Promise<WorkspaceMarkdownListResult> => {
      const workspaceRoot = resolveRoot(event)
      if (!workspaceRoot) {
        return { workspaceRoot: null, files: [] }
      }
      const files = await listWorkspaceMarkdownFiles(workspaceRoot)
      return { workspaceRoot, files }
    }
  )

  ipcMain.handle(
    WORKSPACE_READ_CHANNELS.readFile,
    async(event, relativePath: string): Promise<WorkspaceFileReadResult> => {
      const workspaceRoot = resolveRoot(event)
      return readWorkspaceMarkdownFile(workspaceRoot, relativePath)
    }
  )

  ipcMain.handle(
    WORKSPACE_READ_CHANNELS.checkRelativePaths,
    async(
      event,
      baseFilePath: string,
      relativePaths: string[]
    ): Promise<WorkspacePathCheckResult> => {
      const workspaceRoot = resolveRoot(event)
      return checkRelativePathsFromDocument(
        workspaceRoot,
        baseFilePath,
        Array.isArray(relativePaths) ? relativePaths : []
      )
    }
  )
}
