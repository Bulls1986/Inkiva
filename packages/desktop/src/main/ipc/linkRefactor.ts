import { ipcMain } from 'electron'
import {
  LINK_REFACTOR_CHANNELS,
  type LinkRefactorApplyRequest,
  type LinkRefactorInspectRequest
} from '@shared/types/linkRefactor'
import { LinkRefactorService } from '../linkRefactor/linkRefactorService'
import { getDocumentIntelligenceService } from './documentIntelligence'

let sharedService: LinkRefactorService | null = null

const getLinkRefactorService = (): LinkRefactorService => {
  if (!sharedService) {
    sharedService = new LinkRefactorService({
      createSnapshot: (request) => getDocumentIntelligenceService().createSnapshot(request)
    })
  }
  return sharedService
}

export const registerLinkRefactorHandlers = (): void => {
  const service = getLinkRefactorService()

  ipcMain.handle(
    LINK_REFACTOR_CHANNELS.inspect,
    (_event, request: LinkRefactorInspectRequest) => {
      return service.inspect(request)
    }
  )

  ipcMain.handle(
    LINK_REFACTOR_CHANNELS.apply,
    (_event, request: LinkRefactorApplyRequest) => {
      return service.apply(request)
    }
  )
}
