import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const internalHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const quit = vi.fn()
  const fromWebContents = vi.fn()
  const send = vi.fn()
  return { ipcHandlers, internalHandlers, quit, fromWebContents, send }
})

vi.mock('electron', () => ({
  app: { quit: mocks.quit },
  BrowserWindow: { fromWebContents: mocks.fromWebContents },
  ipcMain: {
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.ipcHandlers.set(channel, handler)
    },
    handle: vi.fn()
  }
}))

vi.mock('main_renderer/config', () => ({
  isOsx: true,
  isLinux: false
}))

vi.mock('main_renderer/utils/internalIpc', () => ({
  onInternalChannel: (channel: string, handler: (...args: unknown[]) => unknown) => {
    mocks.internalHandlers.set(channel, handler)
  }
}))

vi.mock('main_renderer/filesystem/watcher', () => ({
  default: class {
    unwatchByWindowId = vi.fn()
    close = vi.fn()
    rewatchDirectories = vi.fn()
  },
  WATCHER_STABILITY_THRESHOLD: 1000,
  WATCHER_STABILITY_POLL_INTERVAL: 150
}))

vi.mock('main_renderer/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn()
}))

import WindowManager from 'main_renderer/app/windowManager'
import { WindowType } from 'main_renderer/windows/base'

const makeWindow = (id: number, type: (typeof WindowType)[keyof typeof WindowType]) => {
  const emitter = new EventEmitter()
  return Object.assign(emitter, {
    id,
    type,
    browserWindow: {
      id,
      webContents: { send: mocks.send },
      destroy: vi.fn()
    },
    destroy: vi.fn(),
    openTab: vi.fn(),
    getCandidateScores: vi.fn(() => [])
  })
}

const makeManager = () => {
  const appMenu = {
    has: vi.fn(() => true),
    addDefaultMenu: vi.fn(),
    setActiveWindow: vi.fn(),
    removeWindowMenu: vi.fn(),
    updateAlwaysOnTopMenu: vi.fn(),
    updateReopenClosedTabMenu: vi.fn()
  }
  const prefs = {
    getPreferredEol: () => 'lf',
    getAll: () => ({})
  }
  const bufferStore = { handleClose: vi.fn() }
  return new WindowManager(appMenu, prefs as never, bufferStore)
}

describe('WindowManager guards and non-mutating broadcasts (A-6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.ipcHandlers.clear()
    mocks.internalHandlers.clear()
  })

  it('does not call app.quit() on macOS when closing the last window via forceClose', () => {
    const manager = makeManager()
    const editor = makeWindow(1, WindowType.EDITOR)
    manager.add(editor as never)

    manager.forceClose(editor.browserWindow as never)
    expect(mocks.quit).not.toHaveBeenCalled()
  })

  it('ignores non-editor windows in mt::open-file IPC handler', () => {
    const manager = makeManager()
    const settings = makeWindow(2, WindowType.SETTINGS)
    manager.add(settings as never)
    mocks.fromWebContents.mockReturnValueOnce(settings.browserWindow)

    const openFileHandler = mocks.ipcHandlers.get('mt::open-file')
    expect(openFileHandler).toBeTypeOf('function')
    openFileHandler?.({ sender: {} }, '/tmp/note.md', {})
    expect(settings.openTab).not.toHaveBeenCalled()
  })

  it('finds the most recent editor window across multiple non-editor windows and handles no-editor findBestWindowToOpenIn', () => {
    const manager = makeManager()
    const editor = makeWindow(1, WindowType.EDITOR)
    const settings = makeWindow(2, WindowType.SETTINGS)
    const about = makeWindow(3, WindowType.SETTINGS)
    manager.add(editor as never)
    manager.add(settings as never)
    manager.add(about as never)
    manager.setActiveWindow(1)
    manager.setActiveWindow(2)
    manager.setActiveWindow(3)

    expect(manager.getActiveEditor()?.id).toBe(1)

    const noEditorManager = makeManager()
    noEditorManager.add(makeWindow(10, WindowType.SETTINGS) as never)
    noEditorManager.add(makeWindow(11, WindowType.SETTINGS) as never)
    expect(noEditorManager.findBestWindowToOpenIn(['/tmp/a.md'])).toEqual([
      { windowId: null, fileList: ['/tmp/a.md'] }
    ])
  })

  it('does not mutate the caller prefs object when stripping titleBarStyle before broadcast', () => {
    const manager = makeManager()
    const editor = makeWindow(1, WindowType.EDITOR)
    manager.add(editor as never)

    const broadcast = mocks.internalHandlers.get('broadcast-preferences-changed')
    expect(broadcast).toBeTypeOf('function')

    const prefs = { titleBarStyle: 'native', fontSize: 16 }
    broadcast?.(prefs)

    expect(prefs.titleBarStyle).toBe('native')
    expect(mocks.send).toHaveBeenCalledWith('mt::user-preference', { fontSize: 16 })
  })

  it('rejects mt::close-window from stale or missing windowGeneration when window has an active generation', async() => {
    const fsMod = await import('main_renderer/filesystem')
    const issued = fsMod.issueDocumentWriteWindowGeneration(1)
    try {
      const manager = makeManager()
      const editor = makeWindow(1, WindowType.EDITOR)
      manager.add(editor as never)
      const closeHandler = mocks.ipcHandlers.get('mt::close-window')
      expect(closeHandler).toBeTypeOf('function')

      // Missing generation must NOT close active editor window
      mocks.fromWebContents.mockReturnValueOnce(editor.browserWindow)
      closeHandler?.({ sender: {} })
      expect(editor.destroy).not.toHaveBeenCalled()
      expect(editor.browserWindow.destroy).not.toHaveBeenCalled()

      // Stale generation from before reload must NOT close reloaded window
      mocks.fromWebContents.mockReturnValueOnce(editor.browserWindow)
      closeHandler?.({ sender: {} }, { windowGeneration: issued.windowGeneration - 1 })
      expect(editor.destroy).not.toHaveBeenCalled()
      expect(editor.browserWindow.destroy).not.toHaveBeenCalled()

      // Current generation closes cleanly via wrapper destroy()
      mocks.fromWebContents.mockReturnValueOnce(editor.browserWindow)
      closeHandler?.({ sender: {} }, { windowGeneration: issued.windowGeneration })
      expect(editor.destroy).toHaveBeenCalledTimes(1)
    } finally {
      fsMod.retireDocumentWriteWindow(1)
    }
  })
})
