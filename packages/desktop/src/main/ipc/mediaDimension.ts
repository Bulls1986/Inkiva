import { fileURLToPath } from 'node:url'
import { ipcMain } from 'electron'
import {
  MEDIA_DIMENSION_CHANNELS,
  type MediaDimension,
  type MediaProbeRequest,
  type MediaRecordRequest
} from '@shared/types/mediaDimension'
import { getMediaDimensionCache, normalizeMediaUrl } from '../media/mediaDimensionCache'

const HTTP_SCHEME_RE = /^https?:\/\//i

export const resolveLocalMediaPath = (
  source: string,
  options?: { windows?: boolean }
): string | null => {
  if (/^[a-zA-Z]+:\/\//.test(source) && !/^file:\/\//i.test(source)) {
    return null
  }
  if (/^file:\/\//i.test(source)) {
    if (/^file:\/\/\/?$/i.test(source)) return null
    try {
      return fileURLToPath(source, options)
    } catch {
      return null
    }
  }
  return source
}

export const registerMediaDimensionHandlers = (): void => {
  ipcMain.handle(
    MEDIA_DIMENSION_CHANNELS.probe,
    async(event, request: MediaProbeRequest): Promise<MediaDimension | null> => {
      if (!request || typeof request.source !== 'string') return null
      const source = request.source.trim()
      if (!source) return null
      const cache = getMediaDimensionCache()
      if (request.isRemote || HTTP_SCHEME_RE.test(source)) {
        return await cache.probeRemoteHeader(source, { webContentsId: event.sender.id })
      }
      const filePath = resolveLocalMediaPath(source)
      if (!filePath) return null
      return await cache.probeLocalHeader(filePath)
    }
  )

  ipcMain.handle(
    MEDIA_DIMENSION_CHANNELS.record,
    (_event, request: MediaRecordRequest): boolean => {
      if (!request || typeof request.url !== 'string') return false
      if (!normalizeMediaUrl(request.url)) return false
      return getMediaDimensionCache().recordUrlDimension(
        request.url,
        request.width,
        request.height
      )
    }
  )
}
