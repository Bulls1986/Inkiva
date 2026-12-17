import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  TAGS_TASKS_CHANNELS,
  type TagsTasksOpenTabInput,
  type TagsTasksScanRequest,
  type TagsTasksScanResult,
  type TaskToggleRequest,
  type TaskToggleResult
} from '@shared/types/tagsTasks'
import {
  scanWorkspaceTagsAndTasks,
  toggleTaskInWorkspaceFile
} from '../tagsTasks/tagsTasksService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export interface TagsTasksRuntimeContext {
  getOtherWindowOpenTabs: (excludeScopeId?: number) => Promise<TagsTasksOpenTabInput[]>
}

let runtimeContext: TagsTasksRuntimeContext | null = null

export const setTagsTasksContext = (context: TagsTasksRuntimeContext): void => {
  runtimeContext = context
}

const resolveEffectiveRoot = (
  event: IpcMainInvokeEvent,
  requestedRoot: string | null | undefined
): string | null => {
  return resolveWindowWorkspaceRoot(event) ?? requestedRoot ?? null
}

export const registerTagsTasksHandlers = (): void => {
  ipcMain.handle(
    TAGS_TASKS_CHANNELS.scan,
    async(event, request: TagsTasksScanRequest): Promise<TagsTasksScanResult> => {
      const workspaceRoot = resolveEffectiveRoot(event, request?.workspaceRoot)
      return scanWorkspaceTagsAndTasks({
        workspaceRoot,
        openTabs: request?.openTabs
      })
    }
  )

  ipcMain.handle(
    TAGS_TASKS_CHANNELS.toggleTask,
    async(event, request: TaskToggleRequest): Promise<TaskToggleResult> => {
      const workspaceRoot = resolveEffectiveRoot(event, request?.workspaceRoot)
      if (!workspaceRoot) {
        return { ok: false, reason: 'invalid-path', message: 'No workspace is open' }
      }
      const senderId = event.sender.id
      return toggleTaskInWorkspaceFile(
        {
          ...request,
          workspaceRoot
        },
        {
          getOtherWindowOpenTabs: () =>
            runtimeContext ? runtimeContext.getOtherWindowOpenTabs(senderId) : Promise.resolve([])
        }
      )
    }
  )
}
