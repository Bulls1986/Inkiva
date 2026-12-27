import type * as FsExtra from 'fs-extra'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const mainListeners = new Map<string, (...args: unknown[]) => unknown>()
  const mainInvokeHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const rendererHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const emitSpy = vi.fn()
  const mainSendSpy = vi.fn()
  const rendererSendSpy = vi.fn()
  const rendererOnSpy = vi.fn()
  const rendererInvokeSpy = vi.fn()
  const showSaveDialogSpy = vi.fn()
  const showMessageBoxSpy = vi.fn()
  const existsSpy = vi.fn(async() => false)
  const fsRenameSpy = vi.fn(async() => undefined)

  const fakeWin = {
    id: 77,
    isDestroyed: () => false,
    once: vi.fn(),
    webContents: {
      id: 7701,
      isDestroyed: () => false,
      once: vi.fn(),
      removeListener: vi.fn(),
      send: (...args: unknown[]) => {
        mainSendSpy(...args)
        const [channel, ...rest] = args
        if (typeof channel === 'string') {
          const handler = rendererHandlers.get(channel)
          if (handler) {
            void handler({}, ...rest)
          }
        }
      }
    }
  }

  const w = globalThis as unknown as {
    window?: Record<string, unknown>
  }

  rendererOnSpy.mockImplementation((channel: string, handler: (...args: unknown[]) => unknown) => {
    rendererHandlers.set(channel, handler)
  })

  w.window ??= {}
  w.window.path = {
    sep: '/',
    dirname: (p: string) => path.dirname(p),
    basename: (p: string) => path.basename(p),
    join: (...parts: string[]) => path.join(...parts)
  }
  w.window.fileUtils = { isSamePathSync: (a: string, b: string) => a === b }
  w.window.documentIntelligence = { moveHistoryPath: vi.fn(async() => 1) }
  w.window.electron = {
    process: { platform: 'darwin', env: {} },
    clipboard: { writeText: () => {} },
    ipcRenderer: {
      send: (...args: unknown[]) => {
        rendererSendSpy(...args)
        const [channel, ...rest] = args
        if (typeof channel === 'string') {
          const handler = mainListeners.get(channel)
          if (handler) {
            void handler({ sender: fakeWin.webContents }, ...rest)
          }
        }
      },
      on: rendererOnSpy,
      invoke: rendererInvokeSpy
    }
  }
  w.window.inkiva = { env: { windowId: 77 } }

  return {
    mainListeners,
    mainInvokeHandlers,
    rendererHandlers,
    emitSpy,
    mainSendSpy,
    rendererSendSpy,
    rendererOnSpy,
    rendererInvokeSpy,
    showSaveDialogSpy,
    showMessageBoxSpy,
    existsSpy,
    fsRenameSpy,
    fakeWin
  }
})

vi.mock('ced', () => ({
  default: vi.fn(() => 'UTF-8')
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', on: vi.fn() },
  BrowserWindow: {
    fromWebContents: (wc?: { __win?: typeof mocks.fakeWin }) => wc?.__win ?? mocks.fakeWin,
    getAllWindows: () => [mocks.fakeWin]
  },
  dialog: {
    showSaveDialog: mocks.showSaveDialogSpy,
    showMessageBox: mocks.showMessageBoxSpy
  },
  shell: {},
  ipcMain: {
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.mainListeners.set(channel, handler)
    },
    emit: mocks.emitSpy,
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.mainInvokeHandlers.set(channel, handler)
    }
  }
}))

vi.mock('fs-extra', async(importOriginal) => {
  const actual = await importOriginal<typeof FsExtra>()
  return {
    ...actual,
    rename: mocks.fsRenameSpy
  }
})

vi.mock('main_renderer/menu/actions/inkiva', () => ({ userSetting: vi.fn() }))
vi.mock('main_renderer/menu/actions/view', () => ({ showTabBar: vi.fn() }))
vi.mock('main_renderer/utils', () => ({
  getPath: vi.fn(() => '/tmp'),
  getRecommendTitleFromMarkdownString: vi.fn(() => 'Draft')
}))
vi.mock('main_renderer/utils/pandoc', () => ({ default: {} }))
vi.mock('main_renderer/i18n', () => ({ t: (k: string) => k }))

