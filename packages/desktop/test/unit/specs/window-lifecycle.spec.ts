import { describe, expect, it, vi } from 'vitest'

const testDoubles = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void

  class FakeEventEmitter {
    private readonly listeners = new Map<string, Set<Listener>>()

    on(event: string, listener: Listener): this {
      const listeners = this.listeners.get(event) ?? new Set<Listener>()
      listeners.add(listener)
      this.listeners.set(event, listeners)
      return this
    }

    once(event: string, listener: Listener): this {
      const wrapped: Listener = (...args) => {
        this.removeListener(event, wrapped)
        listener(...args)
      }
      return this.on(event, wrapped)
    }

    removeListener(event: string, listener: Listener): this {
      this.listeners.get(event)?.delete(listener)
      return this
    }

    listenerCount(event: string): number {
      return this.listeners.get(event)?.size ?? 0
    }

    emit(event: string, ...args: unknown[]): boolean {
      const listeners = [...(this.listeners.get(event) ?? [])]
      for (const listener of listeners) listener(...args)
      return listeners.length > 0
    }
  }

  class FakeWebContents extends FakeEventEmitter {
    public readonly send = vi.fn()
    public readonly setIgnoreMenuShortcuts = vi.fn()

    emitIpcMessage(channel: string): void {
      this.emit('ipc-message', { sender: this }, channel)
    }
  }

  class FakeBrowserWindow extends FakeEventEmitter {
    private static nextId = 1
    private readonly rendererWebContents = new FakeWebContents()
    private destroyed = false

    public readonly id = FakeBrowserWindow.nextId++
    public readonly loadURL = vi.fn(async() => {})
    public readonly reload = vi.fn()
    public readonly setSheetOffset = vi.fn()

    get webContents(): FakeWebContents {
      if (this.destroyed) throw new Error('Object has been destroyed')
      return this.rendererWebContents
    }

    isDestroyed(): boolean {
      return this.destroyed
    }

    isVisible(): boolean {
      return false
    }

    isMinimized(): boolean {
      return false
    }

    show(): void {}

    focus(): void {}

    moveTop(): void {}

    destroy(): void {
      this.destroyed = true
      this.rendererWebContents.emit('destroyed')
      this.emit('closed')
    }
  }

  return {
    FakeBrowserWindow,
    FakeWebContents,
    dialog: { showMessageBox: vi.fn() },
    ipcMain: new FakeEventEmitter(),
    screen: {
      getPrimaryDisplay: vi.fn(() => ({
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1080 }
      })),
      getAllDisplays: vi.fn(() => []),
      getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 }))
    }
  }
})

vi.mock('electron', () => ({
  BrowserWindow: testDoubles.FakeBrowserWindow,
  dialog: testDoubles.dialog,
  ipcMain: testDoubles.ipcMain,
  screen: testDoubles.screen
}))
vi.mock('electron-log', () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))
vi.mock('electron-window-state', () => ({
  default: vi.fn(() => ({
    x: 0,
    y: 0,
    width: 1200,
    height: 800,
    manage: vi.fn()
  }))
}))
vi.mock('common/filesystem/paths', () => ({
  isChildOfDirectory: vi.fn(() => false),
  isSamePathSync: vi.fn(() => false)
}))
vi.mock('main_renderer/contextMenu/editor', () => ({ showEditorContextMenu: vi.fn() }))
vi.mock('main_renderer/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn(),
  encodeMarkdownBuffer: vi.fn((content: string) => Buffer.from(content, 'utf8'))
}))
vi.mock('main_renderer/spellchecker', () => ({
  attachSpellcheckerSessionEvents: vi.fn(),
  setSpellCheckerLanguages: vi.fn(() => ['en-US']),
  switchLanguage: vi.fn()
}))

import { loadMarkdownFile } from 'main_renderer/filesystem/markdown'
import EditorWindow from 'main_renderer/windows/editor'
import { WindowLifecycle } from 'main_renderer/windows/base'

