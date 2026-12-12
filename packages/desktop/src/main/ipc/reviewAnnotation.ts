import { ipcMain } from 'electron'
import {
  REVIEW_ANNOTATION_CHANNELS,
  type ReviewAnnotation,
  type ReviewPromptOptions
} from '@shared/types/reviewAnnotation'
import { getReviewAnnotationStore } from '../documentState/reviewAnnotationStore'
import { buildReviewPrompt } from '../documentState/reviewPromptBuilder'

export const registerReviewAnnotationHandlers = (): void => {
  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.load,
    async(_event, pathname: string, currentContent?: string) =>
      getReviewAnnotationStore().load(pathname, currentContent)
  )

  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.save,
    async(_event, pathname: string, annotations: ReviewAnnotation[], currentContent?: string) =>
      getReviewAnnotationStore().save(pathname, annotations, currentContent)
  )

  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.reanchor,
    async(_event, pathname: string, currentContent: string) =>
      getReviewAnnotationStore().reanchor(pathname, currentContent)
  )

  ipcMain.handle(REVIEW_ANNOTATION_CHANNELS.clear, async(_event, pathname: string) =>
    getReviewAnnotationStore().clear(pathname)
  )

  ipcMain.handle(
    REVIEW_ANNOTATION_CHANNELS.buildPrompt,
    async(_event, annotations: ReviewAnnotation[], options?: ReviewPromptOptions) =>
      buildReviewPrompt(annotations, options)
  )
}
