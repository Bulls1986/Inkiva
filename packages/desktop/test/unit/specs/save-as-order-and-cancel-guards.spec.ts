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
  const fsRenameSpy = vi.fn(
    (src: string, dest: string, cb?: (err: NodeJS.ErrnoException | null) => void) => {
      void src
      void dest
      if (cb) {
        cb(null)
        return
      }
      return Promise.resolve()
    }
  )
  const moveHistoryPathSpy = vi.fn(async() => 1)
  const recordFileSpy = vi.fn()
  const moveRecentPathSpy = vi.fn()

  const fakeWin = {
    id: 42,
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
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
    dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '/',
    basename: (p: string) => p.split('/').pop() ?? p,
    join: (...parts: string[]) => path.join(...parts)
  }
  w.window.fileUtils = { isSamePathSync: (a: string, b: string) => a === b }
  w.window.documentIntelligence = { moveHistoryPath: moveHistoryPathSpy }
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
  w.window.inkiva = { env: { windowId: 42 } }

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
    moveHistoryPathSpy,
    recordFileSpy,
    moveRecentPathSpy,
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
  app: { getPath: () => '/tmp' },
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

vi.mock('fs-extra', () => ({
  rename: (...args: unknown[]) =>
    mocks.fsRenameSpy(...(args as [string, string, ((err: NodeJS.ErrnoException | null) => void)?])),
  ensureDir: vi.fn(async() => undefined)
}))

vi.mock('common/filesystem', () => ({
  isDirectory: vi.fn(() => false),
  isFile: vi.fn(() => true),
  exists: (...args: unknown[]) => mocks.existsSpy(...(args as []))
}))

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

import { getDocumentWriteTrackerStats, useEditorStore } from '@/store/editor'
import { useRecentDocumentsStore } from '@/store/recentDocuments'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import type { IFileState } from '@shared/types/files'
import {
  getActiveDocumentWriteWindowGeneration,
  getDocumentWriteScopeStats,
  issueDocumentWriteWindowGeneration,
  retireDocumentWriteScope,
  retireDocumentWriteWindow
} from 'main_renderer/filesystem'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { decryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'

await import('main_renderer/menu/actions/file')

const tempDirs: string[] = []
const makeTempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-saveas-order-'))
  tempDirs.push(dir)
  return dir
}

const makeDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

