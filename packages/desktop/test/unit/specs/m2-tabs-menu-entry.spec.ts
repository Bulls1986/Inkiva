import fs from 'node:fs'
import path from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'

const reopenClosedTabAction = vi.fn()
const closeTabAction = vi.fn()

vi.mock('electron', () => ({
  app: { quit: vi.fn() }
}))

vi.mock('main_renderer/menu/actions/file', () => ({
  closeTab: closeTabAction,
  reopenClosedTab: reopenClosedTabAction,
  closeWindow: vi.fn(),
  newBlankTab: vi.fn(),
  newEditorWindow: vi.fn(),
  openFile: vi.fn(),
  openFolder: vi.fn(),
  openFileOrFolder: vi.fn(),
  save: vi.fn(),
  saveAs: vi.fn(),
  autoSave: vi.fn(),
  moveTo: vi.fn(),
  rename: vi.fn(),
  exportFile: vi.fn(),
  exportPDF: vi.fn(),
  quickExportPDF: vi.fn(),
  exportAgain: vi.fn(),
  importFile: vi.fn(),
  printDocument: vi.fn(),
  userSetting: vi.fn(),
  clearRecentlyUsed: vi.fn()
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string) => key
}))

describe('F1: File menu reopenClosedTab entry', () => {
  it('places reopenClosedTab next to closeTab, disables it when stack is empty, and invokes reopenClosedTab on click', async() => {
    const { default: buildFileMenu } = await import('main_renderer/menu/templates/file')
    const keybindings = {
      getAccelerator: (id: string) =>
        id === 'file.reopen-closed-tab'
          ? 'CmdOrCtrl+Shift+T'
          : id === 'file.close-tab'
            ? 'CmdOrCtrl+W'
            : null
    }
    const userPreference = { getAll: () => ({ autoSave: false }) }
    const menu = buildFileMenu(keybindings as never, userPreference as never, [])
    const submenu = (menu.submenu as MenuItemConstructorOptions[]) ?? []
    const closeIdx = submenu.findIndex((item) => item.label === 'menu.file.closeTab')
    const reopenIdx = submenu.findIndex((item) => item.id === 'reopenClosedTabMenuItem')

    expect(closeIdx).toBeGreaterThanOrEqual(0)
    expect(reopenIdx).toBe(closeIdx + 1)

    const reopenItem = submenu[reopenIdx]
    expect(reopenItem.enabled).toBe(false)
    expect(reopenItem.accelerator).toBe('CmdOrCtrl+Shift+T')
    expect(reopenItem.label).toBe('menu.file.reopenClosedTab')

    reopenItem.click?.(reopenItem as never, { id: 1 } as never, {} as never)
    expect(reopenClosedTabAction).toHaveBeenCalledTimes(1)

    const enLocale = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../static/locales/en.json'), 'utf8')
    )
    const zhLocale = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../static/locales/zh-CN.json'), 'utf8')
    )
    expect(enLocale.menu.file.reopenClosedTab).toBeTruthy()
    expect(zhLocale.menu.file.reopenClosedTab).toBeTruthy()
  })
})
