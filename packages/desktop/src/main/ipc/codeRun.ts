import { ipcMain } from 'electron'
import {
  CODE_RUN_CHANNELS,
  type CodeRunAbortRequest,
  type CodeRunExecuteRequest,
  type CodeRunExecuteResult,
  type CodeRunProbeResponse
} from '@shared/types/codeRun'
import {
  abortCodeBlockRun,
  executeCodeBlock,
  probeCodeRunners
} from '../codeRun/codeRunService'

export interface CodeRunIpcContext {
  getPluginEnabled: () => boolean
}

let handlersRegistered = false
let codeRunContext: CodeRunIpcContext = {
  getPluginEnabled: () => false
}

export function setCodeRunContext(context: CodeRunIpcContext): void {
  codeRunContext = context
}

export function registerCodeRunHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  ipcMain.handle(CODE_RUN_CHANNELS.probe, (): CodeRunProbeResponse => {
    if (!codeRunContext.getPluginEnabled()) {
      return { runtimes: [] }
    }
    return probeCodeRunners()
  })

  ipcMain.handle(
    CODE_RUN_CHANNELS.execute,
    async(_event, request: CodeRunExecuteRequest): Promise<CodeRunExecuteResult> => {
      return await executeCodeBlock(request, {
        isPluginEnabled: () => codeRunContext.getPluginEnabled()
      })
    }
  )

  ipcMain.handle(
    CODE_RUN_CHANNELS.abort,
    (_event, request: CodeRunAbortRequest): boolean => {
      return abortCodeBlockRun(request?.runId ?? '')
    }
  )
}
