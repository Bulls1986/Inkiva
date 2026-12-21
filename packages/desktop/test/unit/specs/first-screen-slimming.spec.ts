import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp/inkiva-test'), getVersion: vi.fn(() => '0.16.0') },
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn(), getAllWindows: vi.fn(() => []) },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  shell: { openExternal: vi.fn() }
}))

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
})

describe('PR-B main process IPC split and deferred cold-start contract', () => {
  it('splits registerCoreIpcHandlers from registerDeferredIpcHandlers without static heavy module imports', () => {
    const ipcIndex = readDesktop('src/main/ipc/index.ts')
    expect(ipcIndex).toContain('export const registerCoreIpcHandlers')
    expect(ipcIndex).toContain('export const registerDeferredIpcHandlers')
    expect(ipcIndex).toContain('runWithDeferredIpcGate')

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

  it('queues early deferred IPC calls behind the Promise readiness gate until ready', async() => {
    const { runWithDeferredIpcGate } = await import('main_renderer/ipc')
    const events: string[] = []
    let releaseGate!: () => void
    const gatePromise = new Promise<void>((resolve) => {
      releaseGate = resolve
    })

    const pending = runWithDeferredIpcGate(
      () => {
        events.push('op-executed')
        return 'ok'
      },
      () => gatePromise
    )

    await Promise.resolve()
    expect(events).toEqual([])

    events.push('deferred-ready')
    releaseGate()
    await expect(pending).resolves.toBe('ok')
    expect(events).toEqual(['deferred-ready', 'op-executed'])
  })
})
