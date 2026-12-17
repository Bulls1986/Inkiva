import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  LIVE_LINKS_CHANNELS,
  toPlainLiveLinkReadTargetRequest,
  type LiveLinkReadTargetRequest,
  type LiveLinkReadTargetResult
} from '@shared/types/liveLinks'
import { readLiveLinkTarget } from '../liveLinks/liveLinkReadService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

/**
 * Registers Wave 9A Engine 2 IPC handlers.
 * Strictly resolves workspaceRoot on the main process via `resolveWindowWorkspaceRoot(event)`,
 * never trusting renderer-supplied workspace overrides.
 */
export const registerLiveLinksHandlers = (
  resolveRoot: (event: IpcMainInvokeEvent) => string | null = resolveWindowWorkspaceRoot
): void => {
  ipcMain.handle(
    LIVE_LINKS_CHANNELS.readTarget,
    async(event, rawRequest: LiveLinkReadTargetRequest): Promise<LiveLinkReadTargetResult> => {
      const workspaceRoot = resolveRoot(event)
      const safeRequest = toPlainLiveLinkReadTargetRequest(rawRequest)
      return await readLiveLinkTarget(workspaceRoot, safeRequest)
    }
  )
}
