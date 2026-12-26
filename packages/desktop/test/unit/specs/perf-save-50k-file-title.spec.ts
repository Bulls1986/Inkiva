import { describe, expect, it, vi, beforeEach } from 'vitest'

const listeners = new Map<string, (...args: unknown[]) => unknown>()
const sendSpy = vi.fn()
const showSaveDialogSpy = vi.fn(async() => ({ filePath: '/tmp/chosen.md', canceled: false }))
const writeMarkdownFileSpy = vi.fn(async() => undefined)
const getRecommendTitleSpy = vi.fn(() => 'Extracted Title')

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  BrowserWindow: {
    fromWebContents: () => ({ id: 1, webContents: { send: sendSpy } })
  },
  dialog: { showSaveDialog: showSaveDialogSpy },
  shell: {},
  ipcMain: {
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      listeners.set(channel, handler)
    },
    emit: vi.fn(),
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
  isDocumentPathOpStale: vi.fn(() => false),
  tryCommitDocumentPathOp: vi.fn(() => true),
  isDocumentPathMutationActive: vi.fn(() => false),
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
  getRecommendTitleFromMarkdownString: getRecommendTitleSpy
}))
vi.mock('main_renderer/utils/pandoc', () => ({ default: {} }))
vi.mock('main_renderer/i18n', () => ({ t: (k: string) => k }))

const { saveUnsavedFilesForUpdate } = await import('main_renderer/menu/actions/file')

beforeEach(() => {
  vi.clearAllMocks()
})

describe('file save recommended title extraction deferral (RC-2)', () => {
  it('skips getRecommendTitleFromMarkdownString when pathname is already known', async() => {
    const handler = listeners.get('mt::response-file-save')
    expect(handler).toBeTypeOf('function')
    if (!handler) throw new Error('missing mt::response-file-save handler')

    await handler(
      { sender: {} },
      'tab-1',
      'existing.md',
      '/docs/existing.md',
      '# Heading\n\nBody',
      { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false, trimTrailingNewline: 2 },
      undefined,
      1,
      { windowGeneration: 1, tabInstanceId: 'w1-g1-t1', requestId: 'req-1' }
    )

    expect(writeMarkdownFileSpy).toHaveBeenCalledTimes(1)
    expect(getRecommendTitleSpy).not.toHaveBeenCalled()

    await saveUnsavedFilesForUpdate(
      { id: 1, webContents: { send: sendSpy } } as never,
      [{
        id: 'tab-1',
        filename: 'existing.md',
        pathname: '/docs/existing.md',
        markdown: '# Heading\n\nBody',
        options: { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false, trimTrailingNewline: 2 } as never,
        revision: 2,
        writeMeta: { windowGeneration: 1, tabInstanceId: 'w1-g1-t1', requestId: 'req-2' }
      }]
    )

    expect(writeMarkdownFileSpy).toHaveBeenCalledTimes(2)
    expect(getRecommendTitleSpy).not.toHaveBeenCalled()
  })

  it('extracts recommended title when saving an untitled document without pathname', async() => {
    const handler = listeners.get('mt::response-file-save')
    if (!handler) throw new Error('missing mt::response-file-save handler')
    await handler(
      { sender: {} },
      'tab-2',
      'Untitled-1',
      undefined,
      '# Untitled Heading\n\nBody',
      { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false, trimTrailingNewline: 2 },
      undefined,
      1,
      { windowGeneration: 1, tabInstanceId: 'w1-g1-t2', requestId: 'req-3' }
    )

    expect(getRecommendTitleSpy).toHaveBeenCalledTimes(1)
    expect(showSaveDialogSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        defaultPath: expect.stringContaining('Extracted Title.md')
      })
    )
  })
})
