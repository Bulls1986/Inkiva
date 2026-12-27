import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const send = vi.fn()
  const on = vi.fn()
  const invoke = vi.fn()
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string; basename: (p: string) => string }
      fileUtils?: { isSamePathSync: (a: string, b: string) => boolean }
      electron?: {
        process?: { platform: string; env: Record<string, string> }
        clipboard: { writeText: (value: string) => void }
        ipcRenderer: {
          send: typeof send
          on: typeof on
          invoke: typeof invoke
        }
      }
      inkiva?: { env: { windowId: number } }
    }
  }

  on.mockImplementation((channel: string, handler: (...args: unknown[]) => unknown) => {
    handlers.set(channel, handler)
  })

  w.window ??= {}
  w.window.path ??= {
    sep: '/',
    dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '/',
    basename: (p: string) => p.split('/').pop() ?? p
  }
  w.window.fileUtils ??= { isSamePathSync: (a: string, b: string) => a === b }
  w.window.electron = {
    process: { platform: 'darwin', env: {} },
    clipboard: { writeText: () => {} },
    ipcRenderer: { send, on, invoke }
  }
  w.window.inkiva ??= { env: { windowId: 1 } }

  return { send, on, invoke, handlers }
})

vi.mock('ced', () => ({
  default: vi.fn(() => 'UTF-8')
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showSaveDialog: vi.fn() },
  ipcMain: { on: vi.fn(), emit: vi.fn(), handle: vi.fn() }
}))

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

import { useEditorStore } from '@/store/editor'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import bus from '@/bus'
const { writeTabMarkdownToDisk } = await import('main_renderer/encryption/encryptedSaveHelper')
import type { IFileState } from '@shared/types/files'