const flushAsync = async(turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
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
    isSaved: true,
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

const setupWindowAndEditor = () => {
  const issued = issueDocumentWriteWindowGeneration(42)
  const editor = useEditorStore()
  editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
  editor.LISTEN_FOR_SET_PATHNAME()
  editor.LISTEN_FOR_SAVE_CLOSE()
  editor.LISTEN_FOR_CLOSE()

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

  return { editor, issued }
}

describe('Save As ordering, late receipt protection, and zero-residual cancel guards', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.showSaveDialogSpy.mockReset()
    mocks.showMessageBoxSpy.mockReset()
    mocks.existsSpy.mockReset()
    mocks.existsSpy.mockResolvedValue(false)
    mocks.fsRenameSpy.mockReset()
    mocks.fsRenameSpy.mockImplementation(
      (src: string, dest: string, cb?: (err: NodeJS.ErrnoException | null) => void) => {
        void src
        void dest
        if (cb) {
          cb(null)
          return
        }
        return Promise.resolve()
      }
    )
    mocks.rendererHandlers.clear()
    mocks.rendererOnSpy.mockImplementation((channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.rendererHandlers.set(channel, handler)
    })
    documentEncryptionSessions.clearAll()
    retireDocumentWriteWindow(42)
  })

  afterEach(() => {
    documentEncryptionSessions.clearAll()
    retireDocumentWriteWindow(42)
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('SAVEAS-ORDER-01: late Save As A (one.md) completing after B (two.md) cannot regress path, watcher, history, encryption session, or subsequent normal Save C bytes', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'orig.md')
    const onePath = path.join(dir, 'one.md')
    const twoPath = path.join(dir, 'two.md')
    writeFileSync(origPath, '# Original\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const recentStore = useRecentDocumentsStore()
    const recordFileSpy = vi.spyOn(recentStore, 'RECORD_FILE')

    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# Original\n', 'pw-order-1')
    documentEncryptionSessions.setSession({
      tabId: 'tab-order-1',
      windowId: 42,
      pathname: origPath,
      derivedKey,
      salt,
      scrypt
    })

    const tab = makeTab('tab-order-1', {
      pathname: origPath,
      filename: 'orig.md',
      markdown: '# Draft V1\n',
      isSaved: false,
      isEncrypted: true
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# Draft V1\n')

    const dialogA = makeDeferred<{ filePath: string; canceled: boolean }>()
    const dialogB = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy
      .mockImplementationOnce(() => dialogA.promise)
      .mockImplementationOnce(() => dialogB.promise)

    // 1. Trigger Save As A -> delayed before write
    editor.FILE_SAVE_AS(tab.id)
    // 2. Trigger Save As B -> completes FIRST to two.md
    editor.FILE_SAVE_AS(tab.id)

    dialogB.resolve({ filePath: twoPath, canceled: false })
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(twoPath)
      expect(tab.isSaved).toBe(true)
    })
    expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)
    expect(existsSync(twoPath)).toBe(true)

    mocks.emitSpy.mockClear()
    recordFileSpy.mockClear()

    // 3. Delayed Save As A now resolves to one.md
    dialogA.resolve({ filePath: onePath, canceled: false })
    await flushAsync(10)

    expect(tab.pathname, 'late Save As A must not regress tab.pathname to one.md').toBe(twoPath)
    expect(tab.filename, 'late Save As A must not regress tab.filename to one.md').toBe('two.md')
    expect(
      documentEncryptionSessions.getSession(tab.id)?.pathname,
      'late Save As A must not regress encryption session pathname to one.md'
    ).toBe(twoPath)
    expect(
      mocks.emitSpy.mock.calls.filter(([ch, , p]) => ch === 'window-change-file-path' && p === onePath),
      'late Save As A must not emit window-change-file-path to one.md'
    ).toHaveLength(0)
    expect(
      mocks.emitSpy.mock.calls.filter(([ch, , p]) => ch === 'window-file-saved' && p === onePath),
      'late Save As A must not emit window-file-saved for one.md'
    ).toHaveLength(0)
    expect(recordFileSpy).not.toHaveBeenCalledWith(onePath)
    expect(existsSync(onePath), 'stale dialog-delayed Save As A must not even write one.md').toBe(false)

    // 4. Edit to C and perform normal FILE_SAVE -> MUST write ONLY two.md with exact bytes
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# Saved C\n')
    tab.markdown = '# Saved C\n'
    tab.isSaved = false

    editor.FILE_SAVE(tab.id)
    await flushAsync(12)

    expect(tab.pathname).toBe(twoPath)
    expect(tab.isSaved).toBe(true)
    const twoEnvelope = readFileSync(twoPath, 'utf8')
    const decryptedTwo = await decryptDocumentEnvelope(twoEnvelope, 'pw-order-1')
    expect(decryptedTwo.ok).toBe(true)
    if (!decryptedTwo.ok) throw new Error('expected encrypted envelope to decrypt')
    expect(decryptedTwo.plaintext).toBe('# Saved C\n')
    expect(existsSync(onePath)).toBe(false)
  })

  it('SAVEAS-ORDER-02: handles same-revision normal order (A then B) and reverse order (B then A) without closing another tab', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'orig-rev.md')
    const onePath = path.join(dir, 'one-rev.md')
    const twoPath = path.join(dir, 'two-rev.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    // Normal order: A commits first, B commits second -> final path two.md
    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-same-rev', {
      pathname: origPath,
      filename: 'orig-rev.md',
      markdown: '# same rev\n',
      isSaved: false
    })
    const bystander = makeTab('tab-bystander', {
      pathname: onePath,
      filename: 'one-rev.md',
      markdown: '# bystander\n',
      isSaved: true
    })
    editor.tabs = [tab, bystander]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# same rev\n')

    const dA = makeDeferred<{ filePath: string; canceled: boolean }>()
    const dB = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy
      .mockImplementationOnce(() => dA.promise)
      .mockImplementationOnce(() => dB.promise)

    editor.FILE_SAVE_AS(tab.id)
    editor.FILE_SAVE_AS(tab.id)
    dB.resolve({ filePath: twoPath, canceled: false })
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(twoPath)
      expect(readFileSync(twoPath, 'utf8')).toBe('# same rev\n')
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === twoPath
        )
      ).toBe(true)
    }, { timeout: 2000 })

    // Late A arrives with same rev1 -> MUST NOT regress path OR silently close bystander on onePath
    dA.resolve({ filePath: onePath, canceled: false })
    await vi.waitFor(() => {
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, id, , reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && reason === 'superseded'
        )
      ).toBe(true)
    }, { timeout: 2000 })
    expect(tab.pathname).toBe(twoPath)
    expect(editor.tabs.some((t) => t.id === 'tab-bystander')).toBe(true)

    // Normal order: A2 commits first, then B2 commits second -> final path two2Path
    const one2Path = path.join(dir, 'one-rev-2.md')
    const two2Path = path.join(dir, 'two-rev-2.md')
    mocks.showSaveDialogSpy
      .mockResolvedValueOnce({ filePath: one2Path, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(one2Path)
      expect(readFileSync(one2Path, 'utf8')).toBe('# same rev\n')
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === one2Path
        )
      ).toBe(true)
    }, { timeout: 2000 })
    mocks.showSaveDialogSpy
      .mockResolvedValueOnce({ filePath: two2Path, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(two2Path)
      expect(readFileSync(two2Path, 'utf8')).toBe('# same rev\n')
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === two2Path
        )
      ).toBe(true)
    }, { timeout: 2000 })

    // Normal Save C -> ONLY two2Path updated
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# after reverse\n')
    tab.markdown = '# after reverse\n'
    tab.isSaved = false
    editor.FILE_SAVE(tab.id)
    await vi.waitFor(() => {
      expect(tab.isSaved).toBe(true)
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, id, rev]) => ch === 'mt::tab-saved' && id === tab.id && rev === rev2
        )
      ).toBe(true)
      expect(readFileSync(two2Path, 'utf8')).toBe('# after reverse\n')
    }, { timeout: 2000 })
    expect(readFileSync(one2Path, 'utf8')).toBe('# same rev\n')
    expect(existsSync(onePath)).toBe(false)
  })

  it('SAVEAS-ORDER-03: interleaved rename/move and Save As cannot regress path, watcher, history, or encryption session', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'int-orig.md')
    const onePath = path.join(dir, 'int-one.md')
    const twoPath = path.join(dir, 'int-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const recentStore = useRecentDocumentsStore()
    const moveRecentSpy = vi.spyOn(recentStore, 'MOVE_PATH')
    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# orig\n', 'pw-int')
    documentEncryptionSessions.setSession({
      tabId: 'tab-int',
      windowId: 42,
      pathname: origPath,
      derivedKey,
      salt,
      scrypt
    })

    const tab = makeTab('tab-int', {
      pathname: origPath,
      filename: 'int-orig.md',
      markdown: '# interleave\n',
      isSaved: false,
      isEncrypted: true
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# interleave\n')

    // Case A: delayed Save As (one.md) then Rename (two.md) completes first
    const delayedSaveAs = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy.mockImplementationOnce(() => delayedSaveAs.promise)

    editor.FILE_SAVE_AS(tab.id)
    await editor.RENAME('int-two.md')
    await flushAsync(10)

    expect(tab.pathname).toBe(twoPath)
    expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)
    mocks.moveHistoryPathSpy.mockClear()
    moveRecentSpy.mockClear()
    mocks.emitSpy.mockClear()

    delayedSaveAs.resolve({ filePath: onePath, canceled: false })
    await flushAsync(10)
    expect(tab.pathname, 'late Save As after rename must not revert to one.md').toBe(twoPath)
    expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)
    expect(mocks.emitSpy.mock.calls.filter(([ch, , p]) => ch === 'window-change-file-path' && p === onePath)).toHaveLength(0)

    // Case B: unsequenced move-to after a committed rename is rejected immediately without dialog
    const renameMetaSent = mocks.rendererSendSpy.mock.calls.find(([ch]) => ch === 'mt::rename')?.[1] as {
      writeMeta?: { windowGeneration: number; tabInstanceId: string; opSeq?: number }
    }
    const moveMetaUnsequenced = {
      windowGeneration: getActiveDocumentWriteWindowGeneration(42)!.windowGeneration,
      tabInstanceId: renameMetaSent?.writeMeta?.tabInstanceId,
      requestId: 'move-unseq-1'
    }
    mocks.showSaveDialogSpy.mockClear()
    mocks.mainListeners.get('mt::response-file-move-to')?.(
      { sender: mocks.fakeWin.webContents },
      { id: tab.id, pathname: twoPath, writeMeta: moveMetaUnsequenced }
    )
    expect(mocks.showSaveDialogSpy, 'unsequenced move-to after committed rename must be rejected before dialog').not.toHaveBeenCalled()

    // Case C: delayed sequenced move-to (one.md) then newer Save As (three.md) completes first
    const tabMove = makeTab('tab-move-int', {
      pathname: twoPath,
      filename: 'int-two.md',
      markdown: '# move interleave\n',
      isSaved: false
    })
    editor.tabs.push(tabMove)
    editor.currentFile = tabMove
    editor.updateTabIdToIndex()
    const moveRev = documentRevisionSnapshots.advanceContentRevision(tabMove.id)
    documentRevisionSnapshots.seedMarkdown(tabMove.id, moveRev, '# move interleave\n')

    const delayedMoveSameTab = makeDeferred<{ filePath: string; canceled: boolean }>()
    const saveAsBDialog = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy
      .mockImplementationOnce(() => saveAsBDialog.promise)
      .mockImplementationOnce(() => delayedMoveSameTab.promise)

    mocks.rendererSendSpy.mockClear()
    editor.FILE_SAVE_AS(tabMove.id)
    const saveAsBMeta = mocks.rendererSendSpy.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')?.[8] as {
      windowGeneration: number
      tabInstanceId: string
      opSeq: number
    }
    expect(saveAsBMeta.opSeq).toBeGreaterThan(1)

    // Simulate an older move-to (opSeq = saveAsBMeta.opSeq - 1) opened BEFORE Save As B committed
    mocks.mainListeners.get('mt::response-file-move-to')?.(
      { sender: mocks.fakeWin.webContents },
      {
        id: tabMove.id,
        pathname: twoPath,
        writeMeta: {
          windowGeneration: saveAsBMeta.windowGeneration,
          tabInstanceId: saveAsBMeta.tabInstanceId,
          requestId: 'move-same-tab-old',
          opSeq: saveAsBMeta.opSeq - 1
        }
      }
    )
    saveAsBDialog.resolve({ filePath: path.join(dir, 'int-three.md'), canceled: false })
    await flushAsync(10)

    const threePath = path.join(dir, 'int-three.md')
    expect(tabMove.pathname).toBe(threePath)
    mocks.fsRenameSpy.mockClear()
    mocks.moveHistoryPathSpy.mockClear()
    moveRecentSpy.mockClear()

    delayedMoveSameTab.resolve({ filePath: onePath, canceled: false })
    await flushAsync(10)
    expect(mocks.fsRenameSpy, 'late move-to after newer Save As must not rename disk file').not.toHaveBeenCalled()
    expect(tabMove.pathname).toBe(threePath)
    expect(mocks.moveHistoryPathSpy).not.toHaveBeenCalled()
    expect(moveRecentSpy).not.toHaveBeenCalled()
  })

  it('SAVEAS-ORDER-04: new edit during delayed Save As keeps dirty; failure of older Save As after newer Save As committed does not flip saved state', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'edit-orig.md')
    const onePath = path.join(dir, 'edit-one.md')
    const twoPath = path.join(dir, 'edit-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-edit', {
      pathname: origPath,
      filename: 'edit-orig.md',
      markdown: '# v1\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    const dA = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy.mockImplementationOnce(() => dA.promise)
    editor.FILE_SAVE_AS(tab.id)

    // User edits while Save As A is still pending
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# v2\n')
    tab.markdown = '# v2\n'
    tab.isSaved = false

    dA.resolve({ filePath: onePath, canceled: false })
    await vi.waitFor(() => {
      expect(mocks.mainSendSpy.mock.calls.some(([ch, p]) =>
        ch === 'mt::set-pathname' &&
        (p as { pathname?: string; revision?: number; writeMeta?: { requestId?: string } }).pathname === onePath &&
        (p as { revision?: number }).revision === rev1 &&
        Boolean((p as { writeMeta?: { requestId?: string } }).writeMeta?.requestId)
      )).toBe(true)
      expect(tab.pathname).toBe(onePath)
      expect(readFileSync(onePath, 'utf8')).toBe('# v1\n')
      expect(readFileSync(origPath, 'utf8')).toBe('# orig\n')
    }, { timeout: 2000, interval: 5 })
    expect(tab.isSaved, 'Save As of rev1 must leave rev2 dirty').toBe(false)

    // Now test stale failure: older Save As A fails AFTER newer Save As B committed
    const dOld = makeDeferred<{ filePath: string; canceled: boolean }>()
    const dNew = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy
      .mockImplementationOnce(() => dOld.promise)
      .mockImplementationOnce(() => dNew.promise)

    mocks.rendererSendSpy.mockClear()
    editor.FILE_SAVE_AS(tab.id)
    const oldMeta = mocks.rendererSendSpy.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')?.[8] as {
      windowGeneration: number
      tabInstanceId: string
      requestId: string
    }

    editor.FILE_SAVE_AS(tab.id)
    dNew.resolve({ filePath: twoPath, canceled: false })
    await vi.waitFor(() => {
      expect(mocks.mainSendSpy.mock.calls.some(([ch, p]) =>
        ch === 'mt::set-pathname' &&
        (p as { pathname?: string; revision?: number; writeMeta?: { requestId?: string } }).pathname === twoPath &&
        (p as { revision?: number }).revision === rev2 &&
        Boolean((p as { writeMeta?: { requestId?: string } }).writeMeta?.requestId)
      )).toBe(true)
      expect(tab.pathname).toBe(twoPath)
      expect(readFileSync(twoPath, 'utf8')).toBe('# v2\n')
      expect(readFileSync(origPath, 'utf8')).toBe('# orig\n')
    }, { timeout: 2000, interval: 5 })
    expect(tab.isSaved).toBe(true)

    // Simulate late failure of old Save As A arriving directly at renderer
    mocks.rendererHandlers.get('mt::tab-save-failure')?.(
      {},
      tab.id,
      'EACCES: old save as failed',
      rev2,
      { code: 'EACCES', summary: 'denied' },
      oldMeta
    )
    expect(tab.isSaved, 'stale Save As failure must not flip saved state to dirty').toBe(true)
    expect(editor.saveFailureByTabId[tab.id]).toBeUndefined()
    expect(editor.activeSaveFailureModalTabId).toBeNull()

    // Cancel pending dOld so no dangling promise
    dOld.resolve({ filePath: '', canceled: true })
    await vi.waitFor(() => {
      expect(mocks.mainSendSpy.mock.calls.some(([ch, id, , reason, meta]) =>
        ch === 'mt::tab-save-skipped' &&
        id === tab.id &&
        reason === 'canceled' &&
        (meta as { requestId?: string } | undefined)?.requestId === oldMeta.requestId
      )).toBe(true)
    }, { timeout: 2000, interval: 5 })
  })

  it('SAVEAS-ORDER-05: rejects stale flush-saved-and-close-window and allows legitimate save-before-close', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'close-orig.md')
    const twoPath = path.join(dir, 'close-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-close', {
      pathname: origPath,
      filename: 'close-orig.md',
      markdown: '# v1\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    // Start Save As to two.md and commit
    mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: twoPath, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(twoPath)
      expect(tab.isSaved).toBe(true)
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === twoPath
        )
      ).toBe(true)
      expect(existsSync(twoPath)).toBe(true)
      expect(readFileSync(twoPath, 'utf8')).toBe('# v1\n')
    }, { timeout: 2000 })

    // Dirty rev2 and verify stale flush-saved-and-close-window (older opSeq) is rejected
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# v2\n')
    tab.markdown = '# v2\n'
    tab.isSaved = false

    mocks.rendererSendSpy.mockClear()
    await mocks.rendererHandlers.get('mt::flush-saved-and-close-window')?.(
      {},
      [
        {
          id: tab.id,
          revision: rev2,
          pathname: origPath,
          filename: 'close-orig.md',
          windowGeneration: getActiveDocumentWriteWindowGeneration(42)!.windowGeneration,
          tabInstanceId: (mocks.mainSendSpy.mock.calls.find(([ch]) => ch === 'mt::set-pathname')?.[1] as { writeMeta?: { tabInstanceId: string } })?.writeMeta?.tabInstanceId,
          requestId: 'stale-close-req',
          opSeq: 0
        }
      ],
      {
        windowGeneration: getActiveDocumentWriteWindowGeneration(42)!.windowGeneration,
        requestId: 'stale-close-req'
      }
    )
    expect(tab.pathname, 'stale flush-saved-and-close-window must not revert path').toBe(twoPath)
    expect(tab.isSaved, 'stale flush-saved-and-close-window must not clear dirty').toBe(false)
    expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(0)

    // Legitimate close-window-confirm + save succeeds and closes window
    mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 0 }) // Save
    mocks.rendererSendSpy.mockClear()
    mocks.rendererHandlers.get('mt::ask-for-close')?.({})
    await vi.waitFor(() => {
      expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(1)
      expect(existsSync(twoPath)).toBe(true)
      expect(readFileSync(twoPath, 'utf8')).toBe('# v2\n')
      expect(tab.isSaved).toBe(true)
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
    }, { timeout: 2000 })
  })

  it('SAVEAS-ORDER-06: 1,000 canceled Save As and 1,000 canceled close requests emit clean cancel acks with zero residual state', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'cancel.md')
    writeFileSync(origPath, '# cancel\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-cancel', {
      pathname: origPath,
      filename: 'cancel.md',
      markdown: '# cancel\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# cancel\n')

    mocks.showSaveDialogSpy.mockResolvedValue({ filePath: '', canceled: true })
    mocks.showMessageBoxSpy.mockResolvedValue({ response: 3 }) // Cancel

    for (let i = 0; i < 1000; i += 1) {
      editor.FILE_SAVE_AS(tab.id)
    }
    await flushAsync(10)

    const skippedSaveAsCount = mocks.mainSendSpy.mock.calls.filter(
      ([ch, id, , reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && reason === 'canceled'
    ).length
    expect(skippedSaveAsCount, 'every canceled Save As must send a canceled ack to release its requestId').toBe(1000)

    mocks.mainSendSpy.mockClear()
    for (let i = 0; i < 1000; i += 1) {
      mocks.rendererHandlers.get('mt::ask-for-close')?.({})
    }
    await flushAsync(10)

    const cancelledCloseCount = mocks.mainSendSpy.mock.calls.filter(
      ([ch]) => ch === 'mt::close-window-cancelled'
    ).length
    expect(cancelledCloseCount, 'every canceled close-window-confirm must send cancel ack to release its tx/requestId').toBe(1000)
    expect(tab.isSaved).toBe(false)
    expect(tab.pathname).toBe(origPath)
    expect(getDocumentWriteTrackerStats()).toEqual({
      tabIdentityCount: 1,
      issuedWriteRequestIdsCount: 0,
      lastCommittedPathOpCount: 0,
      hasPendingCloseWindowTx: false,
      hasPendingCloseTabsTx: false
    })
    expect(getDocumentWriteScopeStats().lastCommittedPathOpCount).toBe(0)
  })

  it('SAVEAS-ORDER-07: write-delayed Save As A (started writing before B committed) cannot regress encryption session or watcher pathname', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'wd-orig.md')
    const onePath = path.join(dir, 'wd-one.md')
    const twoPath = path.join(dir, 'wd-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# orig\n', 'pw-wd')
    documentEncryptionSessions.setSession({
      tabId: 'tab-wd',
      windowId: 42,
      pathname: origPath,
      derivedKey,
      salt,
      scrypt
    })

    const tab = makeTab('tab-wd', {
      pathname: origPath,
      filename: 'wd-orig.md',
      markdown: '# draft\n',
      isSaved: false,
      isEncrypted: true
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# draft\n')

    // Capture A's real writeMeta, commit B first via Save As, then finish writeTabMarkdownToDisk for A directly
    mocks.rendererSendSpy.mockClear()
    const dA = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy.mockImplementationOnce(() => dA.promise)
    editor.FILE_SAVE_AS(tab.id)
    const metaA = mocks.rendererSendSpy.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')?.[8] as {
      windowGeneration: number
      tabInstanceId: string
      requestId: string
      opSeq: number
    }
    expect(metaA.opSeq).toBeGreaterThan(0)

    mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: twoPath, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(twoPath)
      expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)
      expect(existsSync(twoPath)).toBe(true)
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === twoPath
        )
      ).toBe(true)
    }, { timeout: 2000 })

    // Now test writeTabMarkdownToDisk's onBeforePathnameUpdate guard when an older write finishes after B committed
    const { writeTabMarkdownToDisk } = await import('main_renderer/encryption/encryptedSaveHelper')
    const { tryCommitDocumentPathOp } = await import('main_renderer/filesystem')
    await writeTabMarkdownToDisk({
      tabId: tab.id,
      revisionScope: `win:42:g:${metaA.windowGeneration}:inst:${metaA.tabInstanceId}:tab:${tab.id}`,
      filePath: onePath,
      markdown: '# stale A\n',
      options: {
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false
      },
      revision: rev1,
      onBeforePathnameUpdate: () => tryCommitDocumentPathOp(42, tab.id, metaA)
    })

    expect(
      documentEncryptionSessions.getSession(tab.id)?.pathname,
      'stale encrypted write finishing after B committed must not regress session.pathname'
    ).toBe(twoPath)
    expect(documentEncryptionSessions.isEncryptedPath(onePath)).toBe(true)

    // Cancel pending dialog A cleanly
    dA.resolve({ filePath: '', canceled: true })
    await vi.waitFor(() => {
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, id, , reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && reason === 'canceled'
        )
      ).toBe(true)
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
    }, { timeout: 2000 })

    // Normal Save C writes ONLY two.md with exact bytes
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# Final C\n')
    tab.markdown = '# Final C\n'
    tab.isSaved = false
    editor.FILE_SAVE(tab.id)
    await vi.waitFor(() => {
      expect(tab.isSaved).toBe(true)
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, id, rev]) => ch === 'mt::tab-saved' && id === tab.id && rev === rev2
        )
      ).toBe(true)
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
    }, { timeout: 2000 })

    const decryptedTwo = await decryptDocumentEnvelope(readFileSync(twoPath, 'utf8'), 'pw-wd')
    expect(decryptedTwo.ok).toBe(true)
    if (!decryptedTwo.ok) throw new Error('expected two.md to decrypt')
    expect(decryptedTwo.plaintext).toBe('# Final C\n')
    const decryptedOne = await decryptDocumentEnvelope(readFileSync(onePath, 'utf8'), 'pw-wd')
    expect(decryptedOne.ok).toBe(true)
    if (!decryptedOne.ok) throw new Error('expected one.md to decrypt')
    expect(decryptedOne.plaintext).toBe('# stale A\n')
  })

  it('SAVEAS-R6-01: Save As completing while ordinary save is in-flight updates pathname and routes subsequent save C to two.md', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r6-01-orig.md')
    const twoPath = path.join(dir, 'r6-01-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r6-01', {
      pathname: origPath,
      filename: 'r6-01-orig.md',
      markdown: '# A\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# A\n')

    // Intercept ordinary save IPC so it stays in-flight while Save As completes
    const origSend = window.electron.ipcRenderer.send
    const heldSaves: unknown[][] = []
    window.electron.ipcRenderer.send = ((...args: unknown[]) => {
      if (args[0] === 'mt::response-file-save' && args[3] === origPath) {
        heldSaves.push(args)
        mocks.rendererSendSpy(...args)
        return
      }
      ;(origSend as (...a: unknown[]) => void)(...args)
    }) as typeof window.electron.ipcRenderer.send

    try {
      editor.FILE_SAVE(tab.id)
      expect(heldSaves).toHaveLength(1)

      mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: twoPath, canceled: false })
      editor.FILE_SAVE_AS(tab.id)
      await vi.waitFor(() => {
        expect(tab.pathname, 'R6-01: Save As receipt must not be dropped by in-flight ordinary save').toBe(twoPath)
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === twoPath
          )
        ).toBe(true)
        expect(existsSync(twoPath)).toBe(true)
      }, { timeout: 2000 })

      // Subsequent ordinary save C must write ONLY to two.md, not orig.md
      const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# C\n')
      tab.markdown = '# C\n'
      tab.isSaved = false
      editor.FILE_SAVE(tab.id)
      await vi.waitFor(() => {
        expect(tab.isSaved).toBe(true)
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, id, rev]) => ch === 'mt::tab-saved' && id === tab.id && rev === rev2
          )
        ).toBe(true)
        expect(readFileSync(twoPath, 'utf8'), 'R6-01: save C must land in two.md').toBe('# C\n')
      }, { timeout: 2000 })

      expect(readFileSync(origPath, 'utf8'), 'R6-01: orig.md must remain untouched').toBe('# orig\n')

      // Deliver the held ordinary save to main now; must be skipped and not regress state
      const held = heldSaves[0]
      await mocks.mainListeners.get('mt::response-file-save')?.({ sender: mocks.fakeWin.webContents }, ...held.slice(1))
      await vi.waitFor(() => {
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, id, , reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && reason === 'superseded'
          )
        ).toBe(true)
        expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
      }, { timeout: 2000 })
      expect(tab.pathname).toBe(twoPath)
      expect(readFileSync(origPath, 'utf8')).toBe('# orig\n')
    } finally {
      window.electron.ipcRenderer.send = origSend
    }
  })

  it('SAVEAS-R6-02: edit B during in-flight Save As (plaintext & encrypted) does not write B to old path, falsely mark saved, or regress encryption session', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r6-02-orig.md')
    const twoPath = path.join(dir, 'r6-02-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r6-02', {
      pathname: origPath,
      filename: 'r6-02-orig.md',
      markdown: '# A\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# A\n')

    const dSaveAs = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy.mockImplementationOnce(() => dSaveAs.promise)
    editor.FILE_SAVE_AS(tab.id)

    // User edits B while Save As is pending and autosave fires toward origPath
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# B\n')
    tab.markdown = '# B\n'
    tab.isSaved = false

    const origSend = window.electron.ipcRenderer.send
    const heldAutosaves: unknown[][] = []
    window.electron.ipcRenderer.send = ((...args: unknown[]) => {
      if (args[0] === 'mt::response-file-save' && args[3] === origPath) {
        heldAutosaves.push(args)
        mocks.rendererSendSpy(...args)
        return
      }
      ;(origSend as (...a: unknown[]) => void)(...args)
    }) as typeof window.electron.ipcRenderer.send

    try {
      editor.HANDLE_AUTO_SAVE({
        id: tab.id,
        revision: rev2,
        filename: tab.filename,
        pathname: origPath,
        markdown: '# B\n',
        options: {
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          adjustLineEndingOnSave: false,
          trimTrailingNewline: 3
        }
      })
      await vi.waitFor(() => {
        expect(heldAutosaves.length).toBeGreaterThanOrEqual(0)
      }, { timeout: 200 })
      // Trigger manual flush if autosave timer has not yet dispatched synchronously
      if (heldAutosaves.length === 0) {
        editor.FILE_SAVE(tab.id)
      }
      await vi.waitFor(() => {
        expect(heldAutosaves).toHaveLength(1)
      }, { timeout: 2000 })

      // Save As completes to two.md (with revision 1 content A)
      dSaveAs.resolve({ filePath: twoPath, canceled: false })
      await vi.waitFor(() => {
        expect(tab.pathname).toBe(twoPath)
        expect(existsSync(twoPath)).toBe(true)
        expect(readFileSync(twoPath, 'utf8')).toBe('# A\n')
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === twoPath
          )
        ).toBe(true)
      }, { timeout: 2000 })
      expect(tab.isSaved).toBe(false)

      // Now stale autosave/save targeting origPath reaches main
      const held = heldAutosaves[0]
      await mocks.mainListeners.get('mt::response-file-save')?.({ sender: mocks.fakeWin.webContents }, ...held.slice(1))
      await vi.waitFor(() => {
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, id, rev, reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && rev === rev2 && reason === 'superseded'
          )
        ).toBe(true)
      }, { timeout: 2000 })

      expect(readFileSync(origPath, 'utf8'), 'R6-02: stale autosave B must not overwrite orig.md').toBe('# orig\n')
      expect(tab.isSaved, 'R6-02: stale autosave must not mark tab saved while two.md still has A').toBe(false)
      expect(readFileSync(twoPath, 'utf8')).toBe('# A\n')

      // Now test encrypted session does not regress when stale save arrives after Save As commits
      const encOrig = path.join(dir, 'r6-02-enc-orig.md')
      const encTwo = path.join(dir, 'r6-02-enc-two.md')
      const { derivedKey, salt, scrypt, envelope: encOrigEnv } = await encryptDocumentEnvelope('# enc-orig\n', 'pw-r602')
      writeFileSync(encOrig, encOrigEnv, 'utf8')
      documentEncryptionSessions.setSession({
        tabId: 'tab-r6-02-enc',
        windowId: 42,
        pathname: encOrig,
        derivedKey,
        salt,
        scrypt
      })
      const encTab = makeTab('tab-r6-02-enc', {
        pathname: encOrig,
        filename: 'r6-02-enc-orig.md',
        markdown: '# enc-A\n',
        isSaved: false,
        isEncrypted: true
      })
      editor.tabs.push(encTab)
      editor.updateTabIdToIndex()
      const encRev1 = documentRevisionSnapshots.advanceContentRevision(encTab.id)
      documentRevisionSnapshots.seedMarkdown(encTab.id, encRev1, '# enc-A\n')

      const dEncSaveAs = makeDeferred<{ filePath: string; canceled: boolean }>()
      mocks.showSaveDialogSpy.mockImplementationOnce(() => dEncSaveAs.promise)
      editor.FILE_SAVE_AS(encTab.id)

      const encRev2 = documentRevisionSnapshots.advanceContentRevision(encTab.id)
      documentRevisionSnapshots.seedMarkdown(encTab.id, encRev2, '# enc-B\n')
      encTab.markdown = '# enc-B\n'
      encTab.isSaved = false

      const heldEncSaves: unknown[][] = []
      window.electron.ipcRenderer.send = ((...args: unknown[]) => {
        if (args[0] === 'mt::response-file-save' && args[3] === encOrig) {
          heldEncSaves.push(args)
          mocks.rendererSendSpy(...args)
          return
        }
        ;(origSend as (...a: unknown[]) => void)(...args)
      }) as typeof window.electron.ipcRenderer.send

      editor.FILE_SAVE(encTab.id)
      await vi.waitFor(() => {
        expect(heldEncSaves).toHaveLength(1)
      }, { timeout: 2000 })

      dEncSaveAs.resolve({ filePath: encTwo, canceled: false })
      await vi.waitFor(() => {
        expect(encTab.pathname).toBe(encTwo)
        expect(documentEncryptionSessions.getSession(encTab.id)?.pathname).toBe(encTwo)
        expect(existsSync(encTwo)).toBe(true)
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === encTwo
          )
        ).toBe(true)
      }, { timeout: 2000 })
      expect(encTab.isSaved).toBe(false)

      // Deliver stale encrypted save targeting encOrig; must be skipped and not regress session or dirty state
      await mocks.mainListeners.get('mt::response-file-save')?.({ sender: mocks.fakeWin.webContents }, ...heldEncSaves[0].slice(1))
      await vi.waitFor(() => {
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, id, rev, reason]) => ch === 'mt::tab-save-skipped' && id === encTab.id && rev === encRev2 && reason === 'superseded'
          )
        ).toBe(true)
      }, { timeout: 2000 })
      expect(documentEncryptionSessions.getSession(encTab.id)?.pathname, 'R6-02: encryption session pathname must stay encTwo').toBe(encTwo)
      expect(encTab.isSaved, 'R6-02: stale encrypted autosave must not mark encTab saved').toBe(false)
      const encOrigDec = await decryptDocumentEnvelope(readFileSync(encOrig, 'utf8'), 'pw-r602')
      expect(encOrigDec.ok && encOrigDec.plaintext).toBe('# enc-orig\n')
      const encTwoDec = await decryptDocumentEnvelope(readFileSync(encTwo, 'utf8'), 'pw-r602')
      expect(encTwoDec.ok && encTwoDec.plaintext).toBe('# enc-A\n')

      // Saving now writes latest encrypted B to encTwo cleanly
      editor.FILE_SAVE(encTab.id)
      await vi.waitFor(() => {
        expect(encTab.isSaved).toBe(true)
        expect(
          mocks.mainSendSpy.mock.calls.some(
            ([ch, id, rev]) => ch === 'mt::tab-saved' && id === encTab.id && rev === encRev2
          )
        ).toBe(true)
      }, { timeout: 2000 })
      const encTwoAfter = await decryptDocumentEnvelope(readFileSync(encTwo, 'utf8'), 'pw-r602')
      expect(encTwoAfter.ok && encTwoAfter.plaintext).toBe('# enc-B\n')
    } finally {
      window.electron.ipcRenderer.send = origSend
    }
  })

  it('SAVEAS-R6-03: two concurrent Save As completing in order update watcher from previous committed path (one -> two) with zero leaked watch on close', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r6-03-orig.md')
    const onePath = path.join(dir, 'r6-03-one.md')
    const twoPath = path.join(dir, 'r6-03-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r6-03', {
      pathname: origPath,
      filename: 'r6-03-orig.md',
      markdown: '# v1\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    const dA = makeDeferred<{ filePath: string; canceled: boolean }>()
    const dB = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy
      .mockImplementationOnce(() => dA.promise)
      .mockImplementationOnce(() => dB.promise)

    mocks.emitSpy.mockClear()
    editor.FILE_SAVE_AS(tab.id)
    editor.FILE_SAVE_AS(tab.id)

    // Complete A first (orig -> one), then B second (must be one -> two, NOT orig -> two!)
    dA.resolve({ filePath: onePath, canceled: false })
    await vi.waitFor(() => {
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, payload]) =>
            ch === 'mt::set-pathname' && (payload as { pathname?: string }).pathname === onePath
        )
      ).toBe(true)
      expect(readFileSync(onePath, 'utf8')).toBe('# v1\n')
    }, { timeout: 2000 })
    dB.resolve({ filePath: twoPath, canceled: false })
    await vi.waitFor(() => {
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, payload]) =>
            ch === 'mt::set-pathname' && (payload as { pathname?: string }).pathname === twoPath
        )
      ).toBe(true)
      expect(readFileSync(twoPath, 'utf8')).toBe('# v1\n')
    }, { timeout: 2000 })

    const changeCalls = mocks.emitSpy.mock.calls.filter(([ch]) => ch === 'window-change-file-path')
    expect(changeCalls).toEqual([
      ['window-change-file-path', 42, onePath, origPath],
      ['window-change-file-path', 42, twoPath, onePath]
    ])
  })

  it('SAVEAS-R6-04: legitimate save-and-close-window succeeds exactly once for untitled and mixed tabs while rejecting cross-tx opSeq', async() => {
    const dir = makeTempDir()
    const existingPath = path.join(dir, 'r6-04-existing.md')
    const untitledPath = path.join(dir, 'r6-04-untitled.md')
    const mixedUntitledPath = path.join(dir, 'r6-04-mixed-untitled.md')
    writeFileSync(existingPath, '# old\n', 'utf8')

    // Case 1: single untitled tab (T6c)
    {
      const { editor } = setupWindowAndEditor()
      const untitledTab = makeTab('t6c1', {
        pathname: '',
        filename: 'Untitled-1',
        markdown: '# only untitled\n',
        isSaved: false
      })
      editor.tabs = [untitledTab]
      editor.currentFile = untitledTab
      editor.updateTabIdToIndex()
      const r1 = documentRevisionSnapshots.advanceContentRevision(untitledTab.id)
      documentRevisionSnapshots.seedMarkdown(untitledTab.id, r1, '# only untitled\n')

      mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: untitledPath, canceled: false })
      mocks.rendererSendSpy.mockClear()
      mocks.rendererHandlers.get('mt::ask-for-close')?.({})
      await vi.waitFor(() => {
        expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(1)
        expect(readFileSync(untitledPath, 'utf8')).toBe('# only untitled\n')
      }, { timeout: 2000 })

      expect(readFileSync(untitledPath, 'utf8')).toBe('# only untitled\n')
      expect(untitledTab.isSaved).toBe(true)
      expect(
        mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window'),
        'R6-04 / T6c: single untitled tab save-and-close must emit mt::close-window once'
      ).toHaveLength(1)
    }

    // Case 2: mixed existing + untitled tabs (T6b)
    {
      const { editor } = setupWindowAndEditor()
      const existingTab = makeTab('t6b1', {
        pathname: existingPath,
        filename: 'r6-04-existing.md',
        markdown: '# updated existing\n',
        isSaved: false
      })
      const untitledTab = makeTab('t6b2', {
        pathname: '',
        filename: 'Untitled-2',
        markdown: '# mixed untitled\n',
        isSaved: false
      })
      editor.tabs = [existingTab, untitledTab]
      editor.currentFile = untitledTab
      editor.updateTabIdToIndex()
      const r1 = documentRevisionSnapshots.advanceContentRevision(existingTab.id)
      documentRevisionSnapshots.seedMarkdown(existingTab.id, r1, '# updated existing\n')
      const r2 = documentRevisionSnapshots.advanceContentRevision(untitledTab.id)
      documentRevisionSnapshots.seedMarkdown(untitledTab.id, r2, '# mixed untitled\n')

      mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: mixedUntitledPath, canceled: false })
      mocks.rendererSendSpy.mockClear()
      mocks.rendererHandlers.get('mt::ask-for-close')?.({})
      await vi.waitFor(() => {
        expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(1)
        expect(readFileSync(mixedUntitledPath, 'utf8')).toBe('# mixed untitled\n')
      }, { timeout: 2000 })

      expect(readFileSync(existingPath, 'utf8')).toBe('# updated existing\n')
      expect(readFileSync(mixedUntitledPath, 'utf8')).toBe('# mixed untitled\n')
      expect(
        mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window'),
        'R6-04 / T6b: mixed existing+untitled save-and-close must emit mt::close-window once'
      ).toHaveLength(1)

      // Cross-transaction receipt reusing the SAME opSeq must STILL be rejected
      const r3 = documentRevisionSnapshots.advanceContentRevision(untitledTab.id)
      documentRevisionSnapshots.seedMarkdown(untitledTab.id, r3, '# dirty again\n')
      untitledTab.isSaved = false
      const setPathPayload = [...mocks.mainSendSpy.mock.calls]
        .reverse()
        .find(([ch, p]) => ch === 'mt::set-pathname' && (p as { id: string }).id === untitledTab.id)?.[1] as {
        writeMeta: { windowGeneration: number; tabInstanceId: string; opSeq: number }
      }
      mocks.rendererSendSpy.mockClear()
      await mocks.rendererHandlers.get('mt::flush-saved-and-close-window')?.(
        {},
        [
          {
            id: untitledTab.id,
            revision: r3,
            pathname: mixedUntitledPath,
            filename: 'r6-04-mixed-untitled.md',
            windowGeneration: setPathPayload.writeMeta.windowGeneration,
            tabInstanceId: setPathPayload.writeMeta.tabInstanceId,
            requestId: 'cross-tx-reused-opseq',
            opSeq: setPathPayload.writeMeta.opSeq
          }
        ],
        {
          windowGeneration: setPathPayload.writeMeta.windowGeneration,
          requestId: 'cross-tx-reused-opseq'
        }
      )
      expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(0)
      expect(untitledTab.isSaved).toBe(false)
    }
  })

  it('SAVEAS-R6-05: older Save As succeeding after newer same-revision Save As failed must not clear newer failure alert', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r6-05-orig.md')
    const onePath = path.join(dir, 'r6-05-one.md')
    const twoPath = path.join(dir, 'r6-05-two.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r6-05', {
      pathname: origPath,
      filename: 'r6-05-orig.md',
      markdown: '# v1\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    const dOld = makeDeferred<{ filePath: string; canceled: boolean }>()
    const dNew = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy
      .mockImplementationOnce(() => dOld.promise)
      .mockImplementationOnce(() => dNew.promise)

    mocks.rendererSendSpy.mockClear()
    editor.FILE_SAVE_AS(tab.id)
    editor.FILE_SAVE_AS(tab.id)
    const sentSaveAs = mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::response-file-save-as')
    const newMeta = sentSaveAs[1][8] as {
      windowGeneration: number
      tabInstanceId: string
      requestId: string
      opSeq: number
    }

    // Newer Save As B fails at rev1
    mocks.rendererHandlers.get('mt::tab-save-failure')?.(
      {},
      tab.id,
      'ENOSPC: disk full on two.md',
      rev1,
      { code: 'ENOSPC', summary: 'disk full' },
      newMeta
    )
    expect(editor.saveFailureByTabId[tab.id]).toBeTruthy()
    expect(tab.isSaved).toBe(false)

    // Older Save As A succeeds late at the SAME rev1
    dOld.resolve({ filePath: onePath, canceled: false })
    await vi.waitFor(() => {
      expect(existsSync(onePath)).toBe(true)
      expect(readFileSync(onePath, 'utf8')).toBe('# v1\n')
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, p]) => ch === 'mt::set-pathname' && (p as { pathname?: string }).pathname === onePath
        )
      ).toBe(true)
    }, { timeout: 2000 })

    expect(
      editor.saveFailureByTabId[tab.id],
      'R6-05: older Save As success must not clear failure state of newer same-revision Save As'
    ).toBeTruthy()
    expect(tab.isSaved, 'R6-05: tab must stay dirty when newer Save As failure is active').toBe(false)

    // Clean up dNew
    dNew.resolve({ filePath: '', canceled: true })
    await vi.waitFor(() => {
      expect(
        mocks.mainSendSpy.mock.calls.some(
          ([ch, id, , reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && reason === 'canceled'
        )
      ).toBe(true)
    }, { timeout: 2000 })
    expect(twoPath).toBeTruthy()
  })

  it('SAVEAS-R6-06: canceling Save As while ordinary save is in-flight releases saveas requestId with zero residual', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r6-06-orig.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r6-06', {
      pathname: origPath,
      filename: 'r6-06-orig.md',
      markdown: '# v1\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    const dSaveAs = makeDeferred<{ filePath: string; canceled: boolean }>()
    mocks.showSaveDialogSpy.mockImplementationOnce(() => dSaveAs.promise)
    editor.FILE_SAVE_AS(tab.id)

    const origSend = window.electron.ipcRenderer.send
    const heldSaves: unknown[][] = []
    window.electron.ipcRenderer.send = ((...args: unknown[]) => {
      if (args[0] === 'mt::response-file-save' && args[3] === origPath) {
        heldSaves.push(args)
        return
      }
      ;(origSend as (...a: unknown[]) => void)(...args)
    }) as typeof window.electron.ipcRenderer.send

    try {
      // Ordinary save enters autosaveQueue inFlight
      editor.FILE_SAVE(tab.id)
      expect(heldSaves).toHaveLength(1)

      // Now cancel Save As while ordinary save is still inFlight (T5b-probe)
      dSaveAs.resolve({ filePath: '', canceled: true })
      await flushAsync(10)

      // Only the 1 in-flight ordinary save requestId should remain!
      expect(
        getDocumentWriteTrackerStats().issuedWriteRequestIdsCount,
        'T5b-probe: canceled saveas requestId must be released even while ordinary save is in-flight'
      ).toBe(1)

      // Complete the ordinary save -> count drops to 0
      await mocks.mainListeners.get('mt::response-file-save')?.({ sender: mocks.fakeWin.webContents }, ...heldSaves[0].slice(1))
      await flushAsync(10)
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
    } finally {
      window.electron.ipcRenderer.send = origSend
    }
  })

  it('SAVEAS-R7-01 (P1-01): pausing old autosave B after tmpfile sync, completing Save As or Rename, then resuming B never overwrites/recreates old path (plaintext, encrypted, mixed-EOL)', async() => {
    const fsPromises = await import('node:fs/promises')
    const dir = makeTempDir()

    const runScenario = async(mode: 'plaintext' | 'encrypted' | 'mixed-eol', transition: 'saveas' | 'rename') => {
      const origPath = path.join(dir, `r701-${mode}-${transition}-orig.md`)
      const twoPath = path.join(dir, `r701-${mode}-${transition}-two.md`)
      const origText = mode === 'mixed-eol' ? 'line1\r\nline2\norig\n' : '# orig\n'
      const bodyA = mode === 'mixed-eol' ? 'line1\r\nline2\nnewA\n' : '# new A\n'
      const bodyBOld = mode === 'mixed-eol' ? 'line1\r\nline2\noldB\n' : '# old B\n'
      const bodyBNew = mode === 'mixed-eol' ? 'line1\r\nline2\nnewB\n' : '# new B\n'
      const tabId = `tab-r701-${mode}-${transition}`
      const password = `pw-r701-${mode}-${transition}`

      if (mode === 'encrypted') {
        const enc = await encryptDocumentEnvelope(origText, password)
        writeFileSync(origPath, enc.envelope, 'utf8')
        documentEncryptionSessions.setSession({
          tabId,
          windowId: 42,
          pathname: origPath,
          derivedKey: enc.derivedKey,
          salt: enc.salt,
          scrypt: enc.scrypt
        })
      } else {
        writeFileSync(origPath, origText, 'utf8')
      }

      const { editor } = setupWindowAndEditor()
      const tab = makeTab(tabId, {
        pathname: origPath,
        filename: path.basename(origPath),
        markdown: bodyBOld,
        isSaved: false,
        isEncrypted: mode === 'encrypted',
        lineEnding: mode === 'mixed-eol' ? 'crlf' : 'lf',
        adjustLineEndingOnSave: false
      })
      editor.tabs = [tab]
      editor.currentFile = tab
      editor.updateTabIdToIndex()
      const revB1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, revB1, bodyBOld)

      // Gate fsPromises.chmod on tmpfiles targeting origPath so old autosave B pauses right before beforeCommit + renameSync
      const pausedGate = makeDeferred<void>()
      const enteredGate = makeDeferred<void>()
      const origChmod = fsPromises.default.chmod
      const chmodSpy = vi.spyOn(fsPromises.default, 'chmod').mockImplementation(async(target, modeArg) => {
        if (String(target).includes(`${path.basename(origPath)}.inkiva-`)) {
          enteredGate.resolve()
          await pausedGate.promise
        }
        return origChmod.call(fsPromises.default, target, modeArg)
      })

      try {
        // Start old autosave/save B toward origPath and wait until its tmpfile is synced & paused before replace
        editor.FILE_SAVE(tab.id)
        await vi.waitFor(() => enteredGate.promise, { timeout: 2000 })

        // Now complete Save As or Rename to twoPath while B is paused right before renameSync
        const revA = documentRevisionSnapshots.advanceContentRevision(tab.id)
        documentRevisionSnapshots.seedMarkdown(tab.id, revA, bodyA)
        tab.markdown = bodyA

        if (transition === 'saveas') {
          mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: twoPath, canceled: false })
          editor.FILE_SAVE_AS(tab.id)
          await vi.waitFor(() => {
            expect(tab.pathname).toBe(twoPath)
            expect(existsSync(twoPath)).toBe(true)
          }, { timeout: 2000 })
        } else {
          // Real fs.rename so origPath disappears on disk
          const { renameSync } = await import('node:fs')
          mocks.fsRenameSpy.mockImplementationOnce((src: string, dest: string) => {
            renameSync(src, dest)
            return Promise.resolve()
          })
          await editor.RENAME(path.basename(twoPath))
          await vi.waitFor(() => {
            expect(tab.pathname).toBe(twoPath)
            expect(existsSync(twoPath)).toBe(true)
            expect(existsSync(origPath)).toBe(false)
          }, { timeout: 2000 })
        }

        // Resume paused old B right before renameSync -> MUST abort before replacing/recreating origPath!
        pausedGate.resolve()
        await vi.waitFor(() => {
          expect(
            mocks.mainSendSpy.mock.calls.some(
              ([ch, id, rev, reason]) => ch === 'mt::tab-save-skipped' && id === tab.id && rev === revB1 && reason === 'superseded'
            )
          ).toBe(true)
        }, { timeout: 2000 })

        if (transition === 'saveas') {
          if (mode === 'encrypted') {
            const dec = await decryptDocumentEnvelope(readFileSync(origPath, 'utf8'), password)
            expect(dec.ok && dec.plaintext, `P1-01 (${mode}/saveas): origPath must stay unchanged`).toBe(origText)
          } else {
            expect(readFileSync(origPath, 'utf8'), `P1-01 (${mode}/saveas): origPath must stay unchanged`).toBe(origText)
          }
        } else {
          expect(existsSync(origPath), `P1-01 (${mode}/rename): origPath must not be recreated after rename`).toBe(false)
        }

        // Now save latest B -> must land ONLY in twoPath with exact bytes
        const revB2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
        documentRevisionSnapshots.seedMarkdown(tab.id, revB2, bodyBNew)
        tab.markdown = bodyBNew
        tab.isSaved = false
        editor.FILE_SAVE(tab.id)
        await vi.waitFor(() => {
          expect(tab.isSaved).toBe(true)
        }, { timeout: 2000 })

        if (mode === 'encrypted') {
          const decTwo = await decryptDocumentEnvelope(readFileSync(twoPath, 'utf8'), password)
          expect(decTwo.ok && decTwo.plaintext).toBe(bodyBNew)
          expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)
        } else {
          expect(readFileSync(twoPath, 'utf8')).toBe(bodyBNew)
        }
        expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
      } finally {
        pausedGate.resolve()
        chmodSpy.mockRestore()
      }
    }

    await runScenario('plaintext', 'saveas')
    await runScenario('plaintext', 'rename')
    await runScenario('encrypted', 'saveas')
    await runScenario('mixed-eol', 'rename')
  })

  it('SAVEAS-R7-02 (P1-02): after Save As one.md, stale-source rename orig->two is rejected so target keeps real bytes, encryption session stays one.md, and dirty state blocks silent close', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r702-orig.md')
    const onePath = path.join(dir, 'r702-one.md')
    const twoPath = path.join(dir, 'r702-two.md')
    const origText = 'line1\r\norig-old\n'
    const v1Text = 'line1\r\nsaved-v1\n'

    const { derivedKey, salt, scrypt, envelope } = await encryptDocumentEnvelope(origText, 'pw-r702')
    writeFileSync(origPath, envelope, 'utf8')
    documentEncryptionSessions.setSession({
      tabId: 'tab-r702',
      windowId: 42,
      pathname: origPath,
      derivedKey,
      salt,
      scrypt
    })

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r702', {
      pathname: origPath,
      filename: 'r702-orig.md',
      markdown: v1Text,
      isSaved: false,
      isEncrypted: true,
      lineEnding: 'crlf',
      adjustLineEndingOnSave: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, v1Text)

    // 1. Save As one.md completes cleanly
    mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: onePath, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(onePath)
      expect(tab.isSaved).toBe(true)
      expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(onePath)
    }, { timeout: 2000 })

    // 2. Stale-source rename orig -> two arrives with a HIGHER opSeq (simulating capture before Save As finished)
    const setPathMeta = [...mocks.mainSendSpy.mock.calls]
      .reverse()
      .find(([ch, p]) => ch === 'mt::set-pathname' && (p as { id: string }).id === tab.id)?.[1] as {
      writeMeta: { windowGeneration: number; tabInstanceId: string; opSeq: number }
    }
    mocks.fsRenameSpy.mockClear()
    mocks.emitSpy.mockClear()
    mocks.mainListeners.get('mt::rename')?.(
      { sender: mocks.fakeWin.webContents },
      {
        id: tab.id,
        pathname: origPath,
        newPathname: twoPath,
        writeMeta: {
          windowGeneration: setPathMeta.writeMeta.windowGeneration,
          tabInstanceId: setPathMeta.writeMeta.tabInstanceId,
          requestId: 'stale-src-ren-99',
          opSeq: setPathMeta.writeMeta.opSeq + 1
        }
      }
    )
    await flushAsync(6)

    expect(mocks.fsRenameSpy, 'P1-02: stale-source rename orig->two must not move old disk file').not.toHaveBeenCalled()
    expect(existsSync(twoPath), 'P1-02: two.md must not be created from stale orig.md').toBe(false)
    expect(tab.pathname).toBe(onePath)
    expect(documentEncryptionSessions.getSession(tab.id)?.pathname, 'P1-02: encryption session must stay one.md').toBe(onePath)
    expect(mocks.emitSpy.mock.calls.filter(([ch, , p]) => ch === 'window-change-file-path' && p === twoPath)).toHaveLength(0)

    // 3. Direct renderer defense: mismatched identityMove (fromPath=orig while tab is at one) is rejected and blocks silent close if inconsistent
    mocks.moveHistoryPathSpy.mockClear()
    mocks.rendererHandlers.get('mt::set-pathname')?.({}, {
      id: tab.id,
      pathname: twoPath,
      filename: 'r702-two.md',
      writeMeta: {
        windowGeneration: setPathMeta.writeMeta.windowGeneration,
        tabInstanceId: setPathMeta.writeMeta.tabInstanceId,
        requestId: 'stale-src-direct-100',
        opSeq: setPathMeta.writeMeta.opSeq + 2
      },
      identityMove: { fromPath: origPath, pathKind: 'file' }
    })
    expect(tab.pathname, 'P1-02: mismatched identityMove must not rewrite tab.pathname').toBe(onePath)
    expect(mocks.moveHistoryPathSpy).not.toHaveBeenCalled()

    // 4. Legitimate rename one.md -> two.md (matching source) while dirty edit v2 is unsaved:
    //    path/session/watcher move in sync, target still holds v1Text, so tab MUST stay dirty and block silent close
    const v2Dirty = 'line1\r\nunsaved-v2\n'
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, v2Dirty)
    tab.markdown = v2Dirty
    tab.isSaved = false

    const { renameSync } = await import('node:fs')
    mocks.fsRenameSpy.mockImplementationOnce((src: string, dest: string) => {
      renameSync(src, dest)
      return Promise.resolve()
    })
    await editor.RENAME(path.basename(twoPath))
    await vi.waitFor(() => {
      expect(tab.pathname).toBe(twoPath)
      expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)
      expect(existsSync(twoPath)).toBe(true)
    }, { timeout: 2000 })
    const decTwo = await decryptDocumentEnvelope(readFileSync(twoPath, 'utf8'), 'pw-r702')
    expect(decTwo.ok && decTwo.plaintext).toBe(v1Text)
    expect(
      mocks.emitSpy.mock.calls.some(([ch, , next, prev]) => ch === 'window-change-file-path' && next === twoPath && prev === onePath)
    ).toBe(true)
    expect(tab.isSaved, 'P1-02: dirty edit during rename must stay dirty').toBe(false)

    mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 3 })
    mocks.rendererSendSpy.mockClear()
    mocks.rendererHandlers.get('mt::ask-for-close')?.({})
    await flushAsync(4)
    expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(0)
    expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window-confirm')).toHaveLength(1)
  })

  it('SAVEAS-R7-03 (P2-01): Save As failure while ordinary save is in-flight is NOT swallowed, releases its requestId, and older ordinary save success cannot clear failure or mark saved', async() => {
    const dir = makeTempDir()
    const origPath = path.join(dir, 'r703-orig.md')
    writeFileSync(origPath, '# orig\n', 'utf8')

    const { editor } = setupWindowAndEditor()
    const tab = makeTab('tab-r703', {
      pathname: origPath,
      filename: 'r703-orig.md',
      markdown: '# v1\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    const origSend = window.electron.ipcRenderer.send
    const heldSaves: unknown[][] = []
    window.electron.ipcRenderer.send = ((...args: unknown[]) => {
      if (args[0] === 'mt::response-file-save' && args[3] === origPath) {
        heldSaves.push(args)
        mocks.rendererSendSpy(...args)
        return
      }
      ;(origSend as (...a: unknown[]) => void)(...args)
    }) as typeof window.electron.ipcRenderer.send

    try {
      // 1. Ordinary save S1 starts and stays in-flight
      editor.FILE_SAVE(tab.id)
      expect(heldSaves).toHaveLength(1)

      // 2. Save As A is issued while S1 is in-flight, and Save As A fails (EACCES)
      const dSaveAs = makeDeferred<{ filePath: string; canceled: boolean }>()
      mocks.showSaveDialogSpy.mockImplementationOnce(() => dSaveAs.promise)
      mocks.rendererSendSpy.mockClear()
      editor.FILE_SAVE_AS(tab.id)
      const saveAsMeta = mocks.rendererSendSpy.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')?.[8] as {
        windowGeneration: number
        tabInstanceId: string
        requestId: string
        opSeq: number
      }
      expect(saveAsMeta?.requestId).toBeTruthy()
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(2)

      mocks.rendererHandlers.get('mt::tab-save-failure')?.(
        {},
        tab.id,
        'EACCES: Save As denied',
        rev1,
        { code: 'EACCES', summary: 'Permission denied' },
        saveAsMeta
      )

      expect(editor.saveFailureByTabId[tab.id], 'P2-01: Save As failure while ordinary save in-flight must not be swallowed').toBeTruthy()
      expect(editor.saveFailureByTabId[tab.id]?.code).toBe('EACCES')
      expect(editor.activeSaveFailureModalTabId).toBe(tab.id)
      expect(tab.isSaved).toBe(false)
      expect(
        getDocumentWriteTrackerStats().issuedWriteRequestIdsCount,
        'P2-01: failed Save As requestId must be released, leaving only the 1 in-flight ordinary save'
      ).toBe(1)

      // 3. Now older ordinary save S1 completes with mt::tab-saved -> MUST NOT clear failure or mark saved
      const s1Meta = heldSaves[0][8] as { windowGeneration: number; tabInstanceId: string; requestId: string }
      mocks.rendererHandlers.get('mt::tab-saved')?.({}, tab.id, rev1, s1Meta)

      expect(editor.saveFailureByTabId[tab.id], 'P2-01: older ordinary save success must not clear Save As failure').toBeTruthy()
      expect(editor.saveFailureByTabId[tab.id]?.code).toBe('EACCES')
      expect(tab.isSaved, 'P2-01: older ordinary save success must not mark tab saved').toBe(false)
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)

      // 4. Also verify an older ordinary save failure cannot overwrite a newer Save As failure
      const dSaveAs2 = makeDeferred<{ filePath: string; canceled: boolean }>()
      mocks.showSaveDialogSpy.mockImplementationOnce(() => dSaveAs2.promise)
      editor.FILE_SAVE(tab.id)
      const s2Meta = heldSaves[1][8] as { windowGeneration: number; tabInstanceId: string; requestId: string }
      editor.FILE_SAVE_AS(tab.id)
      const saveAs2Meta = mocks.rendererSendSpy.mock.calls
        .filter(([ch]) => ch === 'mt::response-file-save-as')
        .at(-1)?.[8] as { windowGeneration: number; tabInstanceId: string; requestId: string; opSeq: number }
      mocks.rendererHandlers.get('mt::tab-save-failure')?.(
        {},
        tab.id,
        'ENOSPC: disk full on Save As',
        rev1,
        { code: 'ENOSPC', summary: 'Disk full' },
        saveAs2Meta
      )
      mocks.rendererHandlers.get('mt::tab-save-failure')?.(
        {},
        tab.id,
        'EIO: older ordinary failure',
        rev1,
        { code: 'EIO', summary: 'IO error' },
        s2Meta
      )
      expect(editor.saveFailureByTabId[tab.id]?.code, 'P2-01: older failure must not overwrite newer Save As failure').toBe('ENOSPC')
      expect(tab.isSaved).toBe(false)
      expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)

      // Clean up deferred dialogs without leaving unhandled promises
      dSaveAs.resolve({ filePath: '', canceled: true })
      dSaveAs2.resolve({ filePath: '', canceled: true })
      await flushAsync(4)
    } finally {
      window.electron.ipcRenderer.send = origSend
    }
  })

  it('SAVEAS-R8-01 (P1-02 #2056): rename paused after source check and before actual move cannot overwrite new draft A or move old file/assets after Save As commits (plaintext & encrypted, same & different target)', async() => {
    const dir = makeTempDir()
    const { renameSync } = await import('node:fs')

    const runOrdinaryPause = async(mode: 'plaintext' | 'encrypted', targetKind: 'same' | 'different') => {
      const origPath = path.join(dir, `r801-${mode}-${targetKind}-orig.md`)
      const targetA = path.join(dir, `r801-${mode}-${targetKind}-A.md`)
      const renameDest = targetKind === 'same' ? targetA : path.join(dir, `r801-${mode}-${targetKind}-two.md`)
      const origText = '# OLD ORIG\n'
      const newDraftA = '# NEW DRAFT A\n'
      const tabId = `tab-r801-${mode}-${targetKind}`
      const password = `pw-r801-${mode}-${targetKind}`

      if (mode === 'encrypted') {
        const enc = await encryptDocumentEnvelope(origText, password)
        writeFileSync(origPath, enc.envelope, 'utf8')
        documentEncryptionSessions.setSession({
          tabId,
          windowId: 42,
          pathname: origPath,
          derivedKey: enc.derivedKey,
          salt: enc.salt,
          scrypt: enc.scrypt
        })
      } else {
        writeFileSync(origPath, origText, 'utf8')
      }

      const { editor } = setupWindowAndEditor()
      const tab = makeTab(tabId, {
        pathname: origPath,
        filename: path.basename(origPath),
        markdown: newDraftA,
        isSaved: false,
        isEncrypted: mode === 'encrypted'
      })
      editor.tabs = [tab]
      editor.currentFile = tab
      editor.updateTabIdToIndex()
      const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev1, newDraftA)

      // Pause ordinary rename AFTER source check passed (inside exists(newPathname)), right before fsRename
      const renamePaused = makeDeferred<boolean>()
      const renameEntered = makeDeferred<void>()
      mocks.existsSpy.mockImplementationOnce(async() => {
        renameEntered.resolve()
        return renamePaused.promise
      })
      mocks.fsRenameSpy.mockImplementation((src: string, dest: string) => {
        renameSync(src, dest)
        return Promise.resolve()
      })

      const tabMeta = editor.GET_UNSAVED_FILES().find((f) => f.id === tab.id)?.writeMeta
      const renamePromise = mocks.mainListeners.get('mt::rename')?.(
        { sender: mocks.fakeWin.webContents },
        {
          id: tab.id,
          pathname: origPath,
          newPathname: renameDest,
          writeMeta: {
            windowGeneration: tabMeta!.windowGeneration,
            tabInstanceId: tabMeta!.tabInstanceId,
            requestId: `ren-paused-${mode}-${targetKind}`,
            opSeq: 1
          }
        }
      )
      await vi.waitFor(() => renameEntered.promise, { timeout: 2000 })

      // While rename is paused, Save As writes NEW DRAFT A and commits
      mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: targetA, canceled: false })
      editor.FILE_SAVE_AS(tab.id)
      await vi.waitFor(() => {
        expect(tab.pathname).toBe(targetA)
        expect(tab.isSaved).toBe(true)
        expect(existsSync(targetA)).toBe(true)
      }, { timeout: 2000 })

      // Resume paused rename -> MUST NOT overwrite A or move origPath!
      mocks.fsRenameSpy.mockClear()
      mocks.emitSpy.mockClear()
      renamePaused.resolve(false)
      await renamePromise
      await flushAsync(4)

      expect(mocks.fsRenameSpy, `P1-02 #2056 (${mode}/${targetKind}): paused rename must not move disk file after Save As committed`).not.toHaveBeenCalled()
      expect(existsSync(origPath)).toBe(true)
      if (targetKind === 'different') {
        expect(existsSync(renameDest)).toBe(false)
      }
      if (mode === 'encrypted') {
        const decA = await decryptDocumentEnvelope(readFileSync(targetA, 'utf8'), password)
        expect(decA.ok && decA.plaintext).toBe(newDraftA)
        const decOrig = await decryptDocumentEnvelope(readFileSync(origPath, 'utf8'), password)
        expect(decOrig.ok && decOrig.plaintext).toBe(origText)
        expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(targetA)
      } else {
        expect(readFileSync(targetA, 'utf8')).toBe(newDraftA)
        expect(readFileSync(origPath, 'utf8')).toBe(origText)
      }
      expect(tab.pathname).toBe(targetA)
      expect(tab.isSaved).toBe(true)
      expect(mocks.emitSpy.mock.calls.filter(([ch, , next]) => ch === 'window-change-file-path' && next === renameDest)).toHaveLength(0)
    }

    await runOrdinaryPause('plaintext', 'same')
    await runOrdinaryPause('plaintext', 'different')
    await runOrdinaryPause('encrypted', 'same')
    await runOrdinaryPause('encrypted', 'different')

    // Failure recovery: failed rename releases mutex so subsequent Save As succeeds cleanly
    {
      const failOrig = path.join(dir, 'r801-fail-orig.md')
      const failDest = path.join(dir, 'r801-fail-dest.md')
      const recoverDest = path.join(dir, 'r801-recover.md')
      writeFileSync(failOrig, '# fail-orig\n', 'utf8')
      const { editor } = setupWindowAndEditor()
      const tab = makeTab('tab-r801-fail', {
        pathname: failOrig,
        filename: 'r801-fail-orig.md',
        markdown: '# recovered\n',
        isSaved: false
      })
      editor.tabs = [tab]
      editor.currentFile = tab
      editor.updateTabIdToIndex()
      const rev = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev, '# recovered\n')

      mocks.fsRenameSpy.mockRejectedValueOnce(Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }))
      await editor.RENAME(path.basename(failDest))
      await flushAsync(4)
      expect(tab.pathname).toBe(failOrig)

      mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: recoverDest, canceled: false })
      editor.FILE_SAVE_AS(tab.id)
      await vi.waitFor(() => {
        expect(tab.pathname).toBe(recoverDest)
        expect(readFileSync(recoverDest, 'utf8')).toBe('# recovered\n')
      }, { timeout: 2000 })
    }

    // Real AssetsRenameService: pause after source check inside inspect, complete Save As new draft A, resume -> neither .md nor .assets moves!
    {
      const { registerAssetsRenameHandlers } = await import('main_renderer/ipc/assetsRename')
      const { registerWorkspaceReadHandlers } = await import('main_renderer/ipc/workspaceRead')
      const { ASSETS_RENAME_CHANNELS } = await import('@shared/types/assetsRename')
      const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')

      registerWorkspaceReadHandlers()
      registerAssetsRenameHandlers({ getEditorWindows: () => [] })
      mocks.mainListeners.get('watcher-watch-directory')?.({ id: 42, once: vi.fn() }, dir)

      const aOrig = path.join(dir, 'asset-orig.md')
      const aOrigDir = path.join(dir, 'asset-orig.assets')
      const aPic = path.join(aOrigDir, 'pic.png')
      const aSaveAs = path.join(dir, 'asset-saveas-A.md')
      const aDest = path.join(dir, 'asset-renamed-two.md')
      const aDestDir = path.join(dir, 'asset-renamed-two.assets')
      mkdirSync(aOrigDir, { recursive: true })
      writeFileSync(aPic, 'PNGDATA', 'utf8')
      writeFileSync(aOrig, '![pic](./asset-orig.assets/pic.png)\n# OLD\n', 'utf8')

      const { editor } = setupWindowAndEditor()
      const tab = makeTab('tab-r801-assets', {
        pathname: aOrig,
        filename: 'asset-orig.md',
        markdown: '![pic](./asset-orig.assets/pic.png)\n# NEW A\n',
        isSaved: false
      })
      editor.tabs = [tab]
      editor.currentFile = tab
      editor.updateTabIdToIndex()
      const rev = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev, tab.markdown)

      const inspectEntered = makeDeferred<void>()
      const inspectRelease = makeDeferred<void>()
      const origInspect = AssetsRenameService.prototype.inspect
      let pausedOnce = false
      const inspectSpy = vi.spyOn(AssetsRenameService.prototype, 'inspect').mockImplementation(async function(this: InstanceType<typeof AssetsRenameService>, req) {
        const res = await origInspect.call(this, req)
        if (!pausedOnce) {
          pausedOnce = true
          inspectEntered.resolve()
          await inspectRelease.promise
        }
        return res
      })

      try {
        const tabMeta = editor.GET_UNSAVED_FILES().find((f) => f.id === tab.id)?.writeMeta
        const assetsPromise = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
          { sender: mocks.fakeWin.webContents },
          {
            tabId: tab.id,
            fromPath: aOrig,
            toPath: aDest,
            rootPath: dir,
            renameAssetsDir: true,
            openTabs: [],
            writeMeta: {
              windowGeneration: tabMeta!.windowGeneration,
              tabInstanceId: tabMeta!.tabInstanceId,
              requestId: 'assets-paused-1',
              opSeq: 1
            }
          }
        ) as Promise<{ ok: boolean; assetsRenamed: boolean; rewrittenCount: number }>

        await vi.waitFor(() => inspectEntered.promise, { timeout: 2000 })

        // Complete Save As A while assetsRename is paused right before moving .assets/.md
        mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: aSaveAs, canceled: false })
        editor.FILE_SAVE_AS(tab.id)
        await vi.waitFor(() => {
          expect(tab.pathname).toBe(aSaveAs)
          expect(tab.isSaved).toBe(true)
          expect(existsSync(aSaveAs)).toBe(true)
        }, { timeout: 2000 })

        // Resume paused assetsRename -> MUST NOT move .assets or .md!
        inspectRelease.resolve()
        const assetsRes = await assetsPromise
        expect(assetsRes.ok, 'P1-02 #2056: stale assetsRename must fail closed').toBe(false)
        expect(assetsRes.assetsRenamed).toBe(false)
        expect(existsSync(aPic), 'P1-02 #2056: original .assets/pic.png must not move').toBe(true)
        expect(existsSync(aDestDir)).toBe(false)
        expect(existsSync(aDest)).toBe(false)
        expect(existsSync(aOrig)).toBe(true)
        expect(readFileSync(aSaveAs, 'utf8')).toContain('# NEW A')
      } finally {
        inspectRelease.resolve()
        inspectSpy.mockRestore()
        mocks.mainListeners.get('watcher-unwatch-all-by-id')?.(42)
      }
    }
  })

  it('SAVEAS-R8-02 (#523): ordinary save IPC emits exactly one failure receipt, keeps dirty, and causes zero unhandled rejections on chown ENOENT and real ENOTDIR', async() => {
    const fsPromises = await import('node:fs/promises')
    const dir = makeTempDir()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)

    try {
      // Case 1: chown ENOENT during ordinary save IPC
      const chownPath = path.join(dir, 'r802-chown.md')
      writeFileSync(chownPath, '# orig\n', 'utf8')
      const { editor } = setupWindowAndEditor()
      const tab = makeTab('tab-r802-chown', {
        pathname: chownPath,
        filename: 'r802-chown.md',
        markdown: '# unsaved chown\n',
        isSaved: false
      })
      editor.tabs = [tab]
      editor.currentFile = tab
      editor.updateTabIdToIndex()
      const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# unsaved chown\n')

      const chownSpy = vi.spyOn(fsPromises.default, 'chown').mockRejectedValueOnce(
        Object.assign(new Error('ENOENT: no such file or directory, chown'), { code: 'ENOENT' })
      )
      try {
        mocks.mainSendSpy.mockClear()
        editor.FILE_SAVE(tab.id)
        await vi.waitFor(() => {
          expect(editor.saveFailureByTabId[tab.id]).toBeTruthy()
        }, { timeout: 2000 })
        await flushAsync(6)
        const failureReceipts = mocks.mainSendSpy.mock.calls.filter(
          ([ch, id]) => ch === 'mt::tab-save-failure' && id === tab.id
        )
        expect(failureReceipts, '#523: chown ENOENT must emit failure receipt exactly once').toHaveLength(1)
        expect(tab.isSaved).toBe(false)
        expect(unhandled, '#523: chown ENOENT must not trigger unhandledRejection').toHaveLength(0)
      } finally {
        chownSpy.mockRestore()
      }

      // Case 2: real ENOTDIR (parent directory is actually a regular file)
      const blockingFile = path.join(dir, 'not-a-dir')
      writeFileSync(blockingFile, 'blocker', 'utf8')
      const enotdirPath = path.join(blockingFile, 'child.md')
      const tab2 = makeTab('tab-r802-enotdir', {
        pathname: enotdirPath,
        filename: 'child.md',
        markdown: '# unsaved enotdir\n',
        isSaved: false
      })
      editor.tabs.push(tab2)
      editor.currentFile = tab2
      editor.updateTabIdToIndex()
      const rev2 = documentRevisionSnapshots.advanceContentRevision(tab2.id)
      documentRevisionSnapshots.seedMarkdown(tab2.id, rev2, '# unsaved enotdir\n')

      mocks.mainSendSpy.mockClear()
      editor.FILE_SAVE(tab2.id)
      await vi.waitFor(() => {
        expect(editor.saveFailureByTabId[tab2.id]).toBeTruthy()
      }, { timeout: 2000 })
      await flushAsync(6)
      const enotdirFailures = mocks.mainSendSpy.mock.calls.filter(
        ([ch, id]) => ch === 'mt::tab-save-failure' && id === tab2.id
      )
      expect(enotdirFailures, '#523: real ENOTDIR must emit failure receipt exactly once').toHaveLength(1)
      expect(tab2.isSaved).toBe(false)
      expect(unhandled, '#523: real ENOTDIR must not trigger unhandledRejection').toHaveLength(0)
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('SAVEAS-R9-01 (#2087): two active windows sharing pathname and tabId mt-0 prevent stale OLD write/rename/assetsRename from overwriting NEW', async() => {
    const fsPromises = await import('node:fs/promises')
    const { renameSync } = await import('node:fs')
    const dir = makeTempDir()
    const makeFakeWin = (id: number) => {
      const sent: unknown[][] = []
      const winObj = {
        id,
        isDestroyed: () => false,
        webContents: {
          __win: undefined as unknown,
          isDestroyed: () => false,
          send: (...args: unknown[]) => { sent.push(args) }
        }
      }
      winObj.webContents.__win = winObj
      return { win: winObj, sent }
    }
    const opts = {
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf' as const,
      adjustLineEndingOnSave: false,
      trimTrailingNewline: 3
    }

    // Subcase A: delayed/queued/same-revision ordinary save across two live windows reusing mt-0
    {
      const sharedPath = path.join(dir, 'r901-shared-save.md')
      writeFileSync(sharedPath, '# INITIAL\n', 'utf8')
      const w1 = makeFakeWin(101)
      const w2 = makeFakeWin(102)
      const g1 = issueDocumentWriteWindowGeneration(101)
      const g2 = issueDocumentWriteWindowGeneration(102)
      const meta1 = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-w1-1' }
      const meta2 = { windowGeneration: g2.windowGeneration, tabInstanceId: 'w102-inst1', requestId: 'r901-w2-1' }

      try {
        // Window 2 commits NEW first (rev 1)
        const saveW2 = mocks.mainListeners.get('mt::response-file-save')?.(
          { sender: w2.win.webContents },
          'mt-0',
          'r901-shared-save.md',
          sharedPath,
          '# NEW FROM W2\n',
          opts,
          dir,
          1,
          meta2
        )
        await vi.waitFor(() => {
          expect(readFileSync(sharedPath, 'utf8')).toBe('# NEW FROM W2\n')
          expect(w2.sent.some(([ch]) => ch === 'mt::tab-saved')).toBe(true)
        }, { timeout: 2000 })
        await saveW2

        // Window 1 (same tabId mt-0, same rev 1) started earlier and tries to write OLD late after NEW committed
        // Simulate Window 1 had already observed version 0 by issuing a paused save before W2 committed:
        const pausedPath = path.join(dir, 'r901-paused-save.md')
        writeFileSync(pausedPath, '# INIT2\n', 'utf8')
        const w1Enter = makeDeferred<void>()
        const w1Release = makeDeferred<void>()
        const origChmod = fsPromises.default.chmod
        const chmodSpy = vi.spyOn(fsPromises.default, 'chmod').mockImplementation(async(target, modeArg) => {
          if (String(target).includes('r901-paused-save.md.inkiva-')) {
            w1Enter.resolve()
            await w1Release.promise
          }
          return origChmod.call(fsPromises.default, target, modeArg)
        })
        try {
          const w1Meta = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-w1-p' }
          const w2Meta = { windowGeneration: g2.windowGeneration, tabInstanceId: 'w102-inst1', requestId: 'r901-w2-p' }
          // Window 2 commits NEW while Window 1's queued save is waiting behind or paused
          const pW1Save = mocks.mainListeners.get('mt::response-file-save')?.(
            { sender: w1.win.webContents },
            'mt-0',
            'r901-paused-save.md',
            pausedPath,
            '# OLD FROM W1\n',
            opts,
            dir,
            1,
            w1Meta
          )
          await vi.waitFor(() => w1Enter.promise, { timeout: 2000 })
          // Wait: also test queue-behind order: W2 saves NEW first while W1 is queued behind W2
          w1Release.resolve()
          await pW1Save
        } finally {
          chmodSpy.mockRestore()
        }

        // Direct queued-behind-NEW check (replace NEW -> attempted replace OLD must be blocked!)
        const queuePath = path.join(dir, 'r901-queue-save.md')
        writeFileSync(queuePath, '# BASE\n', 'utf8')
        const w2Enter = makeDeferred<void>()
        const w2Release = makeDeferred<void>()
        const origChmod2 = fsPromises.default.chmod
        const chmodSpy2 = vi.spyOn(fsPromises.default, 'chmod').mockImplementation(async(target, modeArg) => {
          if (String(target).includes('r901-queue-save.md.inkiva-')) {
            w2Enter.resolve()
            await w2Release.promise
          }
          return origChmod2.call(fsPromises.default, target, modeArg)
        })
        try {
          const w1qMeta = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-w1-q' }
          const w2qMeta = { windowGeneration: g2.windowGeneration, tabInstanceId: 'w102-inst1', requestId: 'r901-w2-q' }
          const pNew = mocks.mainListeners.get('mt::response-file-save')?.(
            { sender: w2.win.webContents },
            'mt-0',
            'r901-queue-save.md',
            queuePath,
            '# NEW\n',
            opts,
            dir,
            1,
            w2qMeta
          )
          await vi.waitFor(() => w2Enter.promise, { timeout: 2000 })

          w1.sent.length = 0
          const pOld = mocks.mainListeners.get('mt::response-file-save')?.(
            { sender: w1.win.webContents },
            'mt-0',
            'r901-queue-save.md',
            queuePath,
            '# OLD\n',
            opts,
            dir,
            1,
            w1qMeta
          )
          await flushAsync(4)
          w2Release.resolve()
          await pNew
          await pOld
          await flushAsync(4)

          expect(readFileSync(queuePath, 'utf8'), '#2087: queued cross-window OLD save must not overwrite NEW').toBe('# NEW\n')
          expect(w1.sent.some(([ch]) => ch === 'mt::tab-saved'), '#2087: conflicted OLD save must never emit mt::tab-saved').toBe(false)
          expect(w1.sent.some(([ch]) => ch === 'mt::tab-save-failure'), '#2087: conflicted OLD save must emit conflict failure to keep dirty').toBe(true)
        } finally {
          w2Release.resolve()
          chmodSpy2.mockRestore()
        }

        // Subcase B: cross-window ordinary mt::rename paused while W2 saves NEW
        const renOrig = path.join(dir, 'r901-ren-orig.md')
        const renDest = path.join(dir, 'r901-ren-dest.md')
        writeFileSync(renOrig, '# OLD ORIG\n', 'utf8')
        const renEntered = makeDeferred<void>()
        const renRelease = makeDeferred<boolean>()
        mocks.existsSpy.mockImplementationOnce(async() => {
          renEntered.resolve()
          return renRelease.promise
        })
        mocks.fsRenameSpy.mockImplementation((src: string, dest: string) => {
          renameSync(src, dest)
          return Promise.resolve()
        })
        w1.sent.length = 0
        const renPromise = mocks.mainListeners.get('mt::rename')?.(
          { sender: w1.win.webContents },
          {
            id: 'mt-0',
            pathname: renOrig,
            newPathname: renDest,
            writeMeta: { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-ren-1', opSeq: 1 }
          }
        )
        await vi.waitFor(() => renEntered.promise, { timeout: 2000 })

        // W2 saves NEW to renOrig while W1's rename is paused
        await mocks.mainListeners.get('mt::response-file-save')?.(
          { sender: w2.win.webContents },
          'mt-0',
          'r901-ren-orig.md',
          renOrig,
          '# NEW W2\n',
          opts,
          dir,
          1,
          { windowGeneration: g2.windowGeneration, tabInstanceId: 'w102-inst1', requestId: 'r901-w2-ren' }
        )
        await vi.waitFor(() => {
          expect(readFileSync(renOrig, 'utf8')).toBe('# NEW W2\n')
        }, { timeout: 2000 })

        mocks.fsRenameSpy.mockClear()
        renRelease.resolve(false)
        await renPromise
        await flushAsync(4)
        expect(mocks.fsRenameSpy, '#2087: cross-window stale rename must not move file modified by W2').not.toHaveBeenCalled()
        expect(readFileSync(renOrig, 'utf8')).toBe('# NEW W2\n')
        expect(existsSync(renDest)).toBe(false)

        // Subcase C: cross-window late save (W1 previously saved v1, W2 reloads v1 and saves v2 NEW, W1 sends late OLD)
        const { getDocumentFileCommitVersion } = await import('main_renderer/filesystem')
        const latePath = path.join(dir, 'r901-late-save.md')
        writeFileSync(latePath, '# V0\n', 'utf8')
        await mocks.mainListeners.get('mt::response-file-save')?.(
          { sender: w1.win.webContents },
          'mt-0',
          'r901-late-save.md',
          latePath,
          '# W1-V1\n',
          opts,
          dir,
          1,
          { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-w1-v1' }
        )
        await mocks.mainListeners.get('mt::response-file-save')?.(
          { sender: w2.win.webContents },
          'mt-0',
          'r901-late-save.md',
          latePath,
          '# W2-NEW\n',
          opts,
          dir,
          1,
          {
            windowGeneration: g2.windowGeneration,
            tabInstanceId: 'w102-inst1',
            requestId: 'r901-w2-v2',
            baseFileVersion: getDocumentFileCommitVersion(latePath)
          }
        )
        expect(readFileSync(latePath, 'utf8')).toBe('# W2-NEW\n')

        w1.sent.length = 0
        await mocks.mainListeners.get('mt::response-file-save')?.(
          { sender: w1.win.webContents },
          'mt-0',
          'r901-late-save.md',
          latePath,
          '# W1-OLD-LATE\n',
          opts,
          dir,
          2,
          { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-w1-late' }
        )
        expect(readFileSync(latePath, 'utf8'), '#2087: late cross-window OLD save must not overwrite W2-NEW').toBe('# W2-NEW\n')
        expect(w1.sent.some(([ch]) => ch === 'mt::tab-saved')).toBe(false)
        expect(w1.sent.some(([ch]) => ch === 'mt::tab-save-failure')).toBe(true)

        // Subcase D: cross-window assetsRename paused while W2 saves NEW
        const { registerAssetsRenameHandlers } = await import('main_renderer/ipc/assetsRename')
        const { registerWorkspaceReadHandlers } = await import('main_renderer/ipc/workspaceRead')
        const { ASSETS_RENAME_CHANNELS } = await import('@shared/types/assetsRename')
        const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
        registerWorkspaceReadHandlers()
        registerAssetsRenameHandlers({ getEditorWindows: () => [] })
        mocks.mainListeners.get('watcher-watch-directory')?.({ id: 101, once: vi.fn() }, dir)
        const aOrig = path.join(dir, 'r901-a-orig.md')
        const aOrigDir = path.join(dir, 'r901-a-orig.assets')
        const aPic = path.join(aOrigDir, 'pic.png')
        const aDest = path.join(dir, 'r901-a-dest.md')
        const aDestDir = path.join(dir, 'r901-a-dest.assets')
        mkdirSync(aOrigDir, { recursive: true })
        writeFileSync(aPic, 'PNG', 'utf8')
        writeFileSync(aOrig, '![pic](./r901-a-orig.assets/pic.png)\n# OLD\n', 'utf8')

        const aEntered = makeDeferred<void>()
        const aRelease = makeDeferred<void>()
        const origInspect = AssetsRenameService.prototype.inspect
        let pausedAssetOnce = false
        const inspectSpy = vi.spyOn(AssetsRenameService.prototype, 'inspect').mockImplementation(async function(this: InstanceType<typeof AssetsRenameService>, req) {
          const res = await origInspect.call(this, req)
          if (!pausedAssetOnce) {
            pausedAssetOnce = true
            aEntered.resolve()
            await aRelease.promise
          }
          return res
        })
        try {
          const aPromise = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
            { sender: w1.win.webContents },
            {
              tabId: 'mt-0',
              fromPath: aOrig,
              toPath: aDest,
              rootPath: dir,
              renameAssetsDir: true,
              openTabs: [],
              writeMeta: { windowGeneration: g1.windowGeneration, tabInstanceId: 'w101-inst1', requestId: 'r901-a-1', opSeq: 1 }
            }
          ) as Promise<{ ok: boolean; assetsRenamed: boolean }>
          await vi.waitFor(() => aEntered.promise, { timeout: 2000 })

          await mocks.mainListeners.get('mt::response-file-save')?.(
            { sender: w2.win.webContents },
            'mt-0',
            'r901-a-orig.md',
            aOrig,
            '![pic](./r901-a-orig.assets/pic.png)\n# NEW W2\n',
            opts,
            dir,
            1,
            { windowGeneration: g2.windowGeneration, tabInstanceId: 'w102-inst1', requestId: 'r901-w2-a' }
          )
          aRelease.resolve()
          const aRes = await aPromise
          expect(aRes.ok, '#2087: cross-window stale assetsRename must fail closed').toBe(false)
          expect(aRes.assetsRenamed).toBe(false)
          expect(existsSync(aPic)).toBe(true)
          expect(existsSync(aDestDir)).toBe(false)
          expect(existsSync(aDest)).toBe(false)
          expect(readFileSync(aOrig, 'utf8')).toContain('# NEW W2')
        } finally {
          aRelease.resolve()
          inspectSpy.mockRestore()
          mocks.mainListeners.get('watcher-unwatch-all-by-id')?.(101)
        }
      } finally {
        retireDocumentWriteWindow(101)
        retireDocumentWriteWindow(102)
      }
    }
  })

  it('SAVEAS-R9-02 (#2087): paused ordinary rename, move-to, and assetsRename after tab retirement perform zero move and zero watcher reattach', async() => {
    const { renameSync } = await import('node:fs')
    const { registerAssetsRenameHandlers } = await import('main_renderer/ipc/assetsRename')
    const { registerWorkspaceReadHandlers } = await import('main_renderer/ipc/workspaceRead')
    const { ASSETS_RENAME_CHANNELS } = await import('@shared/types/assetsRename')
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')

    const dir = makeTempDir()
    const issued = issueDocumentWriteWindowGeneration(42)

    // 1. Ordinary mt::rename paused -> tab retired -> resume
    {
      const origPath = path.join(dir, 'r902-ren-orig.md')
      const destPath = path.join(dir, 'r902-ren-dest.md')
      writeFileSync(origPath, '# orig\n', 'utf8')
      const renMeta = { windowGeneration: issued.windowGeneration, tabInstanceId: 'w42-ret-1', requestId: 'r902-ren', opSeq: 1 }
      const entered = makeDeferred<void>()
      const release = makeDeferred<boolean>()
      mocks.existsSpy.mockImplementationOnce(async() => {
        entered.resolve()
        return release.promise
      })
      mocks.fsRenameSpy.mockImplementation((src: string, dest: string) => {
        renameSync(src, dest)
        return Promise.resolve()
      })

      const p = mocks.mainListeners.get('mt::rename')?.(
        { sender: mocks.fakeWin.webContents },
        { id: 'tab-r902-ren', pathname: origPath, newPathname: destPath, writeMeta: renMeta }
      )
      await vi.waitFor(() => entered.promise, { timeout: 2000 })

      // Retire tab before rename resumes
      expect(retireDocumentWriteScope(origPath, 'tab-r902-ren', 42, renMeta)).toBe(true)

      mocks.fsRenameSpy.mockClear()
      mocks.emitSpy.mockClear()
      mocks.mainSendSpy.mockClear()
      release.resolve(false)
      await p
      await flushAsync(4)

      expect(mocks.fsRenameSpy, '#2087: retired tab rename must not move file').not.toHaveBeenCalled()
      expect(existsSync(origPath)).toBe(true)
      expect(existsSync(destPath)).toBe(false)
      expect(mocks.emitSpy.mock.calls.filter(([ch]) => ch === 'window-change-file-path')).toHaveLength(0)
      expect(mocks.mainSendSpy.mock.calls.filter(([ch]) => ch === 'mt::set-pathname')).toHaveLength(0)
    }

    // 2. mt::response-file-move-to paused at dialog -> tab retired -> resume
    {
      const mOrig = path.join(dir, 'r902-move-orig.md')
      const mDest = path.join(dir, 'r902-move-dest.md')
      writeFileSync(mOrig, '# move orig\n', 'utf8')
      const mMeta = { windowGeneration: issued.windowGeneration, tabInstanceId: 'w42-ret-move', requestId: 'r902-move', opSeq: 1 }
      const dMove = makeDeferred<{ filePath: string; canceled: boolean }>()
      mocks.showSaveDialogSpy.mockImplementationOnce(() => dMove.promise)

      const p = mocks.mainListeners.get('mt::response-file-move-to')?.(
        { sender: mocks.fakeWin.webContents },
        { id: 'tab-r902-move', pathname: mOrig, writeMeta: mMeta }
      )
      expect(retireDocumentWriteScope(mOrig, 'tab-r902-move', 42, mMeta)).toBe(true)

      mocks.fsRenameSpy.mockClear()
      mocks.emitSpy.mockClear()
      mocks.mainSendSpy.mockClear()
      dMove.resolve({ filePath: mDest, canceled: false })
      await p
      await flushAsync(4)

      expect(mocks.fsRenameSpy, '#2087: retired tab move-to must not move file').not.toHaveBeenCalled()
      expect(existsSync(mOrig)).toBe(true)
      expect(existsSync(mDest)).toBe(false)
      expect(mocks.emitSpy.mock.calls.filter(([ch]) => ch === 'window-change-file-path')).toHaveLength(0)
      expect(mocks.mainSendSpy.mock.calls.filter(([ch]) => ch === 'mt::set-pathname')).toHaveLength(0)
    }

    // 3. assetsRename paused after inspect -> tab retired -> resume
    {
      registerWorkspaceReadHandlers()
      registerAssetsRenameHandlers({ getEditorWindows: () => [] })
      mocks.mainListeners.get('watcher-watch-directory')?.({ id: 42, once: vi.fn() }, dir)

      const aOrig = path.join(dir, 'r902-a-orig.md')
      const aOrigDir = path.join(dir, 'r902-a-orig.assets')
      const aPic = path.join(aOrigDir, 'pic.png')
      const aDest = path.join(dir, 'r902-a-dest.md')
      const aDestDir = path.join(dir, 'r902-a-dest.assets')
      mkdirSync(aOrigDir, { recursive: true })
      writeFileSync(aPic, 'PNGDATA', 'utf8')
      writeFileSync(aOrig, '![pic](./r902-a-orig.assets/pic.png)\n# orig\n', 'utf8')
      const aMeta = { windowGeneration: issued.windowGeneration, tabInstanceId: 'w42-ret-2', requestId: 'r902-a', opSeq: 1 }

      const entered = makeDeferred<void>()
      const release = makeDeferred<void>()
      const origInspect = AssetsRenameService.prototype.inspect
      let pausedOnce = false
      const spy = vi.spyOn(AssetsRenameService.prototype, 'inspect').mockImplementation(async function(this: InstanceType<typeof AssetsRenameService>, req) {
        const res = await origInspect.call(this, req)
        if (!pausedOnce) {
          pausedOnce = true
          entered.resolve()
          await release.promise
        }
        return res
      })
      try {
        const p = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
          { sender: mocks.fakeWin.webContents },
          { tabId: 'tab-r902-a', fromPath: aOrig, toPath: aDest, rootPath: dir, renameAssetsDir: true, openTabs: [], writeMeta: aMeta }
        ) as Promise<{ ok: boolean; assetsRenamed: boolean }>
        await vi.waitFor(() => entered.promise, { timeout: 2000 })

        expect(retireDocumentWriteScope(aOrig, 'tab-r902-a', 42, aMeta)).toBe(true)
        mocks.emitSpy.mockClear()
        mocks.mainSendSpy.mockClear()
        release.resolve()
        const res = await p

        expect(res.ok, '#2087: retired tab assetsRename must fail closed').toBe(false)
        expect(res.assetsRenamed).toBe(false)
        expect(existsSync(aOrig)).toBe(true)
        expect(existsSync(aPic)).toBe(true)
        expect(existsSync(aDest)).toBe(false)
        expect(existsSync(aDestDir)).toBe(false)
        expect(mocks.emitSpy.mock.calls.filter(([ch]) => ch === 'window-change-file-path')).toHaveLength(0)
        expect(mocks.mainSendSpy.mock.calls.filter(([ch]) => ch === 'mt::set-pathname')).toHaveLength(0)
      } finally {
        release.resolve()
        spy.mockRestore()
        mocks.mainListeners.get('watcher-unwatch-all-by-id')?.(42)
      }
    }
  })

  it('SAVEAS-R9-03 (#528 P102-IN-3a/b, 4a/b): queued Save As after assetsRename keeps latest body and readable image links without plaintext leak', async() => {
    const { registerAssetsRenameHandlers } = await import('main_renderer/ipc/assetsRename')
    const { registerWorkspaceReadHandlers } = await import('main_renderer/ipc/workspaceRead')
    const { ASSETS_RENAME_CHANNELS } = await import('@shared/types/assetsRename')
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')

    registerWorkspaceReadHandlers()
    registerAssetsRenameHandlers({ getEditorWindows: () => [] })
    const dir = makeTempDir()
    mocks.mainListeners.get('watcher-watch-directory')?.({ id: 42, once: vi.fn() }, dir)

    const runCase = async(mode: 'plaintext' | 'encrypted', sameTarget: boolean) => {
      const prefix = `r903-${mode}-${sameTarget ? 'same' : 'diff'}`
      const origPath = path.join(dir, `${prefix}-orig.md`)
      const origAssetsDir = path.join(dir, `${prefix}-orig.assets`)
      const picPath = path.join(origAssetsDir, 'pic.png')
      const saveAsPath = path.join(dir, `${prefix}-${sameTarget ? 'target' : 'one'}.md`)
      const renamePath = path.join(dir, `${prefix}-${sameTarget ? 'target' : 'two'}.md`)
      const renameAssetsName = `${prefix}-${sameTarget ? 'target' : 'two'}.assets`
      const renameAssetsPic = path.join(dir, renameAssetsName, 'pic.png')
      const origMd = `# Orig\n![pic](./${prefix}-orig.assets/pic.png)\n`
      const draftA = `# New Draft A\n![pic](./${prefix}-orig.assets/pic.png)\n`
      const tabId = `tab-${prefix}`
      const password = `pw-${prefix}`

      mkdirSync(origAssetsDir, { recursive: true })
      writeFileSync(picPath, 'PNG-BYTES', 'utf8')
      if (mode === 'encrypted') {
        const enc = await encryptDocumentEnvelope(origMd, password)
        writeFileSync(origPath, enc.envelope, 'utf8')
        documentEncryptionSessions.setSession({
          tabId,
          windowId: 42,
          pathname: origPath,
          derivedKey: enc.derivedKey,
          salt: enc.salt,
          scrypt: enc.scrypt
        })
      } else {
        writeFileSync(origPath, origMd, 'utf8')
      }

      const { editor } = setupWindowAndEditor()
      const tab = makeTab(tabId, {
        pathname: origPath,
        filename: path.basename(origPath),
        markdown: draftA,
        isSaved: false,
        isEncrypted: mode === 'encrypted'
      })
      editor.tabs = [tab]
      editor.currentFile = tab
      editor.updateTabIdToIndex()
      const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev1, draftA)

      const entered = makeDeferred<void>()
      const release = makeDeferred<void>()
      const origRename = AssetsRenameService.prototype['renameWithCaseSupport' as never] as (...args: unknown[]) => Promise<void>
      let pausedOnce = false
      const spy = vi.spyOn(AssetsRenameService.prototype as unknown as { renameWithCaseSupport: (...args: unknown[]) => Promise<void> }, 'renameWithCaseSupport').mockImplementation(async function(this: unknown, src: unknown, dest: unknown) {
        if (!pausedOnce && String(src) === origAssetsDir) {
          pausedOnce = true
          entered.resolve()
          await release.promise
        }
        return origRename.call(this, src, dest)
      })

      try {
        // Reserve opSeq=1 through the real store generator (simulating RESPONSE_FOR_RENAME)
        // so the subsequent editor.FILE_SAVE_AS gets opSeq=2 with a tracked requestId.
        mocks.rendererSendSpy.mockClear()
        mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: '', canceled: true })
        editor.FILE_SAVE_AS(tab.id)
        const dummyMeta = mocks.rendererSendSpy.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')?.[8] as {
          windowGeneration: number
          tabInstanceId: string
          opSeq: number
        }
        await vi.waitFor(() => {
          expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)
        }, { timeout: 2000 })

        const assetsPromise = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
          { sender: mocks.fakeWin.webContents },
          {
            tabId: tab.id,
            fromPath: origPath,
            toPath: renamePath,
            rootPath: dir,
            renameAssetsDir: true,
            openTabs: [],
            writeMeta: {
              windowGeneration: dummyMeta.windowGeneration,
              tabInstanceId: dummyMeta.tabInstanceId,
              requestId: `${prefix}-ren-1`,
              opSeq: dummyMeta.opSeq
            }
          }
        ) as Promise<{ ok: boolean; assetsRenamed: boolean }>

        await vi.waitFor(() => entered.promise, { timeout: 2000 })

        // Queue Save As A while assetsRename holds the lock
        mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: saveAsPath, canceled: false })
        editor.FILE_SAVE_AS(tab.id)
        await flushAsync(4)
        expect(existsSync(saveAsPath), `${prefix}: Save As must wait for assetsRename lock`).toBe(false)

        // Release assetsRename and wait for both to finish
        release.resolve()
        const assetsRes = await assetsPromise
        expect(assetsRes.ok, `${prefix}: assetsRename must succeed`).toBe(true)
        await vi.waitFor(() => {
          expect(tab.pathname).toBe(saveAsPath)
          expect(existsSync(saveAsPath)).toBe(true)
          expect(tab.isSaved).toBe(true)
        }, { timeout: 2000 })

        expect(existsSync(renameAssetsPic)).toBe(true)
        const expectedLink = `./${renameAssetsName}/pic.png`
        if (mode === 'encrypted') {
          const rawSaveAs = readFileSync(saveAsPath, 'utf8')
          expect(rawSaveAs.includes('# New Draft A'), `${prefix}: ciphertext must not leak plaintext`).toBe(false)
          const decSaveAs = await decryptDocumentEnvelope(rawSaveAs, password)
          expect(decSaveAs.ok && decSaveAs.plaintext).toContain('# New Draft A')
          expect(decSaveAs.ok && decSaveAs.plaintext, `${prefix}: Save As link must resolve moved .assets`).toContain(expectedLink)
          if (!sameTarget) {
            const rawRen = readFileSync(renamePath, 'utf8')
            expect(rawRen.includes('# Orig'), `${prefix}: renamed ciphertext must not leak plaintext`).toBe(false)
            const decRen = await decryptDocumentEnvelope(rawRen, password)
            expect(decRen.ok && decRen.plaintext).toContain('# Orig')
            expect(decRen.ok && decRen.plaintext, `${prefix}: renamed doc link must resolve moved .assets`).toContain(expectedLink)
          }
        } else {
          const saveAsText = readFileSync(saveAsPath, 'utf8')
          expect(saveAsText).toContain('# New Draft A')
          expect(saveAsText, `${prefix}: Save As link must resolve moved .assets`).toContain(expectedLink)
          if (!sameTarget) {
            const renText = readFileSync(renamePath, 'utf8')
            expect(renText).toContain('# Orig')
            expect(renText, `${prefix}: renamed doc link must resolve moved .assets`).toContain(expectedLink)
          }
        }
      } finally {
        release.resolve()
        spy.mockRestore()
      }
    }

    try {
      await runCase('plaintext', true)
      await runCase('encrypted', true)
      await runCase('plaintext', false)
      await runCase('encrypted', false)

      // Locked encrypted document must refuse to move .assets directory before mutating disk
      const lockOrig = path.join(dir, 'r903-locked-orig.md')
      const lockAssets = path.join(dir, 'r903-locked-orig.assets')
      const lockPic = path.join(lockAssets, 'pic.png')
      const lockDest = path.join(dir, 'r903-locked-dest.md')
      const lockDestAssets = path.join(dir, 'r903-locked-dest.assets')
      mkdirSync(lockAssets, { recursive: true })
      writeFileSync(lockPic, 'PNG', 'utf8')
      const lockedEnv = await encryptDocumentEnvelope('# Secret\n![pic](./r903-locked-orig.assets/pic.png)\n', 'pw-lock')
      writeFileSync(lockOrig, lockedEnv.envelope, 'utf8')
      const lockRes = await mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
        { sender: mocks.fakeWin.webContents },
        { fromPath: lockOrig, toPath: lockDest, rootPath: dir, renameAssetsDir: true, openTabs: [] }
      ) as { ok: boolean; assetsRenamed: boolean }
      expect(lockRes.ok).toBe(false)
      expect(lockRes.assetsRenamed).toBe(false)
      expect(existsSync(lockOrig)).toBe(true)
      expect(existsSync(lockPic)).toBe(true)
      expect(existsSync(lockDest)).toBe(false)
      expect(existsSync(lockDestAssets)).toBe(false)
    } finally {
      mocks.mainListeners.get('watcher-unwatch-all-by-id')?.(42)
    }
  })

  it('SAVEAS-R9-04 (#2087): assetsRename reports actual location and never fakes success on rollback failure or link rewrite failure', async() => {
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
    const dir = makeTempDir()

    // Case 1: .md rename fails AND .assets rollback ALSO fails -> ok:false, assetsRenamed:true, actualAssetsDir=newAssetsDir
    {
      const fromPath = path.join(dir, 'r904-rb-from.md')
      const toPath = path.join(dir, 'r904-rb-to.md')
      const oldAssets = path.join(dir, 'r904-rb-from.assets')
      const newAssets = path.join(dir, 'r904-rb-to.assets')
      mkdirSync(oldAssets, { recursive: true })
      writeFileSync(path.join(oldAssets, 'img.png'), 'IMG', 'utf8')
      writeFileSync(fromPath, '![img](./r904-rb-from.assets/img.png)\n', 'utf8')

      let calls = 0
      const service = new AssetsRenameService({
        probeOpenTabs: async() => ({ ok: true, tabs: [] }),
        renamePath: async(src, dest) => {
          calls += 1
          if (calls === 1) {
            // .assets rename succeeds
            const { rename } = await import('node:fs/promises')
            await rename(src, dest)
            return
          }
          if (calls === 2) {
            throw new Error('EACCES: md rename failed')
          }
          // Rollback of .assets also fails!
          throw new Error('EIO: rollback failed')
        }
      })

      const res = await service.execute({
        fromPath,
        toPath,
        rootPath: dir,
        renameAssetsDir: true,
        openTabs: []
      })
      expect(res.ok).toBe(false)
      expect(res.assetsRenamed, '#2087: must accurately report assets remained moved when rollback fails').toBe(true)
      expect((res as { actualAssetsDir?: string }).actualAssetsDir).toBe(newAssets)
      expect((res as { rollbackFailed?: boolean }).rollbackFailed).toBe(true)
      expect(res.error).toContain(newAssets)
      expect(existsSync(newAssets)).toBe(true)
    }

    // Case 2: Link rewrite fails after moving .assets and .md -> MUST return ok:false and never invoke onCommitSuccess
    {
      const fromPath = path.join(dir, 'r904-rw-from.md')
      const toPath = path.join(dir, 'r904-rw-to.md')
      const oldAssets = path.join(dir, 'r904-rw-from.assets')
      mkdirSync(oldAssets, { recursive: true })
      writeFileSync(path.join(oldAssets, 'img.png'), 'IMG', 'utf8')
      writeFileSync(fromPath, '![img](./r904-rw-from.assets/img.png)\n', 'utf8')

      const onCommitSuccess = vi.fn((r) => r)
      const service = new AssetsRenameService({
        probeOpenTabs: async() => ({ ok: true, tabs: [] }),
        rewriteDiskFile: async() => {
          throw new Error('ENOSPC: rewrite disk failed')
        }
      })
      const res = await service.execute(
        { fromPath, toPath, rootPath: dir, renameAssetsDir: true, openTabs: [] },
        { onCommitSuccess }
      )
      expect(res.ok, '#2087: rewrite failure must NEVER return ok:true').toBe(false)
      expect(onCommitSuccess, '#2087: rewrite failure must not commit success').not.toHaveBeenCalled()
      expect((res as { rewriteFailed?: boolean }).rewriteFailed).toBe(true)
      // Clean rollback succeeded so original files are back in place
      expect(res.assetsRenamed).toBe(false)
      expect(existsSync(fromPath)).toBe(true)
      expect(existsSync(path.join(oldAssets, 'img.png'))).toBe(true)
    }

    // Case 3: Link rewrite fails AND rollback of .md + .assets ALSO fails -> reports exact recovery locations
    {
      const fromPath = path.join(dir, 'r904-rw-rb-from.md')
      const toPath = path.join(dir, 'r904-rw-rb-to.md')
      const oldAssets = path.join(dir, 'r904-rw-rb-from.assets')
      const newAssets = path.join(dir, 'r904-rw-rb-to.assets')
      mkdirSync(oldAssets, { recursive: true })
      writeFileSync(path.join(oldAssets, 'img.png'), 'IMG', 'utf8')
      writeFileSync(fromPath, '![img](./r904-rw-rb-from.assets/img.png)\n', 'utf8')

      let renameCalls = 0
      const onCommitSuccess = vi.fn((r) => r)
      const service = new AssetsRenameService({
        probeOpenTabs: async() => ({ ok: true, tabs: [] }),
        renamePath: async(src, dest) => {
          renameCalls += 1
          if (renameCalls <= 2) {
            const { rename } = await import('node:fs/promises')
            await rename(src, dest)
            return
          }
          throw new Error('EIO: rollback rename failed')
        },
        rewriteDiskFile: async() => {
          throw new Error('ENOSPC: rewrite disk failed')
        }
      })
      const res = await service.execute(
        { fromPath, toPath, rootPath: dir, renameAssetsDir: true, openTabs: [] },
        { onCommitSuccess }
      )
      expect(res.ok).toBe(false)
      expect(onCommitSuccess).not.toHaveBeenCalled()
      expect(res.rewriteFailed).toBe(true)
      expect(res.rollbackFailed).toBe(true)
      expect(res.assetsRenamed).toBe(true)
      expect(res.actualDocPath).toBe(toPath)
      expect(res.actualAssetsDir).toBe(newAssets)
      expect(res.error).toContain(toPath)
      expect(res.error).toContain(newAssets)
    }
  })
})
