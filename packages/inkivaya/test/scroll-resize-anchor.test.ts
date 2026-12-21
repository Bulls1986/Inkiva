import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'

describe('InkivayaEditor scroll-idle debounce & viewport anchor compensation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('defers resize flushes while scrolling, compensates deltaAbove once 120ms after idle, and clears timer on destroy', () => {
    const editor = new InkivayaEditor()
    const syncSpy = vi.spyOn(
      editor as unknown as {
        syncMountedBlockHeights: () => { changed: boolean; deltaAbove: number; anchorIndex: number }
      },
      'syncMountedBlockHeights'
    ).mockReturnValue({ changed: true, deltaAbove: 240, anchorIndex: 5 })

    const refreshSpy = vi.spyOn(
      editor as unknown as { refreshVirtualSpacersFromIndex: () => void },
      'refreshVirtualSpacersFromIndex'
    ).mockImplementation(() => {})

    const scrollEl = {
      scrollTop: 500,
      scrollHeight: 4000,
      clientHeight: 800,
      removeChild: vi.fn()
    }
    const targetEl = { tagName: 'P', removeAttribute: vi.fn() }
    const fakeTab = {
      scrollTop: 500,
      scanner: { index: { count: 20, getBlockOffsetY: () => 500, totalHeight: 4000 } }
    }
    const internal = editor as unknown as {
      _activeTab: typeof fakeTab
      _container: typeof scrollEl
      _observedBlockEls: Map<number, typeof targetEl>
      _mountedByIndex: Map<number, { slot: { rootEl: typeof targetEl } }>
      _lastViewportAnchorIndex: number
      _isScrolling: boolean
      handleBlockResizeEntries: (entries: Array<{ target: unknown }>) => void
      scrollTo: (top: number) => void
      captureViewportAnchor: () => { blockIndex: number; offsetPx: number }
      destroy: () => void
    }
    internal._activeTab = fakeTab
    internal._container = scrollEl
    internal._observedBlockEls = new Map([[1, targetEl]])
    internal._mountedByIndex = new Map([[5, { slot: { rootEl: targetEl } }]])
    internal._lastViewportAnchorIndex = 5
    internal.captureViewportAnchor = () => ({ blockIndex: 5, offsetPx: 0 })

    // Simulate active scroll
    editor.scrollTo(520)
    expect(internal._isScrolling).toBe(true)

    // 10 consecutive resize events during scroll must NOT mutate scrollTop or sync heights
    for (let i = 0; i < 10; i++) {
      internal.handleBlockResizeEntries([{ target: targetEl }])
    }
    expect(syncSpy).not.toHaveBeenCalled()
    expect(fakeTab.scrollTop).toBe(520)

    // Advance 120ms past last scroll -> single atomic flush + +240px anchor compensation
    vi.advanceTimersByTime(120)
    expect(internal._isScrolling).toBe(false)
    expect(syncSpy).toHaveBeenCalledTimes(1)
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(fakeTab.scrollTop).toBe(760)
    expect(scrollEl.scrollTop).toBe(760)

    // destroy() clears pending timer so no callback fires afterwards
    editor.scrollTo(800)
    internal.handleBlockResizeEntries([{ target: targetEl }])
    editor.destroy()
    vi.advanceTimersByTime(200)
    expect(syncSpy).toHaveBeenCalledTimes(1)
  })
})