vi.mock('@/store/bufferedState', () => ({
  commitSessionManifest: vi.fn(async() => ({ version: 2, windowId: 'win-1', revision: 1 })),
  scheduleSessionManifestCommit: vi.fn(),
  cancelPendingManifestCommit: vi.fn(),
  scheduleDraftSave: vi.fn(),
  saveDraftForTab: vi.fn(async() => ({ status: 'committed', generation: 0, revision: 0 })),
  cancelDraftForTab: vi.fn(),
  discardDraftForTab: vi.fn(async() => 1),
  reopenDraftForTab: vi.fn(async() => 1),
  invalidateSavedDraftForTab: vi.fn(async() => true),
  seedRestoredDraftMetadata: vi.fn(),
  drainSessionV2: vi.fn(async() => true),
  createSessionManifestPayload: vi.fn(() => null)
}))

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))

import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import type { IFileState, UnsavedFile } from '@shared/types/files'
import {
  issueDocumentWriteWindowGeneration,
  observeDocumentDiskDigest,
  resolveBoundDocumentWriteScope,
  retireDocumentWriteWindow
} from 'main_renderer/filesystem/index'
import {
  writeMarkdownFile,
  writeMarkdownFileDirect
} from 'main_renderer/filesystem/markdown'
import {
  decryptDocumentEnvelope,
  encryptDocumentEnvelope
} from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { writeTabMarkdownToDisk } from 'main_renderer/encryption/encryptedSaveHelper'
import { saveUnsavedFilesForUpdate } from 'main_renderer/menu/actions/file'
import { registerEncryptionHandlers } from 'main_renderer/ipc/encryption'
import { registerAssetsRenameHandlers } from 'main_renderer/ipc/assetsRename'
import { registerWorkspaceReadHandlers } from 'main_renderer/ipc/workspaceRead'
import { toggleTaskInWorkspaceFile } from 'main_renderer/tagsTasks/tagsTasksService'
import { ENCRYPTION_CHANNELS } from '@shared/types/encryption'
import { ASSETS_RENAME_CHANNELS } from '@shared/types/assetsRename'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import * as fsIndex from 'main_renderer/filesystem/index'

const tempDirs: string[] = []
const makeTempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-b1-ext-'))
  tempDirs.push(dir)
  return dir
}

const flushAsync = async(turns = 10): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

const defaultOptions = {
  adjustLineEndingOnSave: false,
  lineEnding: 'lf' as const,
  encoding: { encoding: 'utf8', isBom: false }
}

const makeTab = (
  id: string,
  overrides: Partial<IFileState> & Record<string, unknown> = {}
): IFileState =>
  ({
    id,
    filename: `${id}.md`,
    pathname: `/tmp/${id}.md`,
    markdown: `# ${id}\n`,
    isSaved: false,
    encoding: { encoding: 'utf8', isBom: false },
    lineEnding: 'lf',
    adjustLineEndingOnSave: false,
    trimTrailingNewline: 3,
    history: { stack: [], index: -1 },
    cursor: null,
    wordCount: { paragraph: 1, word: 1, character: 1, all: 1 },
    searchMatches: { index: -1, matches: [], value: '' },
    scrollTop: 0,
    muyaIndexCursor: null,
    notifications: [],
    ...overrides
  }) as IFileState

