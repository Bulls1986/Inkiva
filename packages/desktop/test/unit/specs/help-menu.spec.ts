import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const openExternal = vi.fn()
let activeLanguage = 'en'

vi.mock('electron', () => ({
  shell: { openExternal }
}))

const checkForUpdatesAction = vi.fn()
const restartToUpdateAction = vi.fn()
const reopenUpdateCardAction = vi.fn()

const openOnboardingSandboxAction = vi.fn()
const openShortcutCheatsheetAction = vi.fn()
const openWhatsNewAction = vi.fn()

vi.mock('main_renderer/menu/actions/help', () => ({
  showAboutDialog: vi.fn(),
  openOnboardingSandbox: openOnboardingSandboxAction,
  openShortcutCheatsheet: openShortcutCheatsheetAction,
  openWhatsNew: openWhatsNewAction,
  checkForUpdates: checkForUpdatesAction,
  restartToUpdate: restartToUpdateAction,
  reopenUpdateCard: reopenUpdateCardAction
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
  getCurrentLanguage: () => activeLanguage
}))

const buildHelpSubmenu = async(
  updateStatus?: Record<string, unknown>,
  platform?: NodeJS.Platform
): Promise<MenuItemConstructorOptions[]> => {
  const mod = await import('main_renderer/menu/templates/help')
  return (
    (mod.default(updateStatus as never, platform).submenu as
      | MenuItemConstructorOptions[]
      | undefined) ?? []
  )
}

