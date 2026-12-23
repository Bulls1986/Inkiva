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
})