describe('B1 extensionless file save & cancel save focus restoration', () => {
  let rafQueue: FrameRequestCallback[] = []
  const flushRaf = (): void => {
    const callbacks = rafQueue.splice(0)
    for (const frame of callbacks) {
      frame(0)
    }
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.rendererOnSpy.mockImplementation((channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.rendererHandlers.set(channel, handler)
    })
    documentEncryptionSessions.clearAll()
    retireDocumentWriteWindow(77)
    mocks.rendererHandlers.clear()
    mocks.showSaveDialogSpy.mockReset()
    document.body.innerHTML = ''
    rafQueue = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    retireDocumentWriteWindow(77)
    document.body.innerHTML = ''
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('writes extensionless files in place without appending .md in markdown.ts', async() => {
    const dir = makeTempDir()
    const readmePath = path.join(dir, 'README')
    const changelogPath = path.join(dir, 'CHANGELOG')
    const dotfilePath = path.join(dir, '.gitignore')

    writeFileSync(readmePath, 'old readme\n', 'utf8')
    writeFileSync(changelogPath, 'old changelog\n', 'utf8')
    writeFileSync(dotfilePath, '*.log\n', 'utf8')

    await writeMarkdownFile(readmePath, 'new readme\n', defaultOptions)
    await writeMarkdownFileDirect(changelogPath, 'new changelog\n', defaultOptions)
    await writeMarkdownFile(dotfilePath, 'dist/\n', defaultOptions)

    expect(readFileSync(readmePath, 'utf8')).toBe('new readme\n')
    expect(existsSync(`${readmePath}.md`)).toBe(false)
    expect(readFileSync(changelogPath, 'utf8')).toBe('new changelog\n')
    expect(existsSync(`${changelogPath}.md`)).toBe(false)
    expect(readFileSync(dotfilePath, 'utf8')).toBe('dist/\n')
    expect(existsSync(`${dotfilePath}.md`)).toBe(false)
  })

  it('preserves extensionless path for encrypted and plaintext saves in encryptedSaveHelper.ts', async() => {
    const dir = makeTempDir()
    const encryptedReadme = path.join(dir, 'README')
    const plainChangelog = path.join(dir, 'CHANGELOG')
    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('init\n', 'pw-b1')

    documentEncryptionSessions.setSession({
      tabId: 'tab-enc-b1',
      windowId: 77,
      pathname: encryptedReadme,
      derivedKey,
      salt,
      scrypt
    })

    const encRes = await writeTabMarkdownToDisk({
      tabId: 'tab-enc-b1',
      windowId: 77,
      filePath: encryptedReadme,
      markdown: 'secret extensionless\n',
      options: defaultOptions
    })

    expect(encRes.isEncrypted).toBe(true)
    expect(existsSync(encryptedReadme)).toBe(true)
    expect(existsSync(`${encryptedReadme}.md`)).toBe(false)
    expect(documentEncryptionSessions.getSessionForWindow('tab-enc-b1', 77)?.pathname).toBe(
      encryptedReadme
    )
    expect(documentEncryptionSessions.isEncryptedPath(encryptedReadme)).toBe(true)
    const decrypted = await decryptDocumentEnvelope(readFileSync(encryptedReadme, 'utf8'), 'pw-b1')
    expect(decrypted.ok).toBe(true)
    if (decrypted.ok) {
      expect(decrypted.plaintext).toBe('secret extensionless\n')
    }

    const plainRes = await writeTabMarkdownToDisk({
      tabId: 'tab-plain-b1',
      windowId: 77,
      filePath: plainChangelog,
      markdown: 'plain extensionless\n',
      options: defaultOptions
    })

    expect(plainRes.isEncrypted).toBe(false)
    expect(readFileSync(plainChangelog, 'utf8')).toBe('plain extensionless\n')
    expect(existsSync(`${plainChangelog}.md`)).toBe(false)
  })

  it('saves extensionless README in place via mt::response-file-save and detects external conflicts on the same path', async() => {
    const dir = makeTempDir()
    const readmePath = path.join(dir, 'README')
    writeFileSync(readmePath, 'v1\n', 'utf8')

    const issued = issueDocumentWriteWindowGeneration(77)
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SAVE_CLOSE()
    const readmeTab = makeTab('tab-readme', {
      filename: 'README',
      pathname: readmePath,
      markdown: 'v1\n',
      isSaved: false
    })
    editor.tabs = [readmeTab]
    editor.currentFile = readmeTab
    editor.updateTabIdToIndex()

    const crypto = await import('node:crypto')
    const initialDigest = crypto.createHash('sha256').update(Buffer.from('v1\n', 'utf8')).digest('hex')
    const writeMeta = {
      windowGeneration: issued.windowGeneration,
      tabInstanceId: 'inst-readme-1',
      requestId: 'req-readme-1'
    }
    const boundScope = resolveBoundDocumentWriteScope(77, 'tab-readme', writeMeta)!
    expect(boundScope).toBeTruthy()
    observeDocumentDiskDigest(readmePath, boundScope, initialDigest, { reset: true })

    const saveHandler = mocks.mainListeners.get('mt::response-file-save')
    expect(saveHandler).toBeTypeOf('function')
    await saveHandler!(
      { sender: mocks.fakeWin.webContents },
      'tab-readme',
      'README',
      readmePath,
      'v2 in place\n',
      defaultOptions,
      dir,
      2,
      writeMeta
    )
    await flushAsync()

    expect(readFileSync(readmePath, 'utf8')).toBe('v2 in place\n')
    expect(existsSync(`${readmePath}.md`)).toBe(false)
    expect(mocks.emitSpy).toHaveBeenCalledWith('window-file-saved', 77, readmePath, 'v2 in place\n')
    expect(mocks.mainSendSpy).toHaveBeenCalledWith('mt::tab-saved', 'tab-readme', 2, writeMeta)

    // External modification to README must trigger CONFLICT_EXTERNAL against README (not README.md).
    writeFileSync(readmePath, 'external edit\n', 'utf8')
    mocks.mainSendSpy.mockClear()
    await saveHandler!(
      { sender: mocks.fakeWin.webContents },
      'tab-readme',
      'README',
      readmePath,
      'stale v3\n',
      defaultOptions,
      dir,
      3,
      { ...writeMeta, requestId: 'req-readme-2' }
    )
    await flushAsync()

    expect(readFileSync(readmePath, 'utf8')).toBe('external edit\n')
    expect(existsSync(`${readmePath}.md`)).toBe(false)
    expect(mocks.mainSendSpy).toHaveBeenCalledWith(
      'mt::tab-save-failure',
      'tab-readme',
      expect.any(String),
      3,
      expect.objectContaining({ code: 'CONFLICT_EXTERNAL' }),
      expect.any(Object)
    )
  })

  it('suggests .md in save dialog for untitled docs, and honors explicit extensionless NOTES across all 3 save paths', async() => {
    const dir = makeTempDir()
    const issued = issueDocumentWriteWindowGeneration(77)
    const saveHandler = mocks.mainListeners.get('mt::response-file-save')!
    const saveAsHandler = mocks.mainListeners.get('mt::response-file-save-as')!

    // 1) Untitled save via mt::response-file-save
    const notes1 = path.join(dir, 'NOTES-SAVE')
    mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: false, filePath: notes1 })
    await saveHandler(
      { sender: mocks.fakeWin.webContents },
      'tab-u1',
      'Untitled-1',
      undefined,
      '# Untitled\n',
      defaultOptions,
      dir,
      1,
      { windowGeneration: issued.windowGeneration, tabInstanceId: 'inst-u1', requestId: 'req-u1', opSeq: 1 }
    )
    await flushAsync()

    expect(mocks.showSaveDialogSpy).toHaveBeenCalledWith(
      mocks.fakeWin,
      expect.objectContaining({ defaultPath: path.join(dir, 'Draft.md') })
    )
    expect(readFileSync(notes1, 'utf8')).toBe('# Untitled\n')
    expect(existsSync(`${notes1}.md`)).toBe(false)
    expect(mocks.mainSendSpy).toHaveBeenCalledWith(
      'mt::set-pathname',
      expect.objectContaining({ id: 'tab-u1', pathname: notes1, filename: 'NOTES-SAVE' })
    )

    // 2) Update preflight (saveUnsavedFilesForUpdate) for extensionless in-place and untitled
    const readmePath = path.join(dir, 'README-UPD')
    writeFileSync(readmePath, 'before\n', 'utf8')
    const notes2 = path.join(dir, 'NOTES-UPDATE')
    mocks.showSaveDialogSpy.mockClear()
    mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: false, filePath: notes2 })

    const files: UnsavedFile[] = [
      {
        id: 'tab-upd-ext',
        filename: 'README-UPD',
        pathname: readmePath,
        markdown: 'after\n',
        options: defaultOptions,
        defaultPath: dir,
        revision: 1,
        writeMeta: { windowGeneration: issued.windowGeneration, tabInstanceId: 'inst-upd-1', requestId: 'req-upd-1', opSeq: 1 }
      },
      {
        id: 'tab-upd-new',
        filename: 'Untitled-2',
        pathname: '',
        markdown: 'new\n',
        options: defaultOptions,
        defaultPath: dir,
        revision: 1,
        writeMeta: { windowGeneration: issued.windowGeneration, tabInstanceId: 'inst-upd-2', requestId: 'req-upd-2', opSeq: 1 }
      }
    ]
    const ok = await saveUnsavedFilesForUpdate(mocks.fakeWin as never, files)
    expect(ok).toBe(true)
    expect(mocks.showSaveDialogSpy).toHaveBeenCalledWith(
      mocks.fakeWin,
      expect.objectContaining({ defaultPath: path.join(dir, 'Draft.md') })
    )
    expect(readFileSync(readmePath, 'utf8')).toBe('after\n')
    expect(existsSync(`${readmePath}.md`)).toBe(false)
    expect(readFileSync(notes2, 'utf8')).toBe('new\n')
    expect(existsSync(`${notes2}.md`)).toBe(false)

    // 3) Save As (mt::response-file-save-as) to explicit extensionless NOTES
    const notes3 = path.join(dir, 'NOTES')
    mocks.showSaveDialogSpy.mockClear()
    mocks.mainSendSpy.mockClear()
    mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: false, filePath: notes3 })
    await saveAsHandler(
      { sender: mocks.fakeWin.webContents },
      'tab-sa',
      'doc.md',
      path.join(dir, 'doc.md'),
      '# Save As\n',
      defaultOptions,
      dir,
      1,
      { windowGeneration: issued.windowGeneration, tabInstanceId: 'inst-sa', requestId: 'req-sa', opSeq: 1 }
    )
    await flushAsync()

    expect(readFileSync(notes3, 'utf8')).toBe('# Save As\n')
    expect(existsSync(`${notes3}.md`)).toBe(false)
    expect(mocks.mainSendSpy).toHaveBeenCalledWith(
      'mt::set-pathname',
      expect.objectContaining({ id: 'tab-sa', pathname: notes3, filename: 'NOTES' })
    )
  })

  it('restores editor focus on rAF after canceled mt::tab-save-skipped only when active, unblocked, and focused', async() => {
    const issued = issueDocumentWriteWindowGeneration(77)
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()
    editor.LISTEN_FOR_SAVE_CLOSE()

    mocks.rendererHandlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: issued.windowGeneration,
      writeWindowInstanceId: issued.windowInstanceId
    })

    const tabA = makeTab('tab-a', { filename: 'README', pathname: '/tmp/README' })
    const tabB = makeTab('tab-b', { filename: 'other.md', pathname: '/tmp/other.md' })
    editor.tabs = [tabA, tabB]
    editor.currentFile = tabA
    editor.updateTabIdToIndex()

    const focusSpy = vi.fn()
    bus.on('editor-focus', focusSpy)

    try {
      const skipHandler = mocks.rendererHandlers.get('mt::tab-save-skipped')!
      expect(skipHandler).toBeTypeOf('function')

      // Positive case: canceled receipt arrives -> deferred to rAF (not synchronous).
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()

      expect(focusSpy).not.toHaveBeenCalled()
      expect(rafQueue.length).toBeGreaterThanOrEqual(1)
      flushRaf()
      expect(focusSpy).toHaveBeenCalledTimes(1)

      // Negative 1: non-active tab must NOT steal focus or switch tabs.
      focusSpy.mockClear()
      rafQueue = []
      editor.currentFile = tabB
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
      expect(editor.currentFile?.id).toBe('tab-b')

      // Negative 2: visible [aria-modal="true"] modal open must NOT steal focus.
      editor.currentFile = tabA
      const modal = document.createElement('div')
      modal.setAttribute('aria-modal', 'true')
      document.body.appendChild(modal)
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
      modal.remove()

      // Negative 3: activeSaveFailureModalTabId open must NOT steal focus.
      editor.activeSaveFailureModalTabId = 'tab-a'
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
      editor.activeSaveFailureModalTabId = null

      // Negative 4: background window (document.hasFocus() === false) must NOT steal focus.
      vi.spyOn(document, 'hasFocus').mockReturnValue(false)
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()

      // Negative 5: tab switched AFTER canceled receipt arrived, BEFORE rAF fires.
      vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      expect(rafQueue.length).toBeGreaterThanOrEqual(1)
      editor.currentFile = tabB
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
      expect(editor.currentFile?.id).toBe('tab-b')

      // Negative 6: modal opened AFTER canceled receipt arrived, BEFORE rAF fires.
      editor.currentFile = tabA
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      expect(rafQueue.length).toBeGreaterThanOrEqual(1)
      const lateModal = document.createElement('div')
      lateModal.setAttribute('aria-modal', 'true')
      document.body.appendChild(lateModal)
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
      lateModal.remove()

      // Negative 7: window blurred AFTER canceled receipt arrived, BEFORE rAF fires.
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-a')
      await flushAsync()
      expect(rafQueue.length).toBeGreaterThanOrEqual(1)
      vi.spyOn(document, 'hasFocus').mockReturnValue(false)
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
    } finally {
      bus.off('editor-focus', focusSpy)
    }
  })

  it('ignores stale canceled receipt that fails isReceiptCurrentForTab', () => {
    const issued = issueDocumentWriteWindowGeneration(77)
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()
    editor.LISTEN_FOR_SAVE_CLOSE()

    mocks.rendererHandlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: issued.windowGeneration,
      writeWindowInstanceId: issued.windowInstanceId
    })

    const tabA = makeTab('tab-stale', { filename: 'README', pathname: '/tmp/README' })
    editor.tabs = [tabA]
    editor.currentFile = tabA
    editor.updateTabIdToIndex()

    const focusSpy = vi.fn()
    bus.on('editor-focus', focusSpy)
    try {
      const skipHandler = mocks.rendererHandlers.get('mt::tab-save-skipped')!
      skipHandler({}, 'tab-stale', 0, 'canceled', {
        windowGeneration: issued.windowGeneration + 99,
        tabInstanceId: 'wrong-instance',
        requestId: 'req-stale'
      })
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
    } finally {
      bus.off('editor-focus', focusSpy)
    }
  })

  it('encrypt, changePassword, and removeEncryption keep extensionless README and .gitignore in place without .md copies', async() => {
    const dir = makeTempDir()
    const issued = issueDocumentWriteWindowGeneration(77)
    registerEncryptionHandlers()

    const encryptHandler = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)!
    const changePasswordHandler = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.changePassword)!
    const removeEncryptionHandler = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.removeEncryption)!

    for (const name of ['README', '.gitignore']) {
      const target = path.join(dir, name)
      const tabId = `tab-ipc-${name}`
      writeFileSync(target, `initial ${name}\n`, 'utf8')
      const writeMeta = {
        windowGeneration: issued.windowGeneration,
        tabInstanceId: `inst-${name}`,
        requestId: `req-enc-${name}`
      }

      const encRes = (await encryptHandler(
        { sender: mocks.fakeWin.webContents },
        {
          tabId,
          pathname: target,
          filename: name,
          markdown: `secret ${name}\n`,
          password: 'pw-1',
          options: defaultOptions,
          writeMeta
        }
      )) as { ok: boolean; pathname?: string; filename?: string }
      expect(encRes.ok).toBe(true)
      expect(encRes.pathname).toBe(target)
      expect(encRes.filename).toBe(name)
      expect(existsSync(`${target}.md`)).toBe(false)
      expect(isEncryptedDocumentContent(readFileSync(target, 'utf8'))).toBe(true)

      const chgRes = (await changePasswordHandler(
        { sender: mocks.fakeWin.webContents },
        {
          tabId,
          pathname: target,
          currentPassword: 'pw-1',
          newPassword: 'pw-2',
          markdown: `secret v2 ${name}\n`,
          options: defaultOptions,
          writeMeta: { ...writeMeta, requestId: `req-chg-${name}` }
        }
      )) as { ok: boolean }
      expect(chgRes.ok).toBe(true)
      expect(existsSync(`${target}.md`)).toBe(false)
      const dec2 = await decryptDocumentEnvelope(readFileSync(target, 'utf8'), 'pw-2')
      expect(dec2.ok).toBe(true)
      if (dec2.ok) {
        expect(dec2.plaintext).toBe(`secret v2 ${name}\n`)
      }

      const remRes = (await removeEncryptionHandler(
        { sender: mocks.fakeWin.webContents },
        {
          tabId,
          pathname: target,
          currentPassword: 'pw-2',
          markdown: `plain restored ${name}\n`,
          options: defaultOptions,
          writeMeta: { ...writeMeta, requestId: `req-rem-${name}` }
        }
      )) as { ok: boolean }
      expect(remRes.ok).toBe(true)
      expect(existsSync(`${target}.md`)).toBe(false)
      expect(readFileSync(target, 'utf8')).toBe(`plain restored ${name}\n`)
      expect(isEncryptedDocumentContent(readFileSync(target, 'utf8'))).toBe(false)
    }
  })

  it('assetsRename encrypted rewrite and Step 3 rollback keep extensionless targets in place without .md copies', async() => {
    const dir = makeTempDir()
    registerWorkspaceReadHandlers()
    registerAssetsRenameHandlers({ getEditorWindows: () => [] })
    mocks.mainListeners.get('watcher-watch-directory')?.(mocks.fakeWin, dir)

    // Case 1: successful encrypted rewrite on extensionless README -> NOTES
    const src1 = path.join(dir, 'README')
    const src1Assets = path.join(dir, 'README.assets')
    const dst1 = path.join(dir, 'NOTES')
    mkdirSync(src1Assets, { recursive: true })
    writeFileSync(path.join(src1Assets, 'p.png'), 'PNG')
    const g1 = issueDocumentWriteWindowGeneration(77)
    const enc1 = await encryptDocumentEnvelope('# Doc\n![p](./README.assets/p.png)\n', 'pw-ar-1')
    writeFileSync(src1, enc1.envelope, 'utf8')
    documentEncryptionSessions.setSession({
      tabId: 'tab-ar-1',
      windowId: 77,
      pathname: src1,
      derivedKey: enc1.derivedKey,
      salt: enc1.salt,
      scrypt: enc1.scrypt
    })

    const executeHandler = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)!
    const res1 = (await executeHandler(
      { sender: mocks.fakeWin.webContents },
      {
        fromPath: src1,
        toPath: dst1,
        rootPath: dir,
        renameAssetsDir: true,
        tabId: 'tab-ar-1',
        writeMeta: { windowGeneration: g1.windowGeneration, tabInstanceId: 'inst-ar-1', requestId: 'ar-1', opSeq: 1 }
      }
    )) as { ok: boolean; rewrittenCount: number; actualDocPath: string }
    expect(res1.ok).toBe(true)
    expect(res1.rewrittenCount).toBeGreaterThan(0)
    expect(existsSync(`${dst1}.md`)).toBe(false)
    const dec1 = await decryptDocumentEnvelope(readFileSync(dst1, 'utf8'), 'pw-ar-1')
    expect(dec1.ok).toBe(true)
    if (dec1.ok) {
      expect(dec1.plaintext).toContain('./NOTES.assets/p.png')
    }

    // Case 2: Step 3 rollback restores extensionless file in place without creating .md
    const src2 = path.join(dir, '.gitignore')
    const src2Assets = path.join(dir, '.gitignore.assets')
    const dst2 = path.join(dir, 'IGNORE')
    mkdirSync(src2Assets, { recursive: true })
    writeFileSync(path.join(src2Assets, 'q.png'), 'PNG')
    const origText2 = '# Ignore\n![q](./.gitignore.assets/q.png)\n'
    const enc2 = await encryptDocumentEnvelope(origText2, 'pw-ar-2')
    writeFileSync(src2, enc2.envelope, 'utf8')
    documentEncryptionSessions.setSession({
      tabId: 'tab-ar-2',
      windowId: 77,
      pathname: src2,
      derivedKey: enc2.derivedKey,
      salt: enc2.salt,
      scrypt: enc2.scrypt
    })

    const recordSpy = vi.spyOn(fsIndex, 'recordDocumentFileCommit').mockImplementationOnce(() => {
      // Trigger window retirement right after Step 3 rewrote dst2 so beforeMutate forces restoreFileBytes rollback
      retireDocumentWriteWindow(77)
      return undefined as unknown as ReturnType<typeof fsIndex.recordDocumentFileCommit>
    })

    const res2 = (await executeHandler(
      { sender: mocks.fakeWin.webContents },
      {
        fromPath: src2,
        toPath: dst2,
        rootPath: dir,
        renameAssetsDir: true,
        tabId: 'tab-ar-2',
        writeMeta: { windowGeneration: g1.windowGeneration, tabInstanceId: 'inst-ar-2', requestId: 'ar-2', opSeq: 1 }
      }
    )) as { ok: boolean; actualDocPath: string; rollbackFailed?: boolean }
    recordSpy.mockRestore()

    expect(res2.ok).toBe(false)
    expect(res2.rollbackFailed).not.toBe(true)
    expect(existsSync(`${dst2}.md`)).toBe(false)
    expect(existsSync(`${src2}.md`)).toBe(false)
    expect(readFileSync(src2, 'utf8')).toBe(enc2.envelope)
  })

  it('toggleTaskInWorkspaceFile updates extensionless README and .gitignore in place without .md copies', async() => {
    const dir = makeTempDir()
    for (const name of ['README', '.gitignore']) {
      const target = path.join(dir, name)
      writeFileSync(target, '# Tasks\n- [ ] Check extensionless\n', 'utf8')
      const res = await toggleTaskInWorkspaceFile({
        workspaceRoot: dir,
        filePath: target,
        line: 2,
        expectedChecked: false,
        nextChecked: true
      })
      expect(res.ok).toBe(true)
      expect(existsSync(`${target}.md`)).toBe(false)
      expect(readFileSync(target, 'utf8')).toBe('# Tasks\n- [x] Check extensionless\n')
    }
  })

  it('defers document.hasFocus check into rAF callback on canceled mt::tab-save-skipped', async() => {
    const issued = issueDocumentWriteWindowGeneration(77)
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()
    editor.LISTEN_FOR_SAVE_CLOSE()

    mocks.rendererHandlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: issued.windowGeneration,
      writeWindowInstanceId: issued.windowInstanceId
    })

    const tabA = makeTab('tab-focus-defer', { filename: 'README', pathname: '/tmp/README' })
    editor.tabs = [tabA]
    editor.currentFile = tabA
    editor.updateTabIdToIndex()

    const focusSpy = vi.fn()
    bus.on('editor-focus', focusSpy)
    const hasFocusSpy = vi.spyOn(document, 'hasFocus')

    try {
      // Case 1: IPC canceled receipt arrives while native dialog is still closing (hasFocus() === false),
      // then window regains focus before rAF fires -> MUST restore focus.
      hasFocusSpy.mockReturnValue(false)
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-focus-defer')
      await flushAsync()

      expect(focusSpy).not.toHaveBeenCalled()
      expect(rafQueue.length).toBe(1)
      hasFocusSpy.mockReturnValue(true)
      flushRaf()
      expect(focusSpy).toHaveBeenCalledTimes(1)

      // Case 2: IPC canceled receipt arrives while blurred AND stays blurred at rAF -> MUST NOT restore focus.
      focusSpy.mockClear()
      hasFocusSpy.mockReturnValue(false)
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ canceled: true })
      editor.FILE_SAVE_AS('tab-focus-defer')
      await flushAsync()

      expect(rafQueue.length).toBe(1)
      flushRaf()
      expect(focusSpy).not.toHaveBeenCalled()
    } finally {
      bus.off('editor-focus', focusSpy)
    }
  })
})
