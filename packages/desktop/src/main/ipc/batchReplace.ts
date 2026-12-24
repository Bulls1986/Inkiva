import { ipcMain, type IpcMainInvokeEvent } from 'electron'

import {
  BATCH_REPLACE_CHANNELS,
  type BatchReplaceOpenTabInput
} from '@shared/types/batchReplace'
import { BatchReplaceEngine } from '../batchReplace/batchReplaceEngine'
import {
  createBatchReplaceHandlers,
  type BatchReplaceHandlers
} from '../batchReplace/ipcHandlers'
import type { ShutdownCoordinator } from '../update/ShutdownCoordinator'
import { getDocumentIntelligenceService } from './documentIntelligence'

export interface BatchReplaceRuntimeContext {
  getShutdownCoordinator: () => ShutdownCoordinator | undefined
  getOtherWindowOpenTabs: (excludeScopeId?: number) => Promise<BatchReplaceOpenTabInput[]>
}

let engine: BatchReplaceEngine | null = null
let runtimeContext: BatchReplaceRuntimeContext | null = null
const handlersBySender = new Map<number, BatchReplaceHandlers>()

export const setBatchReplaceContext = (context: BatchReplaceRuntimeContext): void => {
  runtimeContext = context
  // Rebuild engine lazily on next IPC invoke so shutdown coordinator binding takes effect.
  engine = null
  handlersBySender.clear()
}

const getEngine = (): BatchReplaceEngine => {
  if (!engine) {
    const docIntel = getDocumentIntelligenceService()
    engine = new BatchReplaceEngine({
      localHistory: docIntel.localHistory,
      shutdownCoordinator: runtimeContext?.getShutdownCoordinator(),
      getOtherWindowOpenTabs: (excludeScopeId) =>
        runtimeContext ? runtimeContext.getOtherWindowOpenTabs(excludeScopeId) : []
    })
  }
  return engine
}

const getHandlers = (event: IpcMainInvokeEvent): BatchReplaceHandlers => {
  const activeEngine = getEngine()
  const senderId = event.sender.id
  let handlers = handlersBySender.get(senderId)
  if (!handlers) {
    handlers = createBatchReplaceHandlers(activeEngine, senderId)
    handlersBySender.set(senderId, handlers)
    event.sender.once('destroyed', () => {
      activeEngine.clearScope(senderId)
      handlersBySender.delete(senderId)
    })
  }
  return handlers
}

export const registerBatchReplaceHandlers = (): void => {
  ipcMain.handle(BATCH_REPLACE_CHANNELS.validatePattern, (event, options) =>
    getHandlers(event).validatePattern(options)
  )
  ipcMain.handle(BATCH_REPLACE_CHANNELS.preview, (event, request) =>
    getHandlers(event).preview(request)
  )
  ipcMain.handle(BATCH_REPLACE_CHANNELS.apply, (event, request) =>
    getHandlers(event).apply(request)
  )
  ipcMain.handle(BATCH_REPLACE_CHANNELS.cancel, (event, planId) =>
    getHandlers(event).cancel(planId)
  )
}
