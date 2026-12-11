import { ipcMain } from 'electron'
import type { CliActionResult, CliInstallOptions, CliInstallStatus } from '../../shared/types/cli'
import { createCliInstaller } from '../cli/installer'

export interface CliInstallerLike {
  getStatus: (options?: CliInstallOptions) => Promise<CliInstallStatus>
  install: (options?: CliInstallOptions) => Promise<CliActionResult>
  uninstall: (options?: CliInstallOptions) => Promise<CliActionResult>
}

export const registerCliHandlers = (
  installer: CliInstallerLike = createCliInstaller()
): void => {
  ipcMain.handle('mt::cli::get-status', async(_event, options?: CliInstallOptions) => {
    return installer.getStatus(options)
  })

  ipcMain.handle('mt::cli::install', async(_event, options?: CliInstallOptions) => {
    return installer.install(options)
  })

  ipcMain.handle('mt::cli::uninstall', async(_event, options?: CliInstallOptions) => {
    return installer.uninstall(options)
  })
}
