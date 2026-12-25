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
      1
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
        revision: 2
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
      1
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

describe('recovered copy Save As', () => {
  const original = '/tmp/inkiva-a402-test-original.md'
  const destination = '/tmp/inkiva-a402-test-copy-new.md'
  const file = {
    id: 'a402-copy',
    filename: 'notes.md (Recovered Copy)',
    pathname: '',
    markdown: '# Recovered draft',
    options: {
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf' as const,
      adjustLineEndingOnSave: false,
      trimTrailingNewline: 2,
      recoveredCopy: { pathname: original, ordinal: 1 }
    },
    revision: 1
  }
  const saveAs = async() => {
    const handler = listeners.get('mt::response-file-save-as')
    if (!handler) throw new Error('missing Save As handler')
    await handler({ sender: {} }, file.id, file.filename, file.pathname, file.markdown,
      file.options, undefined, file.revision)
  }

  it('refuses the original destination and leaves the recovery copy unlinked', async() => {
    showSaveDialogSpy.mockResolvedValueOnce({ filePath: original, canceled: false })
    await saveAs()
    await vi.waitFor(() => expect(sendSpy).toHaveBeenCalled())

    expect(writeMarkdownFileSpy).not.toHaveBeenCalled()
    expect(sendSpy).not.toHaveBeenCalledWith('mt::set-pathname', expect.anything())
    expect(sendSpy).toHaveBeenCalledWith(
      'mt::tab-save-failure', file.id, expect.any(String), file.revision, expect.anything()
    )
  })

  it('binds the chosen path only after a successful retry', async() => {
    showSaveDialogSpy.mockResolvedValueOnce({ filePath: destination, canceled: true })
    await saveAs()
    expect(writeMarkdownFileSpy).not.toHaveBeenCalled()

    showSaveDialogSpy.mockResolvedValueOnce({ filePath: destination, canceled: false })
    writeMarkdownFileSpy.mockRejectedValueOnce(new Error('Disk is full'))
    await saveAs()
    await vi.waitFor(() => expect(sendSpy).toHaveBeenCalledWith(
      'mt::tab-save-failure', file.id, 'Disk is full', file.revision, expect.anything()
    ))
    expect(sendSpy).not.toHaveBeenCalledWith('mt::set-pathname', expect.anything())

    showSaveDialogSpy.mockResolvedValueOnce({ filePath: destination, canceled: false })
    await saveAs()
    expect(writeMarkdownFileSpy).toHaveBeenLastCalledWith(
      destination, file.markdown, file.options, file.revision, file.id
    )
    expect(sendSpy).toHaveBeenCalledWith('mt::set-pathname', {
      id: file.id, pathname: destination, filename: 'inkiva-a402-test-copy-new.md', revision: 1
    })
  })
})