describe('UX-71-06: Help menu deduplication and live Inkiva docs routing', () => {
  beforeEach(() => {
    openExternal.mockReset()
    activeLanguage = 'en'
  })

  it('deduplicates GitHub repository links while keeping viewSource and reportBug distinct', async() => {
    const submenu = await buildHelpSubmenu()
    const labels = submenu.map((item) => item.label).filter(Boolean)

    expect(labels).not.toContain('menu.help.followUs')
    expect(labels).not.toContain('menu.help.support')
    expect(labels).toContain('menu.help.viewSource')
    expect(labels).toContain('menu.help.reportBug')

    const openedUrls: string[] = []
    for (const item of submenu) {
      if (item.label === 'menu.help.viewSource' || item.label === 'menu.help.reportBug' || item.label === 'menu.help.changelog' || item.label === 'menu.help.license' || item.label === 'menu.help.markdownReference') {
        openExternal.mockClear()
        item.click?.({} as never, undefined as never, {} as never)
        if (openExternal.mock.calls[0]?.[0]) {
          openedUrls.push(openExternal.mock.calls[0][0] as string)
        }
      }
    }

    expect(new Set(openedUrls).size).toBe(openedUrls.length)
    expect(openedUrls).toContain('https://github.com/Bulls1986/Inkiva')
    expect(openedUrls).toContain('https://github.com/Bulls1986/Inkiva/issues')

    const visible = submenu.filter((item) => item.visible !== false)
    const hasDoubledSeparator = visible.some((item, index) => item.type === 'separator' && visible[index + 1]?.type === 'separator')
    expect(hasDoubledSeparator).toBe(false)
  })

  it('avoids consecutive visible separators on Linux when checkForUpdates is hidden', async() => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    try {
      const submenu = await buildHelpSubmenu()
      const visible = submenu.filter((item) => item.visible !== false)
      const hasDoubledSeparator = visible.some((item, index) => item.type === 'separator' && visible[index + 1]?.type === 'separator')
      expect(hasDoubledSeparator).toBe(false)
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('routes markdownReference to live bilingual inkiva.net docs URLs by active language', async() => {
    const submenu = await buildHelpSubmenu()
    const markdownItem = submenu.find((item) => item.label === 'menu.help.markdownReference')
    expect(markdownItem).toBeDefined()

    activeLanguage = 'zh-CN'
    markdownItem?.click?.({} as never, undefined as never, {} as never)
    expect(openExternal).toHaveBeenLastCalledWith('https://www.inkiva.net/docs/zh-CN/markdown-syntax/')

    activeLanguage = 'en'
    markdownItem?.click?.({} as never, undefined as never, {} as never)
    expect(openExternal).toHaveBeenLastCalledWith('https://www.inkiva.net/docs/markdown-syntax/')

    activeLanguage = 'ja'
    markdownItem?.click?.({} as never, undefined as never, {} as never)
    expect(openExternal).toHaveBeenLastCalledWith('https://www.inkiva.net/docs/markdown-syntax/')
  })

  it('updates renderer doc commands away from marktext.me to live bilingual inkiva.net URLs', () => {
    const commandsSrc = readFileSync(resolve(process.cwd(), 'src/renderer/src/commands/index.ts'), 'utf8')
    expect(commandsSrc).not.toContain('https://marktext.me/docs/')
  })

  it('renders dynamic Help update labels and actions for downloading, ready, and macOS available states', async() => {
    checkForUpdatesAction.mockClear()
    restartToUpdateAction.mockClear()
    reopenUpdateCardAction.mockClear()

    const downloadingMenu = await buildHelpSubmenu(
      {
        state: 'downloading',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        downloadProgress: 42
      },
      'win32'
    )
    const downloadingItem = downloadingMenu.find((item) => item.id === 'checkForUpdatesMenuItem')
    expect(downloadingItem?.label).toBe('menu.help.downloadingUpdate:{"percent":42}')
    downloadingItem?.click?.(undefined as never, undefined as never, undefined as never)
    expect(reopenUpdateCardAction).toHaveBeenCalledTimes(1)

    const readyMenu = await buildHelpSubmenu(
      {
        state: 'ready',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0'
      },
      'win32'
    )
    const readyItem = readyMenu.find((item) => item.id === 'checkForUpdatesMenuItem')
    expect(readyItem?.label).toBe('menu.help.restartToUpdate:{"version":"1.1.0"}')
    readyItem?.click?.(undefined as never, undefined as never, undefined as never)
    expect(restartToUpdateAction).toHaveBeenCalledTimes(1)

    const macMenu = await buildHelpSubmenu(
      {
        state: 'available',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/latest'
      },
      'darwin'
    )
    const macItem = macMenu.find((item) => item.id === 'checkForUpdatesMenuItem')
    expect(macItem?.label).toBe('menu.help.downloadNewVersion:{"version":"1.1.0"}')
    macItem?.click?.(undefined as never, undefined as never, undefined as never)
    expect(reopenUpdateCardAction).toHaveBeenCalledTimes(2)
  })

  it('wires BL-132 progressive discovery entries in Help menu without consecutive separators', async() => {
    openOnboardingSandboxAction.mockClear()
    openShortcutCheatsheetAction.mockClear()
    openWhatsNewAction.mockClear()

    const submenu = await buildHelpSubmenu()
    const sandboxItem = submenu.find((item) => item.id === 'onboardingSandboxMenuItem')
    const cheatsheetItem = submenu.find((item) => item.id === 'shortcutCheatsheetMenuItem')
    const whatsNewItem = submenu.find((item) => item.id === 'whatsNewMenuItem')

    expect(sandboxItem?.label).toBe('menu.help.interactiveSandbox')
    expect(cheatsheetItem?.label).toBe('menu.help.shortcutCheatsheet')
    expect(cheatsheetItem?.accelerator).toBe('CmdOrCtrl+Shift+/')
    expect(whatsNewItem?.label).toBe('menu.help.whatsNew')

    sandboxItem?.click?.(undefined as never, undefined as never, undefined as never)
    cheatsheetItem?.click?.(undefined as never, undefined as never, undefined as never)
    whatsNewItem?.click?.(undefined as never, undefined as never, undefined as never)

    expect(openOnboardingSandboxAction).toHaveBeenCalledTimes(1)
    expect(openShortcutCheatsheetAction).toHaveBeenCalledTimes(1)
    expect(openWhatsNewAction).toHaveBeenCalledTimes(1)
  })
})
