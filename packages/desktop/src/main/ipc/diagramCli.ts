import { ipcMain } from 'electron'
import {
  DIAGRAM_CLI_CHANNELS,
  type DiagramCliProbeRequest,
  type DiagramCliProbeResult,
  type DiagramCliRenderRequest,
  type DiagramCliRenderResponse
} from '@shared/types/diagramCli'
import { probeDiagramCli, renderDiagramWithCli } from '../diagram/diagramCliService'

let handlersRegistered = false

export function registerDiagramCliHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  ipcMain.handle(
    DIAGRAM_CLI_CHANNELS.probe,
    (_event, request: DiagramCliProbeRequest): DiagramCliProbeResult => {
      return probeDiagramCli(request.type)
    }
  )

  ipcMain.handle(
    DIAGRAM_CLI_CHANNELS.render,
    async(_event, request: DiagramCliRenderRequest): Promise<DiagramCliRenderResponse> => {
      return await renderDiagramWithCli(request)
    }
  )
}
