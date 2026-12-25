import { ipcMain, type IpcMainInvokeEvent } from 'electron'

import {
  ORPHAN_IMAGES_CHANNELS,
  type OrphanImageOpenTabInput
} from '@shared/types/orphanImages'
import { OrphanImageService, type OtherWindowOpenTabsResult } from '../orphanImages/orphanImageService'
import {
  createOrphanImageHandlers,
  type OrphanImageHandlers
} from '../orphanImages/ipcHandlers'

export interface OrphanImagesRuntimeContext {
  getOtherWindowOpenTabs: (
    excludeScopeId?: number
  ) => Promise<OrphanImageOpenTabInput[] | OtherWindowOpenTabsResult>
}

let service: OrphanImageService | null = null
let runtimeContext: OrphanImagesRuntimeContext | null = null
const handlersBySender = new Map<number, OrphanImageHandlers>()

export const setOrphanImagesContext = (context: OrphanImagesRuntimeContext): void => {
  runtimeContext = context
  service = null
  handlersBySender.clear()
}

const getService = (): OrphanImageService => {
  if (!service) {
    service = new OrphanImageService({
      getOtherWindowOpenTabs: (excludeScopeId) =>
        runtimeContext ? runtimeContext.getOtherWindowOpenTabs(excludeScopeId) : []
    })
  }
  return service
}

const getHandlers = (event: IpcMainInvokeEvent): OrphanImageHandlers => {
  const activeService = getService()
  const senderId = event.sender.id
  let handlers = handlersBySender.get(senderId)
  if (!handlers) {
    handlers = createOrphanImageHandlers(activeService, senderId)
    handlersBySender.set(senderId, handlers)
    event.sender.once('destroyed', () => {
      handlersBySender.delete(senderId)
    })
  }
  return handlers
}

export const registerOrphanImagesHandlers = (): void => {
  ipcMain.handle(ORPHAN_IMAGES_CHANNELS.scan, (event, request) =>
    getHandlers(event).scan(request)
  )
  ipcMain.handle(ORPHAN_IMAGES_CHANNELS.trash, (event, request) =>
    getHandlers(event).trash(request)
  )
}
