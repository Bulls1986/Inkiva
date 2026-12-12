import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { useLayoutStore } from '@/store/layout'
import {
  SPLIT_MIN_WINDOW_WIDTH,
  SPLIT_PANE_MIN_WIDTH,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  SPLIT_SCROLL_LOCK_MS,
  SplitEditSyncCoordinator,
  SplitScrollSyncLock,
  adjustSplitRatioByStep,
  clampSplitRatio,
  computeRatioFromPointer,
  shouldSuspendSplitForWidth
} from '@/util/splitSync'

describe('BL-050 splitSync helpers & coordinators', () => {
  it('clamps split ratio within 25% - 75% and handles keyboard ±2% steps', () => {
    expect(SPLIT_RATIO_MIN).toBe(25)
    expect(SPLIT_RATIO_MAX).toBe(75)
    expect(SPLIT_RATIO_DEFAULT).toBe(50)
    expect(SPLIT_PANE_MIN_WIDTH).toBe(360)
    expect(SPLIT_MIN_WINDOW_WIDTH).toBe(960)

    expect(clampSplitRatio(10)).toBe(25)
    expect(clampSplitRatio(90)).toBe(75)
    expect(clampSplitRatio(Number.NaN)).toBe(50)
    expect(clampSplitRatio(42)).toBe(42)

    expect(adjustSplitRatioByStep(26, -2)).toBe(25)
    expect(adjustSplitRatioByStep(74, 2)).toBe(75)
    expect(adjustSplitRatioByStep(50, 2)).toBe(52)

    expect(computeRatioFromPointer(100, 0, 1000)).toBe(25)
    expect(computeRatioFromPointer(900, 0, 1000)).toBe(75)
    expect(computeRatioFromPointer(500, 0, 1000)).toBe(50)
  })

  it('suspends secondary split pane when window width < 960px', () => {
    expect(shouldSuspendSplitForWidth(959)).toBe(true)
    expect(shouldSuspendSplitForWidth(960)).toBe(false)
    expect(shouldSuspendSplitForWidth(1280)).toBe(false)
  })

  it('prevents echo loops with origin tracking in SplitEditSyncCoordinator', () => {
    vi.useFakeTimers()
    const onEmit = vi.fn()
    const coordinator = new SplitEditSyncCoordinator({
      initialMarkdown: '# Init\n',
      debounceMs: 80,
      onSync: onEmit
    })

    // Edit from wysiwyg should sync only to source, never echo back to wysiwyg
    coordinator.notifyEdit('wysiwyg', '# Updated\n')
    expect(coordinator.shouldIgnoreExternalUpdate('wysiwyg', '# Updated\n')).toBe(true)
    expect(coordinator.shouldIgnoreExternalUpdate('source', '# Updated\n')).toBe(false)

    vi.advanceTimersByTime(80)
    expect(onEmit).toHaveBeenCalledTimes(1)
    expect(onEmit).toHaveBeenCalledWith('source', '# Updated\n')

    // Redundant commit of identical markdown must not re-trigger
    coordinator.notifyEdit('source', '# Updated\n')
    vi.advanceTimersByTime(80)
    expect(onEmit).toHaveBeenCalledTimes(1)

    // Edit from source syncs to wysiwyg
    coordinator.notifyEdit('source', '# Source Edit\n')
    vi.advanceTimersByTime(80)
    expect(onEmit).toHaveBeenCalledTimes(2)
    expect(onEmit).toHaveBeenLastCalledWith('wysiwyg', '# Source Edit\n')

    coordinator.dispose()
    vi.useRealTimers()
  })

  it('enforces 120ms one-way scroll lock to prevent bidirectional oscillation', () => {
    const lock = new SplitScrollSyncLock(true, SPLIT_SCROLL_LOCK_MS)
    expect(lock.enabled).toBe(true)

    // Primary acquires lock at t=1000
    expect(lock.acquire('primary', 1000)).toBe(true)
    // Secondary reverse feedback within 120ms is suppressed
    expect(lock.acquire('secondary', 1050)).toBe(false)
    expect(lock.acquire('secondary', 1119)).toBe(false)
    // Same owner can continue scrolling smoothly
    expect(lock.acquire('primary', 1060)).toBe(true)
    // After 120ms cooldown from last primary scroll (1060 + 120 = 1180), secondary can lead
    expect(lock.acquire('secondary', 1180)).toBe(true)

    // Disabled lock never acquires
    lock.setEnabled(false)
    expect(lock.acquire('primary', 2000)).toBe(false)

    // Proportional scroll mapping
    expect(
      SplitScrollSyncLock.computeTargetScrollTop({
        sourceScrollTop: 250,
        sourceScrollHeight: 1500,
        sourceClientHeight: 500,
        targetScrollHeight: 2500,
        targetClientHeight: 500
      })
    ).toBe(500)
  })

  it('tracks independent dual-document state, mode, syncScroll, and clamped ratio in layout store', () => {
    setActivePinia(createPinia())
    const layoutStore = useLayoutStore()

    expect(layoutStore.splitEditor).toBe(false)
    expect(layoutStore.splitMode).toBe('wysiwyg-source')
    expect(layoutStore.splitSyncScroll).toBe(true)
    expect(layoutStore.splitRatio).toBe(50)

    layoutStore.SET_SPLIT_MODE('dual-document')
    expect(layoutStore.splitEditor).toBe(true)
    expect(layoutStore.splitMode).toBe('dual-document')

    layoutStore.SET_SPLIT_TAB('tab-2')
    expect(layoutStore.splitTabId).toBe('tab-2')

    layoutStore.SET_SPLIT_RATIO(10)
    expect(layoutStore.splitRatio).toBe(25)
    layoutStore.SET_SPLIT_RATIO(90)
    expect(layoutStore.splitRatio).toBe(75)

    layoutStore.TOGGLE_SPLIT_SYNC_SCROLL()
    expect(layoutStore.splitSyncScroll).toBe(false)

    layoutStore.SET_SPLIT_EDITOR(false)
    expect(layoutStore.splitEditor).toBe(false)
    expect(layoutStore.splitTabId).toBeNull()
  })
})
