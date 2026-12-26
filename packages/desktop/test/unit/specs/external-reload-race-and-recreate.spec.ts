import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const send = vi.fn()
  const on = vi.fn()
  const invoke = vi.fn()
  const createSnapshot = vi.fn()
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      fileUtils?: { isSamePathSync: (a: string, b: string) => boolean }
      documentIntelligence?: { createSnapshot: typeof createSnapshot }
      electron?: {
        clipboard: { writeText: (value: string) => void }
        ipcRenderer: { send: typeof send; on: typeof on; invoke: typeof invoke }
      }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.fileUtils = { isSamePathSync: (a: string, b: string) => a === b }
  w.window.documentIntelligence = { createSnapshot }
  w.window.electron = {
    clipboard: { writeText: () => {} },
    ipcRenderer: { send, on, invoke }
  }
  return { send, on, invoke, createSnapshot }
})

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

import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'

const makeCleanTab = (overrides: Record<string, unknown> = {}) => ({
  id: 'tab-1',
  filename: 'note.md',
  pathname: '/tmp/note.md',
  markdown: 'Version A\n',
  isSaved: true,
  isReadOnly: false,
  readOnlySource: 'none' as const,
  readOnlyReason: undefined,
  isMixedLineEndings: false,
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf' as const,
  adjustLineEndingOnSave: false,
  trimTrailingNewline: 2,
  cursor: null,
  wordCount: { word: 0, paragraph: 0, character: 0, all: 0 },
  searchMatches: { index: -1, matches: [], value: '' },
  scrollTop: 0,
  muyaIndexCursor: null,
  notifications: [] as Array<{
    msg: string
    showConfirm: boolean
    style: string
    exclusiveType: string
    action: (status?: unknown) => void
  }>,
  history: { stack: [], index: -1 },
  ...overrides
})

const getUpdateFileListener = () => {
  const call = mocks.on.mock.calls.find(([channel]) => channel === 'mt::update-file')
  return call?.[1] as ((event: unknown, payload: unknown) => void) | undefined
}

