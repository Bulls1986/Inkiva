import { shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { getInkivaDocsUrl } from 'common/docs'
import * as actions from '../actions/help'
import { getCurrentLanguage, t } from '../../i18n'
import type { UpdateStatus } from '../../update/types'

export default function(
  updateStatus: UpdateStatus | null = null,
  platform: NodeJS.Platform = process.platform
): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = [
    {
      id: 'onboardingSandboxMenuItem',
      label: t('menu.help.interactiveSandbox'),
      click(_menuItem, browserWindow) {
        actions.openOnboardingSandbox(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'shortcutCheatsheetMenuItem',
      label: t('menu.help.shortcutCheatsheet'),
      accelerator: 'CmdOrCtrl+Shift+/',
      click(_menuItem, browserWindow) {
        actions.openShortcutCheatsheet(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'whatsNewMenuItem',
      label: t('menu.help.whatsNew'),
      click(_menuItem, browserWindow) {
        actions.openWhatsNew(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.help.markdownReference'),
      click() {
        shell.openExternal(getInkivaDocsUrl('markdown-syntax', getCurrentLanguage()))
      }
    },
    {
      label: t('menu.help.changelog'),
      click() {
        shell.openExternal('https://github.com/Bulls1986/Inkiva/releases')
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.help.reportBug'),
      click() {
        shell.openExternal('https://github.com/Bulls1986/Inkiva/issues')
      }
    },
    {
      label: t('menu.help.viewSource'),
      click() {
        shell.openExternal('https://github.com/Bulls1986/Inkiva')
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.help.license'),
      click() {
        shell.openExternal('https://github.com/Bulls1986/Inkiva/blob/develop/LICENSE')
      }
    }
  ]

  const helpMenu: MenuItemConstructorOptions = {
    id: 'helpMenu',
    label: t('menu.help.help'),
    role: 'help',
    submenu
  }

  const resolvedPlatform = updateStatus?.platform ?? platform
  const updateMenuItem = (() => {
    if (updateStatus?.state === 'downloading') {
      const percent = Math.round(updateStatus.downloadProgress ?? 0)
      return {
        label: t('menu.help.downloadingUpdate', { percent }),
        click() {
          actions.reopenUpdateCard()
        }
      }
    }
    if (updateStatus?.state === 'ready' && resolvedPlatform === 'win32') {
      return {
        label: t('menu.help.restartToUpdate', { version: updateStatus.latestVersion ?? '' }),
        click() {
          actions.restartToUpdate()
        }
      }
    }
    if (updateStatus?.state === 'available' && resolvedPlatform === 'darwin') {
      return {
        label: t('menu.help.downloadNewVersion', { version: updateStatus.latestVersion ?? '' }),
        click() {
          actions.reopenUpdateCard()
        }
      }
    }
    return {
      label: t('menu.help.checkForUpdates'),
      click() {
        actions.checkForUpdates()
      }
    }
  })()

  submenu.push(
    {
      type: 'separator',
      visible: resolvedPlatform !== 'linux'
    },
    {
      id: 'installCliCommandMenuItem',
      label: t('menu.help.installCliCommand'),
      visible: resolvedPlatform === 'darwin' || resolvedPlatform === 'win32',
      click(_menuItem, browserWindow) {
        void actions.manageCliCommand(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'checkForUpdatesMenuItem',
      label: updateMenuItem.label,
      visible: resolvedPlatform !== 'linux',
      click: updateMenuItem.click
    }
  )

  if (resolvedPlatform !== 'darwin') {
    submenu.push(
      {
        type: 'separator'
      },
      {
        id: 'aboutMenuItem',
        label: t('menu.help.about'),
        click(_menuItem, browserWindow) {
          actions.showAboutDialog(browserWindow as BrowserWindow | undefined)
        }
      }
    )
  }
  return helpMenu
}
