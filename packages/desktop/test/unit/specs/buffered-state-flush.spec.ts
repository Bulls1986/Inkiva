import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const invoke = vi.fn(() => Promise.resolve(true))
  const createEditorBufferedState = vi.fn(() => ({
    currentFileId: null,
    tabs: [],
    retainedRecoveryTabs: [],
    pinnedPathnames: [],
    restoreWarnings: []
  }))
  const getDocumentRevisions = vi.fn(() => ({}))
  const markRecoveryPersisted = vi.fn()
  const markRecoveryFailed = vi.fn()

  return {
    invoke,
    createEditorBufferedState,
    getDocumentRevisions,
    markRecoveryPersisted,
    markRecoveryFailed
  }
})

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    CREATE_BUFFERED_STATE: mocks.createEditorBufferedState,
    GET_DOCUMENT_REVISIONS: mocks.getDocumentRevisions,
    MARK_RECOVERY_PERSISTED: mocks.markRecoveryPersisted,
    MARK_RECOVERY_FAILED: mocks.markRecoveryFailed
  })
}))

vi.mock('@/store/project', () => ({
  useProjectStore: () => ({
    CREATE_BUFFERED_STATE: () => null
  })
}))

vi.mock('@/store/layout', () => ({
  useLayoutStore: () => ({
    CREATE_BUFFERED_STATE: () => null
  })
}))

import { debouncedSendBufferedState, sendBufferedState } from '@/store/bufferedState'

describe('bufferedState flush cancellation', () => {
  const originalElectron = (globalThis as { window?: { electron?: unknown } }).window?.electron
  const originalRequestIdleCallback = (
    globalThis as { window?: { requestIdleCallback?: unknown } }
  ).window?.requestIdleCallback
  const originalCancelIdleCallback = (
    globalThis as { window?: { cancelIdleCallback?: unknown } }
  ).window?.cancelIdleCallback

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    const w = (globalThis as unknown as {
      window: {
        electron?: unknown
        requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number
        cancelIdleCallback?: (id: number) => void
      }
    }).window
    w.electron = {
      ipcRenderer: {
        invoke: mocks.invoke
      }
    }
  })

  afterEach(() => {
    debouncedSendBufferedState.cancel()
    const w = (globalThis as unknown as {
      window: {
        electron?: unknown
        requestIdleCallback?: unknown
        cancelIdleCallback?: unknown
      }
    }).window
    w.electron = originalElectron
    if (originalRequestIdleCallback === undefined) {
      delete w.requestIdleCallback
    } else {
      w.requestIdleCallback = originalRequestIdleCallback
    }
    if (originalCancelIdleCallback === undefined) {
      delete w.cancelIdleCallback
    } else {
      w.cancelIdleCallback = originalCancelIdleCallback
    }
    vi.useRealTimers()
  })

  it('cancels a pending debounced send when sendBufferedState flushes immediately', async() => {
    debouncedSendBufferedState()

    await sendBufferedState()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)

    await vi.runAllTimersAsync()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending idle callback when sendBufferedState flushes immediately', async() => {
    const cancelIdleCallback = vi.fn()
    const requestIdleCallback = vi.fn(() => 42)
    const w = (globalThis as unknown as {
      window: {
        requestIdleCallback?: typeof requestIdleCallback
        cancelIdleCallback?: typeof cancelIdleCallback
      }
    }).window
    w.requestIdleCallback = requestIdleCallback
    w.cancelIdleCallback = cancelIdleCallback

    debouncedSendBufferedState()
    vi.advanceTimersByTime(1000)
    expect(requestIdleCallback).toHaveBeenCalledTimes(1)

    await sendBufferedState()
    expect(cancelIdleCallback).toHaveBeenCalledWith(42)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
})
