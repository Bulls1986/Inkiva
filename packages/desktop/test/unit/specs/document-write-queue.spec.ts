import { describe, expect, it, vi } from 'vitest'
import * as writeQueueModule from 'main_renderer/filesystem/writeQueue'
import { DocumentWriteQueue } from 'main_renderer/filesystem/writeQueue'

describe('DocumentWriteQueue', () => {
  it('serializes one document and coalesces an unchanged dirty revision', async() => {
    const queue = new DocumentWriteQueue()
    const writes: number[] = []
    let active = 0
    let maxActive = 0
    let releaseFirst: (() => void) | undefined

    const write = (revision: number, wait = false) => vi.fn(async() => {
      active += 1
      maxActive = Math.max(maxActive, active)
      writes.push(revision)
      if (wait) await new Promise<void>((resolve) => { releaseFirst = resolve })
      active -= 1
    })

    const firstWrite = write(1, true)
    const duplicateWrite = write(1)
    const newerWrite = write(2)

    const first = queue.enqueue({ pathname: '/tmp/note.md', revision: 1, write: firstWrite })
    const duplicate = queue.enqueue({ pathname: '/tmp/note.md', revision: 1, write: duplicateWrite })
    const newer = queue.enqueue({ pathname: '/tmp/note.md', revision: 2, write: newerWrite })

    await Promise.resolve()
    expect(writes).toEqual([1])
    expect(maxActive).toBe(1)
    expect(duplicateWrite).not.toHaveBeenCalled()

    releaseFirst?.()
    await expect(first).resolves.toMatchObject({ written: true })
    await expect(duplicate).resolves.toMatchObject({ written: true })
    await expect(newer).resolves.toMatchObject({ written: true })

    expect(writes).toEqual([1, 2])
    expect(maxActive).toBe(1)

    const unchangedWrite = write(1)
    await expect(
      queue.enqueue({ pathname: '/tmp/note.md', revision: 2, write: unchangedWrite })
    ).resolves.toMatchObject({ written: false, skipped: true })
    expect(unchangedWrite).not.toHaveBeenCalled()

    queue.dispose()
  })

  it('does not skip writes from a different revisionScope (tab session) with lower or equal revision', async() => {
    const queue = new DocumentWriteQueue()
    const writtenContents: string[] = []

    const first = await queue.enqueue({
      pathname: '/tmp/shared.md',
      revision: 5,
      revisionScope: 'tab-1',
      write: async() => {
        writtenContents.push('tab-1:rev-5')
      }
    })
    expect(first).toMatchObject({ written: true, skipped: false, revision: 5 })

    // Reopening the file or Save As overwriting from another tab resets revision to 1.
    const second = await queue.enqueue({
      pathname: '/tmp/shared.md',
      revision: 1,
      revisionScope: 'tab-2',
      write: async() => {
        writtenContents.push('tab-2:rev-1')
      }
    })
    expect(second).toMatchObject({ written: true, skipped: false, revision: 1 })
    expect(writtenContents).toEqual(['tab-1:rev-5', 'tab-2:rev-1'])

    // Same revision within the same tab session is still coalesced/skipped.
    const dup = await queue.enqueue({
      pathname: '/tmp/shared.md',
      revision: 1,
      revisionScope: 'tab-2',
      write: async() => {
        writtenContents.push('tab-2:dup')
      }
    })
    expect(dup).toMatchObject({ written: false, skipped: true, revision: 1 })
    expect(writtenContents).toEqual(['tab-1:rev-5', 'tab-2:rev-1'])

    queue.dispose()
  })

  it('marks older same-scope writes skipped as superseded without blocking a newer tab scope', async() => {
    const queue = new DocumentWriteQueue()
    const written: string[] = []
    let releaseFirst: (() => void) | undefined

    const first = queue.enqueue({
      pathname: '/tmp/note.md',
      revision: 3,
      revisionScope: 'tab-1',
      write: async() => {
        written.push('tab-1:rev-3')
        await new Promise<void>((resolve) => { releaseFirst = resolve })
      }
    })
    const stale = queue.enqueue({
      pathname: '/tmp/note.md',
      revision: 2,
      revisionScope: 'tab-1',
      write: async() => {
        written.push('tab-1:rev-2')
      }
    })
    const otherTab = queue.enqueue({
      pathname: '/tmp/note.md',
      revision: 1,
      revisionScope: 'tab-2',
      write: async() => {
        written.push('tab-2:rev-1')
      }
    })

    await expect(stale).resolves.toMatchObject({
      written: false,
      skipped: true,
      revision: 2,
      superseded: true
    })

    releaseFirst?.()
    await expect(first).resolves.toMatchObject({ written: true, skipped: false, revision: 3 })
    await expect(otherTab).resolves.toMatchObject({ written: true, skipped: false, revision: 1 })
    expect(written).toEqual(['tab-1:rev-3', 'tab-2:rev-1'])

    queue.dispose()
  })

  it('does not coalesce a newer versioned write across an intervening unversioned task (B2)', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []
    let releaseFirst: (() => void) | undefined

    const first = queue.enqueue({
      pathname: '/tmp/b2.md',
      revision: 1,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('rev-1')
        await new Promise<void>((resolve) => { releaseFirst = resolve })
      }
    })
    const second = queue.enqueue({
      pathname: '/tmp/b2.md',
      revision: 2,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('rev-2')
      }
    })
    const unversioned = queue.enqueueTask('/tmp/b2.md', async() => {
      order.push('unversioned')
    })
    const third = queue.enqueue({
      pathname: '/tmp/b2.md',
      revision: 3,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('rev-3')
      }
    })

    releaseFirst?.()
    await expect(first).resolves.toMatchObject({ written: true, revision: 1 })
    await expect(second).resolves.toMatchObject({ written: true, revision: 2 })
    await unversioned
    await expect(third).resolves.toMatchObject({ written: true, revision: 3 })

    expect(order).toEqual(['rev-1', 'rev-2', 'unversioned', 'rev-3'])

    queue.dispose()
  })

  it('does not coalesce a newer versioned write across an intervening write from another revisionScope (B2)', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []
    let releaseFirst: (() => void) | undefined

    const first = queue.enqueue({
      pathname: '/tmp/b2-scope.md',
      revision: 1,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('tab-1:rev-1')
        await new Promise<void>((resolve) => { releaseFirst = resolve })
      }
    })
    const second = queue.enqueue({
      pathname: '/tmp/b2-scope.md',
      revision: 2,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('tab-1:rev-2')
      }
    })
    const otherTab = queue.enqueue({
      pathname: '/tmp/b2-scope.md',
      revision: 1,
      revisionScope: 'tab-2',
      write: async() => {
        order.push('tab-2:rev-1')
      }
    })
    const third = queue.enqueue({
      pathname: '/tmp/b2-scope.md',
      revision: 3,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('tab-1:rev-3')
      }
    })

    releaseFirst?.()
    await Promise.all([first, second, otherTab, third])

    expect(order).toEqual(['tab-1:rev-1', 'tab-1:rev-2', 'tab-2:rev-1', 'tab-1:rev-3'])

    queue.dispose()
  })

  it('keeps stale revision guard after an unversioned task completes (B3)', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []

    await expect(
      queue.enqueue({
        pathname: '/tmp/b3.md',
        revision: 5,
        revisionScope: 'tab-1',
        write: async() => { order.push('rev-5') }
      })
    ).resolves.toMatchObject({ written: true, revision: 5 })

    await queue.enqueueTask('/tmp/b3.md', async() => {
      order.push('unversioned')
    })

    const lateStale = await queue.enqueue({
      pathname: '/tmp/b3.md',
      revision: 4,
      revisionScope: 'tab-1',
      write: async() => { order.push('late-rev-4') }
    })
    expect(lateStale).toMatchObject({ written: false, skipped: true, revision: 4, superseded: true })

    const lateDup = await queue.enqueue({
      pathname: '/tmp/b3.md',
      revision: 5,
      revisionScope: 'tab-1',
      write: async() => { order.push('late-rev-5') }
    })
    expect(lateDup).toMatchObject({ written: false, skipped: true, revision: 5 })

    const newer = await queue.enqueue({
      pathname: '/tmp/b3.md',
      revision: 6,
      revisionScope: 'tab-1',
      write: async() => { order.push('rev-6') }
    })
    expect(newer).toMatchObject({ written: true, skipped: false, revision: 6 })
    expect(order).toEqual(['rev-5', 'unversioned', 'rev-6'])

    queue.dispose()
  })

  it('resets revision cleanly on reopen with a new revisionScope while still rejecting late writes from the old scope (B3)', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []

    await queue.enqueue({
      pathname: '/tmp/reopen.md',
      revision: 5,
      revisionScope: 'tab-1',
      write: async() => { order.push('tab-1:rev-5') }
    })

    // Reopening the file starts a new tab session with revision reset to 1.
    const reopened = await queue.enqueue({
      pathname: '/tmp/reopen.md',
      revision: 1,
      revisionScope: 'tab-2',
      write: async() => { order.push('tab-2:rev-1') }
    })
    expect(reopened).toMatchObject({ written: true, skipped: false, revision: 1 })

    // A delayed retry from the closed tab-1 must still be blocked.
    const lateOldTab = await queue.enqueue({
      pathname: '/tmp/reopen.md',
      revision: 4,
      revisionScope: 'tab-1',
      write: async() => { order.push('tab-1:rev-4') }
    })
    expect(lateOldTab).toMatchObject({ written: false, skipped: true, revision: 4, superseded: true })
    expect(order).toEqual(['tab-1:rev-5', 'tab-2:rev-1'])

    queue.dispose()
  })

  it('skips an older same-scope write when a newer same-scope revision is already queued ahead of an unversioned task', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []
    let releaseFirst: (() => void) | undefined

    const first = queue.enqueue({
      pathname: '/tmp/b2-stale.md',
      revision: 1,
      revisionScope: 'tab-1',
      write: async() => {
        order.push('rev-1')
        await new Promise<void>((resolve) => { releaseFirst = resolve })
      }
    })
    const third = queue.enqueue({
      pathname: '/tmp/b2-stale.md',
      revision: 3,
      revisionScope: 'tab-1',
      write: async() => { order.push('rev-3') }
    })
    const unversioned = queue.enqueueTask('/tmp/b2-stale.md', async() => {
      order.push('unversioned')
    })
    const staleTwo = await queue.enqueue({
      pathname: '/tmp/b2-stale.md',
      revision: 2,
      revisionScope: 'tab-1',
      write: async() => { order.push('stale-rev-2') }
    })

    expect(staleTwo).toMatchObject({ written: false, skipped: true, revision: 2, superseded: true })

    releaseFirst?.()
    await Promise.all([first, third, unversioned])
    expect(order).toEqual(['rev-1', 'rev-3', 'unversioned'])

    queue.dispose()
  })

  it('blocks a late unseen rev2 from a closed tab after a new tab writes rev1 and rev2', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []

    await expect(
      queue.enqueue({
        pathname: '/tmp/closed-tab.md',
        revision: 1,
        revisionScope: 'tab-1',
        write: async() => { order.push('tab-1:rev-1') }
      })
    ).resolves.toMatchObject({ written: true, revision: 1 })

    // Simulate real close IPC retiring tab-1's scope.
    queue.retireScope('/tmp/closed-tab.md', 'tab-1')

    // Reopened tab writes rev1 and rev2 cleanly.
    await expect(
      queue.enqueue({
        pathname: '/tmp/closed-tab.md',
        revision: 1,
        revisionScope: 'tab-2',
        write: async() => { order.push('tab-2:rev-1') }
      })
    ).resolves.toMatchObject({ written: true, revision: 1 })
    await expect(
      queue.enqueue({
        pathname: '/tmp/closed-tab.md',
        revision: 2,
        revisionScope: 'tab-2',
        write: async() => { order.push('tab-2:rev-2') }
      })
    ).resolves.toMatchObject({ written: true, revision: 2 })

    // Closed tab-1's delayed rev2 (which tab-1 never wrote before closing) must NOT overwrite tab-2.
    const lateClosed = await queue.enqueue({
      pathname: '/tmp/closed-tab.md',
      revision: 2,
      revisionScope: 'tab-1',
      write: async() => { order.push('tab-1:late-rev-2') }
    })
    expect(lateClosed).toMatchObject({ written: false, skipped: true, revision: 2, superseded: true })
    expect(order).toEqual(['tab-1:rev-1', 'tab-2:rev-1', 'tab-2:rev-2'])

    queue.dispose()
  })

  it('preserves concurrent multi-window writes and only retires the closed tab scope', async() => {
    const queue = new DocumentWriteQueue()
    const order: string[] = []

    await queue.enqueue({
      pathname: '/tmp/multi-win.md',
      revision: 1,
      revisionScope: 'win1-tab',
      write: async() => { order.push('win1:rev-1') }
    })
    await queue.enqueue({
      pathname: '/tmp/multi-win.md',
      revision: 1,
      revisionScope: 'win2-tab',
      write: async() => { order.push('win2:rev-1') }
    })
    await queue.enqueue({
      pathname: '/tmp/multi-win.md',
      revision: 2,
      revisionScope: 'win1-tab',
      write: async() => { order.push('win1:rev-2') }
    })

    // Only window 1 closes its tab; window 2 must remain fully writable.
    queue.retireScope('/tmp/multi-win.md', 'win1-tab')

    const lateWin1 = await queue.enqueue({
      pathname: '/tmp/multi-win.md',
      revision: 3,
      revisionScope: 'win1-tab',
      write: async() => { order.push('win1:late-rev-3') }
    })
    expect(lateWin1).toMatchObject({ written: false, skipped: true, revision: 3, superseded: true })

    const activeWin2 = await queue.enqueue({
      pathname: '/tmp/multi-win.md',
      revision: 2,
      revisionScope: 'win2-tab',
      write: async() => { order.push('win2:rev-2') }
    })
    expect(activeWin2).toMatchObject({ written: true, skipped: false, revision: 2 })
    expect(order).toEqual(['win1:rev-1', 'win2:rev-1', 'win1:rev-2', 'win2:rev-2'])

    queue.dispose()
  })

  it('bounds tracked paths and retired scopes to prevent unbounded memory growth', async() => {
    const queue = new DocumentWriteQueue({
      maxTrackedPaths: 2,
      maxScopesPerPath: 2,
      maxRetiredScopesPerPath: 2
    })

    for (let i = 0; i < 5; i += 1) {
      const p = `/tmp/bounded-${i}.md`
      await queue.enqueue({
        pathname: p,
        revision: 1,
        revisionScope: `scope-${i}`,
        write: async() => {}
      })
      queue.retireScope(p, `scope-${i}`)
    }

    const stats = queue as unknown as {
      _lastWrittenRevisions: Map<string, Map<string | undefined, number>>
      _retiredScopes: Map<string, Set<string>>
    }
    expect(stats._lastWrittenRevisions.size).toBeLessThanOrEqual(2)
    expect(stats._retiredScopes.size).toBeLessThanOrEqual(2)

    queue.dispose()
  })

  it('isolates concurrent windows sharing mt-0 and handles whole-window reopen via DocumentWriteScopeRegistry', async() => {
    const Registry = (writeQueueModule as Record<string, unknown>).DocumentWriteScopeRegistry as
      | (new () => {
        getScope(windowId: number, tabId: string): string
        retireTab(windowId: number, tabId: string): string
        retireWindow(windowId: number): string | null
        isScopeRetired(scope: string): boolean
        dispose(): void
      })
      | undefined
    expect(Registry, 'DocumentWriteScopeRegistry must be exported').toBeTypeOf('function')
    const registry = new Registry!()
    const queue = new DocumentWriteQueue({
      isScopeRetired: (_pathname: string, scope: string) => registry.isScopeRetired(scope)
    } as never)
    const writes: string[] = []

    const win1Scope = registry.getScope(1, 'mt-0')
    const win2Scope = registry.getScope(2, 'mt-0')
    expect(win1Scope).not.toBe(win2Scope)

    // Window 1 writes rev 3, then closes mt-0. Window 2 (also mt-0) must still write rev 1 and rev 4.
    await expect(
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 3, revisionScope: win1Scope, write: async() => { writes.push('win1:r3') } })
    ).resolves.toMatchObject({ written: true, revision: 3 })
    registry.retireTab(1, 'mt-0')
    queue.retireScope('/tmp/shared-mt0.md', win1Scope)

    await expect(
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 1, revisionScope: win2Scope, write: async() => { writes.push('win2:r1') } })
    ).resolves.toMatchObject({ written: true, skipped: false, revision: 1 })
    await expect(
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 4, revisionScope: win2Scope, write: async() => { writes.push('win2:r4') } })
    ).resolves.toMatchObject({ written: true, skipped: false, revision: 4 })

    // Late write from closed win1 mt-0 must be rejected.
    await expect(
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 5, revisionScope: win1Scope, write: async() => { writes.push('win1:late-r5') } })
    ).resolves.toMatchObject({ written: false, skipped: true, superseded: true, retired: true })

    // Whole-window close & reopen reusing windowId=1 and tabId='mt-0' gets a fresh generation.
    const prefix = registry.retireWindow(1)
    expect(prefix).toBeTruthy()
    const reopenedWin1Scope = registry.getScope(1, 'mt-0')
    expect(reopenedWin1Scope).not.toBe(win1Scope)
    await expect(
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 1, revisionScope: reopenedWin1Scope, write: async() => { writes.push('win1-reopen:r1') } })
    ).resolves.toMatchObject({ written: true, skipped: false, revision: 1 })

    expect(writes).toEqual(['win1:r3', 'win2:r1', 'win2:r4', 'win1-reopen:r1'])
    queue.dispose()
    registry.dispose()
  })

  it('cancels pending queued writes behind a slow task when tab or window retires', async() => {
    const Registry = (writeQueueModule as Record<string, unknown>).DocumentWriteScopeRegistry as
      | (new () => {
        getScope(windowId: number, tabId: string): string
        retireTab(windowId: number, tabId: string): string
        retireWindow(windowId: number): string | null
        isScopeRetired(scope: string): boolean
        dispose(): void
      })
      | undefined
    expect(Registry, 'DocumentWriteScopeRegistry must be exported').toBeTypeOf('function')
    const registry = new Registry!()
    const queue = new DocumentWriteQueue({
      isScopeRetired: (_pathname: string, scope: string) => registry.isScopeRetired(scope)
    } as never)
    const writes: string[] = []
    let releaseSlow: (() => void) | undefined

    const slow = queue.enqueueTask('/tmp/slow.md', async() => {
      writes.push('slow:start')
      await new Promise<void>((resolve) => { releaseSlow = resolve })
      writes.push('slow:end')
    })

    const oldScope = registry.getScope(1, 'mt-0')
    const queuedOld = queue.enqueue({
      pathname: '/tmp/slow.md',
      revision: 2,
      revisionScope: oldScope,
      write: async() => { writes.push('old:queued-r2') }
    })

    const otherWinScope = registry.getScope(2, 'mt-0')
    const queuedOtherWin = queue.enqueue({
      pathname: '/tmp/slow.md',
      revision: 1,
      revisionScope: otherWinScope,
      write: async() => { writes.push('win2:r1') }
    })

    await Promise.resolve()
    registry.retireTab(1, 'mt-0')
    queue.retireScope('/tmp/slow.md', oldScope)

    const winPrefix = registry.retireWindow(2)
    expect(winPrefix).toBeTruthy()
    ;(queue as unknown as { retireWindow?: (prefix: string) => void }).retireWindow?.(winPrefix!)

    releaseSlow?.()
    await slow
    await expect(queuedOld).resolves.toMatchObject({ written: false, skipped: true, retired: true })
    await expect(queuedOtherWin).resolves.toMatchObject({ written: false, skipped: true, retired: true })
    expect(writes).toEqual(['slow:start', 'slow:end'])

    queue.dispose()
    registry.dispose()
  })

  it('never resurrects retired or active stale writes after 65 scopes or 1025 paths and reclaims empty entries', async() => {
    const Registry = (writeQueueModule as Record<string, unknown>).DocumentWriteScopeRegistry as
      | (new () => {
        getScope(windowId: number, tabId: string): string
        retireTab(windowId: number, tabId: string): string
        retireWindow(windowId: number): string | null
        isScopeRetired(scope: string): boolean
        dispose(): void
      })
      | undefined
    expect(Registry, 'DocumentWriteScopeRegistry must be exported').toBeTypeOf('function')
    const registry = new Registry!()
    const queue = new DocumentWriteQueue({
      isScopeRetired: (_pathname: string, scope: string) => registry.isScopeRetired(scope)
    } as never)
    const writes: string[] = []

    // D5: 65 retired scopes on the same path
    const pSame = '/tmp/evict-same.md'
    const oldSame = registry.getScope(1, 'mt-0')
    await queue.enqueue({ pathname: pSame, revision: 3, revisionScope: oldSame, write: async() => { writes.push('oldSame:r3') } })
    registry.retireTab(1, 'mt-0')
    queue.retireScope(pSame, oldSame)
    for (let i = 1; i <= 65; i += 1) {
      const s = registry.getScope(1, `mt-${i}`)
      registry.retireTab(1, `mt-${i}`)
      queue.retireScope(pSame, s)
    }
    await expect(
      queue.enqueue({ pathname: pSame, revision: 1, revisionScope: oldSame, write: async() => { writes.push('oldSame:resurrect-r1') } })
    ).resolves.toMatchObject({ written: false, skipped: true, retired: true })

    // D6: 1025 retired paths
    const pZero = '/tmp/evict-path-0.md'
    const oldZero = registry.getScope(2, 'mt-0')
    await queue.enqueue({ pathname: pZero, revision: 3, revisionScope: oldZero, write: async() => { writes.push('oldZero:r3') } })
    registry.retireTab(2, 'mt-0')
    queue.retireScope(pZero, oldZero)
    for (let i = 1; i <= 1025; i += 1) {
      const s = registry.getScope(100 + i, 'mt-0')
      const prefix = registry.retireWindow(100 + i)
      if (prefix) (queue as unknown as { retireWindow?: (p: string) => void }).retireWindow?.(prefix)
      queue.retireScope(`/tmp/evict-path-${i}.md`, s)
    }
    await expect(
      queue.enqueue({ pathname: pZero, revision: 1, revisionScope: oldZero, write: async() => { writes.push('oldZero:resurrect-r1') } })
    ).resolves.toMatchObject({ written: false, skipped: true, retired: true })

    // D7: 65 live active scopes on the same path (s-0 must not lose rev=5 watermark and s-65 rev=1 must write)
    const pActive = '/tmp/evict-active.md'
    const active0 = registry.getScope(3, 'mt-0')
    await queue.enqueue({ pathname: pActive, revision: 5, revisionScope: active0, write: async() => { writes.push('active0:r5') } })
    for (let i = 1; i <= 65; i += 1) {
      const s = registry.getScope(3, `mt-${i}`)
      const res = await queue.enqueue({ pathname: pActive, revision: 1, revisionScope: s, write: async() => {} })
      expect(res).toMatchObject({ written: true, revision: 1 })
    }
    await expect(
      queue.enqueue({ pathname: pActive, revision: 1, revisionScope: active0, write: async() => { writes.push('active0:stale-r1') } })
    ).resolves.toMatchObject({ written: false, skipped: true, superseded: true })

    // Empty _entries reclaimed after 1030 duplicate short-circuits
    for (let i = 0; i < 1030; i += 1) {
      await queue.enqueue({ pathname: `/tmp/dup-leak-${i}.md`, revision: 1, revisionScope: active0, write: async() => {} })
      await queue.enqueue({ pathname: `/tmp/dup-leak-${i}.md`, revision: 1, revisionScope: active0, write: async() => {} })
    }
    const stats = queue as unknown as { _entries: Map<string, unknown> }
    expect(stats._entries.size).toBe(0)
    expect(writes).toEqual(['oldSame:r3', 'oldZero:r3', 'active0:r5'])

    queue.dispose()
    registry.dispose()
  })
})
