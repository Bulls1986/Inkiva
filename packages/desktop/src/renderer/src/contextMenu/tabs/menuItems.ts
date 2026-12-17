import * as contextMenu from './actions'
import { t } from '../../i18n'

// NOTE: This are mutable fields that may change at runtime.

export const SEPARATOR = {
  type: 'separator'
}

// Use function form to avoid calling the translation function during module load
type TabMenuItem = { _tabId: string; [key: string]: unknown }

export const getCloseThis = () => ({
  label: t('contextMenu.tabs.close'),
  id: 'closeThisTab',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.closeThis(menuItem._tabId)
  }
})

export const getCloseOthers = () => ({
  label: t('contextMenu.tabs.closeOthers'),
  id: 'closeOtherTabs',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.closeOthers(menuItem._tabId)
  }
})

export const getCloseRight = () => ({
  label: t('contextMenu.tabs.closeRight'),
  id: 'closeRightTabs',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.closeRight(menuItem._tabId)
  }
})

export const getTogglePin = (pinned = false) => ({
  label: t(pinned ? 'contextMenu.tabs.unpin' : 'contextMenu.tabs.pin'),
  id: pinned ? 'unpinTab' : 'pinTab',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.togglePin(menuItem._tabId)
  }
})

export const getReopenClosed = (enabled = false) => ({
  label: t('contextMenu.tabs.reopenClosed'),
  id: 'reopenClosedTab',
  accelerator: 'CmdOrCtrl+Shift+T',
  click(_menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.reopenClosed()
  },
  enabled
})

export const getCloseSaved = () => ({
  label: t('contextMenu.tabs.closeSavedTabs'),
  id: 'closeSavedTabs',
  click(_menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.closeSaved()
  },
  enabled: true
})

export const getCloseAll = () => ({
  label: t('contextMenu.tabs.closeAllTabs'),
  id: 'closeAllTabs',
  click(_menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.closeAll()
  }
})

export const getRENAME = () => ({
  label: t('contextMenu.tabs.rename'),
  id: 'renameFile',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.rename(menuItem._tabId)
  }
})

export const getCopyPath = () => ({
  label: t('contextMenu.tabs.copyPath'),
  id: 'copyPath',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.copyPath(menuItem._tabId)
  }
})

export const getShowInFolder = () => ({
  label: t('contextMenu.tabs.showInFolder'),
  id: 'showInFolder',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.showInFolder(menuItem._tabId)
  }
})

export const getCompareWithFile = () => ({
  label: t('diff.compareWithFile'),
  id: 'compareWithFile',
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.compareWithFile(menuItem._tabId)
  }
})

export const getCompareWithHead = () => ({
  label: t('git.diff.compareHead'),
  id: 'compareWithHead',
  enabled: true,
  click(menuItem: TabMenuItem, _browserWindow?: unknown) {
    contextMenu.compareWithHead(menuItem._tabId)
  }
})

// Retained for backward compatibility
export const CLOSE_THIS = getCloseThis()
export const CLOSE_OTHERS = getCloseOthers()
export const CLOSE_RIGHT = getCloseRight()
export const CLOSE_SAVED = getCloseSaved()
export const CLOSE_ALL = getCloseAll()
export const RENAME = getRENAME()
export const COPY_PATH = getCopyPath()
export const SHOW_IN_FOLDER = getShowInFolder()
