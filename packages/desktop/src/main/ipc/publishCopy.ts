import { clipboard, ipcMain } from 'electron'
import log from 'electron-log'
import {
  PUBLISH_COPY_CHANNELS,
  type BlogDraftPushRequest,
  type BlogDraftPushResult,
  type BlogPublishPlatform,
  type BlogTokenSaveRequest,
  type BlogTokenSaveResult,
  type BlogTokenStatus,
  type BlogTokenStatusRequest,
  type RichClipboardWriteRequest,
  type RichClipboardWriteResult
} from '@shared/types/publishCopy'
import { writeRichClipboard } from '../utils/clipboard'
import { getBlogTokenStore } from '../publishCopy/blogTokenStore'
import { pushBlogDraft } from '../publishCopy/blogDraftPublisher'

export interface PublishCopyIpcContext {
  getBlockRemoteImages: () => boolean
  getBlogPluginEnabled: () => boolean
}

let publishCopyCtx: PublishCopyIpcContext = {
  getBlockRemoteImages: () => false,
  getBlogPluginEnabled: () => false
}

let handlersRegistered = false

export function setPublishCopyContext(context: PublishCopyIpcContext): void {
  publishCopyCtx = context
}

export function registerPublishCopyHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  const tokenStore = getBlogTokenStore()

  ipcMain.handle(
    PUBLISH_COPY_CHANNELS.writeRichClipboard,
    async(_event, request: RichClipboardWriteRequest): Promise<RichClipboardWriteResult> => {
      try {
        const ok = await writeRichClipboard(clipboard, {
          html: typeof request?.html === 'string' ? request.html : '',
          text: typeof request?.text === 'string' ? request.text : ''
        })
        return ok ? { ok: true } : { ok: false, error: 'Nothing to copy.' }
      } catch (err) {
        log.error('writeRichClipboard failed:', err)
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  ipcMain.handle(
    PUBLISH_COPY_CHANNELS.saveDraftToken,
    async(_event, request: BlogTokenSaveRequest): Promise<BlogTokenSaveResult> => {
      return await tokenStore.saveToken(request.platform, request.token)
    }
  )

  ipcMain.handle(
    PUBLISH_COPY_CHANNELS.clearDraftToken,
    async(_event, request: BlogTokenStatusRequest): Promise<{ ok: boolean }> => {
      return await tokenStore.clearToken(request.platform)
    }
  )

  ipcMain.handle(
    PUBLISH_COPY_CHANNELS.getDraftTokenStatus,
    async(_event, request: BlogTokenStatusRequest): Promise<BlogTokenStatus> => {
      return await tokenStore.getTokenStatus(request.platform)
    }
  )

  ipcMain.handle(
    PUBLISH_COPY_CHANNELS.pushDraft,
    async(_event, request: BlogDraftPushRequest): Promise<BlogDraftPushResult> => {
      return await pushBlogDraft(request, {
        pluginEnabled: publishCopyCtx.getBlogPluginEnabled(),
        offlineMode: publishCopyCtx.getBlockRemoteImages(),
        readToken: (platform: BlogPublishPlatform) => tokenStore.readToken(platform)
      })
    }
  )
}
