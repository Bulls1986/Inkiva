import { ipcMain } from 'electron'
import { EMBED_CHANNELS, type EmbedResolveRequest } from '@shared/types/embed'
import { sharedEmbedService } from '../embed/embedService'

export const registerEmbedHandlers = (): void => {
  ipcMain.handle(EMBED_CHANNELS.resolve, (_event, request: EmbedResolveRequest) => {
    return sharedEmbedService.resolve(request)
  })
}