describe('editor external reload race, revert cancel, and recreate sync', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.useFakeTimers()
    const preferences = usePreferencesStore()
    preferences.autoReloadOnExternalChange = true
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('aborts silent auto-reload and switches to conflict notice if tab becomes dirty during createSnapshot (P1-1)', async() => {
    let resolveSnapshot: ((value: { id: string }) => void) | undefined
    mocks.createSnapshot.mockReturnValueOnce(
      new Promise<{ id: string }>((resolve) => {
        resolveSnapshot = resolve
      })
    )

    const editorStore = useEditorStore()
    const tab = makeCleanTab()
    editorStore.tabs = [tab] as typeof editorStore.tabs
    editorStore.currentFile = tab as typeof editorStore.currentFile
    const loadChangeSpy = vi.spyOn(editorStore, 'loadChange').mockImplementation(() => {})

    editorStore.LISTEN_FOR_FILE_CHANGE()
    const listener = getUpdateFileListener()
    expect(listener).toBeTypeOf('function')

    listener?.(null, {
      type: 'change',
      change: {
        pathname: '/tmp/note.md',
        data: { markdown: 'Version B\n', filename: 'note.md' }
      }
    })

    await vi.advanceTimersByTimeAsync(350)
    expect(mocks.createSnapshot).toHaveBeenCalledTimes(1)

    // User edits the tab while snapshot IPC is in flight.
    tab.isSaved = false
    tab.markdown = 'Local edit\n'

    resolveSnapshot?.({ id: 'snap-1' })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(loadChangeSpy).not.toHaveBeenCalled()
    expect(tab.notifications.some((n) => n.exclusiveType === 'file_changed')).toBe(true)
  })

  it('aborts silent auto-reload if tab is unlinked or closed during createSnapshot (P1-1)', async() => {
    let resolveSnapshot: ((value: { id: string }) => void) | undefined
    mocks.createSnapshot.mockReturnValueOnce(
      new Promise<{ id: string }>((resolve) => {
        resolveSnapshot = resolve
      })
    )

    const editorStore = useEditorStore()
    const tab = makeCleanTab()
    editorStore.tabs = [tab] as typeof editorStore.tabs
    editorStore.currentFile = tab as typeof editorStore.currentFile
    const loadChangeSpy = vi.spyOn(editorStore, 'loadChange').mockImplementation(() => {})

    editorStore.LISTEN_FOR_FILE_CHANGE()
    const listener = getUpdateFileListener()

    listener?.(null, {
      type: 'change',
      change: {
        pathname: '/tmp/note.md',
        data: { markdown: 'Version B\n', filename: 'note.md' }
      }
    })

    await vi.advanceTimersByTimeAsync(350)
    expect(mocks.createSnapshot).toHaveBeenCalledTimes(1)

    listener?.(null, {
      type: 'unlink',
      change: { pathname: '/tmp/note.md', data: { markdown: '', filename: 'note.md' } }
    })

    resolveSnapshot?.({ id: 'snap-2' })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(loadChangeSpy).not.toHaveBeenCalled()
  })

  it('cancels pending debounce when mt::update-file reverts to baseline (A -> B -> A, P1-2)', async() => {
    const editorStore = useEditorStore()
    const tab = makeCleanTab()
    editorStore.tabs = [tab] as typeof editorStore.tabs
    editorStore.currentFile = tab as typeof editorStore.currentFile
    const loadChangeSpy = vi.spyOn(editorStore, 'loadChange').mockImplementation(() => {})

    editorStore.LISTEN_FOR_FILE_CHANGE()
    const listener = getUpdateFileListener()

    listener?.(null, {
      type: 'change',
      change: {
        pathname: '/tmp/note.md',
        data: { markdown: 'Version B\n', filename: 'note.md' }
      }
    })
    vi.advanceTimersByTime(100)
    listener?.(null, {
      type: 'change',
      change: {
        pathname: '/tmp/note.md',
        data: { markdown: 'Version A\n', filename: 'note.md' }
      }
    })

    await vi.advanceTimersByTimeAsync(500)
    expect(loadChangeSpy).not.toHaveBeenCalled()
  })

  it('clears stale file_changed notice and syncs metadata/readonly on same-content add after unlink (P2-1)', () => {
    const editorStore = useEditorStore()
    const tab = makeCleanTab()
    editorStore.tabs = [tab] as typeof editorStore.tabs
    editorStore.currentFile = tab as typeof editorStore.currentFile

    editorStore.LISTEN_FOR_FILE_CHANGE()
    const listener = getUpdateFileListener()

    listener?.(null, {
      type: 'unlink',
      change: { pathname: '/tmp/note.md', data: { markdown: '', filename: 'note.md' } }
    })
    expect(tab.notifications.some((n) => n.exclusiveType === 'file_changed')).toBe(true)

    const isSavedAfterUnlink = tab.isSaved
    listener?.(null, {
      type: 'add',
      change: {
        pathname: '/tmp/note.md',
        data: {
          markdown: 'Version A\r\n',
          filename: 'note.md',
          encoding: { encoding: 'utf8', isBom: true },
          lineEnding: 'crlf',
          isMixedLineEndings: false,
          isFileReadOnly: true,
          readOnlySource: 'os-readonly'
        }
      }
    })

    expect(tab.notifications.some((n) => n.exclusiveType === 'file_changed')).toBe(false)
    expect(tab.encoding).toEqual({ encoding: 'utf8', isBom: true })
    expect(tab.lineEnding).toBe('crlf')
    expect(tab.isReadOnly).toBe(true)
    expect(tab.readOnlySource).toBe('os-readonly')
    expect(tab.isSaved).toBe(isSavedAfterUnlink)
  })
})
