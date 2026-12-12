import { ipcMain } from 'electron'
import {
  REVIEW_ANNOTATION_CHANNELS,
  type ReviewAnnotation,
  type ReviewPromptOptions
} from '@shared/types/reviewAnnotation'
import { getReviewAnnotationStore } from '../documentState/reviewAnnotationStore'
import { buildReviewPrompt } from '../documentState/reviewPromptBuilder'

const hasValidPathname = (pathname: unknown): pathname is string =>
  typeof pathname === 'string' && pathname.trim().length > 0

export const registerReviewAnnotationHandlers = (): void => {
  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.load,
    async(_event, pathname: string, currentContent?: string) =>
      hasValidPathname(pathname) ? getReviewAnnotationStore().load(pathname, currentContent) : null
  )

  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.save,
    async(_event, pathname: string, annotations: ReviewAnnotation[], currentContent?: string) =>
      hasValidPathname(pathname)
        ? getReviewAnnotationStore().save(pathname, annotations, currentContent)
        : null
  )

  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.reanchor,
    async(_event, pathname: string, currentContent: string) =>
      hasValidPathname(pathname)
        ? getReviewAnnotationStore().reanchor(pathname, currentContent)
        : null
  )

  ipcMain.handle(REVIEW_ANNOTATION_CHANNELS.clear, async(_event, pathname: string) =>
    hasValidPathname(pathname) ? getReviewAnnotationStore().clear(pathname) : false
  )

  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.buildPrompt,
    async(_event, annotations: ReviewAnnotation[], options?: ReviewPromptOptions) =>
      buildReviewPrompt(annotations, options)
  )
}
