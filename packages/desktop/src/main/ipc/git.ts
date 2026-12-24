import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { GIT_CHANNELS, type GitHeadChangedEvent } from '@shared/types/git'
import { GitReadOnlyService } from '../git/gitReadOnlyService'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

let sharedGitService: GitReadOnlyService | null = null

const resolveAuthorizedDir = async(
  event: IpcMainInvokeEvent,
  requestedDir: string | null | undefined,
  resolveRoot: (event: IpcMainInvokeEvent) => string | null
): Promise<string | null> => {
  const workspaceRoot = resolveRoot(event)
  if (!workspaceRoot) return null
  let realRoot: string
  try {
    realRoot = await fs.realpath(workspaceRoot)
  } catch {
    return null
  }
  const candidate = requestedDir ? path.resolve(requestedDir) : realRoot
  try {
    const realCandidate = await fs.realpath(candidate)
    if (realCandidate === realRoot || isPathWithinRealRoot(realRoot, realCandidate)) {
      return realCandidate
    }
    return null
  } catch {
    return null
  }
}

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
    const target = await resolveAuthorizedDir(event, dirPath, resolveRoot)
    if (!target) {
      return { isGitRepo: false, repoRoot: null, branch: null }
    }
    return service.probeRepo(target)
  })

  ipcMain.handle(GIT_CHANNELS.getStatus, async(event, dirPath?: string | null) => {
    const target = await resolveAuthorizedDir(event, dirPath, resolveRoot)
    if (!target) {
      return { isGitRepo: false, repoRoot: null, branch: null, files: {} }
    }
    return service.getStatus(target)
  })

  ipcMain.handle(
    GIT_CHANNELS.showHead,
    async(event, filePath: string, dirPath?: string | null) => {
      const targetDir = await resolveAuthorizedDir(event, dirPath, resolveRoot)
      if (!targetDir || typeof filePath !== 'string' || !filePath) {
        return null
      }
      if (path.isAbsolute(filePath)) {
        try {
          const realFile = await fs.realpath(filePath)
          if (!isPathWithinRealRoot(targetDir, realFile)) return null
        } catch {
          return null
        }
      }
      return service.getHeadContent(targetDir, filePath)
    }
  )

  ipcMain.handle(GIT_CHANNELS.invalidateCache, async(event, dirPath?: string | null) => {
    const target = await resolveAuthorizedDir(event, dirPath, resolveRoot)
    if (!target) return
    service.invalidateRepoCache(target)
  })
}
