// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCache } from '../../../src/common/i18n'
import enLocale from '../../../static/locales/en.json'
import zhCNLocale from '../../../static/locales/zh-CN.json'

const desktopRoot = resolve(__dirname, '../../..')

vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))

let activeLang = 'zh-CN'
const setMockLanguage = (lang: string): void => {
  activeLang = lang
}

const lookup = (lang: string, key: string): string => {
  const dict = lang === 'zh-CN' ? zhCNLocale : enLocale
  const val = key.split('.').reduce<unknown>((acc, seg) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[seg] : undefined), dict)
  return typeof val === 'string' ? val : key
}

describe('PR #471 Menu Convergence, Debug Menu Gating & zh-CN Localization', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    clearCache()
    activeLang = 'zh-CN'
    process.env = { ...originalEnv, NODE_ENV: 'development' }
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.restoreAllMocks()
    vi.doUnmock('electron')
    vi.doUnmock('electron-log')
    vi.doUnmock('main_renderer/i18n')
    vi.doUnmock('main_renderer/config')
    vi.doUnmock('main_renderer/utils/internalIpc')
    vi.doUnmock('main_renderer/menu/actions/file')
    vi.doUnmock('main_renderer/menu/actions/theme')
    vi.doUnmock('main_renderer/menu/actions/view')
    vi.doUnmock('main_renderer/menu/actions/help')
    vi.doUnmock('main_renderer/menu/actions/paragraph')
    vi.doUnmock('main_renderer/menu/actions/inkiva')
  })

  it('converges File -> Export to 3 items and File -> Import to a 3-item submenu with macOS recentdocuments labels', async() => {
    const exportFileAction = vi.fn()
    const quickExportPdfAction = vi.fn()
    const exportFileAgainAction = vi.fn()

    vi.doMock('electron', () => ({
      app: { quit: vi.fn(), isPackaged: true }
    }))
    vi.doMock('main_renderer/config', () => ({
      isOsx: true,
      isWindows: false,
      isLinux: false
    }))
    vi.doMock('main_renderer/i18n', () => ({
      t: (key: string) => lookup(activeLang, key),
      getCurrentLanguage: () => activeLang
    }))
    vi.doMock('main_renderer/menu/actions/file', () => ({
      newBlankTab: vi.fn(),
      newFromTemplate: vi.fn(),
      newEditorWindow: vi.fn(),
      openFile: vi.fn(),
      openFolder: vi.fn(),
      openFileOrFolder: vi.fn(),
      clearRecentlyUsed: vi.fn(),
      openRecoveryCenter: vi.fn(),
      openLocalHistory: vi.fn(),
      openOrphanImageCleaner: vi.fn(),
      save: vi.fn(),
      saveAs: vi.fn(),
      reloadFromDisk: vi.fn(),
      autoSave: vi.fn(),
      encryptDocument: vi.fn(),
      lockDocument: vi.fn(),
      changeDocumentPassword: vi.fn(),
      removeDocumentEncryption: vi.fn(),
      moveTo: vi.fn(),
      rename: vi.fn(),
      importFile: vi.fn(),
      importTextBundle: vi.fn(),
      openWebClipper: vi.fn(),
      exportFile: exportFileAction,
      quickExportPdf: quickExportPdfAction,
      exportFileAgain: exportFileAgainAction,
      printDocument: vi.fn(),
      closeTab: vi.fn(),
      reopenClosedTab: vi.fn(),
      closeWindow: vi.fn()
    }))
    vi.doMock('main_renderer/menu/actions/inkiva', () => ({
      userSetting: vi.fn()
    }))

    const { default: buildFileMenu } = await import('main_renderer/menu/templates/file')
    const keybindings = {
      getAccelerator: (id: string) => (id === 'file.export-file.pdf' ? 'Ctrl+Alt+E' : null)
    }
    const prefs = { getAll: () => ({ autoSave: false }) }

    setMockLanguage('zh-CN')
    const zhMenu = buildFileMenu(keybindings as never, prefs as never, [])
    const zhSub = (zhMenu.submenu as MenuItemConstructorOptions[]) ?? []

    // macOS recentdocuments + clearrecentdocuments carry localized labels
    const recentEntry = zhSub.find((item) => (item.role as string) === 'recentdocuments')
    expect(recentEntry?.label).toBe('打开最近')
    const clearRecent = (recentEntry?.submenu as MenuItemConstructorOptions[] | undefined)?.[0]
    expect(clearRecent?.role).toBe('clearrecentdocuments')
    expect(clearRecent?.label).toBe('清除最近使用')

    // File -> Import 3-item submenu
    const importEntry = zhSub.find((item) => item.id === 'importMenuItem')
    expect(importEntry?.label).toBe('导入')
    const importSub = (importEntry?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(importSub.map((item) => item.label)).toEqual([
      '导入文档…',
      '打包文档（TextBundle / TextPack）…',
      '网页剪藏为 Markdown…'
    ])

    // File -> Export converged to 3 items + 1 separator
    const exportEntry = zhSub.find((item) => item.label === '导出')
    const exportSub = (exportEntry?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(exportSub).toHaveLength(4)
    expect(exportSub.map((item) => item.type ?? item.label)).toEqual([
      '导出…',
      'separator',
      '快速导出 PDF',
      '再次导出'
    ])
    expect(exportSub[0]?.accelerator).toBe('Ctrl+Alt+E')
    exportSub[0]?.click?.({} as never, undefined as never, {} as never)
    expect(exportFileAction).toHaveBeenCalledWith(undefined, 'pdf')

    // Preflight & publishCopy must not live under File -> Export
    expect(exportSub.some((item) => item.id === 'preflightCheckMenuItem' || item.id === 'publishCopyMenuItem')).toBe(false)

    setMockLanguage('en')
    const enMenu = buildFileMenu(keybindings as never, prefs as never, [])
    const enSub = (enMenu.submenu as MenuItemConstructorOptions[]) ?? []
    const enImportSub = (enSub.find((item) => item.id === 'importMenuItem')?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(enImportSub.map((item) => item.label)).toEqual([
      'Import Document…',
      'TextBundle / TextPack…',
      'Clip Web Page…'
    ])
    const enExportSub = (enSub.find((item) => item.label === 'Export')?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(enExportSub.map((item) => item.type ?? item.label)).toEqual([
      'Export…',
      'separator',
      'Quick Export PDF',
      'Export Again'
    ])
  })

  it('localizes Theme, Dock, View (splitEditor), Paragraph alerts, and Help labels in zh-CN and en', async() => {
    vi.doMock('electron', () => ({
      app: { clearRecentDocuments: vi.fn(), isPackaged: true },
      shell: { openExternal: vi.fn() },
      Menu: { buildFromTemplate: vi.fn((tpl) => tpl) }
    }))
    vi.doMock('main_renderer/i18n', () => ({
      t: (key: string) => lookup(activeLang, key),
      getCurrentLanguage: () => activeLang
    }))
    vi.doMock('main_renderer/menu/actions/theme', () => ({
      selectTheme: vi.fn(),
      setFollowSystemTheme: vi.fn()
    }))
    vi.doMock('main_renderer/menu/actions/file', () => ({
      openFile: vi.fn(),
      newEditorWindow: vi.fn()
    }))
    vi.doMock('main_renderer/menu/actions/view', () => ({}))
    vi.doMock('main_renderer/menu/actions/help', () => ({
      openShortcutCheatsheet: vi.fn(),
      manageCliCommand: vi.fn(),
      checkForUpdates: vi.fn(),
      showAboutDialog: vi.fn()
    }))
    vi.doMock('main_renderer/menu/actions/paragraph', () => ({}))

    const { default: buildThemeMenu } = await import('main_renderer/menu/templates/theme')
    const { buildDockMenuTemplate } = await import('main_renderer/menu/templates/dock')
    const { default: buildViewMenu } = await import('main_renderer/menu/templates/view')
    const { default: buildHelpMenu } = await import('main_renderer/menu/templates/help')
    const { default: buildParagraphMenu } = await import('main_renderer/menu/templates/paragraph')

    const keybindings = { getAccelerator: () => null }
    const prefs = { getAll: () => ({ theme: 'light', followSystemTheme: false }) }

    setMockLanguage('zh-CN')
    const zhThemes = ((buildThemeMenu(prefs as never).submenu as MenuItemConstructorOptions[]) ?? [])
      .filter((item) => item.type === 'radio')
      .map((item) => item.label)
    expect(zhThemes).toEqual(['浅色', '深色', '纸感'])

    expect(buildDockMenuTemplate().map((item) => item.label)).toEqual(['打开…', '清除最近使用'])

    const zhViewSub = (buildViewMenu(keybindings as never).submenu as MenuItemConstructorOptions[]) ?? []
    expect(zhViewSub.find((item) => item.id === 'splitEditorMenuItem')?.label).toBe('分屏编辑')

    const zhHelpSub = (buildHelpMenu(null, 'darwin').submenu as MenuItemConstructorOptions[]) ?? []
    expect(zhHelpSub.find((item) => item.id === 'shortcutCheatsheetMenuItem')?.label).toBe('快捷键…')
    expect(zhHelpSub.find((item) => item.id === 'installCliCommandMenuItem')?.label).toBe('安装命令行工具（inkiva）…')

    const zhParaSub = (buildParagraphMenu(keybindings as never).submenu as MenuItemConstructorOptions[]) ?? []
    const zhAlertSub = (zhParaSub.find((item) => item.id === 'alertCalloutMenuItem')?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(zhAlertSub.filter((item) => item.type !== 'separator').map((item) => item.label)).toEqual([
      '说明（Note）',
      '技巧（Tip）',
      '重要（Important）',
      '警告（Warning）',
      '注意（Caution）',
      '可折叠提示块'
    ])

    setMockLanguage('en')
    const enThemes = ((buildThemeMenu(prefs as never).submenu as MenuItemConstructorOptions[]) ?? [])
      .filter((item) => item.type === 'radio')
      .map((item) => item.label)
    expect(enThemes).toEqual(['Inkiva Light', 'Inkiva Dark', 'Inkiva Paper'])
    expect(buildDockMenuTemplate().map((item) => item.label)).toEqual(['Open…', 'Clear Recent'])
    const enHelpSub = (buildHelpMenu(null, 'darwin').submenu as MenuItemConstructorOptions[]) ?? []
    expect(enHelpSub.find((item) => item.id === 'shortcutCheatsheetMenuItem')?.label).toBe('Keyboard Shortcuts…')
    expect(enHelpSub.find((item) => item.id === 'installCliCommandMenuItem')?.label).toBe('Install "inkiva" Command Line Tool…')
  })

  it('hides developer tools & reload window in packaged builds unless --debug or INKIVA_DEBUG=1 is set', async() => {
    let packaged = true
    vi.doMock('electron', () => ({
      app: {
        get isPackaged() {
          return packaged
        },
        getPath: () => '/tmp/inkiva-test-appdata'
      }
    }))
    vi.doMock('main_renderer/app/envPath', () => ({
      patchEnvPath: vi.fn()
    }))
    vi.doMock('main_renderer/app/paths', () => ({
      default: class MockAppPaths {},
      ensureAppDirectoriesSync: vi.fn()
    }))
    vi.doMock('main_renderer/i18n', () => ({
      t: (key: string) => lookup('zh-CN', key)
    }))
    vi.doMock('main_renderer/menu/actions/view', () => ({}))

    delete process.env.NODE_ENV
    delete process.env.INKIVA_DEBUG

    const { default: setupEnvironment } = await import('main_renderer/app/env')
    const { default: buildViewMenu } = await import('main_renderer/menu/templates/view')
    const keybindings = { getAccelerator: () => null }

    // 1. Packaged default (even with NODE_ENV unset) -> INKIVA_DEBUG false and dev menu hidden
    packaged = true
    const packagedEnv = setupEnvironment({})
    expect(packagedEnv.debug).toBe(false)
    const packagedViewSub = (buildViewMenu(keybindings as never).submenu as MenuItemConstructorOptions[]) ?? []
    expect(packagedViewSub.some((item) => item.label === '显示开发者工具' || item.label === '重新加载窗口')).toBe(false)

    // 2. Packaged with INKIVA_DEBUG=1 -> shown
    process.env.INKIVA_DEBUG = '1'
    const envDebug = setupEnvironment({})
    expect(envDebug.debug).toBe(true)
    const envDebugViewSub = (buildViewMenu(keybindings as never).submenu as MenuItemConstructorOptions[]) ?? []
    expect(envDebugViewSub.some((item) => item.label === '显示开发者工具')).toBe(true)

    // 3. Packaged with --debug -> shown
    delete process.env.INKIVA_DEBUG
    const argDebug = setupEnvironment({ '--debug': true })
    expect(argDebug.debug).toBe(true)

    // 4. Unpackaged dev mode -> shown
    packaged = false
    const unpackagedEnv = setupEnvironment({})
    expect(unpackagedEnv.debug).toBe(true)
  })

  it('rebuilds macOS Dock menu when language preference changes', async() => {
    const setMenuMock = vi.fn()
    const buildFromTemplateMock = vi.fn((tpl) => tpl)
    const internalListeners = new Map<string, (...args: unknown[]) => void>()

    vi.doMock('electron', () => ({
      app: {
        isPackaged: true,
        clearRecentDocuments: vi.fn(),
        getPath: () => '/tmp',
        dock: { setMenu: setMenuMock }
      },
      BrowserWindow: { getAllWindows: () => [], fromWebContents: vi.fn() },
      Menu: {
        buildFromTemplate: buildFromTemplateMock,
        setApplicationMenu: vi.fn(),
        getApplicationMenu: vi.fn()
      },
      ipcMain: { on: vi.fn(), handle: vi.fn() }
    }))
    vi.doMock('electron-log', () => ({
      default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }
    }))
    vi.doMock('main_renderer/config', () => ({
      isOsx: true,
      isWindows: false,
      isLinux: false
    }))
    vi.doMock('main_renderer/utils/internalIpc', () => ({
      onInternalChannel: (channel: string, cb: (...args: unknown[]) => void) => {
        internalListeners.set(channel, cb)
      }
    }))

    const cedMod = await import('ced')
    expect(vi.isMockFunction(cedMod.default)).toBe(true)
    const { default: AppMenu } = await import('main_renderer/menu')
    const prefs = { getItem: () => 'en', getAll: () => ({}) }
    const keybindings = { getAccelerator: () => null, registerEditorKeyHandlers: vi.fn() }
    const appMenu = new AppMenu(prefs as never, keybindings as never, '/tmp/inkiva-test-menu')
    expect(appMenu).toBeDefined()

    setMenuMock.mockClear()
    const onPrefsChanged = internalListeners.get('broadcast-preferences-changed')
    expect(onPrefsChanged).toBeTypeOf('function')
    await onPrefsChanged?.({ language: 'zh-CN' })

    expect(setMenuMock).toHaveBeenCalledTimes(1)
    const builtDock = setMenuMock.mock.calls[0]?.[0] as MenuItemConstructorOptions[]
    expect(builtDock.map((item) => item.label)).toEqual(['打开…', '清除最近使用'])
  })

  it('keeps zero ASCII "..." in zh-CN menu labels, translates every template key, and exposes publish/preflight commands cleanly', async() => {
    const serializeMenu = JSON.stringify(zhCNLocale.menu)
    expect(serializeMenu).not.toContain('...')

    const templatesDir = resolve(desktopRoot, 'src/main/menu/templates')
    for (const file of ['file.ts', 'edit.ts', 'format.ts', 'help.ts', 'inkiva.ts', 'paragraph.ts', 'prefEdit.ts', 'theme.ts', 'view.ts', 'window.ts', 'dock.ts']) {
      const src = readFileSync(resolve(templatesDir, file), 'utf8')
      for (const match of src.matchAll(/t\('([^']+)'/g)) {
        const key = match[1]
        expect(lookup('en', key), `en missing ${key} in ${file}`).not.toBe(key)
        expect(lookup('zh-CN', key), `zh-CN missing ${key} in ${file}`).not.toBe(key)
      }
    }

    expect((zhCNLocale.commands.file as Record<string, string>).preflightCheck).toBe('发布前检查')
    expect((enLocale.commands.file as Record<string, string>).preflightCheck).toBe('Pre-Publish Check')

    // Command palette visibility & translations for publish.open-hub
    setActivePinia(createPinia())
    const win = window as unknown as {
      electron?: { ipcRenderer: { on: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> } }
    }
    win.electron = { ipcRenderer: { on: vi.fn(), send: vi.fn() } }

    const { useCommandCenterStore } = await import('@/store/commandCenter')
    const { default: getCommandDescriptionById, getEnglishCommandDescriptionById } = await import('@/commands/descriptions')
    const { setLanguage } = await import('@/i18n')
    Object.assign(window, {
      i18nUtils: {
        loadTranslations: async(loc: string) => (loc === 'zh-CN' ? zhCNLocale : enLocale)
      }
    })
    await setLanguage('zh-CN')

    const store = useCommandCenterStore()
    const exec = vi.fn()
    store.REGISTER_COMMAND({
      id: 'publish.open-hub',
      description: getCommandDescriptionById('publish.open-hub'),
      execute: exec
    })
    expect(store.rootCommand.subcommands.some((c) => c.id === 'publish.open-hub')).toBe(true)
    expect(getCommandDescriptionById('publish.open-hub')).toBe('推送博客草稿 / 多平台发布')
    expect(getEnglishCommandDescriptionById('publish.open-hub')).toBe('Publish Blog Draft / Multi-Platform Copy')
  })
})
