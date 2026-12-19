import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import * as actions from '../actions/file'
import { t } from '../../i18n'

export const buildDockMenuTemplate = (): MenuItemConstructorOptions[] => [
  {
    label: t('menu.dock.open'),
    click(_menuItem, browserWindow) {
      if (browserWindow) {
        actions.openFile(browserWindow as BrowserWindow)
      } else {
        actions.newEditorWindow()
      }
    }
  },
  {
    label: t('menu.dock.clearRecent'),
    click() {
      app.clearRecentDocuments()
    }
  }
]

export const createDockMenu = (): Menu => Menu.buildFromTemplate(buildDockMenuTemplate())
