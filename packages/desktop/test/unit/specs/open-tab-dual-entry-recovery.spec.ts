import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const internalHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const fromWebContents = vi.fn()
  return { ipcHandlers, internalHandlers, fromWebContents }
})

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => '/tmp', getName: () => 'Inkiva' },
  BrowserWindow: {
    fromWebContents: mocks.fromWebContents,
    getAllWindows: () => []
  },
  ipcMain: {
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.ipcHandlers.set(channel, handler)
    },
    handle: vi.fn(),
    emit: vi.fn()
  }
}))
vi.mock('main_renderer/utils/internalIpc', () => ({
  onInternalChannel: (channel: string, handler: (...args: unknown[]) => unknown) => {
    mocks.internalHandlers.set(channel, handler)
  }
}))
vi.mock('main_renderer/filesystem', () => ({
  getActiveDocumentWriteWindowGeneration: () => 1,
  getDocumentFileCommitVersion: () => 1,
  isDocumentWriteGenerationActive: () => true,
  retireDocumentWriteScope: () => true,
  retireDocumentWriteWindow: vi.fn()
}))
vi.mock('main_renderer/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn()
}))

import WindowManager from 'main_renderer/app/windowManager'
import { WindowType } from 'main_renderer/windows/base'
import { useEditorStore } from '@/store/editor'

function makeEditorWindow(id: number, openedPaths: string[] = []) {
  const openedSet = new Set(openedPaths.map((p) => p.toLowerCase()))
  const win = {
    id,
    type: WindowType.EDITOR,
    browserWindow: {
      id,
      isDestroyed: () => false,
      webContents: { id, send: vi.fn(), isDestroyed: () => false }
    },
    on: vi.fn(),
    once: vi.fn(),
    hasPath: vi.fn((p: string) => openedSet.has(p.toLowerCase())),
    removeFromOpenedFiles: vi.fn((p: string) => {
      openedSet.delete(p.toLowerCase())
    }),
    openTab: vi.fn(),
    getCandidateScores: vi.fn((fileList: string[]) =>
      fileList.map((f) => ({
        id,
        score: openedSet.has(f.toLowerCase()) ? -1 : 0
      }))
    ),
    bringToFront: vi.fn()
  }
  return win
}

function makeManager() {
  return new WindowManager(
    {
      addDefaultMenu: vi.fn(),
      has: () => true,
      setActiveWindow: vi.fn(),
      removeWindowMenu: vi.fn(),
      updateAlwaysOnTopMenu: vi.fn(),
      updateReopenClosedTabMenu: vi.fn()
    } as never,
    { getAll: () => ({}), getItem: () => undefined } as never,
    { handleClose: vi.fn() } as never
  )
}

describe('Problem 2A: open & drop dual-entry silent swallow recovery', () => {
  let sendMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    sendMock = vi.fn()
    const g = globalThis as unknown as { window?: Record<string, unknown> }
    g.window = {
      ...(g.window ?? {}),
      path,
      fileUtils: {
        isSamePathSync: (a?: string, b?: string) =>
          (a ?? '').toLowerCase() === (b ?? '').toLowerCase()
      },
      electron: {
        ipcRenderer: {
          on: vi.fn(),
          send: sendMock,
          invoke: vi.fn()
        }
      },
      inkiva: { env: { windowId: 1 } }
    }
  })

  it('SWITCH_TAB_BY_FILEPATH matches case-variant paths via isSamePathSync', () => {
    const editorStore = useEditorStore()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/sequence-diagrams.md',
        filename: 'sequence-diagrams.md',
        markdown: '# Seq 1\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: false
    })
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/other.md',
        filename: 'other.md',
        markdown: '# Other\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })

    expect(editorStore.currentFile?.pathname).toBe('/repo/other.md')
    editorStore.SWITCH_TAB_BY_FILEPATH('/repo/SEQUENCE-DIAGRAMS.md')
    expect(editorStore.currentFile?.pathname).toBe('/repo/sequence-diagrams.md')
    expect(sendMock).not.toHaveBeenCalledWith('mt::reopen-missing-tab', expect.anything())
  })

  it('SWITCH_TAB_BY_FILEPATH reconciles stale _openedFiles via mt::reopen-missing-tab instead of silently returning', () => {
    const editorStore = useEditorStore()
    editorStore.SWITCH_TAB_BY_FILEPATH('/repo/missing-stale.md', 'sd-03')
    expect(sendMock).toHaveBeenCalledWith('mt::reopen-missing-tab', {
      pathname: '/repo/missing-stale.md',
      navigationFragment: 'sd-03'
    })

    // Second miss for the exact same path must NOT loop indefinitely
    sendMock.mockClear()
    editorStore.SWITCH_TAB_BY_FILEPATH('/repo/missing-stale.md', 'sd-03')
    expect(sendMock).not.toHaveBeenCalledWith('mt::reopen-missing-tab', expect.anything())
  })

  it('findBestWindowToOpenIn routes already-open files to owning window instead of silently dropping (score=-1)', () => {
    const manager = makeManager()
    const win1 = makeEditorWindow(1, ['/repo/sequence-diagrams.md'])
    const win2 = makeEditorWindow(2, ['/repo/other.md'])
    manager.add(win1 as never)
    manager.add(win2 as never)
    manager.setActiveWindow(2)

    const result = manager.findBestWindowToOpenIn(['/repo/SEQUENCE-DIAGRAMS.md'])
    expect(result).toEqual([
      { windowId: 1, fileList: ['/repo/SEQUENCE-DIAGRAMS.md'] }
    ])
  })

  it('main mt::reopen-missing-tab removes stale _openedFiles and reopens only when path was registered', () => {
    const manager = makeManager()
    const win1 = makeEditorWindow(1, ['/repo/stale.md'])
    manager.add(win1 as never)
    mocks.fromWebContents.mockReturnValue(win1.browserWindow)

    const handler = mocks.ipcHandlers.get('mt::reopen-missing-tab')
    expect(handler).toBeTypeOf('function')

    // Unknown path not in _openedFiles must be ignored
    handler?.({ sender: win1.browserWindow.webContents }, { pathname: '/repo/unopened.md' })
    expect(win1.removeFromOpenedFiles).not.toHaveBeenCalled()
    expect(win1.openTab).not.toHaveBeenCalled()

    // Stale registered path must be removed and reopened
    handler?.({ sender: win1.browserWindow.webContents }, {
      pathname: '/repo/stale.md',
      navigationFragment: 'sd-02'
    })
    expect(win1.removeFromOpenedFiles).toHaveBeenCalledWith('/repo/stale.md')
    expect(win1.openTab).toHaveBeenCalledWith(
      '/repo/stale.md',
      { navigationFragment: 'sd-02' },
      true
    )
  })
})
