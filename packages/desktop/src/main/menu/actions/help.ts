import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { createCliInstaller } from '../../cli/installer'
import { t } from '../../i18n'

export const showAboutDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::about-dialog')
  }
}

export const openOnboardingSandbox = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::open-onboarding-sandbox')
  }
}

export const openShortcutCheatsheet = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::open-shortcut-cheatsheet')
  }
}

export const openWhatsNew = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::open-whats-new')
  }
}

export const checkForUpdates = (): void => {
  ipcMain.emit('app-check-for-updates')
}

export const restartToUpdate = (): void => {
  ipcMain.emit('mt::restart-to-update')
}

export const reopenUpdateCard = (): void => {
  ipcMain.emit('app-reopen-update-card')
}

export const manageCliCommand = async(
  win: BrowserWindow | null | undefined,
  installer = createCliInstaller()
): Promise<void> => {
  const status = await installer.getStatus({ targetScope: 'user' })
  const showBox = (options: Electron.MessageBoxOptions) =>
    win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)

  if (status.restriction) {
    const detail =
      status.restriction === 'dmg-mounted'
        ? t('menu.help.cliDmgMountedDetail')
        : t('menu.help.cliTranslocationDetail')
    await showBox({
      type: 'warning',
      title: t('menu.help.installCliCommand'),
      message: t('menu.help.cliRestrictionTitle'),
      detail
    })
    return
  }

  if (status.status === 'conflict') {
    await showBox({
      type: 'warning',
      title: t('menu.help.installCliCommand'),
      message: t('menu.help.cliConflictTitle'),
      detail: t('menu.help.cliConflictDetail', { path: status.targetPath })
    })
    return
  }

  if (status.status === 'installed') {
    const { response } = await showBox({
      type: 'info',
      title: t('menu.help.installCliCommand'),
      message: t('menu.help.cliInstalledTitle'),
      detail: t('menu.help.cliInstalledDetail', { path: status.targetPath }),
      buttons: [t('menu.help.cliOk'), t('menu.help.cliUninstall')],
      defaultId: 0,
      cancelId: 0
    })
    if (response === 1) {
      const result = await installer.uninstall({ targetScope: 'user' })
      await showBox({
        type: result.ok ? 'info' : 'warning',
        title: t('menu.help.installCliCommand'),
        message: result.message
      })
    }
    return
  }

  if (status.status === 'broken-path') {
    const { response } = await showBox({
      type: 'question',
      title: t('menu.help.installCliCommand'),
      message: t('menu.help.cliBrokenPathTitle'),
      detail: t('menu.help.cliBrokenPathDetail', {
        path: status.targetPath,
        target: status.resolvedTarget ?? ''
      }),
      buttons: [t('menu.help.cliUpdate'), t('menu.help.cliUninstall'), t('menu.help.cliCancel')],
      defaultId: 0,
      cancelId: 2
    })
    if (response === 0) {
      const result = await installer.install({ targetScope: 'user', confirmShellProfileUpdate: true })
      await showBox({
        type: result.ok ? 'info' : 'warning',
        title: t('menu.help.installCliCommand'),
        message: result.message,
        detail: result.manualCommand
      })
    } else if (response === 1) {
      const result = await installer.uninstall({ targetScope: 'user' })
      await showBox({
        type: result.ok ? 'info' : 'warning',
        title: t('menu.help.installCliCommand'),
        message: result.message
      })
    }
    return
  }

  const result = await installer.install({ targetScope: 'user', confirmShellProfileUpdate: true })
  await showBox({
    type: result.ok ? 'info' : 'warning',
    title: t('menu.help.installCliCommand'),
    message: result.message,
    detail: result.manualCommand
  })
}
