import * as contextMenu from './actions'
import { t } from '../../i18n'

// NOTE: This are mutable fields that may change at runtime.

export const SEPARATOR = {
  type: 'separator'
}

// Use function form to avoid calling the translation function during module load
export const getNewFile = () => ({
  label: t('contextMenu.sideBar.newFile'),
  id: 'newFileMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.newFile()
  }
})

export const getNewDirectory = () => ({
  label: t('contextMenu.sideBar.newDirectory'),
  id: 'newDirectoryMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.newDirectory()
  }
})

export const getCOPY = () => ({
  label: t('contextMenu.sideBar.copy'),
  id: 'copyMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.copy()
  }
})

export const getCUT = () => ({
  label: t('contextMenu.sideBar.cut'),
  id: 'cutMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.cut()
  }
})

export const getPASTE = () => ({
  label: t('contextMenu.sideBar.paste'),
  id: 'pasteMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.paste()
  }
})

export const getRENAME = () => ({
  label: t('contextMenu.sideBar.rename'),
  id: 'renameMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.rename()
  }
})

export const getDELETE = () => ({
  label: t('contextMenu.sideBar.moveToTrash'),
  id: 'deleteMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.remove()
  }
})

export const getShowInFolder = () => ({
  label: t('contextMenu.sideBar.showInFolder'),
  id: 'showInFolderMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.showInFolder()
  }
})

export const getToggleFavorite = (isFavorite: boolean) => ({
  label: isFavorite ? t('sideBar.favorites.remove') : t('sideBar.favorites.add'),
  id: 'toggleFavoriteMenuItem',
  enabled: true,
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.toggleFavorite()
  }
})

export const getToggleHiddenFiles = () => ({
  label: t('contextMenu.sideBar.toggleHiddenFiles'),
  id: 'toggleHiddenFilesMenuItem',
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.toggleHiddenFiles()
  }
})

export const getCompareWithFile = () => ({
  label: t('diff.compareWithFile'),
  id: 'compareWithFileMenuItem',
  enabled: true,
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.compareWithFile()
  }
})

export const getBookExport = () => ({
  label: t('contextMenu.sideBar.bookExport'),
  id: 'bookExportSideBarMenuItem',
  enabled: true,
  click(_menuItem: unknown, _browserWindow: unknown) {
    contextMenu.bookExport()
  }
})

// Retained for backward compatibility
export const NEW_FILE = getNewFile()
export const NEW_DIRECTORY = getNewDirectory()
export const COPY = getCOPY()
export const CUT = getCUT()
export const PASTE = getPASTE()
export const RENAME = getRENAME()
export const DELETE = getDELETE()
export const SHOW_IN_FOLDER = getShowInFolder()
