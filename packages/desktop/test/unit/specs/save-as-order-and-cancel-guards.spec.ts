import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const mainListeners = new Map<string, (...args: unknown[]) => unknown>()
  const rendererHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const emitSpy = vi.fn()
  const mainSendSpy = vi.fn()
  const rendererSendSpy = vi.fn()
  const rendererOnSpy = vi.fn()
  const rendererInvokeSpy = vi.fn()
  const showSaveDialogSpy = vi.fn()
  const showMessageBoxSpy = vi.fn()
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
    rendererHandlers,
    emitSpy,
    mainSendSpy,
    rendererSendSpy,
    rendererOnSpy,
    rendererInvokeSpy,
    showSaveDialogSpy,
    showMessageBoxSpy,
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
    fromWebContents: () => mocks.fakeWin,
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
    handle: vi.fn()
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
  exists: vi.fn(async() => false)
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
  debouncedSendBufferedState: vi.fn(),
  sendBufferedState: vi.fn(async() => true)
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
    await flushAsync(10)
    expect(tab.pathname).toBe(twoPath)
    expect(readFileSync(twoPath, 'utf8')).toBe('# same rev\n')

    // Late A arrives with same rev1 -> MUST NOT regress path OR silently close bystander on onePath
    dA.resolve({ filePath: onePath, canceled: false })
    await flushAsync(10)
    expect(tab.pathname).toBe(twoPath)
    expect(editor.tabs.some((t) => t.id === 'tab-bystander')).toBe(true)

    // Normal order: A2 commits first, then B2 commits second -> final path two2Path
    const one2Path = path.join(dir, 'one-rev-2.md')
    const two2Path = path.join(dir, 'two-rev-2.md')
    mocks.showSaveDialogSpy
      .mockResolvedValueOnce({ filePath: one2Path, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await flushAsync(10)
    expect(tab.pathname).toBe(one2Path)
    mocks.showSaveDialogSpy
      .mockResolvedValueOnce({ filePath: two2Path, canceled: false })
    editor.FILE_SAVE_AS(tab.id)
    await flushAsync(10)
    expect(tab.pathname).toBe(two2Path)

    // Normal Save C -> ONLY two2Path updated
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# after reverse\n')
    tab.markdown = '# after reverse\n'
    tab.isSaved = false
    editor.FILE_SAVE(tab.id)
    await flushAsync(12)
    expect(readFileSync(two2Path, 'utf8')).toBe('# after reverse\n')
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
    await flushAsync(10)
    expect(tab.pathname).toBe(onePath)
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
    await flushAsync(10)
    expect(tab.pathname).toBe(twoPath)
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
    await flushAsync(5)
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
    await flushAsync(10)
    expect(tab.pathname).toBe(twoPath)
    expect(tab.isSaved).toBe(true)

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
    await flushAsync(12)

    expect(readFileSync(twoPath, 'utf8')).toBe('# v2\n')
    expect(tab.isSaved).toBe(true)
    expect(mocks.rendererSendSpy.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(1)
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
    await flushAsync(10)
    expect(tab.pathname).toBe(twoPath)
    expect(documentEncryptionSessions.getSession(tab.id)?.pathname).toBe(twoPath)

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
    await flushAsync(5)
    expect(getDocumentWriteTrackerStats().issuedWriteRequestIdsCount).toBe(0)

    // Normal Save C writes ONLY two.md with exact bytes
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# Final C\n')
    tab.markdown = '# Final C\n'
    tab.isSaved = false
    editor.FILE_SAVE(tab.id)
    await flushAsync(12)

    const decryptedTwo = await decryptDocumentEnvelope(readFileSync(twoPath, 'utf8'), 'pw-wd')
    expect(decryptedTwo.ok).toBe(true)
    if (!decryptedTwo.ok) throw new Error('expected two.md to decrypt')
    expect(decryptedTwo.plaintext).toBe('# Final C\n')
    const decryptedOne = await decryptDocumentEnvelope(readFileSync(onePath, 'utf8'), 'pw-wd')
    expect(decryptedOne.ok).toBe(true)
    if (!decryptedOne.ok) throw new Error('expected one.md to decrypt')
    expect(decryptedOne.plaintext).toBe('# stale A\n')
  })
})
