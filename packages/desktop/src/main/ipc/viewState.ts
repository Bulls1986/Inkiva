import { ipcMain } from 'electron'
import {
  VIEW_STATE_CHANNELS,
  type ViewStateLoadContext,
  type ViewStateSaveInput
} from '@shared/types/viewState'
import { getViewStateStore } from '../documentState/viewStateStore'

const hasValidPathname = (pathname: unknown): pathname is string =>
  typeof pathname === 'string' && pathname.trim().length > 0

export const registerViewStateHandlers = (): void => {
  ipcMain.handle(
    VIEW_STATE_CHANNELS.get,
    async(_event, pathname: string, context?: ViewStateLoadContext) =>
      hasValidPathname(pathname) ? getViewStateStore().load(pathname, context) : null
  )

  ipcMain.handle(
    VIEW_STATE_CHANNELS.save,
    async(_event, pathname: string, input: ViewStateSaveInput) =>
      hasValidPathname(pathname) ? getViewStateStore().save(pathname, input) : null
  )
}
