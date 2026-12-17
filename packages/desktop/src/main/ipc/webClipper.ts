import path from 'node:path'
import { ipcMain } from 'electron'
import {
  WEB_CLIPPER_CHANNELS,
  type WebClipperRequest
} from '@shared/types/webClipper'
import { clipWebPageToMarkdown } from '../webClipper/webClipperService'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const validateRequest = (payload: unknown): WebClipperRequest => {
  if (!isRecord(payload) || typeof payload.url !== 'string') {
    throw new TypeError('Invalid web clipper request payload')
  }
  return {
    url: payload.url.trim().slice(0, 4096),
    localizeImages: Boolean(payload.localizeImages),
    includeFrontmatter: payload.includeFrontmatter !== false,
    userConfirmedOfflineBypass: payload.userConfirmedOfflineBypass === true,
    documentPath:
      typeof payload.documentPath === 'string' && path.isAbsolute(payload.documentPath)
        ? payload.documentPath
        : null,
    outputDir:
      typeof payload.outputDir === 'string' && path.isAbsolute(payload.outputDir)
        ? payload.outputDir
        : null
  }
}

export const registerWebClipperHandlers = (): void => {
  ipcMain.handle(WEB_CLIPPER_CHANNELS.clip, async(_event, payload: unknown) => {
    const request = validateRequest(payload)
    return clipWebPageToMarkdown(request)
  })
}
