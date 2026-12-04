import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const openExternal = vi.fn()
let activeLanguage = 'en'

vi.mock('electron', () => ({
  shell: { openExternal }
}))

vi.mock('main_renderer/menu/actions/help', () => ({
  showAboutDialog: vi.fn(),
  checkForUpdates: vi.fn()
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string) => key,
  getCurrentLanguage: () => activeLanguage
}))

const buildHelpSubmenu = async(): Promise<MenuItemConstructorOptions[]> => {
  const mod = await import('main_renderer/menu/templates/help')
  return (mod.default().submenu as MenuItemConstructorOptions[] | undefined) ?? []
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
})
