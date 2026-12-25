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
  debouncedSendBufferedState: vi.fn(),
  sendBufferedState: vi.fn(async() => true)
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
    expect(block).toContain('retireDocumentWriteScope(pathname, tabId, win.id)')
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
})
