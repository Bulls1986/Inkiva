import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const loadQueue = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const loadMarkdownFile = vi.fn((filePath: string) => new Promise((resolve, reject) => {
    loadQueue.set(filePath, { resolve, reject })
  }))
  return { loadQueue, loadMarkdownFile }
})

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => '/tmp', getName: () => 'Inkiva' },
  BrowserWindow: class {
    id = 1
    isDestroyed = () => false
    webContents = { id: 1, send: vi.fn(), isDestroyed: () => false }
  },
  ipcMain: { on: vi.fn(), handle: vi.fn(), emit: vi.fn() }
}))
vi.mock('main_renderer/filesystem/markdown', () => ({
  loadMarkdownFile: mocks.loadMarkdownFile
}))
vi.mock('main_renderer/filesystem', () => ({
  getActiveDocumentWriteWindowGeneration: () => 1,
  getDocumentFileCommitVersion: () => 1,
  issueDocumentWriteWindowGeneration: () => 1,
  isDocumentWriteGenerationActive: () => true,
  retireDocumentWriteScope: () => true,
  retireDocumentWriteWindow: vi.fn()
}))

import EditorWindow from 'main_renderer/windows/editor'
import { WindowLifecycle } from 'main_renderer/windows/base'

describe('Problem 2A P2-3: in-flight openTabs merges latest activation intent', () => {
  beforeEach(() => {
    mocks.loadQueue.clear()
    mocks.loadMarkdownFile.mockClear()
  })

  it('batch open A (selected) + B (background), then drop B (selected) before read completes activates B instead of A', async() => {
    const sent: Array<unknown[]> = []
    const accessor = {
      preferences: {
        getPreferredEol: () => 'lf',
        getAll: () => ({
          autoGuessEncoding: true,
          trimTrailingNewline: 2,
          autoNormalizeLineEndings: false
        })
      },
      menu: {
        addRecentlyUsedDocument: vi.fn()
      }
    }
    const win = new EditorWindow(accessor as never)
    ;(win as unknown as {
      lifecycle: number
      browserWindow: { isDestroyed: () => boolean; webContents: { send: (...args: unknown[]) => void } }
    }).lifecycle = WindowLifecycle.READY
    ;(win as unknown as {
      browserWindow: { isDestroyed: () => boolean; webContents: { send: (...args: unknown[]) => void } }
    }).browserWindow = {
      isDestroyed: () => false,
      webContents: {
        send: (...args: unknown[]) => {
          sent.push(args)
        }
      }
    }

    const fileA = '/repo/a.md'
    const fileB = '/repo/b.md'

    // Batch open A (selected=true), B (selected=false)
    win.openTabs([
      { filePath: fileA, selected: true, options: {} },
      { filePath: fileB, selected: false, options: {} }
    ])
    // Before either load resolves, user drops/opens B (selected=true)
    win.openTabs([{ filePath: fileB, selected: true, options: {} }])

    // Resolve A first, then B
    mocks.loadQueue.get(fileA)!.resolve({ pathname: fileA, filename: 'a.md', markdown: '# A\n' })
    await Promise.resolve()
    await Promise.resolve()
    mocks.loadQueue.get(fileB)!.resolve({ pathname: fileB, filename: 'b.md', markdown: '# B\n' })
    await Promise.resolve()
    await Promise.resolve()

    const opens = sent.filter((call) => call[0] === 'mt::open-new-tab')
    expect(opens.length).toBe(2)
    const openA = opens.find((c) => (c[1] as { pathname: string }).pathname === fileA)
    const openB = opens.find((c) => (c[1] as { pathname: string }).pathname === fileB)
    expect(openA?.[3]).toBe(false)
    expect(openB?.[3]).toBe(true)
  })

  function createReadyWindow() {
    const sent: Array<unknown[]> = []
    const accessor = {
      preferences: {
        getPreferredEol: () => 'lf',
        getAll: () => ({
          autoGuessEncoding: true,
          trimTrailingNewline: 2,
          autoNormalizeLineEndings: false
        })
      },
      menu: {
        addRecentlyUsedDocument: vi.fn()
      }
    }
    const win = new EditorWindow(accessor as never)
    ;(win as unknown as {
      lifecycle: number
      browserWindow: { isDestroyed: () => boolean; reload: () => void; destroy: () => void; webContents: { send: (...args: unknown[]) => void } }
    }).lifecycle = WindowLifecycle.READY
    ;(win as unknown as {
      browserWindow: { isDestroyed: () => boolean; reload: () => void; destroy: () => void; webContents: { send: (...args: unknown[]) => void } }
    }).browserWindow = {
      isDestroyed: () => false,
      reload: vi.fn(),
      destroy: vi.fn(),
      webContents: {
        send: (...args: unknown[]) => {
          sent.push(args)
        }
      }
    }
    return { win, sent }
  }

  it('Round 2 P2-3a: B finishing before A after batch open A+B and drop B keeps B selected and A background', async() => {
    const { win, sent } = createReadyWindow()
    const fileA = '/repo/a.md'
    const fileB = '/repo/b.md'

    win.openTabs([
      { filePath: fileA, selected: true, options: {} },
      { filePath: fileB, selected: false, options: {} }
    ])
    win.openTabs([{ filePath: fileB, selected: true, options: {} }])

    // Resolve B FIRST, then A
    mocks.loadQueue.get(fileB)!.resolve({ pathname: fileB, filename: 'b.md', markdown: '# B\n' })
    await Promise.resolve()
    await Promise.resolve()
    mocks.loadQueue.get(fileA)!.resolve({ pathname: fileA, filename: 'a.md', markdown: '# A\n' })
    await Promise.resolve()
    await Promise.resolve()

    const opens = sent.filter((call) => call[0] === 'mt::open-new-tab')
    expect(opens.length).toBe(2)
    expect((opens[0][1] as { pathname: string }).pathname).toBe(fileB)
    expect(opens[0][3]).toBe(true)
    expect((opens[1][1] as { pathname: string }).pathname).toBe(fileA)
    expect(opens[1][3]).toBe(false)
  })

  it('Round 2 P2-3b: switching to already-opened C while A is in-flight prevents A from stealing focus', async() => {
    const { win, sent } = createReadyWindow()
    const fileA = '/repo/a.md'
    const fileC = '/repo/c.md'
    ;(win as unknown as { _openedFiles: string[] })._openedFiles = [fileC]

    win.openTabs([{ filePath: fileA, selected: true, options: {} }])
    win.openTabs([{ filePath: fileC, selected: true, options: {} }])

    mocks.loadQueue.get(fileA)!.resolve({ pathname: fileA, filename: 'a.md', markdown: '# A\n' })
    await Promise.resolve()
    await Promise.resolve()

    const switchCalls = sent.filter((call) => call[0] === 'mt::switch-tab-by-file_path')
    expect(switchCalls.length).toBe(1)
    expect(switchCalls[0][1]).toBe(fileC)
    const opens = sent.filter((call) => call[0] === 'mt::open-new-tab')
    expect(opens.length).toBe(1)
    expect(opens[0][3]).toBe(false)
  })

  it('Round 2 P2-3c: plain drop of A after link-opening A still selects A without stale fragment', async() => {
    const { win, sent } = createReadyWindow()
    const fileA = '/repo/a.md'

    win.openTabs([{ filePath: fileA, selected: true, options: { navigationFragment: 'sec-1' } }])
    win.openTabs([{ filePath: fileA, selected: true, options: {} }])

    mocks.loadQueue.get(fileA)!.resolve({ pathname: fileA, filename: 'a.md', markdown: '# A\n' })
    await Promise.resolve()
    await Promise.resolve()

    const opens = sent.filter((call) => call[0] === 'mt::open-new-tab')
    expect(opens.length).toBe(1)
    expect(opens[0][3]).toBe(true)
    expect((opens[0][2] as { navigationFragment?: string }).navigationFragment).toBeUndefined()
  })

  it('Round 2 P2-3d: reload and destroy clear in-flight selection intent maps and ignore stale resolutions', async() => {
    const { win, sent } = createReadyWindow()
    const fileA = '/repo/a.md'
    win.openTabs([{ filePath: fileA, selected: true, options: {} }])

    win.reload()
    const intentsAfterReload = win as unknown as {
      _openingSelectedIntents?: Map<string, unknown>
      _openingSelectionIntents?: Map<string, unknown>
    }
    const activeMapReload = intentsAfterReload._openingSelectionIntents ?? intentsAfterReload._openingSelectedIntents
    expect(activeMapReload?.size).toBe(0)

    mocks.loadQueue.get(fileA)!.resolve({ pathname: fileA, filename: 'a.md', markdown: '# A\n' })
    await Promise.resolve()
    await Promise.resolve()
    expect(sent.filter((c) => c[0] === 'mt::open-new-tab').length).toBe(0)

    // Destroy also clears immediately
    const { win: win2 } = createReadyWindow()
    win2.openTabs([{ filePath: '/repo/b.md', selected: true, options: {} }])
    win2.destroy()
    const intentsAfterDestroy = win2 as unknown as {
      _openingSelectedIntents?: Map<string, unknown>
      _openingSelectionIntents?: Map<string, unknown>
    }
    const activeMapDestroy = intentsAfterDestroy._openingSelectionIntents ?? intentsAfterDestroy._openingSelectedIntents
    expect(activeMapDestroy?.size).toBe(0)
  })

  it.each([
    ['A-then-B', ['/repo/a.md', '/repo/b.md']],
    ['B-then-A', ['/repo/b.md', '/repo/a.md']]
  ])('Round-4 P2: pending queue resolves latest selected intent dynamically (%s) with zero leaked intents', async(_label, resolveOrder) => {
    const { win, sent } = createReadyWindow()
    const internal = win as unknown as {
      lifecycle: number
      _openingSelectionIntents: Map<string, unknown>
      _doOpenFilesToOpen: () => void
    }
    internal.lifecycle = WindowLifecycle.LOADING

    const fileA = '/repo/a.md'
    const fileB = '/repo/b.md'

    win.openTabs([
      { filePath: fileA, selected: true, options: {} },
      { filePath: fileB, selected: false, options: {} }
    ])

    // Both reads finish while window is still LOADING (queued into _filesToOpen)
    for (const p of resolveOrder) {
      mocks.loadQueue.get(p)!.resolve({ pathname: p, filename: p.split('/').pop(), markdown: `# ${p}\n` })
      await Promise.resolve()
      await Promise.resolve()
    }

    // Re-open B with selected=true while both are queued waiting for READY
    win.openTabs([{ filePath: fileB, selected: true, options: {} }])

    // Transition to READY and flush pending queue
    internal.lifecycle = WindowLifecycle.READY
    internal._doOpenFilesToOpen()

    const opens = sent.filter((call) => call[0] === 'mt::open-new-tab')
    expect(opens.length).toBe(2)
    const openA = opens.find((c) => (c[1] as { pathname: string }).pathname === fileA)
    const openB = opens.find((c) => (c[1] as { pathname: string }).pathname === fileB)
    expect(openA?.[3]).toBe(false)
    expect(openB?.[3]).toBe(true)
    expect(internal._openingSelectionIntents.size).toBe(0)
  })
})
