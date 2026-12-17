import { ipcMain } from 'electron'
import {
  LANGUAGETOOL_CHANNELS,
  type LanguagetoolCheckRequest,
  type LanguagetoolCheckResponse,
  type LanguagetoolTestConnectionRequest,
  type LanguagetoolTestConnectionResponse
} from '@shared/types/languagetool'
import {
  checkWithLanguageTool,
  testLanguageToolConnection
} from '../languagetool/languagetoolClient'

export interface LanguageToolIpcContext {
  getBlockRemoteImages: () => boolean
  getPluginEnabled: () => boolean
}

let ltContext: LanguageToolIpcContext = {
  getBlockRemoteImages: () => false,
  getPluginEnabled: () => false
}

const activeChecksBySender = new Map<number, AbortController>()
let handlersRegistered = false

export function setLanguageToolContext(context: LanguageToolIpcContext): void {
  ltContext = context
}

export function registerLanguageToolHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  ipcMain.handle(
    LANGUAGETOOL_CHANNELS.checkText,
    async(event, request: LanguagetoolCheckRequest): Promise<LanguagetoolCheckResponse> => {
      if (!ltContext.getPluginEnabled()) {
        return {
          ok: false,
          code: 'PLUGIN_DISABLED',
          error: 'LanguageTool plugin is disabled',
          matches: []
        }
      }

      const senderId = event.sender.id
      const previous = activeChecksBySender.get(senderId)
      if (previous) {
        previous.abort()
      }
      const controller = new AbortController()
      activeChecksBySender.set(senderId, controller)

      try {
        return await checkWithLanguageTool(request, {
          blockRemoteImages: ltContext.getBlockRemoteImages(),
          signal: controller.signal
        })
      } finally {
        if (activeChecksBySender.get(senderId) === controller) {
          activeChecksBySender.delete(senderId)
        }
      }
    }
  )

  ipcMain.handle(
    LANGUAGETOOL_CHANNELS.testConnection,
    async(
      _event,
      request: LanguagetoolTestConnectionRequest
    ): Promise<LanguagetoolTestConnectionResponse> => {
      return await testLanguageToolConnection(request, {
        blockRemoteImages: ltContext.getBlockRemoteImages()
      })
    }
  )
}
