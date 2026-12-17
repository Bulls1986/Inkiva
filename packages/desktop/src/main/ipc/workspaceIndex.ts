import { ipcMain } from 'electron'
import {
  WORKSPACE_INDEX_CHANNELS,
  type DeleteStarredViewRequest,
  type SaveStarredViewRequest,
  type SaveStarredViewResult,
  type StarredDynamicView,
  type WorkspaceFrontmatterUpdateRequest,
  type WorkspaceFrontmatterUpdateResult,
  type WorkspaceIndexScanRequest,
  type WorkspaceIndexSnapshot
} from '@shared/types/workspaceIndex'
import { getStarredViewsStore } from '../workspaceIndex/starredViewsStore'
import {
  scanWorkspaceIndex,
  updateWorkspaceFileFrontmatter
} from '../workspaceIndex/workspaceIndexService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const registerWorkspaceIndexHandlers = (): void => {
  ipcMain.handle(
    WORKSPACE_INDEX_CHANNELS.scanWorkspace,
    (event, request: WorkspaceIndexScanRequest = {}): Promise<WorkspaceIndexSnapshot> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return scanWorkspaceIndex({
        ...request,
        workspaceRoot: trustedRoot
      })
    }
  )

  ipcMain.handle(
    WORKSPACE_INDEX_CHANNELS.updateFrontmatter,
    (event, request: WorkspaceFrontmatterUpdateRequest): Promise<WorkspaceFrontmatterUpdateResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return updateWorkspaceFileFrontmatter({
        ...request,
        workspaceRoot: trustedRoot
      })
    }
  )

  ipcMain.handle(
    WORKSPACE_INDEX_CHANNELS.listStarredViews,
    (event): Promise<StarredDynamicView[]> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return getStarredViewsStore().listViews(trustedRoot)
    }
  )

  ipcMain.handle(
    WORKSPACE_INDEX_CHANNELS.saveStarredView,
    (event, request: SaveStarredViewRequest): Promise<SaveStarredViewResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return getStarredViewsStore().saveView(trustedRoot, request?.view ?? { name: '', query: '' })
    }
  )

  ipcMain.handle(
    WORKSPACE_INDEX_CHANNELS.deleteStarredView,
    (event, request: DeleteStarredViewRequest): Promise<boolean> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return getStarredViewsStore().deleteView(trustedRoot, request?.viewId ?? '')
    }
  )
}
