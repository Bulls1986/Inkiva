import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { registerCliHandlers } from '../../../src/main/ipc/cli'
import helpMenu from '../../../src/main/menu/templates/help'
import { createCliPathController } from '../../../src/renderer/src/prefComponents/general/cliPathController'
import { normalizeCliInstallOptions } from '../../../src/main/ipc/cli'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'
import type { CliActionResult, CliInstallStatus } from '../../../src/shared/types/cli'

const ipcHandleHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())

vi.mock('electron', () => ({
  app: { getVersion: () => '0.11.0' },
  dialog: { showMessageBox: vi.fn(async() => ({ response: 0 })) },
  shell: { openExternal: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      ipcHandleHandlers.set(channel, handler)
    }),
    emit: vi.fn()
  }
}))

describe('BL-026 CLI PATH IPC, menu, and UI', () => {
  beforeEach(() => {
    ipcHandleHandlers.clear()
  })

  it('registers 3 CLI IPC handlers and passes through conflict status', async() => {
    const conflictStatus: CliInstallStatus = {
      platform: 'darwin',
      status: 'conflict',
      targetPath: '/Users/dev/.local/bin/inkiva',
      execPath: '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      restriction: null
    }
    const conflictResult: CliActionResult = {
      ok: false,
      status: 'conflict',
      targetPath: '/Users/dev/.local/bin/inkiva',
      code: 'conflict',
      message: 'Refusing to overwrite non-Inkiva file.'
    }

    const mockInstaller = {
      getStatus: vi.fn(async() => conflictStatus),
      install: vi.fn(async() => conflictResult),
      uninstall: vi.fn(async() => conflictResult)
    }

    registerCliHandlers(mockInstaller)

    expect(ipcHandleHandlers.has('mt::cli::get-status')).toBe(true)
    expect(ipcHandleHandlers.has('mt::cli::install')).toBe(true)
    expect(ipcHandleHandlers.has('mt::cli::uninstall')).toBe(true)

    const status = await ipcHandleHandlers.get('mt::cli::get-status')?.({}, { targetScope: 'user' })
    expect(status).toEqual(conflictStatus)
    expect(mockInstaller.getStatus).toHaveBeenCalledWith({ targetScope: 'user' })

    const installRes = await ipcHandleHandlers.get('mt::cli::install')?.({}, { targetScope: 'user' })
    expect(installRes).toEqual(conflictResult)

    const uninstallRes = await ipcHandleHandlers.get('mt::cli::uninstall')?.({}, { targetScope: 'user' })
    expect(uninstallRes).toEqual(conflictResult)
  })

  it('exposes Help menu CLI install entry on darwin and win32 only', () => {
    const macMenu = helpMenu(null, 'darwin')
    const winMenu = helpMenu(null, 'win32')
    const linuxMenu = helpMenu(null, 'linux')

    const findCliItem = (menu: ReturnType<typeof helpMenu>) =>
      Array.isArray(menu.submenu)
        ? menu.submenu.find((item) => item.id === 'installCliCommandMenuItem')
        : undefined

    expect(findCliItem(macMenu)?.visible).toBe(true)
    expect(findCliItem(winMenu)?.visible).toBe(true)
    expect(findCliItem(linuxMenu)?.visible).toBe(false)
  })

  it('tracks macOS App Translocation restriction and Windows install/uninstall/conflict states', async() => {
    let currentState: CliInstallStatus = {
      platform: 'darwin',
      status: 'not-installed',
      targetPath: '/Users/dev/.local/bin/inkiva',
      execPath: '/private/var/folders/xx/AppTranslocation/Inkiva.app/Contents/MacOS/Inkiva',
      restriction: 'app-translocation'
    }

    const bridge = {
      getStatus: vi.fn(async() => currentState),
      install: vi.fn(async(): Promise<CliActionResult> => {
        currentState = { ...currentState, status: 'installed', restriction: null }
        return {
          ok: true,
          status: 'installed',
          targetPath: currentState.targetPath,
          message: 'Installed Inkiva CLI.'
        }
      }),
      uninstall: vi.fn(async(): Promise<CliActionResult> => {
        currentState = { ...currentState, status: 'conflict' }
        return {
          ok: false,
          status: 'conflict',
          targetPath: currentState.targetPath,
          code: 'conflict',
          message: 'Refusing to remove non-Inkiva file.'
        }
      })
    }

    const controller = createCliPathController(() => bridge)
    await controller.refreshStatus()
    expect(controller.state.cliStatus?.restriction).toBe('app-translocation')

    currentState = {
      platform: 'win32',
      status: 'not-installed',
      targetPath: 'C:\\Users\\dev\\AppData\\Local\\Inkiva\\bin\\inkiva.cmd',
      execPath: 'C:\\Program Files\\Inkiva\\Inkiva.exe',
      restriction: null
    }
    await controller.install()
    expect(bridge.install).toHaveBeenCalledWith({
      targetScope: 'user',
      confirmShellProfileUpdate: true
    })
    expect(controller.state.cliStatus?.status).toBe('installed')
    expect(controller.state.actionError).toBe(false)

    await controller.uninstall()
    expect(controller.state.cliStatus?.status).toBe('conflict')
    expect(controller.state.actionError).toBe(true)
  })

  it('wires CliPathSection.vue, command palette entries, and EN/ZH locales', () => {
    const cliSectionVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/prefComponents/general/CliPathSection.vue'),
      'utf8'
    )
    const commandsSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/commands/index.ts'),
      'utf8'
    )
    const descSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/commands/descriptions.ts'),
      'utf8'
    )

    expect(cliSectionVue).toContain('data-testid="cli-install-btn"')
    expect(cliSectionVue).toContain('data-testid="cli-uninstall-btn"')
    expect(cliSectionVue).toContain('data-testid="cli-restriction-note"')
    expect(cliSectionVue).toContain('data-testid="cli-conflict-note"')
    expect(cliSectionVue).not.toContain('--status-warning')
    expect(cliSectionVue).not.toContain('--surface-code-inline')
    expect(cliSectionVue).toContain('var(--color-warning-text)')
    expect(cliSectionVue).toContain('var(--color-success-text)')
    expect(commandsSrc).toContain("id: 'cli.install'")
    expect(commandsSrc).toContain("id: 'cli.uninstall'")
    expect(commandsSrc).toContain('if (!isLinux)')
    expect(commandsSrc).toContain("t('commands.cli.install')")
    expect(descSrc).toContain("'cli.install': 'commands.cli.install'")
    expect(descSrc).toContain("'cli.uninstall': 'commands.cli.uninstall'")
    expect(enLocale.commands.cli.install).toBeTruthy()
    expect(zhLocale.commands.cli.install).toBeTruthy()
  })

  it('whitelists renderer CLI install options in main IPC handler', () => {
    expect(normalizeCliInstallOptions(null)).toBeUndefined()
    expect(normalizeCliInstallOptions('bad')).toBeUndefined()
    expect(
      normalizeCliInstallOptions({
        targetScope: 'system',
        confirmShellProfileUpdate: true,
        unexpectedFlag: 'drop-me'
      })
    ).toEqual({
      targetScope: 'system',
      confirmShellProfileUpdate: true
    })
    expect(
      normalizeCliInstallOptions({
        targetScope: 'root',
        confirmShellProfileUpdate: 'yes'
      })
    ).toBeUndefined()
  })
})
