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
})
