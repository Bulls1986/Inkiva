import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type HandleFn = (event: unknown, ...args: unknown[]) => unknown
type OnFn = (event: unknown, ...args: unknown[]) => void

const testUserDataState = vi.hoisted(() => ({ dir: '' }))

const ipcRegistry = vi.hoisted(() => {
  const handles = new Map<string, HandleFn>()
  const listeners = new Map<string, OnFn[]>()
  return {
    handles,
    listeners,
    reset() {
      handles.clear()
      listeners.clear()
    },
    invoke(channel: string, event: unknown, ...args: unknown[]): Promise<unknown> {
      const handler = handles.get(channel)
      if (!handler) {
        return Promise.reject(new Error(`No handler registered for '${channel}'`))
      }
      return Promise.resolve().then(() => handler(event, ...args))
    },
    emit(channel: string, event: unknown, ...args: unknown[]): void {
      const list = listeners.get(channel)
      if (!list) return
      for (const fn of [...list]) {
        fn(event, ...args)
      }
    }
  }
})

const showItemInFolderMock = vi.hoisted(() => vi.fn())

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => testUserDataState.dir),
    getVersion: vi.fn(() => '0.16.0'),
    on: vi.fn(),
    once: vi.fn(),
    isPackaged: false
  },
  ipcMain: {
    handle: vi.fn((channel: string, fn: HandleFn) => {
      if (ipcRegistry.handles.has(channel)) {
        throw new Error(`Attempted to register a second handler for '${channel}'`)
      }
      ipcRegistry.handles.set(channel, fn)
    }),
    removeHandler: vi.fn((channel: string) => {
      ipcRegistry.handles.delete(channel)
    }),
    on: vi.fn((channel: string, fn: OnFn) => {
      const list = ipcRegistry.listeners.get(channel) ?? []
      list.push(fn)
      ipcRegistry.listeners.set(channel, list)
    }),
    removeListener: vi.fn((channel: string, fn: OnFn) => {
      const list = ipcRegistry.listeners.get(channel)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    }),
    once: vi.fn(),
    emit: vi.fn()
  },
  BrowserWindow: {
    fromWebContents: vi.fn(),
    getFocusedWindow: vi.fn(() => null),
    getAllWindows: vi.fn(() => [])
  },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  shell: {
    openExternal: vi.fn(() => Promise.resolve()),
    openPath: vi.fn(() => Promise.resolve('')),
    showItemInFolder: showItemInFolderMock
  },
  clipboard: { readText: vi.fn(() => ''), writeText: vi.fn(() => Promise.resolve()) },
  nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on: vi.fn() },
  nativeImage: { createFromPath: vi.fn(), createEmpty: vi.fn() },
  safeStorage: { isEncryptionAvailable: vi.fn(() => false) },
  session: { defaultSession: { on: vi.fn(), webRequest: { onHeadersReceived: vi.fn() } } },
  net: { fetch: vi.fn() },
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  screen: {
    getAllDisplays: vi.fn(() => []),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }))
  },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() }
}))

beforeAll(() => {
  testUserDataState.dir = mkdtempSync(join(tmpdir(), 'inkiva-prb-ipc-'))
})

afterAll(() => {
  if (testUserDataState.dir) {
    rmSync(testUserDataState.dir, { recursive: true, force: true })
  }
})

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const readDesktop = (rel: string): string => readFileSync(resolve(desktopRoot, rel), 'utf8')

const REQUIRED_ENTRY_EP_STYLES = ['button', 'icon', 'input', 'tree']
const DEFERRED_EP_STYLES = [
  'autocomplete',
  'button-group',
  'col',
  'config-provider',
  'dialog',
  'form',
  'form-item',
  'input-number',
  'option',
  'radio',
  'radio-group',
  'row',
  'select',
  'slider',
  'switch',
  'table',
  'table-column',
  'tab-pane',
  'tabs',
  'tooltip',
  'message',
  'message-box',
  'notification'
]

