import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { GIT_CHANNELS, type GitHeadChangedEvent } from '@shared/types/git'
import { GitReadOnlyService } from '../git/gitReadOnlyService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

let sharedGitService: GitReadOnlyService | null = null

const broadcastHeadChanged = (event: GitHeadChangedEvent): void => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(GIT_CHANNELS.headChanged, event)
    }
  }
}

export const getGitReadOnlyService = (): GitReadOnlyService => {
  if (!sharedGitService) {
    sharedGitService = new GitReadOnlyService({
      onHeadChanged: broadcastHeadChanged
    })
  }
  return sharedGitService
}

export const disposeGitReadOnlyService = (): void => {
  sharedGitService?.dispose()
  sharedGitService = null
}

export const registerGitHandlers = (
  service: GitReadOnlyService = getGitReadOnlyService(),
  resolveRoot: (event: IpcMainInvokeEvent) => string | null = resolveWindowWorkspaceRoot
): void => {
  ipcMain.handle(GIT_CHANNELS.probeRepo, async(event, dirPath?: string | null) => {
    const target = dirPath || resolveRoot(event)
    if (!target) {
      return { isGitRepo: false, repoRoot: null, branch: null }
    }
    return service.probeRepo(target)
  })

  ipcMain.handle(GIT_CHANNELS.getStatus, async(event, dirPath?: string | null) => {
    const target = dirPath || resolveRoot(event)
    if (!target) {
      return { isGitRepo: false, repoRoot: null, branch: null, files: {} }
    }
    return service.getStatus(target)
  })

  ipcMain.handle(
    GIT_CHANNELS.showHead,
    async(event, filePath: string, dirPath?: string | null) => {
      const targetDir = dirPath || resolveRoot(event) || ''
      return service.getHeadContent(targetDir, filePath)
    }
  )

  ipcMain.handle(GIT_CHANNELS.invalidateCache, async(_event, dirPath?: string | null) => {
    service.invalidateRepoCache(dirPath || undefined)
  })
}
