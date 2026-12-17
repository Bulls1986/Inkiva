import { ipcMain } from 'electron'
import { build12WeekHeatmapMatrix } from '@shared/outlineStudio/heatmapAndGoals'
import {
  OUTLINE_STUDIO_CHANNELS,
  type CompileManuscriptRequest,
  type CompileManuscriptResult,
  type GetHeatmapRequest,
  type Heatmap12WeekMatrix,
  type OutlineTtsCapabilityResult,
  type OutlineTtsSpeakRequest,
  type OutlineTtsSpeakResult,
  type RecordWritingDeltaRequest
} from '@shared/types/outlineStudio'
import { getWritingHeatmapStore } from '../outlineStudio/heatmapSidecarStore'
import { compileReadOnlyManuscript } from '../outlineStudio/manuscriptService'
import { sharedNativeTtsService } from '../outlineStudio/nativeTtsService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const registerOutlineStudioHandlers = (): void => {
  ipcMain.handle(
    OUTLINE_STUDIO_CHANNELS.compileManuscript,
    (event, request: CompileManuscriptRequest): Promise<CompileManuscriptResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return compileReadOnlyManuscript({
        ...request,
        workspaceRoot: trustedRoot
      })
    }
  )

  ipcMain.handle(
    OUTLINE_STUDIO_CHANNELS.recordWritingDelta,
    (event, request: RecordWritingDeltaRequest): Promise<Record<string, number>> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return getWritingHeatmapStore().recordDelta(trustedRoot, {
        date: request?.date,
        addedWords: request?.addedWords ?? 0
      })
    }
  )

  ipcMain.handle(
    OUTLINE_STUDIO_CHANNELS.getHeatmap,
    async(event, request: GetHeatmapRequest = {}): Promise<Heatmap12WeekMatrix> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      const counts = await getWritingHeatmapStore().getCounts(trustedRoot)
      return build12WeekHeatmapMatrix(counts, {
        targetDailyWords: request?.targetDailyWords
      })
    }
  )

  ipcMain.handle(
    OUTLINE_STUDIO_CHANNELS.ttsSpeak,
    (_event, request: OutlineTtsSpeakRequest): Promise<OutlineTtsSpeakResult> =>
      sharedNativeTtsService.speak(request)
  )

  ipcMain.handle(
    OUTLINE_STUDIO_CHANNELS.ttsStop,
    (): boolean => sharedNativeTtsService.stop()
  )

  ipcMain.handle(
    OUTLINE_STUDIO_CHANNELS.ttsCapability,
    (): Promise<OutlineTtsCapabilityResult> => sharedNativeTtsService.checkCapability()
  )
}
