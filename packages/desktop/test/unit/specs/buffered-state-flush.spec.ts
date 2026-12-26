import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_V2_CHANNELS } from '@shared/types/ipc'

const mocks = vi.hoisted(() => {
  const invoke = vi.fn(async(channel: string) => {
    if (channel === SESSION_V2_CHANNELS.commitManifest) {
      return {
        version: 2,
        windowId: 'win-1',
        revision: 1,
        activeId: null,
        tabs: [],
        retainedDraftIds: [],
        project: null,
        layout: null
      }
    }
    if (channel === SESSION_V2_CHANNELS.drain) {
      return {
        manifestCommitted: true,
        committedIds: [],
        failedIds: [],
        timedOutIds: [],
        canceledIds: []
      }
    }
    return true
  })

  return { invoke }
})

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    currentFile: null,
    tabs: [],
    pinnedTabIds: [],
    retainedRecoveryTabs: [],
    pendingUntitledRecoveries: [],
    MARK_RECOVERY_PERSISTED: vi.fn(),
    MARK_RECOVERY_FAILED: vi.fn()
  })
}))

vi.mock('@/store/preferences', () => ({
  usePreferencesStore: () => ({
    sourceCode: false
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

import {
  cancelPendingManifestCommit,
  commitSessionManifest,
  resetSessionV2StateForTests,
  scheduleDraftSave,
  scheduleSessionManifestCommit,
  cancelDraftForTab
} from '@/store/bufferedState'

describe('bufferedState V2 flush cancellation', () => {
  const originalElectron = (globalThis as { window?: { electron?: unknown } }).window?.electron

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    resetSessionV2StateForTests()
    const w = (globalThis as unknown as {
      window: {
        electron?: unknown
      }
    }).window
    w.electron = {
      ipcRenderer: {
        invoke: mocks.invoke
      }
    }
  })

  afterEach(() => {
    cancelPendingManifestCommit()
    resetSessionV2StateForTests()
    const w = (globalThis as unknown as {
      window: {
        electron?: unknown
      }
    }).window
    w.electron = originalElectron
    vi.useRealTimers()
  })

  it('cancels a pending debounced manifest commit when commitSessionManifest flushes immediately', async() => {
    scheduleSessionManifestCommit()

    await commitSessionManifest()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.commitManifest, expect.any(Object))

    await vi.runAllTimersAsync()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending debounced draft save without touching the session manifest', async() => {
    scheduleDraftSave('doc-1')
    cancelDraftForTab('doc-1')

    await vi.runAllTimersAsync()

    expect(mocks.invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.cancelDraft, 'doc-1', 0)
    expect(
      mocks.invoke.mock.calls.filter(([ch]) => ch === SESSION_V2_CHANNELS.commitManifest)
    ).toHaveLength(0)
    expect(
      mocks.invoke.mock.calls.filter(([ch]) => ch === SESSION_V2_CHANNELS.saveDraft)
    ).toHaveLength(0)
  })
})
