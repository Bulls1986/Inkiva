import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const noop = () => {}
  const eventEmitter = {
    on: noop,
    once: noop,
    off: noop,
    removeListener: noop,
    emit: noop,
    handle: noop,
    removeHandler: noop
  }
  return {
    app: {
      ...eventEmitter,
      isPackaged: false,
      getPath: () => tmpdir(),
      getVersion: () => '0.0.0',
      getName: () => 'Inkiva',
      getLocale: () => 'en-US',
      requestSingleInstanceLock: () => true,
      dock: { setMenu: noop }
    },
    BrowserWindow: Object.assign(
      class MockBrowserWindow {},
      {
        getAllWindows: () => [],
        fromWebContents: () => null
      }
    ),
    clipboard: { readText: () => '', writeText: noop, readImage: () => ({ isEmpty: () => true }) },
    dialog: { showMessageBox: async() => ({ response: 0 }), showOpenDialog: async() => ({ canceled: true, filePaths: [] }) },
    nativeTheme: { ...eventEmitter, shouldUseDarkColors: false, themeSource: 'system' },
    session: { defaultSession: { webRequest: { onBeforeRequest: noop, onHeadersReceived: noop } } },
    shell: { openExternal: async() => {}, trashItem: async() => {} },
    ipcMain: { ...eventEmitter },
    webContents: { getAllWebContents: () => [], fromId: () => null },
    Menu: Object.assign(
      class MockMenu {},
      { buildFromTemplate: () => ({}), setApplicationMenu: noop, getApplicationMenu: () => null }
    ),
    MenuItem: class MockMenuItem {},
    screen: { ...eventEmitter, getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 } }) },
    protocol: { registerSchemesAsPrivileged: noop, handle: noop },
    globalShortcut: { register: () => true, unregister: noop, unregisterAll: noop },
    powerMonitor: { ...eventEmitter },
    safeStorage: { isEncryptionAvailable: () => false }
  }
})

vi.mock('electron-log', () => ({
  default: {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
    verbose: () => {},
    transports: { file: { level: 'info' }, console: { level: 'info' } }
  }
}))

import { resolveLiveTabTargetFromWindows } from '../../../src/main/app/index'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('M3-Stream B-3a: _resolveLiveTabTarget symlink normalization', () => {
  it('matches an EditorWindow whose cached path is a symlink pointing to fileReal', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'inkiva-symlink-'))
    tempDirs.push(root)

    const realDir = path.join(root, 'real-docs')
    const linkDir = path.join(root, 'link-docs')
    const realFile = path.join(realDir, 'note.md')
    const linkFile = path.join(linkDir, 'note.md')

    mkdirSync(realDir, { recursive: true })
    writeFileSync(realFile, '# Real\n', 'utf8')
    symlinkSync(realDir, linkDir)

    const canonicalReal = realpathSync.native(realFile)
    const wc = {
      id: 42,
      isDestroyed: () => false,
      send: () => {},
      once: () => {},
      removeListener: () => {}
    }
    const fakeEditorWindow = {
      id: 7,
      browserWindow: { isDestroyed: () => false, webContents: wc },
      _openedFiles: [linkFile]
    }
    const windowManager = {
      findEditorWindowWithPath: () => undefined,
      getWindowsByType: () => [{ id: 7, win: fakeEditorWindow }]
    }

    const hit = resolveLiveTabTargetFromWindows(windowManager, canonicalReal)
    expect(hit).toEqual({ windowId: 7, webContents: wc })
  })

  it('falls back to original path when realpath fails for missing files', () => {
    const missing = '/nonexistent/inkiva-missing-12345/doc.md'
    const wc = {
      id: 9,
      isDestroyed: () => false,
      send: () => {},
      once: () => {},
      removeListener: () => {}
    }
    const fakeEditorWindow = {
      id: 3,
      browserWindow: { isDestroyed: () => false, webContents: wc },
      _openedFiles: [missing]
    }
    const windowManager = {
      findEditorWindowWithPath: () => undefined,
      getWindowsByType: () => [{ id: 3, win: fakeEditorWindow }]
    }

    expect(resolveLiveTabTargetFromWindows(windowManager, missing)).toEqual({
      windowId: 3,
      webContents: wc
    })
  })
})