const tempDirs: string[] = []
const makeTempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-save-queue-'))
  tempDirs.push(dir)
  return dir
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

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('save queue & snapshot consistency regression tests', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.on.mockImplementation((channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.handlers.set(channel, handler)
    })
  })

  it('P0-1: writeTabMarkdownToDisk writes reopened/overwritten tab content even when revision <= previous tab', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'shared.md')
    writeFileSync(filePath, 'initial\n', 'utf8')
    const options = {
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf' as const,
      adjustLineEndingOnSave: false
    }

    await writeTabMarkdownToDisk({
      tabId: 'tab-old',
      filePath,
      markdown: 'from old tab rev 5\n',
      options,
      revision: 5
    })
    expect(readFileSync(filePath, 'utf8')).toBe('from old tab rev 5\n')

    const second = await writeTabMarkdownToDisk({
      tabId: 'tab-new',
      filePath,
      markdown: 'from new tab rev 1\n',
      options,
      revision: 1
    })
    expect(second.writeResult?.written).toBe(true)
    expect(second.writeResult?.skipped).toBe(false)
    expect(readFileSync(filePath, 'utf8')).toBe('from new tab rev 1\n')
  })

  it('P0-2: APPLY_ASSETS_RENAME_RESULT updates documentRevisionSnapshots before save', () => {
    const editor = useEditorStore()
    const tab = makeTab('assets-tab', { pathname: '/tmp/doc.md', markdown: '![a](old/pic.png)\n', isSaved: false })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()

    const initialRev = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, initialRev, tab.markdown)

    editor.APPLY_ASSETS_RENAME_RESULT({
      ok: true,
      fromPath: '/tmp/doc.md',
      toPath: '/tmp/doc-renamed.md',
      rewrittenMarkdown: '![a](new/pic.png)\n',
      rewrittenCount: 1
    } as never)

    const currentRev = documentRevisionSnapshots.currentRevision(tab.id)
    expect(currentRev).toBeGreaterThan(initialRev)
    expect(documentRevisionSnapshots.readMarkdown(tab.id, currentRev)).toBe('![a](new/pic.png)\n')
  })

  it('P0-2: APPLY_LINK_REFACTOR_UPDATES updates documentRevisionSnapshots before save', () => {
    const editor = useEditorStore()
    const tab = makeTab('link-tab', { pathname: '/tmp/ref.md', markdown: '[x](old.md)\n', isSaved: true })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()

    const initialRev = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, initialRev, tab.markdown)

    editor.APPLY_LINK_REFACTOR_UPDATES([
      {
        filePath: '/tmp/ref.md',
        updatedMarkdown: '[x](new.md)\n',
        writtenToDisk: false
      } as never
    ])

    const currentRev = documentRevisionSnapshots.currentRevision(tab.id)
    expect(currentRev).toBeGreaterThan(initialRev)
    expect(documentRevisionSnapshots.readMarkdown(tab.id, currentRev)).toBe('[x](new.md)\n')
  })

  it('P0-2: RECONCILE_RESTORED_TAB updates documentRevisionSnapshots so later save does not write stale text', () => {
    const editor = useEditorStore()
    const tab = makeTab('reconcile-tab', { pathname: '/tmp/reconcile.md', markdown: '# buffered\n', isSaved: true })
    editor.tabs = [tab]
    editor.currentFile = null
    editor.updateTabIdToIndex()

    const initialRev = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, initialRev, tab.markdown)

    editor.RECONCILE_RESTORED_TAB({ pathname: tab.pathname, markdown: '# disk\n' })

    const currentRev = documentRevisionSnapshots.currentRevision(tab.id)
    expect(currentRev).toBeGreaterThan(initialRev)
    expect(documentRevisionSnapshots.readMarkdown(tab.id, currentRev)).toBe('# disk\n')
  })

  it('P1-3: mt::set-pathname closes overwritten clean or dirty tab silently without unwatching path', () => {
    const editor = useEditorStore()
    const sourceTab = makeTab('source-tab', { pathname: '/tmp/a.md', filename: 'a.md', isSaved: false })
    const cleanTarget = makeTab('clean-b', { pathname: '/tmp/b.md', filename: 'b.md', isSaved: true })
    editor.tabs = [sourceTab, cleanTarget]
    editor.currentFile = sourceTab
    editor.updateTabIdToIndex()

    editor.LISTEN_FOR_SET_PATHNAME()
    const setPathname = mocks.handlers.get('mt::set-pathname')
    expect(setPathname).toBeTypeOf('function')

    setPathname?.({}, { id: sourceTab.id, pathname: '/tmp/b.md', filename: 'b.md' })

    expect(editor.tabs).toHaveLength(1)
    expect(editor.tabs[0]?.id).toBe(sourceTab.id)
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::window-tab-closed')).toHaveLength(0)

    // Dirty target case: must not leave duplicate same-path tabs or unwatch
    const dirtyTarget = makeTab('dirty-c', { pathname: '/tmp/c.md', filename: 'c.md', isSaved: false })
    editor.tabs = [sourceTab, dirtyTarget]
    editor.updateTabIdToIndex()
    mocks.send.mockClear()

    setPathname?.({}, { id: sourceTab.id, pathname: '/tmp/c.md', filename: 'c.md' })

    expect(editor.tabs).toHaveLength(1)
    expect(editor.tabs[0]?.id).toBe(sourceTab.id)
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::window-tab-closed')).toHaveLength(0)
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::save-and-close-tabs')).toHaveLength(0)
  })

  it('P2-9: changing line ending, encoding, or final newline does not clear unsaved dirty flag', () => {
    const editor = useEditorStore()
    const tab = makeTab('dirty-format', {
      isSaved: false,
      lineEnding: 'lf',
      encoding: { encoding: 'utf8', isBom: false },
      trimTrailingNewline: 3
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()

    editor.LISTEN_FOR_SET_ENCODING()
    editor.LISTEN_FOR_SET_FINAL_NEWLINE()

    editor.SET_LINE_ENDING('crlf')
    expect(tab.isSaved).toBe(false)

    bus.emit('mt::set-file-encoding', 'gbk')
    expect(tab.isSaved).toBe(false)

    bus.emit('mt::set-final-newline', 1)
    expect(tab.isSaved).toBe(false)
  })

  it('sends tabId on mt::window-tab-closed for FORCE_CLOSE_TAB and CLOSE_TABS so main retires only that tab scope', () => {
    const editor = useEditorStore()
    const tabA = makeTab('tab-close-a', { pathname: '/tmp/shared.md', filename: 'shared.md', isSaved: true })
    const tabB = makeTab('tab-close-b', { pathname: '/tmp/shared.md', filename: 'shared.md', isSaved: true })
    editor.tabs = [tabA, tabB]
    editor.currentFile = tabA
    editor.updateTabIdToIndex()

    editor.FORCE_CLOSE_TAB(tabA)
    expect(mocks.send).toHaveBeenCalledWith('mt::window-tab-closed', '/tmp/shared.md', 'tab-close-a')

    mocks.send.mockClear()
    editor.CLOSE_TABS([tabB.id])
    expect(mocks.send).toHaveBeenCalledWith('mt::window-tab-closed', '/tmp/shared.md', 'tab-close-b')

    const wmSrc = readFileSync(
      path.resolve(__dirname, '../../../src/main/app/windowManager.ts'),
      'utf8'
    )
    const blockStart = wmSrc.indexOf("'mt::window-tab-closed'")
    const blockEnd = wmSrc.indexOf("'mt::window-change-file-path'")
    expect(blockStart).toBeGreaterThan(-1)
    expect(blockEnd).toBeGreaterThan(blockStart)
    const block = wmSrc.slice(blockStart, blockEnd)
    expect(block).toContain('retireDocumentWriteScope(pathname, tabId, win.id, writeMeta)')
  })

  it('retires replaced tab write scope without unwatching path on mt::set-pathname', () => {
    const editor = useEditorStore()
    const sourceTab = makeTab('source-a', { pathname: '', filename: 'Untitled', isSaved: false })
    const replacedTab = makeTab('target-b', { pathname: '/tmp/b.md', filename: 'b.md', isSaved: false })
    editor.tabs = [sourceTab, replacedTab]
    editor.currentFile = sourceTab
    editor.updateTabIdToIndex()

    editor.LISTEN_FOR_SET_PATHNAME()
    const setPathname = mocks.handlers.get('mt::set-pathname')
    setPathname?.({}, { id: sourceTab.id, pathname: '/tmp/b.md', filename: 'b.md' })

    expect(mocks.send).toHaveBeenCalledWith('mt::window-tab-write-retired', '/tmp/b.md', 'target-b')
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::window-tab-closed')).toHaveLength(0)
  })

  it('does not mark tab saved or clear failure state on mt::tab-save-skipped', () => {
    const editor = useEditorStore()
    const tab = makeTab('dirty-skip', { pathname: '/tmp/skip.md', filename: 'skip.md', isSaved: false })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    editor.saveFailureByTabId[tab.id] = {
      tabId: tab.id,
      pathname: tab.pathname,
      filename: tab.filename,
      category: 'unknown',
      titleKey: 'saveFailure.generic.title',
      reasonKey: 'saveFailure.generic.reason',
      hintKey: 'saveFailure.generic.hint',
      rawMessage: 'err',
      trigger: 'manual',
      revision: 1
    } as never

    editor.LISTEN_FOR_SET_PATHNAME()
    const skipped = mocks.handlers.get('mt::tab-save-skipped')
    expect(skipped, 'mt::tab-save-skipped listener must be registered').toBeTypeOf('function')
    skipped?.({}, tab.id, 1, 'retired')

    expect(tab.isSaved).toBe(false)
    expect(editor.saveFailureByTabId[tab.id]).toBeTruthy()
  })

  it('never sends mt::tab-saved when writeResult is skipped in file save actions', () => {
    const fileSrc = readFileSync(
      path.resolve(__dirname, '../../../src/main/menu/actions/file.ts'),
      'utf8'
    )
    expect(fileSrc).not.toContain("if (writeResult?.superseded) {\n        // A newer revision in this same tab already superseded this write.\n        // Acknowledge so autosaveQueue clears the stale in-flight request\n        // without updating watcher expectations or marking newer edits saved.\n        win.webContents.send('mt::tab-saved', id, revision)")
    expect(fileSrc).toContain('mt::tab-save-skipped')
  })

  it('retires window write scope in WindowManager and EditorWindow lifecycle hooks', () => {
    const wmSrc = readFileSync(
      path.resolve(__dirname, '../../../src/main/app/windowManager.ts'),
      'utf8'
    )
    expect(wmSrc).toContain('retireDocumentWriteWindow(windowId)')
    expect(wmSrc).toContain("'mt::window-tab-write-retired'")

    const editorWinSrc = readFileSync(
      path.resolve(__dirname, '../../../src/main/windows/editor.ts'),
      'utf8'
    )
    expect(editorWinSrc).toContain('retireDocumentWriteWindow(id)')
    expect(editorWinSrc).toContain('retireDocumentWriteWindow(this.id)')
  })

  it('A656-R2-03: ignores stale receipts (saved, set-pathname, skipped, failure, flush-close) and preserves newer manual save', async() => {
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()
    editor.LISTEN_FOR_SAVE_CLOSE()

    const bootstrap = mocks.handlers.get('mt::bootstrap-editor')
    expect(bootstrap).toBeTypeOf('function')
    bootstrap?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: 2,
      writeWindowInstanceId: 'w1-g2'
    })

    const tabB = makeTab('mt-0', { pathname: '/tmp/doc.md', filename: 'doc.md', markdown: '# B rev1\n', isSaved: false })
    editor.tabs = [tabB]
    editor.currentFile = tabB
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tabB.id)
    documentRevisionSnapshots.seedMarkdown(tabB.id, rev1, tabB.markdown)

    // Schedule a manual save for B so we have the bound writeMeta & requestId
    mocks.send.mockClear()
    editor.FILE_SAVE(tabB.id)
    await new Promise((resolve) => setTimeout(resolve, 10))

    const saveCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::response-file-save')
    expect(saveCall).toBeTruthy()
    const currentMeta = saveCall?.[8] as { windowGeneration?: number; tabInstanceId?: string; requestId?: string } | undefined
    expect(currentMeta?.windowGeneration, 'FILE_SAVE must bind main-issued windowGeneration').toBe(2)
    expect(currentMeta?.tabInstanceId, 'FILE_SAVE must bind tabInstanceId').toBeTruthy()
    expect(currentMeta?.requestId, 'FILE_SAVE must bind requestId').toBeTruthy()

    const staleMeta = { windowGeneration: 1, tabInstanceId: 'w1-g1-t1', requestId: 'old-req-1' }

    // 1. Stale mt::tab-saved from gen 1 (even with rev=8) must NOT clear dirty on B
    mocks.handlers.get('mt::tab-saved')?.({}, 'mt-0', 8, staleMeta)
    expect(tabB.isSaved).toBe(false)

    // 2. Stale mt::set-pathname from gen 1 must NOT rewrite path or clear dirty on B
    mocks.handlers.get('mt::set-pathname')?.({}, {
      id: 'mt-0',
      pathname: '/tmp/old-a.md',
      filename: 'old-a.md',
      revision: 8,
      writeMeta: staleMeta
    })
    expect(tabB.pathname).toBe('/tmp/doc.md')
    expect(tabB.isSaved).toBe(false)

    // 3. Stale mt::tab-save-skipped (retired) must NOT cancel B's pending manual save
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tabB.id)
    documentRevisionSnapshots.seedMarkdown(tabB.id, rev2, '# B rev2 manual\n')
    editor.FILE_SAVE(tabB.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    mocks.handlers.get('mt::tab-save-skipped')?.({}, 'mt-0', 8, 'retired', staleMeta)
    // Acknowledge the real rev1 save -> queued rev2 manual save MUST still dispatch!
    mocks.handlers.get('mt::tab-saved')?.({}, 'mt-0', rev1, currentMeta)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const rev2Calls = mocks.send.mock.calls.filter(
      ([ch, id, , , , , , rev]) => ch === 'mt::response-file-save' && id === 'mt-0' && rev === rev2
    )
    expect(rev2Calls.length, 'queued manual save must not be cancelled by stale retired receipt').toBe(1)
    expect(tabB.isSaved).toBe(false)

    // 4. Stale mt::tab-save-failure must NOT mark failure or pause autosave
    mocks.handlers.get('mt::tab-save-failure')?.({}, 'mt-0', 'old fail', 8, { code: 'EACCES', summary: 'denied' }, staleMeta)
    expect(editor.saveFailureByTabId['mt-0']).toBeUndefined()
    expect(editor.autosavePausedByTabId['mt-0']).toBeUndefined()

    // 5. Stale mt::flush-saved-and-close-window must NOT close B (even if rev matches or higher!)
    mocks.send.mockClear()
    await mocks.handlers.get('mt::flush-saved-and-close-window')?.(
      {},
      [{ id: 'mt-0', revision: 8, windowGeneration: 1, tabInstanceId: 'w1-g1-t1' }],
      { windowGeneration: 1, requestId: 'old-close-1' }
    )
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(0)
    expect(tabB.isSaved).toBe(false)

    // 6. Current-generation mt::flush-saved-and-close-window with older rev1 when B is at rev9 dirty must NOT close window
    const rev9 = documentRevisionSnapshots.advanceContentRevision(tabB.id)
    expect(rev9).toBeGreaterThan(rev2)
    mocks.send.mockClear()
    await mocks.handlers.get('mt::flush-saved-and-close-window')?.(
      {},
      [{ id: 'mt-0', revision: rev1, windowGeneration: 2, tabInstanceId: currentMeta?.tabInstanceId }],
      { windowGeneration: 2, requestId: 'close-2' }
    )
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(0)
    expect(tabB.isSaved).toBe(false)
  })

  it('A656-R3-01: aborts mt::close-window when a new edit arrives during flushBufferedStateBeforeClose or Hot Exit flush', async() => {
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_CLOSE()
    editor.LISTEN_FOR_SAVE_CLOSE()

    mocks.handlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: 5,
      writeWindowInstanceId: 'w1-g5'
    })

    const tab = makeTab('mt-flush', {
      pathname: '/tmp/flush-edit.md',
      filename: 'flush-edit.md',
      markdown: '# v1\n',
      isSaved: true
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    // Case 1: clean close where user edits during sendBufferedState()
    let resolveFlush: ((v: boolean) => void) | undefined
    mocks.invoke.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      resolveFlush = resolve
    }))
    mocks.send.mockClear()
    mocks.handlers.get('mt::ask-for-close')?.({})
    // Edit arrives mid-flush!
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# v2 typed during flush\n')
    tab.markdown = '# v2 typed during flush\n'
    tab.isSaved = false
    resolveFlush?.(true)
    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(
      mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window'),
      'new edit during clean close flush must prevent mt::close-window'
    ).toHaveLength(0)

    // Case 2: flush-saved-and-close-window where user edits during post-save flush
    tab.isSaved = true
    const rev3 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev3, '# v3\n')
    editor.FILE_SAVE(tab.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const saveCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::response-file-save')
    const currentMeta = saveCall?.[8] as { windowGeneration?: number; tabInstanceId?: string; requestId?: string } | undefined

    let resolveFlush2: ((v: boolean) => void) | undefined
    mocks.invoke.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      resolveFlush2 = resolve
    }))
    mocks.send.mockClear()
    const closePromise = mocks.handlers.get('mt::flush-saved-and-close-window')?.(
      {},
      [{ id: tab.id, revision: rev3, windowGeneration: 5, tabInstanceId: currentMeta?.tabInstanceId, requestId: 'close-5' }],
      { windowGeneration: 5, requestId: 'close-5' }
    )
    const rev4 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev4, '# v4 mid-flush\n')
    tab.markdown = '# v4 mid-flush\n'
    tab.isSaved = false
    resolveFlush2?.(true)
    await closePromise
    expect(
      mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window'),
      'new edit during flush-saved-and-close-window must prevent mt::close-window'
    ).toHaveLength(0)

    // Case 3: Hot Exit enabled where a new edit arrives during sendBufferedState()
    const { usePreferencesStore } = await import('@/store/preferences')
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = ''
    tab.isSaved = true
    const rev5 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev5, '# v5\n')
    let resolveFlush3: ((v: boolean) => void) | undefined
    mocks.invoke.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      resolveFlush3 = resolve
    }))
    mocks.send.mockClear()
    mocks.handlers.get('mt::ask-for-close')?.({})
    const rev6 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev6, '# v6 hot-exit mid-flush\n')
    tab.markdown = '# v6 hot-exit mid-flush\n'
    tab.isSaved = false
    resolveFlush3?.(true)
    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(
      mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window'),
      'new edit during Hot Exit flush must prevent mt::close-window'
    ).toHaveLength(0)
    prefs.hotExitEnabled = false
  })

  it('A656-R3-02: rejects identityMove without writeMeta, accepts valid identityMove, and rejects receipts missing requestId', async() => {
    const editor = useEditorStore()
    const moveHistoryPath = vi.fn().mockResolvedValue(1)
    Object.assign(window, {
      documentIntelligence: { moveHistoryPath }
    })
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()

    mocks.handlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: 3,
      writeWindowInstanceId: 'w1-g3'
    })

    const tab = makeTab('mt-id', {
      pathname: '/tmp/original.md',
      filename: 'original.md',
      markdown: '# draft\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, tab.markdown)

    mocks.send.mockClear()
    editor.FILE_SAVE(tab.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const saveCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::response-file-save')
    const currentMeta = saveCall?.[8] as { windowGeneration: number; tabInstanceId: string; requestId: string }
    expect(currentMeta?.requestId).toBeTruthy()

    // 1. identityMove missing writeMeta MUST be rejected when windowGeneration is active
    mocks.handlers.get('mt::set-pathname')?.({}, {
      id: tab.id,
      pathname: '/tmp/spoofed.md',
      filename: 'spoofed.md',
      identityMove: { fromPath: '/tmp/original.md', pathKind: 'file' }
    })
    expect(tab.pathname, 'identityMove without writeMeta must not rename tab').toBe('/tmp/original.md')
    expect(moveHistoryPath).not.toHaveBeenCalled()

    // 2. mt::tab-saved missing requestId MUST NOT clear dirty while inFlight.requestId exists
    mocks.handlers.get('mt::tab-saved')?.({}, tab.id, rev1, {
      windowGeneration: currentMeta.windowGeneration,
      tabInstanceId: currentMeta.tabInstanceId
    })
    expect(tab.isSaved, 'mt::tab-saved without requestId must not clear dirty').toBe(false)

    // 3. mt::tab-save-skipped missing requestId MUST NOT release/cancel queued manual save
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# draft v2\n')
    editor.FILE_SAVE(tab.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    mocks.handlers.get('mt::tab-save-skipped')?.({}, tab.id, rev1, 'retired', {
      windowGeneration: currentMeta.windowGeneration,
      tabInstanceId: currentMeta.tabInstanceId
    })

    // 4. mt::tab-save-failure missing requestId MUST NOT record failure or pause autosave
    mocks.handlers.get('mt::tab-save-failure')?.(
      {},
      tab.id,
      'stale failure',
      rev1,
      { code: 'EACCES', summary: 'denied' },
      { windowGeneration: currentMeta.windowGeneration, tabInstanceId: currentMeta.tabInstanceId }
    )
    expect(editor.saveFailureByTabId[tab.id]).toBeUndefined()
    expect(editor.autosavePausedByTabId[tab.id]).toBeUndefined()

    // 5. Positive case: valid requestId ack clears inFlight and drains rev2
    mocks.handlers.get('mt::tab-saved')?.({}, tab.id, rev1, currentMeta)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const rev2Calls = mocks.send.mock.calls.filter(
      ([ch, id, , , , , , rev]) => ch === 'mt::response-file-save' && id === tab.id && rev === rev2
    )
    expect(rev2Calls).toHaveLength(1)

    // 6. Positive case: valid identityMove WITH current writeMeta DOES rename tab and move history
    mocks.handlers.get('mt::set-pathname')?.({}, {
      id: tab.id,
      pathname: '/tmp/renamed.md',
      filename: 'renamed.md',
      writeMeta: {
        windowGeneration: currentMeta.windowGeneration,
        tabInstanceId: currentMeta.tabInstanceId,
        requestId: 'rename-3-mt-id-1'
      },
      identityMove: { fromPath: '/tmp/original.md', pathKind: 'file' }
    })
    expect(tab.pathname).toBe('/tmp/renamed.md')
    expect(tab.filename).toBe('renamed.md')
    expect(moveHistoryPath).toHaveBeenCalledWith({
      fromPath: '/tmp/original.md',
      toPath: '/tmp/renamed.md',
      pathKind: 'file'
    })
  })

  it('A656-R4-05: rejects missing/stale requestId with no in-flight request, rejects flush-saved entry missing identity, and preserves valid Save As/close/rename', async() => {
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()
    editor.LISTEN_FOR_SAVE_CLOSE()

    mocks.handlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: 7,
      writeWindowInstanceId: 'w1-g7'
    })

    const tab = makeTab('mt-r4', {
      pathname: '/tmp/r4.md',
      filename: 'r4.md',
      markdown: '# r4\n',
      isSaved: false
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, tab.markdown)

    // Trigger one FILE_SAVE so tabInstanceId is bound, then ack it so inFlight becomes null.
    mocks.send.mockClear()
    editor.FILE_SAVE(tab.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const saveCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::response-file-save')
    const meta1 = saveCall?.[8] as { windowGeneration: number; tabInstanceId: string; requestId: string }
    mocks.handlers.get('mt::tab-saved')?.({}, tab.id, rev1, meta1)
    expect(tab.isSaved).toBe(true)

    // Dirty again at rev2 with NO in-flight request.
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# r4 v2\n')
    tab.markdown = '# r4 v2\n'
    tab.isSaved = false

    // 1. Missing requestId with no inFlight MUST NOT clear dirty
    mocks.handlers.get('mt::tab-saved')?.({}, tab.id, rev2, {
      windowGeneration: meta1.windowGeneration,
      tabInstanceId: meta1.tabInstanceId
    })
    expect(tab.isSaved, 'missing requestId with no inFlight must not clear dirty').toBe(false)

    // 2. Replayed/stale requestId (meta1.requestId) with no inFlight MUST NOT clear dirty
    mocks.handlers.get('mt::tab-saved')?.({}, tab.id, rev2, meta1)
    expect(tab.isSaved, 'replayed/stale requestId with no inFlight must not clear dirty').toBe(false)

    // 3. Forged/expired requestId with no inFlight MUST NOT clear dirty
    mocks.handlers.get('mt::tab-saved')?.({}, tab.id, rev2, {
      windowGeneration: meta1.windowGeneration,
      tabInstanceId: meta1.tabInstanceId,
      requestId: 'expired-req-999'
    })
    expect(tab.isSaved, 'forged/expired requestId with no inFlight must not clear dirty').toBe(false)

    // 4. flush-saved-and-close-window where savedTabs entry omits identity fields MUST NOT close window or clear dirty
    mocks.send.mockClear()
    await mocks.handlers.get('mt::flush-saved-and-close-window')?.(
      {},
      [{ id: tab.id, revision: rev2 }],
      { windowGeneration: 7, requestId: 'close-7' }
    )
    expect(tab.isSaved, 'flush-saved entry missing identity must not clear dirty').toBe(false)
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(0)

    // 5. Positive: legitimate Save As (bypasses autosaveQueue, so inFlight is null) updates path and clears dirty
    mocks.send.mockClear()
    editor.FILE_SAVE_AS(tab.id)
    const saveAsCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')
    const saveAsMeta = saveAsCall?.[8] as { windowGeneration: number; tabInstanceId: string; requestId: string }
    expect(saveAsMeta?.requestId).toBeTruthy()
    mocks.handlers.get('mt::set-pathname')?.({}, {
      id: tab.id,
      pathname: '/tmp/r4-saved-as.md',
      filename: 'r4-saved-as.md',
      revision: rev2,
      writeMeta: saveAsMeta
    })
    expect(tab.pathname).toBe('/tmp/r4-saved-as.md')
    expect(tab.isSaved).toBe(true)

    // 6. Positive: legitimate close-window-confirm + flush-saved-and-close-window closes window
    const rev3 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev3, '# r4 v3\n')
    tab.markdown = '# r4 v3\n'
    tab.isSaved = false
    mocks.send.mockClear()
    editor.LISTEN_FOR_CLOSE()
    mocks.invoke.mockResolvedValueOnce(true)
    mocks.handlers.get('mt::ask-for-close')?.({})
    const confirmCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::close-window-confirm')
    const closeReqId = confirmCall?.[2] as string
    const confirmFiles = confirmCall?.[1] as Array<{ id: string; revision: number; writeMeta: { windowGeneration: number; tabInstanceId: string; requestId: string } }>
    expect(closeReqId).toBeTruthy()
    mocks.send.mockClear()
    await mocks.handlers.get('mt::flush-saved-and-close-window')?.(
      {},
      confirmFiles.map((f) => ({
        id: f.id,
        revision: f.revision,
        windowGeneration: f.writeMeta.windowGeneration,
        tabInstanceId: f.writeMeta.tabInstanceId,
        requestId: f.writeMeta.requestId
      })),
      { windowGeneration: 7, requestId: closeReqId }
    )
    expect(tab.isSaved).toBe(true)
    expect(mocks.send.mock.calls.filter(([ch]) => ch === 'mt::close-window')).toHaveLength(1)
  })

  it('clears recoveredCopy and recoverySourcePath on mt::set-pathname even when user kept typing', () => {
    const editor = useEditorStore()
    editor.LISTEN_FOR_BOOTSTRAP_WINDOW()
    editor.LISTEN_FOR_SET_PATHNAME()
    mocks.handlers.get('mt::bootstrap-editor')?.({}, {
      addBlankTab: false,
      markdownList: [],
      lineEnding: 'lf',
      restoreLayoutState: false,
      sideBarVisibility: true,
      tabBarVisibility: true,
      statusBarVisibility: true,
      sourceCodeModeEnabled: false,
      writeGeneration: 8,
      writeWindowInstanceId: 'w1-g8'
    })
    const tab = makeTab('tab-rc-typing', {
      filename: 'notes.md (Recovered Copy)',
      pathname: '',
      markdown: '# v1\n',
      isSaved: false,
      recoveredCopy: { pathname: '/tmp/original.md', ordinal: 1 },
      recoverySourcePath: '/tmp/original.md'
    })
    editor.tabs = [tab]
    editor.currentFile = tab
    editor.updateTabIdToIndex()
    const rev1 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev1, '# v1\n')

    mocks.send.mockClear()
    editor.FILE_SAVE_AS(tab.id)
    const saveAsCall = mocks.send.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')
    const saveAsMeta = saveAsCall?.[8] as { windowGeneration: number; tabInstanceId: string; requestId: string }
    expect(saveAsMeta?.requestId).toBeTruthy()

    // Simulate user typing while Save As dialog / disk write is in flight (rev2 > rev1).
    const rev2 = documentRevisionSnapshots.advanceContentRevision(tab.id)
    documentRevisionSnapshots.seedMarkdown(tab.id, rev2, '# v2 typed during save-as\n')
    tab.markdown = '# v2 typed during save-as\n'

    mocks.handlers.get('mt::set-pathname')?.({}, {
      id: tab.id,
      pathname: '/tmp/notes-recovered.md',
      filename: 'notes-recovered.md',
      revision: rev1,
      writeMeta: saveAsMeta
    })

    expect(tab.pathname).toBe('/tmp/notes-recovered.md')
    expect(tab.recoveredCopy).toBeUndefined()
    expect(tab.recoverySourcePath).toBeUndefined()
    expect(tab.isSaved).toBe(false)
  })
})
