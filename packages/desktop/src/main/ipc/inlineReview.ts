import { ipcMain } from 'electron'
import {
  INLINE_REVIEW_CHANNELS,
  type InlineReviewSidecarSaveInput
} from '@shared/types/inlineReview'
import { getInlineReviewSidecarStore } from '../documentState/inlineReviewSidecarStore'

const isValidPath = (pathname: unknown): pathname is string =>
  typeof pathname === 'string' && pathname.trim().length > 0 && !pathname.includes('\0')

export const registerInlineReviewHandlers = (): void => {
  ipcMain.handle(INLINE_REVIEW_CHANNELS.loadState, async(_event, pathname: string) =>
    isValidPath(pathname) ? await getInlineReviewSidecarStore().load(pathname) : null
  )

  ipcMain.handle(
    INLINE_REVIEW_CHANNELS.saveState,
    async(_event, pathname: string, input: InlineReviewSidecarSaveInput) =>
      isValidPath(pathname)
        ? await getInlineReviewSidecarStore().save(pathname, input)
        : { ok: false, code: 'INVALID_PATH' as const, error: 'Invalid document pathname.' }
  )

  ipcMain.handle(INLINE_REVIEW_CHANNELS.clearState, async(_event, pathname: string) =>
    isValidPath(pathname) ? await getInlineReviewSidecarStore().clear(pathname) : false
  )
}
