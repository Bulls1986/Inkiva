import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { CitationLibrarySnapshot } from '@shared/citation/types'

const mocks = vi.hoisted(() => {
  let onLibraryUpdatedCb: ((snap: CitationLibrarySnapshot) => void) | null = null
  const setSnapshot = vi.fn()
  let activeService: {
    setSnapshot: typeof setSnapshot
    search: ReturnType<typeof vi.fn>
    getEntryByKey: ReturnType<typeof vi.fn>
  } | null = null
  const activate = vi.fn(async() => {
    activeService = {
      setSnapshot,
      search: vi.fn(() => []),
      getEntryByKey: vi.fn(() => null)
    }
  })
  const touch = vi.fn()
  const register = vi.fn(() => vi.fn())
  const get = vi.fn(() => activeService ?? undefined)
  const loadLibrary = vi.fn(async(): Promise<CitationLibrarySnapshot> => ({
    sourcePath: '/tmp/refs.bib',
    cslPath: null,
    sourceOrigin: 'global',
    entries: []
  }))

  return {
    getCallback: () => onLibraryUpdatedCb,
    setCallback: (cb: ((snap: CitationLibrarySnapshot) => void) | null) => {
      onLibraryUpdatedCb = cb
    },
    evictService: () => {
      activeService = null
    },
    setSnapshot,
    activate,
    touch,
    register,
    get,
    loadLibrary
  }
})

vi.mock('@/services/pluginHost/pluginHost', () => ({
  pluginHost: {
    ctx: { get: mocks.get },
    register: mocks.register,
    activate: mocks.activate,
    touch: mocks.touch
  }
}))

import { useCitationStore } from '@/store/citation'
import { usePreferencesStore } from '@/store/preferences'

describe('citation store idle eviction recovery on library update (P2-3)', () => {
  const originalWindow = (globalThis as { window?: { citation?: unknown } }).window

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.evictService()
    mocks.setCallback(null)

    const w = (globalThis as unknown as {
      window: {
        citation?: {
          onLibraryUpdated: (cb: (snap: CitationLibrarySnapshot) => void) => () => void
          loadLibrary: typeof mocks.loadLibrary
          unwatch: () => Promise<void>
        }
      }
    }).window
    w.citation = {
      onLibraryUpdated: (cb) => {
        mocks.setCallback(cb)
        return () => {
          mocks.setCallback(null)
        }
      },
      loadLibrary: mocks.loadLibrary,
      unwatch: async() => undefined
    }
  })

  afterEach(() => {
    if (originalWindow && 'citation' in originalWindow) {
      ;(globalThis as unknown as { window: { citation?: unknown } }).window.citation =
        originalWindow.citation
    }
  })

  it('reactivates citation plugin and replays latest snapshot when onLibraryUpdated fires after idle eviction', async() => {
    const prefs = usePreferencesStore()
    prefs.bibtexPluginEnabled = true
    const store = useCitationStore()

    await vi.waitFor(() => {
      expect(mocks.activate).toHaveBeenCalledTimes(1)
      expect(mocks.getCallback()).toBeTypeOf('function')
    })

    // Simulate idle eviction dropping the service from pluginHost.ctx.
    mocks.evictService()
    mocks.activate.mockClear()
    mocks.setSnapshot.mockClear()

    const updated: CitationLibrarySnapshot = {
      sourcePath: '/tmp/refs.bib',
      cslPath: null,
      sourceOrigin: 'global',
      entries: [
        {
          key: 'knuth1984',
          title: 'The TeXbook',
          authors: ['Knuth, Donald'],
          year: '1984',
          type: 'book'
        } as unknown as CitationLibrarySnapshot['entries'][number]
      ]
    }
    mocks.getCallback()?.(updated)

    await vi.waitFor(() => {
      expect(mocks.activate).toHaveBeenCalledWith('builtin.bibtex-citation')
      expect(mocks.setSnapshot).toHaveBeenCalledWith(updated)
    })
    expect(store.snapshot).toEqual(updated)
  })
})