describe('PR-B first-screen CSS slimming and @layer element-plus cascade contract', () => {
  it('keeps only the 4 core Element Plus styles and removes printService.css from main.ts', () => {
    const mainTs = readDesktop('src/renderer/src/main.ts')
    const importedComponents = [
      ...mainTs.matchAll(/import\s+['"]element-plus\/es\/components\/([^/]+)\/style\/css['"]/g)
    ].map((match) => match[1])

    expect(importedComponents.sort()).toEqual([...REQUIRED_ENTRY_EP_STYLES].sort())
    for (const deferred of DEFERRED_EP_STYLES) {
      expect(mainTs).not.toContain(`element-plus/es/components/${deferred}/style/css`)
    }
    expect(mainTs).not.toContain("import './assets/styles/printService.css'")
    expect(mainTs).toContain("import './assets/styles/index.css'")
  })

  it('wraps Element Plus styles in @layer element-plus and disables postcss cascade-layers stripping', () => {
    const viteConfig = readDesktop('electron.vite.config.ts')
    expect(viteConfig).toContain('@layer element-plus')
    expect(viteConfig).toContain('element-plus')
    expect(viteConfig).toContain("'cascade-layers': false")
  })

  it('keeps dark-theme overrides for TOC search, settings, and dialogs unlayered in index.css', () => {
    const indexCss = readDesktop('src/renderer/src/assets/styles/index.css')
    expect(indexCss).not.toContain('@layer element-plus')
    for (const selector of [
      '.el-input__wrapper',
      '.el-select__wrapper',
      '.el-dialog',
      '.el-tabs__item'
    ]) {
      expect(indexCss).toContain(selector)
    }
  })

  it('routes imperative ElMessageBox calls in editor store through lazy feedback helper', () => {
    const editorStore = readDesktop('src/renderer/src/store/editor.ts')
    expect(editorStore).not.toMatch(/import\s*\{[^}]*ElMessageBox[^}]*\}\s*from\s*['"]element-plus['"]/)
  })

  it('awaits ensurePrintStyles() before renderMarkdown and PRINT_RESPONSE() in editor print path', () => {
    const editorVue = readDesktop('src/renderer/src/components/editorWithTabs/editor.vue')
    const printBlockMatch = editorVue.match(/case\s+'print'\s*:\s*\{([\s\S]*?)break\s*\r?\n\s*\}/)
    expect(printBlockMatch).not.toBeNull()
    const printBlock = printBlockMatch?.[1] ?? ''
    const awaitIdx = printBlock.indexOf('ensurePrintStyles()')
    const renderIdx = printBlock.indexOf('printer!.renderMarkdown(')
    const responseIdx = printBlock.indexOf('editorStore.PRINT_RESPONSE()')

    expect(awaitIdx).toBeGreaterThanOrEqual(0)
    expect(renderIdx).toBeGreaterThan(awaitIdx)
    expect(responseIdx).toBeGreaterThan(renderIdx)
    expect(printBlock).toMatch(
      /await\s+(?:ensurePrintStyles\(\)|Promise\.all\([\s\S]*?ensurePrintStyles\(\))/
    )
  })

  it('resets cached elementFeedback promise after a transient load rejection so retry succeeds', () => {
    const feedback = readDesktop('src/renderer/src/services/elementFeedback.ts')
    expect(feedback).toContain('messagePromise = null')
    expect(feedback).toContain('messageBoxPromise = null')
    expect(feedback).toContain('notificationPromise = null')
  })
})

describe('PR-B main process IPC split and deferred cold-start contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('splits registerCoreIpcHandlers from registerDeferredIpcHandlers without static heavy module imports', () => {
    const ipcIndex = readDesktop('src/main/ipc/index.ts')
    expect(ipcIndex).toContain('export const registerCoreIpcHandlers')
    expect(ipcIndex).toContain('export const registerDeferredIpcHandlers')
    expect(ipcIndex).toContain('registerDeferredIpcProxies')
    expect(ipcIndex).not.toContain('runWithDeferredIpcGate')

    for (const heavy of [
      'bookExport',
      'nativeOcr',
      'languagetool',
      'typstExport',
      'pdfPreview'
    ]) {
      expect(ipcIndex).not.toMatch(new RegExp(`^import\\s+.*['"]\\./${heavy}['"]`, 'm'))
    }
  })

  it('keeps synchronous authorship saveSync in core handlers and covers all deferred channels in lazy proxies', async() => {
    const ipcIndex = readDesktop('src/main/ipc/index.ts')
    expect(ipcIndex).toMatch(
      /^import\s+\{\s*registerAuthorshipHandlers\s*\}\s+from\s+'\.\/authorship'/m
    )
    expect(ipcIndex).not.toContain("import('./authorship')")

    const deferredModules = [...ipcIndex.matchAll(/import\('\.\/([^']+)'\)/g)].map((m) => m[1])
    expect(deferredModules.length).toBeGreaterThan(35)

    const { DEFERRED_HANDLE_CHANNELS, DEFERRED_ON_CHANNELS } = await import(
      'main_renderer/ipc/deferredChannels'
    )
    const handleSet = new Set<string>(DEFERRED_HANDLE_CHANNELS)
    const onSet = new Set<string>(DEFERRED_ON_CHANNELS)

    // Verify every literal channel registered at startup in deferred modules is proxied.
    const dynamicPerRequestOns = new Set([
      'BATCH_EXPORT_CHANNELS.renderResponse',
      'BOOK_EXPORT_CHANNELS.renderResponse'
    ])
    let verifiedHandles = 0
    let verifiedOns = 0

    for (const modName of deferredModules) {
      const src = readDesktop(`src/main/ipc/${modName}.ts`)
      for (const m of src.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)) {
        expect(handleSet.has(m[1]), `missing handle proxy for ${modName}:${m[1]}`).toBe(true)
        verifiedHandles++
      }
      for (const m of src.matchAll(/ipcMain\.on\(\s*([^,\s]+)\s*,/g)) {
        const raw = m[1]
        if (dynamicPerRequestOns.has(raw)) continue
        if (raw.startsWith("'") && raw.endsWith("'")) {
          const ch = raw.slice(1, -1)
          expect(onSet.has(ch), `missing on proxy for ${modName}:${ch}`).toBe(true)
          verifiedOns++
        }
      }
    }
    expect(verifiedHandles).toBeGreaterThan(15)
    expect(verifiedOns).toBeGreaterThan(5)
    expect(handleSet.has('mt::css-snippets::list')).toBe(true)
    expect(onSet.has('mt::shell::show-item')).toBe(true)

    const { MEDIA_DIMENSION_CHANNELS } = await import('@shared/types/mediaDimension')
    expect(deferredModules).toContain('mediaDimension')
    expect(handleSet.has(MEDIA_DIMENSION_CHANNELS.probe)).toBe(true)
    expect(handleSet.has(MEDIA_DIMENSION_CHANNELS.record)).toBe(true)
  })

  it('defers bridge start, UpdateManager instantiation, dock/jumplist, and spellchecker to onEditorInteractive', () => {
    const appIndex = readDesktop('src/main/app/index.ts')
    expect(appIndex).toMatch(/onEditorInteractive\s*\([\s\S]*?_bridgeRuntime\.start\(\)/)
    expect(appIndex).toMatch(/onEditorInteractive\s*\([\s\S]*?registerSpellcheckerListeners/)
    expect(appIndex).toMatch(/onEditorInteractive\s*\([\s\S]*?setMenu\(createDockMenu\(\)\)/)
    expect(appIndex).toMatch(/onEditorInteractive\s*\([\s\S]*?setJumpList/)
    expect(appIndex).toMatch(/onEditorInteractive\s*\([\s\S]*?registerDeferredIpcHandlers/)
    expect(appIndex).toContain('private _updateManager: UpdateManager | null = null')
  })

  it('calls registerCoreIpcHandlers from main/index.ts during cold bootstrap', () => {
    const mainIndex = readDesktop('src/main/index.ts')
    expect(mainIndex).toContain('registerCoreIpcHandlers()')
  })

  it('handles early deferred IPC calls before onEditorInteractive via lazy proxy without No handler registered', async() => {
    vi.resetModules()
    ipcRegistry.reset()

    const { registerCoreIpcHandlers, areDeferredIpcHandlersRegistered } = await import(
      'main_renderer/ipc'
    )
    registerCoreIpcHandlers()
    expect(areDeferredIpcHandlersRegistered()).toBe(false)

    // Simulate pages/app.vue onMounted calling mt::css-snippets::list before window-interactive
    const [snippetsA, snippetsB] = await Promise.all([
      ipcRegistry.invoke('mt::css-snippets::list', {}),
      ipcRegistry.invoke('mt::css-snippets::list', {})
    ])
    expect(snippetsA).toEqual([])
    expect(snippetsB).toEqual([])
    expect(areDeferredIpcHandlersRegistered()).toBe(true)

    // Subsequent call goes directly to the real handler
    const snippetsAfter = await ipcRegistry.invoke('mt::css-snippets::list', {})
    expect(snippetsAfter).toEqual([])

    // Verify lazy forwarding for a deferred ipcMain.on channel too
    const targetPath = join(testUserDataState.dir, 'sample.md')
    ipcRegistry.emit('mt::shell::show-item', {}, targetPath)
    await vi.waitFor(() => {
      expect(showItemInFolderMock).toHaveBeenCalledWith(targetPath)
    })
  })

  it('proxies early MEDIA_DIMENSION_CHANNELS.probe before onEditorInteractive without No handler registered', async() => {
    vi.resetModules()
    ipcRegistry.reset()

    const { MEDIA_DIMENSION_CHANNELS } = await import('@shared/types/mediaDimension')
    const { registerCoreIpcHandlers, areDeferredIpcHandlersRegistered } = await import(
      'main_renderer/ipc'
    )
    registerCoreIpcHandlers()
    expect(areDeferredIpcHandlersRegistered()).toBe(false)

    const result = await ipcRegistry.invoke(
      MEDIA_DIMENSION_CHANNELS.probe,
      { sender: { id: 1 } },
      { source: 'file://%ZZ' }
    )
    expect(result).toBeNull()
    expect(areDeferredIpcHandlersRegistered()).toBe(true)
  })
})
