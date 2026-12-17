import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  SIDEBAR_STATE_CHANNELS,
  type SidebarWorkspaceStateSaveInput
} from '@shared/types/sidebarState'
import {
  getSidebarWorkspaceStateStore,
  type SidebarWorkspaceStateStore
} from '../documentState/sidebarWorkspaceStateStore'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const registerSidebarStateHandlers = (
  store: SidebarWorkspaceStateStore = getSidebarWorkspaceStateStore(),
  resolveRoot: (event: IpcMainInvokeEvent) => string | null = resolveWindowWorkspaceRoot
): void => {
  ipcMain.handle(SIDEBAR_STATE_CHANNELS.load, async(event, workspaceRoot?: string | null) => {
    const target = workspaceRoot || resolveRoot(event)
    if (!target) return null
    return store.load(target)
  })

  ipcMain.handle(
    SIDEBAR_STATE_CHANNELS.save,
    async(event, workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput) => {
      const target = workspaceRoot || resolveRoot(event)
      if (!target) return null
      return store.save(target, input)
    }
  )

  ipcMain.handle(SIDEBAR_STATE_CHANNELS.clear, async(event, workspaceRoot?: string | null) => {
    const target = workspaceRoot || resolveRoot(event)
    if (!target) return false
    return store.clear(target)
  })

  // Synchronous unload flush so pending favorite/collapse toggles survive immediate quit.
  ipcMain.on(
    SIDEBAR_STATE_CHANNELS.saveSync,
    (event, workspaceRoot: string | null, input: SidebarWorkspaceStateSaveInput) => {
      const target = workspaceRoot || resolveRoot(event as unknown as IpcMainInvokeEvent)
      event.returnValue = target ? store.saveSync(target, input) : false
    }
  )
}