const createAccessor = (): Record<string, unknown> => ({
  env: {
    debug: false,
    disableSpellcheck: false,
    paths: { userDataPath: '/tmp/inkiva-test' }
  },
  preferences: {
    getAll: () => ({
      codeFontFamily: '',
      codeFontSize: 14,
      hideScrollbar: false,
      restoreLayoutState: false,
      sideBarVisibility: true,
      sourceCodeModeEnabled: false,
      spellcheckerEnabled: false,
      tabBarVisibility: true,
      theme: 'default',
      titleBarStyle: 'default'
    }),
    getItem: vi.fn(),
    getPreferredEol: () => 'lf'
  },
  editorBufferStore: {
    getUnUsedBufferUUID: () => 'test-buffer'
  },
  menu: {
    addEditorMenu: vi.fn(),
    updateLineEndingMenu: vi.fn()
  }
})

describe('editor window lifecycle', () => {
  it('does not access BrowserWindow.webContents after a forced destroy', () => {
    const editor = new EditorWindow(createAccessor() as never)
    editor.createWindow()

    expect(() => editor.destroy()).not.toThrow()
  })

  it('emits renderer-ready before editor-interactive and gates interactive on document-editable', () => {
    const editor = new EditorWindow(createAccessor() as never)
    const rendererReady = vi.fn()
    const interactive = vi.fn()
    editor.on('window-renderer-ready', rendererReady)
    editor.on('window-interactive', interactive)
    editor.createWindow()

    const browserWindow = editor.browserWindow as unknown as {
      webContents: InstanceType<typeof testDoubles.FakeWebContents>
    }
    browserWindow.webContents.emitIpcMessage('mt::window-initialized')
    browserWindow.webContents.emitIpcMessage('mt::window-initialized')

    expect(rendererReady).toHaveBeenCalledTimes(2)
    expect(interactive).not.toHaveBeenCalled()

    browserWindow.webContents.emitIpcMessage('mt::document-editable')
    browserWindow.webContents.emitIpcMessage('mt::document-editable')

    expect(interactive).toHaveBeenCalledOnce()
  })

  it('waits for did-finish-load when mt::window-preload-ready arrives first', () => {
    const editor = new EditorWindow(createAccessor() as never)
    const windowReady = vi.fn()
    editor.on('window-ready', windowReady)
    editor.createWindow()

    const browserWindow = editor.browserWindow as unknown as {
      webContents: InstanceType<typeof testDoubles.FakeWebContents>
    }
    const getBootstrapCalls = (): unknown[][] =>
      browserWindow.webContents.send.mock.calls.filter(
        ([channel]) => channel === 'mt::bootstrap-editor'
      )

    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    expect(editor.lifecycle).toBe(WindowLifecycle.LOADING)
    expect(windowReady).not.toHaveBeenCalled()
    expect(getBootstrapCalls()).toHaveLength(0)

    browserWindow.webContents.emit('did-finish-load')
    expect(editor.lifecycle).toBe(WindowLifecycle.READY)
    expect(windowReady).toHaveBeenCalledOnce()
    expect(getBootstrapCalls()).toHaveLength(1)
  })

  it('waits for mt::window-preload-ready when did-finish-load fires first', () => {
    const editor = new EditorWindow(createAccessor() as never)
    const windowReady = vi.fn()
    editor.on('window-ready', windowReady)
    editor.createWindow()

    const browserWindow = editor.browserWindow as unknown as {
      webContents: InstanceType<typeof testDoubles.FakeWebContents>
    }
    const getBootstrapCalls = (): unknown[][] =>
      browserWindow.webContents.send.mock.calls.filter(
        ([channel]) => channel === 'mt::bootstrap-editor'
      )

    browserWindow.webContents.emit('did-finish-load')
    expect(editor.lifecycle).toBe(WindowLifecycle.LOADING)
    expect(windowReady).not.toHaveBeenCalled()
    expect(getBootstrapCalls()).toHaveLength(0)

    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    expect(editor.lifecycle).toBe(WindowLifecycle.READY)
    expect(windowReady).toHaveBeenCalledOnce()
    expect(getBootstrapCalls()).toHaveLength(1)

    // Duplicate signals in the same round must not re-bootstrap.
    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    browserWindow.webContents.emit('did-finish-load')
    expect(getBootstrapCalls()).toHaveLength(1)
  })

  it('resets preload and load barrier on reload without duplicating zoom-changed listeners', () => {
    const editor = new EditorWindow(createAccessor() as never)
    editor.createWindow()

    const browserWindow = editor.browserWindow as unknown as {
      reload: ReturnType<typeof vi.fn>
      webContents: InstanceType<typeof testDoubles.FakeWebContents>
    }
    const getBootstrapCalls = (): unknown[][] =>
      browserWindow.webContents.send.mock.calls.filter(
        ([channel]) => channel === 'mt::bootstrap-editor'
      )

    browserWindow.webContents.emit('did-finish-load')
    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    expect(getBootstrapCalls()).toHaveLength(1)
    expect(browserWindow.webContents.listenerCount('zoom-changed')).toBe(1)

    editor.reload()
    expect(browserWindow.reload).toHaveBeenCalledOnce()
    expect(editor.lifecycle).toBe(WindowLifecycle.LOADING)
    expect(getBootstrapCalls()).toHaveLength(1)

    // Post-reload reverse order: did-finish-load before preload-ready.
    browserWindow.webContents.emit('did-finish-load')
    expect(editor.lifecycle).toBe(WindowLifecycle.LOADING)
    expect(getBootstrapCalls()).toHaveLength(1)

    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    expect(editor.lifecycle).toBe(WindowLifecycle.READY)
    expect(getBootstrapCalls()).toHaveLength(2)
    expect(getBootstrapCalls()[1]?.[1]).toMatchObject({
      addBlankTab: true,
      markdownList: []
    })
    expect(browserWindow.webContents.listenerCount('zoom-changed')).toBe(1)
  })

  it('includes openFilesReadOnlyByDefault in initial and reload bootstrap payloads for CLI opens', () => {
    vi.mocked(loadMarkdownFile).mockResolvedValue({
      pathname: '/tmp/cli-doc.md',
      filename: 'cli-doc.md',
      markdown: '# CLI\n',
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      trimTrailingNewline: 2,
      adjustLineEndingOnSave: false,
      isMixedLineEndings: false,
      isFileReadOnly: false,
      readOnlySource: 'none'
    } as never)
    const accessor = createAccessor()
    const prefs = accessor.preferences as { getAll: () => Record<string, unknown> }
    const origGetAll = prefs.getAll
    prefs.getAll = () => ({
      ...origGetAll(),
      openFilesReadOnlyByDefault: true
    })

    const editor = new EditorWindow(accessor as never)
    editor.createWindow(null, ['/tmp/cli-doc.md'])

    const browserWindow = editor.browserWindow as unknown as {
      webContents: InstanceType<typeof testDoubles.FakeWebContents>
    }
    const getBootstrapCalls = (): unknown[][] =>
      browserWindow.webContents.send.mock.calls.filter(
        ([channel]) => channel === 'mt::bootstrap-editor'
      )

    browserWindow.webContents.emit('did-finish-load')
    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    expect(getBootstrapCalls()[0]?.[1]).toMatchObject({
      openFilesReadOnlyByDefault: true
    })

    editor.reload()
    browserWindow.webContents.emit('did-finish-load')
    browserWindow.webContents.emitIpcMessage('mt::window-preload-ready')
    expect(getBootstrapCalls()[1]?.[1]).toMatchObject({
      openFilesReadOnlyByDefault: true
    })
  })

  it('deduplicates _openedFiles and preserves watcher when Save As overwrites another open tab', () => {
    const editor = new EditorWindow(createAccessor() as never)
    editor.createWindow(null, [])
    const emitSpy = vi.spyOn(testDoubles.ipcMain, 'emit')

    editor.addToOpenedFiles('/tmp/a.md')
    editor.addToOpenedFiles('/tmp/b.md')
    emitSpy.mockClear()

    // Simulate Save As from a.md overwriting already-open b.md
    editor.changeOpenedFilePath('/tmp/b.md', '/tmp/a.md')

    const openedFiles = (editor as unknown as { _openedFiles: string[] })._openedFiles
    expect(openedFiles).toEqual(['/tmp/b.md'])

    const watchCalls = emitSpy.mock.calls.filter(([event]) => event === 'watcher-watch-file')
    const unwatchCalls = emitSpy.mock.calls.filter(([event]) => event === 'watcher-unwatch-file')
    expect(watchCalls).toHaveLength(0)
    expect(unwatchCalls).toHaveLength(1)
    expect(unwatchCalls[0]?.[2]).toBe('/tmp/a.md')
  })
})
