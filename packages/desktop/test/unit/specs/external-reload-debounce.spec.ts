import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExternalReloadCoordinator } from '@/store/externalReloadCoordinator'

describe('ExternalReloadCoordinator (M1 BL-029 debounce, baseline lock & unlink)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('short-circuits LF-equivalent content before starting debounce or snapshots', () => {
    const onReload = vi.fn()
    const coordinator = new ExternalReloadCoordinator({
      debounceMs: 350,
      onReload
    })

    const scheduled = coordinator.scheduleChange({
      tabId: 'tab-1',
      pathname: '/repo/doc.md',
      currentMarkdown: '# Title\n\nBody\n',
      change: {
        pathname: '/repo/doc.md',
        data: { markdown: '# Title\r\n\r\nBody\r\n' }
      }
    })

    expect(scheduled).toBe(false)
    vi.advanceTimersByTime(500)
    expect(onReload).not.toHaveBeenCalled()
  })

  it('coalesces rapid writes into one trailing-edge reload and locks first-frame baseline', async() => {
    const onReload = vi.fn()
    const coordinator = new ExternalReloadCoordinator({
      debounceMs: 350,
      onReload
    })

    for (let i = 1; i <= 5; i++) {
      coordinator.scheduleChange({
        tabId: 'tab-1',
        pathname: '/repo/plan.md',
        currentMarkdown: '# Plan\n\nOriginal\n',
        change: {
          pathname: '/repo/plan.md',
          data: { markdown: `# Plan\n\nStep ${i}\n` }
        }
      })
      vi.advanceTimersByTime(50)
    }

    expect(onReload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(350)

    expect(onReload).toHaveBeenCalledTimes(1)
    expect(onReload).toHaveBeenCalledWith(
      'tab-1',
      expect.objectContaining({
        data: { markdown: '# Plan\n\nStep 5\n' }
      }),
      '# Plan\n\nOriginal\n'
    )
  })

  it('cancels pending debounce on unlink and prevents lagging change from swallowing unlink', async() => {
    const onReload = vi.fn()
    const coordinator = new ExternalReloadCoordinator({
      debounceMs: 350,
      onReload
    })

    coordinator.scheduleChange({
      tabId: 'tab-1',
      pathname: '/repo/plan.md',
      currentMarkdown: '# Plan\n\nOriginal\n',
      change: {
        pathname: '/repo/plan.md',
        data: { markdown: '# Plan\n\nEdit 1\n' }
      }
    })

    coordinator.markUnlinked('tab-1')

    const afterUnlink = coordinator.scheduleChange({
      tabId: 'tab-1',
      pathname: '/repo/plan.md',
      currentMarkdown: '# Plan\n\nOriginal\n',
      change: {
        pathname: '/repo/plan.md',
        data: { markdown: '# Plan\n\nLagging edit\n' }
      }
    })

    expect(afterUnlink).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(onReload).not.toHaveBeenCalled()
  })

  it('cancels a pending reload when external content reverts to baseline (A -> B -> A, P1-2)', async() => {
    const onReload = vi.fn()
    const coordinator = new ExternalReloadCoordinator({
      debounceMs: 350,
      onReload
    })

    const scheduledB = coordinator.scheduleChange({
      tabId: 'tab-1',
      pathname: '/repo/plan.md',
      currentMarkdown: 'Version A\n',
      change: {
        pathname: '/repo/plan.md',
        data: { markdown: 'Version B\n' }
      }
    })
    expect(scheduledB).toBe(true)

    vi.advanceTimersByTime(100)
    const scheduledRevert = coordinator.scheduleChange({
      tabId: 'tab-1',
      pathname: '/repo/plan.md',
      currentMarkdown: 'Version A\n',
      change: {
        pathname: '/repo/plan.md',
        data: { markdown: 'Version A\r\n' }
      }
    })
    expect(scheduledRevert).toBe(false)

    await vi.advanceTimersByTimeAsync(500)
    expect(onReload).not.toHaveBeenCalled()
  })
})
