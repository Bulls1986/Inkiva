import { beforeEach, describe, expect, it, vi } from 'vitest'

const listeners = new Map<string, (...args: unknown[]) => unknown>()
const emitSpy = vi.fn()
const sendSpy = vi.fn()
const showMessageBoxSpy = vi.fn()
const showSaveDialogSpy = vi.fn()
const writeMarkdownFileSpy = vi.fn(async() => undefined)

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  BrowserWindow: {
    fromWebContents: () => ({ id: 7, webContents: { send: sendSpy } })
  },
  dialog: {
    showMessageBox: showMessageBoxSpy,
    showSaveDialog: showSaveDialogSpy
  },
  shell: {},
  ipcMain: {
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      listeners.set(channel, handler)
    },
    emit: emitSpy,
    handle: vi.fn()
  }
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

vi.mock('main_renderer/menu/actions/inkiva', () => ({ userSetting: vi.fn() }))
vi.mock('main_renderer/menu/actions/view', () => ({ showTabBar: vi.fn() }))
vi.mock('main_renderer/filesystem', () => ({
  WriteFileConflictError: class WriteFileConflictError extends Error {},
  WritePathOpSupersededError: class WritePathOpSupersededError extends Error {},
  applyCommittedAssetRelocations: vi.fn((input: { markdown: string }) => ({ markdown: input.markdown, rewrittenCount: 0 })),
  getAssetRelocationVersion: vi.fn(() => 0),
  getDocumentFileCommitVersion: vi.fn(() => 0),
  isDocumentFileVersionConflict: vi.fn(() => false),
  isDocumentTabWriteRetired: vi.fn(() => false),
  recordDocumentFileCommit: vi.fn(() => 1),
  getDocumentWriteScope: vi.fn((winId: number, tabId: string) => `win:${winId}:g:1:tab:${tabId}`),
  resolveBoundDocumentWriteScope: vi.fn((winId: number, tabId: string, meta?: { windowGeneration?: number; tabInstanceId?: string }) =>
    meta?.windowGeneration && meta?.tabInstanceId
      ? `win:${winId}:g:${meta.windowGeneration}:inst:${meta.tabInstanceId}:tab:${tabId}`
      : null
  ),
  isDocumentWriteGenerationActive: vi.fn((_winId: number, gen?: number) => gen === 1),
  isDocumentWriteScopeRetired: vi.fn(() => false),
  getCommittedDocumentPath: vi.fn(() => undefined),
  isDocumentPathMutationActive: vi.fn(() => false),
  isDocumentPathOpStale: vi.fn(() => false),
  tryCommitDocumentPathOp: vi.fn(() => true),
  waitForActiveDocumentPathMutations: vi.fn(async() => undefined),
  runExclusiveDocumentPathMutation: vi.fn(
    async(_winId: number, _tabId: string, _meta: unknown, task: () => Promise<unknown>) => task()
  ),
  normalizeAndResolvePath: vi.fn((p: string) => p),
  writeFile: vi.fn(async() => undefined)
}))
vi.mock('main_renderer/filesystem/markdown', () => ({
  writeMarkdownFile: writeMarkdownFileSpy,
  encodeMarkdownBuffer: vi.fn((content: string) => Buffer.from(content, 'utf8'))
}))
vi.mock('main_renderer/utils', () => ({
  getPath: vi.fn(() => '/tmp'),
  getRecommendTitleFromMarkdownString: vi.fn(() => 'Draft')
}))
vi.mock('main_renderer/utils/pandoc', () => ({ default: {} }))
vi.mock('main_renderer/i18n', () => ({ t: (k: string) => k }))

await import('main_renderer/menu/actions/file')

const makeUnsavedFile = (overrides: Record<string, unknown> = {}) => ({
  id: 'tab-1',
  filename: 'note.md',
  pathname: '/tmp/note.md',
  markdown: '# Unsaved edit',
  options: {
    encoding: { encoding: 'utf8', isBom: false },
    lineEnding: 'lf',
    adjustLineEndingOnSave: false,
    trimTrailingNewline: 2
  },
  defaultPath: '/tmp',
  revision: 3,
  writeMeta: { windowGeneration: 1, tabInstanceId: 'w7-g1-t1', requestId: 'req-1' },
  ...overrides
})

