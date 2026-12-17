import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  LIGHTBOX_REDACT_CHANNELS,
  type LightboxRedactClearTabRequest,
  type LightboxRedactOverwriteRequest,
  type LightboxRedactOverwriteResult,
  type LightboxRedactRevertRequest,
  type LightboxRedactRevertResult
} from '@shared/types/lightboxRedact'
import { sharedLightboxRedactService } from '../lightboxRedact/lightboxRedactService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

let handlersRegistered = false
const trackedSenders = new Set<number>()

function trackSenderCleanup(event: IpcMainInvokeEvent): number {
  const win = BrowserWindow.fromWebContents(event.sender)
  const windowId = win?.id ?? -1
  const senderId = event.sender.id
  if (!trackedSenders.has(senderId)) {
    trackedSenders.add(senderId)
    event.sender.once('destroyed', () => {
      trackedSenders.delete(senderId)
      if (windowId >= 0) {
        void sharedLightboxRedactService.clearWindowBackups(windowId)
      }
    })
  }
  return windowId
}

export function registerLightboxRedactHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  ipcMain.handle(
    LIGHTBOX_REDACT_CHANNELS.overwrite,
    async(event, request: LightboxRedactOverwriteRequest): Promise<LightboxRedactOverwriteResult> => {
      const windowId = trackSenderCleanup(event)
      const workspaceRoot = request.workspaceRoot ?? resolveWindowWorkspaceRoot(event)
      return await sharedLightboxRedactService.overwriteBitmap({
        ...request,
        windowId,
        workspaceRoot
      })
    }
  )

  ipcMain.handle(
    LIGHTBOX_REDACT_CHANNELS.revert,
    async(event, request: LightboxRedactRevertRequest): Promise<LightboxRedactRevertResult> => {
      trackSenderCleanup(event)
      return await sharedLightboxRedactService.revertBitmap(request)
    }
  )

  ipcMain.handle(
    LIGHTBOX_REDACT_CHANNELS.clearTab,
    async(_event, request: LightboxRedactClearTabRequest): Promise<number> => {
      return await sharedLightboxRedactService.clearTabBackups(request?.tabId ?? '')
    }
  )
}
