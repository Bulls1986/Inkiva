import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const send = vi.fn()
  const on = vi.fn()
  const invoke = vi.fn()
  const sendBufferedState = vi.fn()
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      electron?: {
        clipboard: { writeText: (value: string) => void }
        ipcRenderer: {
          send: typeof send
          on: typeof on
          invoke: typeof invoke
        }
      }
    }
  }

  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.electron = {
    clipboard: { writeText: () => {} },
    ipcRenderer: { send, on, invoke }
  }

  return { send, on, invoke, sendBufferedState }
})

vi.mock('@/store/bufferedState', () => ({
  debouncedSendBufferedState: vi.fn(),
  sendBufferedState: mocks.sendBufferedState
}))

import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import {
  clearLastPersistedViewStateCache,
  getLastPersistedViewStateKeys,
  persistViewStateForTab
} from '@/services/navigation/viewStatePersistence'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'

const makeDirtyTab = () => ({
  id: 'tab-1',
  filename: 'note.md',
  pathname: '/tmp/note.md',
  markdown: '# Unsaved',
  isSaved: false,
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf',
  adjustLineEndingOnSave: false,
  trimTrailingNewline: 2
})

describe('editor store — unsaved close confirmation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('requests the confirmation before starting buffered-state persistence', async() => {
    let resolveBufferedState: (() => void) | undefined
    mocks.sendBufferedState.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveBufferedState = resolve
      })
    )

    const editorStore = useEditorStore()
    const preferencesStore = usePreferencesStore()
    preferencesStore.startUpAction = 'blank'
    const tab = makeDirtyTab()
    editorStore.tabs = [tab] as typeof editorStore.tabs

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    expect(closeListener).toBeTypeOf('function')
    closeListener?.()

    const confirmationCall = mocks.send.mock.calls.find(
      ([channel]) => channel === 'mt::close-window-confirm'
    )
    expect(confirmationCall).toBeDefined()
    expect(mocks.sendBufferedState).not.toHaveBeenCalled()

    await vi.runOnlyPendingTimersAsync()
    expect(mocks.sendBufferedState).toHaveBeenCalledTimes(1)

    resolveBufferedState?.()
  })

  it('P1: aborts Hot Exit auto-close and confirms when user edits during buffer-state retry', async() => {
    let callCount = 0
    let resolveRetry!: (value: boolean) => void
    let markRetryStarted!: () => void
    const retryStarted = new Promise<void>((resolve) => {
      markRetryStarted = resolve
    })
    mocks.sendBufferedState.mockImplementation(() => {
      callCount += 1
      if (callCount === 1) return Promise.resolve(false)
      markRetryStarted()
      return new Promise<boolean>((resolve) => {
        resolveRetry = resolve
      })
    })

    const editorStore = useEditorStore()
    const preferencesStore = usePreferencesStore()
    preferencesStore.hotExitEnabled = true
    const tab = {
      ...makeDirtyTab(),
      isSaved: true
    }
    editorStore.tabs = [tab] as typeof editorStore.tabs

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()
    await retryStarted

    // User makes a new edit while the Hot Exit retry is in flight.
    tab.isSaved = false
    tab.markdown = '# Edited during retry'
    documentRevisionSnapshots.advanceContentRevision(tab.id)

    resolveRetry(true)
    await vi.runOnlyPendingTimersAsync()

    expect(mocks.send.mock.calls.find(([channel]) => channel === 'mt::close-window')).toBeUndefined()
    expect(
      mocks.send.mock.calls.find(([channel]) => channel === 'mt::close-window-confirm')
    ).toBeDefined()
  })

  it('P2: bounds normal quit exception retry by the original flush timeout budget', async() => {
    let callCount = 0
    mocks.sendBufferedState.mockImplementation(() => {
      callCount += 1
      if (callCount === 1) return Promise.reject(new Error('transient write failure'))
      return new Promise<boolean>(() => {})
    })

    const editorStore = useEditorStore()
    const preferencesStore = usePreferencesStore()
    preferencesStore.hotExitEnabled = false
    const tab = {
      ...makeDirtyTab(),
      isSaved: true
    }
    editorStore.tabs = [tab] as typeof editorStore.tabs

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()
    await Promise.resolve()
    await Promise.resolve()

    // Advance exactly past the 2000ms close flush budget.
    await vi.advanceTimersByTimeAsync(2050)

    expect(callCount).toBe(2)
    expect(mocks.send.mock.calls.find(([channel]) => channel === 'mt::close-window')).toBeDefined()
  })

  it('requires explicit close confirmation for dirty documents even when startup restores all', () => {
    const editorStore = useEditorStore()
    const preferencesStore = usePreferencesStore()
    preferencesStore.startUpAction = 'restoreAll'
    const first = makeDirtyTab()
    const second = {
      ...makeDirtyTab(),
      id: 'tab-2',
      filename: 'second.md',
      pathname: '/tmp/second.md',
      markdown: '# Second'
    }
    editorStore.tabs = [first, second] as typeof editorStore.tabs

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()

    const confirmationCall = mocks.send.mock.calls.find(
      ([channel]) => channel === 'mt::close-window-confirm'
    )
    expect(confirmationCall?.[1]).toHaveLength(2)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')
  })

  it('persists buffered state before sending mt::close-window when there are no unsaved files', async() => {
    let resolveBufferedState: ((value: boolean) => void) | undefined
    mocks.sendBufferedState.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveBufferedState = resolve
      })
    )

    const editorStore = useEditorStore()
    const preferencesStore = usePreferencesStore()
    preferencesStore.startUpAction = 'restoreAll'
    // All previously opened tabs were closed before quitting the window.
    editorStore.tabs = []

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    expect(closeListener).toBeTypeOf('function')
    closeListener?.()

    // Buffered state must be flushed synchronously before notifying main to
    // destroy the window; otherwise main kills the renderer with stale tabs on disk.
    expect(mocks.sendBufferedState).toHaveBeenCalledTimes(1)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')

    resolveBufferedState?.(true)
    await vi.waitFor(() => {
      expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    })
  })

  it('still sends mt::close-window when sendBufferedState rejects on a clean close', async() => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.sendBufferedState.mockRejectedValue(new Error('disk full'))

    const editorStore = useEditorStore()
    editorStore.tabs = []

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()

    await vi.waitFor(() => {
      expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    })
    errorSpy.mockRestore()
  })

  it('coalesces duplicate mt::ask-for-close events while a clean close flush is in flight', async() => {
    let resolveBufferedState: ((value: boolean) => void) | undefined
    mocks.sendBufferedState.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveBufferedState = resolve
      })
    )

    const editorStore = useEditorStore()
    editorStore.tabs = []

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()
    closeListener?.()

    expect(mocks.sendBufferedState).toHaveBeenCalledTimes(1)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')

    resolveBufferedState?.(true)
    await vi.waitFor(() => {
      expect(mocks.send).toHaveBeenCalledTimes(1)
      expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    })
  })

  it('sends mt::close-window after timeout when sendBufferedState hangs on a clean close', async() => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.sendBufferedState.mockReturnValue(new Promise<boolean>(() => {}))

    const editorStore = useEditorStore()
    editorStore.tabs = []

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()

    expect(mocks.sendBufferedState).toHaveBeenCalledTimes(1)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')

    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    expect(errorSpy).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    errorSpy.mockRestore()
  })

  it('clears the flush timeout timer when sendBufferedState resolves before the timeout', async() => {
    let resolveBufferedState: ((value: boolean) => void) | undefined
    mocks.sendBufferedState.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveBufferedState = resolve
      })
    )

    const editorStore = useEditorStore()
    editorStore.tabs = []

    editorStore.LISTEN_FOR_CLOSE()
    const closeListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::ask-for-close'
    )?.[1] as (() => void) | undefined

    closeListener?.()
    resolveBufferedState?.(true)

    await vi.waitFor(() => {
      expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('discards dirty tabs and matching retained drafts before flushing and sending mt::close-window', async() => {
    let resolveBufferedState: ((value: boolean) => void) | undefined
    mocks.sendBufferedState.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveBufferedState = resolve
      })
    )

    const editorStore = useEditorStore()
    const dirty = makeDirtyTab()
    const clean = {
      ...makeDirtyTab(),
      id: 'tab-clean',
      filename: 'clean.md',
      pathname: '/tmp/clean.md',
      markdown: '# Clean',
      isSaved: true
    }
    editorStore.tabs = [dirty, clean] as typeof editorStore.tabs
    editorStore.currentFile = dirty as typeof editorStore.currentFile
    editorStore.retainedRecoveryTabs = [
      { id: 'tab-1', filename: 'note.md', pathname: '/tmp/note.md', markdown: '# Old', isSaved: false },
      { id: 'ret-other', filename: 'other.md', pathname: '', markdown: '# Keep', isSaved: false }
    ] as typeof editorStore.retainedRecoveryTabs
    editorStore.pendingUntitledRecoveries = [
      { id: 'tab-1', filename: 'note.md', pathname: '', markdown: '# Old', isSaved: false, originalIndex: 0 }
    ] as typeof editorStore.pendingUntitledRecoveries

    editorStore.LISTEN_FOR_SAVE_CLOSE()
    const discardListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::discard-and-close-window'
    )?.[1] as ((event: unknown, tabIds: string[]) => Promise<void>) | undefined

    expect(discardListener).toBeTypeOf('function')
    const promise = discardListener?.(null, ['tab-1'])

    expect(editorStore.tabs.map((tab) => tab.id)).toEqual(['tab-clean'])
    expect(editorStore.retainedRecoveryTabs.map((tab) => tab.id)).toEqual(['ret-other'])
    expect(editorStore.pendingUntitledRecoveries).toEqual([])
    expect(editorStore.closedTabs).toEqual([])
    expect(mocks.sendBufferedState).toHaveBeenCalledTimes(1)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')

    resolveBufferedState?.(true)
    await promise
    expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('sends mt::close-window after 2s timeout when sendBufferedState hangs on discard', async() => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.sendBufferedState.mockReturnValue(new Promise<boolean>(() => {}))

    const editorStore = useEditorStore()
    editorStore.tabs = [makeDirtyTab()] as typeof editorStore.tabs

    editorStore.LISTEN_FOR_SAVE_CLOSE()
    const discardListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::discard-and-close-window'
    )?.[1] as ((event: unknown, tabIds: string[]) => Promise<void>) | undefined

    expect(discardListener).toBeTypeOf('function')
    const promise = discardListener?.(null, ['tab-1'])

    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    expect(errorSpy).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    errorSpy.mockRestore()
  })

  it('applies saved state and pathname before flushing and closing on mt::flush-saved-and-close-window', async() => {
    let resolveBufferedState: ((value: boolean) => void) | undefined
    mocks.sendBufferedState.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveBufferedState = resolve
      })
    )

    const editorStore = useEditorStore()
    const tab = { ...makeDirtyTab(), id: 'tab-save', pathname: '', filename: 'Untitled-1' }
    editorStore.tabs = [tab] as typeof editorStore.tabs
    const rev = documentRevisionSnapshots.advanceContentRevision('tab-save')

    editorStore.LISTEN_FOR_SAVE_CLOSE()
    const saveCloseListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::flush-saved-and-close-window'
    )?.[1] as ((event: unknown, savedTabs: Array<Record<string, unknown>>) => Promise<void>) | undefined

    expect(saveCloseListener).toBeTypeOf('function')
    const promise = saveCloseListener?.(null, [
      { id: 'tab-save', pathname: '/tmp/saved.md', filename: 'saved.md', revision: rev }
    ])

    expect(editorStore.tabs[0]?.isSaved).toBe(true)
    expect(editorStore.tabs[0]?.pathname).toBe('/tmp/saved.md')
    expect(editorStore.tabs[0]?.filename).toBe('saved.md')
    expect(mocks.sendBufferedState).toHaveBeenCalledTimes(1)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')

    resolveBufferedState?.(true)
    await promise
    expect(mocks.send).toHaveBeenCalledWith('mt::close-window')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps tab dirty and keeps window open if a newer revision exists when mt::flush-saved-and-close-window runs', async() => {
    mocks.sendBufferedState.mockResolvedValue(true)

    const editorStore = useEditorStore()
    const tab = { ...makeDirtyTab(), id: 'tab-raced', pathname: '', filename: 'Untitled-1' }
    editorStore.tabs = [tab] as typeof editorStore.tabs
    const savedRev = documentRevisionSnapshots.advanceContentRevision('tab-raced')
    documentRevisionSnapshots.advanceContentRevision('tab-raced')

    editorStore.LISTEN_FOR_SAVE_CLOSE()
    const saveCloseListener = mocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::flush-saved-and-close-window'
    )?.[1] as ((event: unknown, savedTabs: Array<Record<string, unknown>>) => Promise<void>) | undefined

    expect(saveCloseListener).toBeTypeOf('function')
    await saveCloseListener?.(null, [
      { id: 'tab-raced', pathname: '/tmp/raced.md', filename: 'raced.md', revision: savedRev }
    ])

    expect(editorStore.tabs[0]?.pathname).toBe('/tmp/raced.md')
    expect(editorStore.tabs[0]?.isSaved).toBe(false)
    expect(mocks.send).not.toHaveBeenCalledWith('mt::close-window')
  })

  it('evicts cached persisted view state for tabs removed by CLOSE_TABS', async() => {
    clearLastPersistedViewStateCache()
    const w = (globalThis as unknown as {
      window: { viewState?: { saveViewState: ReturnType<typeof vi.fn> } }
    }).window
    const originalViewState = w.viewState
    w.viewState = { saveViewState: vi.fn(async() => null) }

    try {
      const editorStore = useEditorStore()
      const first = {
        ...makeDirtyTab(),
        id: 'tab-a',
        pathname: '/tmp/view-a.md',
        isSaved: true
      }
      const second = {
        ...makeDirtyTab(),
        id: 'tab-b',
        pathname: '/tmp/view-b.md',
        isSaved: true
      }
      editorStore.tabs = [first, second] as typeof editorStore.tabs

      await persistViewStateForTab(first, 120)
      await persistViewStateForTab(second, 240)
      expect(getLastPersistedViewStateKeys()).toEqual(['/tmp/view-a.md', '/tmp/view-b.md'])

      editorStore.CLOSE_TABS(['tab-a'])
      expect(getLastPersistedViewStateKeys()).toEqual(['/tmp/view-b.md'])
    } finally {
      w.viewState = originalViewState
      clearLastPersistedViewStateCache()
    }
  })
})
