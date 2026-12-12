import { ipcMain } from 'electron'
import type { CliActionResult, CliInstallOptions, CliInstallStatus } from '../../shared/types/cli'
import { createCliInstaller } from '../cli/installer'

export interface CliInstallerLike {
  getStatus: (options?: CliInstallOptions) => Promise<CliInstallStatus>
  install: (options?: CliInstallOptions) => Promise<CliActionResult>
  uninstall: (options?: CliInstallOptions) => Promise<CliActionResult>
}

export const normalizeCliInstallOptions = (options: unknown): CliInstallOptions | undefined => {
  if (!options || typeof options !== 'object') return undefined
  const record = options as Record<string, unknown>
  const normalized: CliInstallOptions = {}
  if (record.targetScope === 'user' || record.targetScope === 'system') {
    normalized.targetScope = record.targetScope
  }
  if (typeof record.confirmShellProfileUpdate === 'boolean') {
    normalized.confirmShellProfileUpdate = record.confirmShellProfileUpdate
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined
}

export const registerCliHandlers = (
  installer: CliInstallerLike = createCliInstaller()
): void => {
  ipcMain.handle('mt::cli::get-status', async(_event, options?: unknown) => {
    return installer.getStatus(normalizeCliInstallOptions(options))
  })

  ipcMain.handle('mt::cli::install', async(_event, options?: unknown) => {
    return installer.install(normalizeCliInstallOptions(options))
  })

  ipcMain.handle('mt::cli::uninstall', async(_event, options?: unknown) => {
    return installer.uninstall(normalizeCliInstallOptions(options))
  })
}
