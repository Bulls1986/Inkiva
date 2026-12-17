import { ipcMain } from 'electron'
import {
  AI_ASSISTANT_CHANNELS,
  type AiAssistantConfigInput,
  type AiRunActionRequest,
  type AiTestConnectionRequest
} from '@shared/types/aiAssistant'
import { createAiAssistantService, type AiAssistantService } from '../ai/aiAssistantService'

export interface AiAssistantContext {
  getBlockRemoteImages: () => boolean
  getAiAssistantEnabled?: () => boolean | undefined
}

let aiAssistantContext: AiAssistantContext = {
  getBlockRemoteImages: () => false,
  getAiAssistantEnabled: undefined
}

export const setAiAssistantContext = (ctx: AiAssistantContext): void => {
  aiAssistantContext = ctx
  sharedService = null
}

let sharedService: AiAssistantService | null = null

export const getAiAssistantService = (): AiAssistantService => {
  if (!sharedService) {
    sharedService = createAiAssistantService({
      getOfflineMode: () => aiAssistantContext.getBlockRemoteImages(),
      getFeatureEnabled: () => aiAssistantContext.getAiAssistantEnabled?.()
    })
  }
  return sharedService
}

export const registerAiAssistantHandlers = (
  service: AiAssistantService = getAiAssistantService()
): void => {
  ipcMain.handle(AI_ASSISTANT_CHANNELS.getConfig, async() => {
    return service.getSanitizedConfig()
  })

  ipcMain.handle(
    AI_ASSISTANT_CHANNELS.saveConfig,
    async(_event, input: AiAssistantConfigInput) => {
      return service.saveConfig(input)
    }
  )

  ipcMain.handle(
    AI_ASSISTANT_CHANNELS.testConnection,
    async(_event, request: AiTestConnectionRequest) => {
      return service.testConnection(request)
    }
  )

  ipcMain.handle(
    AI_ASSISTANT_CHANNELS.runAction,
    async(_event, request: AiRunActionRequest) => {
      return service.runAction(request)
    }
  )

  ipcMain.handle(AI_ASSISTANT_CHANNELS.cancelRun, async(_event, requestId: string) => {
    return service.cancelRun(requestId)
  })
}
