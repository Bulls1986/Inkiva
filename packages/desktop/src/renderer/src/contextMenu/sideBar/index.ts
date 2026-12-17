import {
  SEPARATOR,
  getNewFile,
  getNewDirectory,
  getCOPY,
  getCUT,
  getPASTE,
  getRENAME,
  getDELETE,
  getShowInFolder,
  getToggleFavorite,
  getToggleHiddenFiles
} from './menuItems'
import { popupContextMenu, type ContextMenuItem } from '../popupMenu'

export interface SidebarContextMenuOptions {
  isFile?: boolean
  isFavorite?: boolean
}

export const showContextMenu = (
  event: { clientX: number; clientY: number },
  hasPathCache: boolean,
  options: SidebarContextMenuOptions = {}
): void => {
  const pasteItem: ContextMenuItem = {
    ...getPASTE(),
    enabled: hasPathCache
  }

  const contextItems: ContextMenuItem[] = [
    getNewFile(),
    getNewDirectory(),
    SEPARATOR,
    getCOPY(),
    getCUT(),
    pasteItem,
    SEPARATOR,
    getRENAME(),
    getDELETE(),
    SEPARATOR,
    ...(options.isFile ? [getToggleFavorite(Boolean(options.isFavorite)), SEPARATOR] : []),
    getShowInFolder(),
    getToggleHiddenFiles()
  ]

  const items: ContextMenuItem[] = contextItems.map((item) => {
    if (!item || item.type === 'separator') return item
    const click = item.click
    return {
      ...item,
      click: click ? () => click(null, null) : undefined
    }
  })

  popupContextMenu(items, { x: event.clientX, y: event.clientY })
}
