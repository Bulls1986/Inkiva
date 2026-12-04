import { afterEach, describe, expect, it, vi } from 'vitest'
import { waitForPreloadReady } from '../../../src/renderer/src/preloadGate'

class FakeMutationObserver {
  public static instances: FakeMutationObserver[] = []
  public readonly observe = vi.fn()
  public readonly disconnect = vi.fn()
  private readonly callback: () => void

  constructor(callback: () => void) {
    this.callback = callback
    FakeMutationObserver.instances.push(this)
  }

  trigger(): void {
    this.callback()
  }
}

describe('renderer preload gate', () => {
  afterEach(() => {
    FakeMutationObserver.instances.length = 0
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('loads app entry immediately when __inkivaPreloadReady is already true', async() => {
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
    const loadAppEntry = vi.fn(async() => {})
    const doc = {
      documentElement: {
        getAttribute: vi.fn(() => null)
      }
    }

    await waitForPreloadReady(
      { __inkivaPreloadReady: true },
      doc as unknown as Document,
      loadAppEntry
    )

    expect(loadAppEntry).toHaveBeenCalledOnce()
    expect(FakeMutationObserver.instances).toHaveLength(0)
  })

  it('loads app entry immediately when core preload globals already exist', async() => {
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
    const loadAppEntry = vi.fn(async() => {})
    const doc = {
      documentElement: {
        getAttribute: vi.fn(() => null)
      }
    }

    await waitForPreloadReady(
      {
        electron: {},
        path: { sep: '/' },
        fileUtils: {},
        process: {}
      },
      doc as unknown as Document,
      loadAppEntry
    )

    expect(loadAppEntry).toHaveBeenCalledOnce()
    expect(FakeMutationObserver.instances).toHaveLength(0)
  })

  it('waits on MutationObserver until data-inkiva-preload-ready is set and loads once', async() => {
    vi.useFakeTimers()
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
    let readyAttr: string | null = null
    const doc = {
      documentElement: {
        getAttribute: vi.fn((name: string) =>
          name === 'data-inkiva-preload-ready' ? readyAttr : null
        )
      }
    }
    const win: Record<string, unknown> = {}
    const loadAppEntry = vi.fn(async() => {})

    const gatePromise = waitForPreloadReady(
      win as never,
      doc as unknown as Document,
      loadAppEntry
    )

    expect(loadAppEntry).not.toHaveBeenCalled()
    expect(FakeMutationObserver.instances).toHaveLength(1)
    expect(FakeMutationObserver.instances[0].observe).toHaveBeenCalledWith(
      doc.documentElement,
      {
        attributes: true,
        attributeFilter: ['data-inkiva-preload-ready']
      }
    )

    readyAttr = '1'
    FakeMutationObserver.instances[0].trigger()
    // Duplicate trigger must not invoke loadAppEntry twice.
    FakeMutationObserver.instances[0].trigger()
    await gatePromise

    expect(loadAppEntry).toHaveBeenCalledOnce()
    expect(FakeMutationObserver.instances[0].disconnect).toHaveBeenCalledOnce()
  })

  it('resolves via 2ms polling fallback when global ready flag appears without DOM mutation', async() => {
    vi.useFakeTimers()
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
    const doc = {
      documentElement: {
        getAttribute: vi.fn(() => null)
      }
    }
    const win: Record<string, unknown> = {}
    const loadAppEntry = vi.fn(async() => {})

    const gatePromise = waitForPreloadReady(
      win as never,
      doc as unknown as Document,
      loadAppEntry
    )

    await vi.advanceTimersByTimeAsync(2)
    expect(loadAppEntry).not.toHaveBeenCalled()

    win.__inkivaPreloadReady = true
    await vi.advanceTimersByTimeAsync(2)
    await gatePromise

    expect(loadAppEntry).toHaveBeenCalledOnce()
    expect(FakeMutationObserver.instances[0].disconnect).toHaveBeenCalledOnce()
  })

  it('rejects with diagnostic details when preload never becomes ready before timeout', async() => {
    vi.useFakeTimers()
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
    const doc = {
      documentElement: {
        getAttribute: vi.fn(() => null)
      }
    }
    const win = {
      __inkivaPreloadErrors: [{ key: 'path', message: 'failed in sandbox' }]
    }
    const loadAppEntry = vi.fn(async() => {})

    const gatePromise = waitForPreloadReady(
      win as never,
      doc as unknown as Document,
      loadAppEntry,
      5000
    )
    const rejectionAssertion = expect(gatePromise).rejects.toThrow(
      /Preload readiness timed out after 5000ms.*failed in sandbox/
    )

    await vi.advanceTimersByTimeAsync(5000)
    await rejectionAssertion

    expect(loadAppEntry).not.toHaveBeenCalled()
    expect(FakeMutationObserver.instances[0].disconnect).toHaveBeenCalledOnce()
  })
})