describe('mt::close-window-confirm main-process handshake', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends mt::discard-and-close-window instead of force-closing on discard', async() => {
    const handler = listeners.get('mt::close-window-confirm')
    expect(handler).toBeTypeOf('function')
    // Button index 2 is discardChanges; second confirmation dialog button 0 confirms discard.
    showMessageBoxSpy
      .mockResolvedValueOnce({ response: 2 })
      .mockResolvedValueOnce({ response: 0 })

    const unsaved = [
      makeUnsavedFile({ id: 'dirty-1', pathname: '/tmp/a.md' }),
      makeUnsavedFile({ id: 'dirty-2', pathname: '' })
    ]
    await handler?.({ sender: {} }, unsaved)

    expect(sendSpy).toHaveBeenCalledWith(
      'mt::discard-and-close-window',
      ['dirty-1', 'dirty-2'],
      expect.objectContaining({ windowGeneration: 1 })
    )
    expect(emitSpy).not.toHaveBeenCalledWith('window-close-by-id', 7)
  })

  it('sends mt::flush-saved-and-close-window with confirmed metadata after all saves succeed', async() => {
    const handler = listeners.get('mt::close-window-confirm')
    expect(handler).toBeTypeOf('function')
    // Button index 0 is save
    showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
    showSaveDialogSpy.mockResolvedValueOnce({ filePath: '/tmp/saved-new.md', canceled: false })

    const unsaved = [
      makeUnsavedFile({ id: 'existing-1', pathname: '/tmp/existing.md', revision: 4 }),
      makeUnsavedFile({ id: 'untitled-1', pathname: '', filename: 'Untitled-1', revision: 2 })
    ]
    await handler?.({ sender: {} }, unsaved, 'close-win-1')
    await vi.waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith(
        'mt::flush-saved-and-close-window',
        [
          expect.objectContaining({ id: 'existing-1', revision: 4, windowGeneration: 1 }),
          expect.objectContaining({
            id: 'untitled-1',
            pathname: '/tmp/saved-new.md',
            filename: 'saved-new.md',
            revision: 2,
            windowGeneration: 1
          })
        ],
        expect.objectContaining({ windowGeneration: 1, requestId: 'close-win-1' })
      )
    })

    expect(emitSpy).not.toHaveBeenCalledWith('window-close-by-id', 7)
  })

  it('keeps the window open when Save As is canceled during close confirmation', async() => {
    const handler = listeners.get('mt::close-window-confirm')
    expect(handler).toBeTypeOf('function')
    showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
    showSaveDialogSpy.mockResolvedValueOnce({ filePath: '', canceled: true })

    await handler?.({ sender: {} }, [makeUnsavedFile({ id: 'untitled-1', pathname: '' })])
    await Promise.resolve()
    await Promise.resolve()

    expect(sendSpy).not.toHaveBeenCalledWith('mt::flush-saved-and-close-window', expect.anything(), expect.anything())
    expect(emitSpy).not.toHaveBeenCalledWith('window-close-by-id', 7)
  })

  it('rejects mt::close-window-confirm from a stale windowGeneration without dialog, write, or close', async() => {
    const handler = listeners.get('mt::close-window-confirm')
    expect(handler).toBeTypeOf('function')

    await handler?.(
      { sender: {} },
      [makeUnsavedFile({ id: 'old-tab', writeMeta: { windowGeneration: 99, tabInstanceId: 'w7-g99-t1', requestId: 'old-1' } })],
      'old-close'
    )

    expect(showMessageBoxSpy).not.toHaveBeenCalled()
    expect(writeMarkdownFileSpy).not.toHaveBeenCalled()
    expect(sendSpy).not.toHaveBeenCalled()
  })

  it('aborts mt::close-window-confirm after dialog when window reloaded mid-await', async() => {
    const fsMock = await import('main_renderer/filesystem')
    const isActiveMock = vi.mocked(fsMock.isDocumentWriteGenerationActive)
    isActiveMock.mockImplementationOnce(() => true).mockImplementationOnce(() => false)

    const handler = listeners.get('mt::close-window-confirm')
    expect(handler).toBeTypeOf('function')
    showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })

    await handler?.({ sender: {} }, [makeUnsavedFile({ id: 'tab-mid-reload' })], 'close-mid-reload')

    expect(showMessageBoxSpy).toHaveBeenCalledTimes(1)
    expect(writeMarkdownFileSpy).not.toHaveBeenCalled()
    expect(sendSpy).not.toHaveBeenCalled()
  })
})
