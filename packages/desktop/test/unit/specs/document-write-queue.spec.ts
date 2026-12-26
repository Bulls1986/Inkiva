import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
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
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 1, revisionScope: win2Scope, baseFileVersion: queue.getFileCommitVersion('/tmp/shared-mt0.md'), write: async() => { writes.push('win2:r1') } })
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
      queue.enqueue({ pathname: '/tmp/shared-mt0.md', revision: 1, revisionScope: reopenedWin1Scope, baseFileVersion: queue.getFileCommitVersion('/tmp/shared-mt0.md'), write: async() => { writes.push('win1-reopen:r1') } })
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
      const res = await queue.enqueue({ pathname: pActive, revision: 1, revisionScope: s, baseFileVersion: queue.getFileCommitVersion(pActive), write: async() => {} })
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

  it('A656-R2-01: rejects late A rev8 and close IPC after reload B rev1 and lets B rev2 write', async() => {
    const mod = writeQueueModule as unknown as {
      DocumentWriteScopeRegistry: new () => {
        issueWindowGeneration?: (windowId: number) => { windowGeneration: number; windowInstanceId: string }
        resolveBoundScope?: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        retireTab: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        isScopeRetired: (scope: string) => boolean
        dispose: () => void
      }
    }
    const registry = new mod.DocumentWriteScopeRegistry()
    expect(registry.issueWindowGeneration, 'issueWindowGeneration must be exported').toBeTypeOf('function')
    expect(registry.resolveBoundScope, 'resolveBoundScope must be exported').toBeTypeOf('function')

    const queue = new DocumentWriteQueue({
      isScopeRetired: (_pathname, scope) => registry.isScopeRetired(scope)
    })
    const disk: string[] = []

    const genA = registry.issueWindowGeneration!(1)
    const scopeA = registry.resolveBoundScope!(1, 'mt-0', {
      windowGeneration: genA.windowGeneration,
      tabInstanceId: `${genA.windowInstanceId}-t1`
    })
    expect(scopeA).toBeTruthy()
    // Unbound request without generation must never claim active generation
    expect(registry.resolveBoundScope!(1, 'mt-0', undefined)).toBeNull()

    // Window 1 reloads -> gen B issued, gen A retired
    const genB = registry.issueWindowGeneration!(1)
    expect(genB.windowGeneration).toBeGreaterThan(genA.windowGeneration)
    const scopeB = registry.resolveBoundScope!(1, 'mt-0', {
      windowGeneration: genB.windowGeneration,
      tabInstanceId: `${genB.windowInstanceId}-t1`
    })
    expect(scopeB).toBeTruthy()
    expect(scopeB).not.toBe(scopeA)

    await expect(
      queue.enqueue({ pathname: '/tmp/reload-race.md', revision: 1, revisionScope: scopeB!, write: async() => { disk.push('B:rev1') } })
    ).resolves.toMatchObject({ written: true, revision: 1 })

    // Late A rev8 must be rejected and cannot overwrite B
    await expect(
      queue.enqueue({ pathname: '/tmp/reload-race.md', revision: 8, revisionScope: scopeA!, write: async() => { disk.push('A:late-rev8') } })
    ).resolves.toMatchObject({ written: false, skipped: true, retired: true })

    // Late A close must NOT retire B
    const retiredByA = registry.retireTab(1, 'mt-0', {
      windowGeneration: genA.windowGeneration,
      tabInstanceId: `${genA.windowInstanceId}-t1`
    })
    expect(retiredByA).toBeNull()
    expect(registry.isScopeRetired(scopeB!)).toBe(false)

    // B rev2 continues to write normally
    await expect(
      queue.enqueue({ pathname: '/tmp/reload-race.md', revision: 2, revisionScope: scopeB!, write: async() => { disk.push('B:rev2') } })
    ).resolves.toMatchObject({ written: true, revision: 2 })
    expect(disk).toEqual(['B:rev1', 'B:rev2'])

    queue.dispose()
    registry.dispose()
  })

  it('A656-R2-02: aborts with zero stale writes when retired after 1st inspect, 2nd inspect, or before atomic replace', async() => {
    const { atomicWriteWithIdentityReceipt } = await import('main_renderer/filesystem/atomicSaveReceipt')
    const { WriteScopeRetiredError } = writeQueueModule
    const makeId = (ino: bigint, size: bigint) => ({
      key: `1:${ino}:100`,
      realpath: '/tmp/gap.md',
      dev: 1n,
      ino,
      birthtimeNs: 100n,
      size
    })

    for (const pauseStage of ['first-inspect', 'second-inspect', 'before-replace'] as const) {
      let retired = false
      let diskWrites = 0
      let inspectCount = 0
      const assertNotRetired = () => {
        if (retired) throw new WriteScopeRetiredError('/tmp/gap.md', 'win:1:g:1:inst:t1:tab:mt-0')
      }

      const promise = atomicWriteWithIdentityReceipt({
        pathname: '/tmp/gap.md',
        content: 'stale-old-content',
        beforeCommit: assertNotRetired,
        deps: {
          inspect: async() => {
            inspectCount += 1
            if (pauseStage === 'first-inspect' && inspectCount === 1) {
              await Promise.resolve()
              retired = true
            }
            if (pauseStage === 'second-inspect' && inspectCount === 2) {
              await Promise.resolve()
              retired = true
            }
            return makeId(10n, 5n)
          },
          inspectTmpfileSync: () => ({ tmpDirReal: '/tmp', tmpKey: '1:11:100' }),
          atomicWrite: async(
            _file: string,
            _data: string | Buffer,
            opts: { encoding?: BufferEncoding; tmpfileCreated?: (tmpfile: string) => void }
          ) => {
            if (pauseStage === 'before-replace') {
              await Promise.resolve()
              retired = true
            }
            opts.tmpfileCreated?.('/tmp/gap.md.tmp')
            diskWrites += 1
          }
        }
      })

      await expect(promise).rejects.toThrow(WriteScopeRetiredError)
      expect(diskWrites, `pauseStage=${pauseStage} must write zero bytes`).toBe(0)
    }
  })

  it('A656-R2-04: bounds registry after 10066 closed tabs and bounds queue after 1030 paths without resurrection', async() => {
    const mod = writeQueueModule as unknown as {
      DocumentWriteScopeRegistry: new () => {
        issueWindowGeneration: (windowId: number) => { windowGeneration: number; windowInstanceId: string }
        resolveBoundScope: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        retireTab: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        retireWindow: (windowId: number) => string | null
        isScopeRetired: (scope: string) => boolean
        getStats?: () => { retiredIntervalCount: number; retiredRawStringCount: number }
        dispose: () => void
      }
    }
    const registry = new mod.DocumentWriteScopeRegistry()
    expect(registry.getStats, 'getStats must be exported on DocumentWriteScopeRegistry').toBeTypeOf('function')
    const queue = new DocumentWriteQueue({
      isScopeRetired: (_pathname, scope) => registry.isScopeRetired(scope)
    })

    const gen = registry.issueWindowGeneration(1)
    let firstScope = ''
    for (let i = 0; i < 10_066; i += 1) {
      const tabId = `mt-${i}`
      const tabInstanceId = `${gen.windowInstanceId}-t${i + 1}`
      const scope = registry.resolveBoundScope(1, tabId, {
        windowGeneration: gen.windowGeneration,
        tabInstanceId
      })!
      if (i === 0) firstScope = scope
      registry.retireTab(1, tabId, {
        windowGeneration: gen.windowGeneration,
        tabInstanceId
      })
    }
    const regStats = registry.getStats!()
    expect(regStats.retiredIntervalCount).toBeLessThanOrEqual(4)
    expect(regStats.retiredRawStringCount).toBe(0)
    expect(registry.isScopeRetired(firstScope)).toBe(true)

    // Same active scope writing 1,030 distinct paths stays bounded at <= 1024
    const liveScope = registry.resolveBoundScope(1, 'mt-99999', {
      windowGeneration: gen.windowGeneration,
      tabInstanceId: `${gen.windowInstanceId}-t20000`
    })!
    for (let i = 0; i < 1_030; i += 1) {
      await queue.enqueue({
        pathname: `/tmp/many-${i}.md`,
        revision: 1,
        revisionScope: liveScope,
        write: async() => {}
      })
    }
    const qStats = queue as unknown as {
      _lastWrittenRevisions: Map<string, Map<string | undefined, number>>
    }
    expect(qStats._lastWrittenRevisions.size).toBeLessThanOrEqual(1_024)

    // Closing the window releases all state
    const prefix = registry.retireWindow(1)!
    queue.retireWindow(prefix)
    expect(qStats._lastWrittenRevisions.size).toBe(0)
    expect(registry.isScopeRetired(liveScope)).toBe(true)

    queue.dispose()
    registry.dispose()
  })

  it('A656-R3-03: allows active and new tabs to save after alternating close of 129 and 130 tabs without resurrection', async() => {
    const mod = writeQueueModule as unknown as {
      DocumentWriteScopeRegistry: new () => {
        issueWindowGeneration: (windowId: number) => { windowGeneration: number; windowInstanceId: string }
        resolveBoundScope: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        retireTab: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        isScopeRetired: (scope: string) => boolean
        getStats: () => {
          retiredIntervalCount: number
          retiredRawStringCount: number
          overflowedWindowCount: number
        }
        dispose: () => void
      }
    }

    for (const closedCount of [129, 130]) {
      const fixtureDir = mkdtempSync(path.join(tmpdir(), 'inkiva-wq-r3-alt-'))
      try {
        const registry = new mod.DocumentWriteScopeRegistry()
        const queue = new DocumentWriteQueue({
          isScopeRetired: (_pathname, scope) => registry.isScopeRetired(scope)
        })
        const gen = registry.issueWindowGeneration(1)
        const closedScopes: string[] = []
        const activeScopes: string[] = []
        const target = path.join(fixtureDir, `alt-${closedCount}.md`)
        writeFileSync(target, 'initial', 'utf8')

        // Close even indices: 0, 2, 4, ..., 2*(closedCount-1); keep odd indices active
        for (let i = 0; i < closedCount; i += 1) {
          const evenIdx = i * 2
          const oddIdx = evenIdx + 1
          const closedMeta = { windowGeneration: gen.windowGeneration, tabInstanceId: `${gen.windowInstanceId}-t${evenIdx + 1}` }
          const activeMeta = { windowGeneration: gen.windowGeneration, tabInstanceId: `${gen.windowInstanceId}-t${oddIdx + 1}` }
          closedScopes.push(registry.resolveBoundScope(1, `mt-${evenIdx}`, closedMeta)!)
          activeScopes.push(registry.resolveBoundScope(1, `mt-${oddIdx}`, activeMeta)!)
          registry.retireTab(1, `mt-${evenIdx}`, closedMeta)
        }

        const newScope = registry.resolveBoundScope(1, 'mt-new', {
          windowGeneration: gen.windowGeneration,
          tabInstanceId: `${gen.windowInstanceId}-t9999`
        })!

        // Closed tabs MUST never resurrect or overwrite disk
        for (const scope of closedScopes) {
          expect(registry.isScopeRetired(scope), `closed scope must remain retired (${closedCount})`).toBe(true)
        }
        const zombie = await queue.enqueue({
          pathname: target,
          revision: 1,
          revisionScope: closedScopes[0],
          write: async() => { writeFileSync(target, 'ZOMBIE', 'utf8') }
        })
        expect(zombie).toEqual({ written: false, skipped: true, revision: 1, superseded: true, retired: true })
        expect(readFileSync(target, 'utf8')).toBe('initial')

        // Active and brand-new tabs MUST still save to disk
        for (const scope of [activeScopes[0], activeScopes[activeScopes.length - 1], newScope]) {
          expect(registry.isScopeRetired(scope), `live/new scope must stay writable (${closedCount})`).toBe(false)
        }
        const liveWrite = await queue.enqueue({
          pathname: target,
          revision: 1,
          revisionScope: activeScopes[0],
          write: async() => { writeFileSync(target, 'LIVE-ACTIVE', 'utf8') }
        })
        expect(liveWrite).toEqual({ written: true, skipped: false, revision: 1 })
        expect(readFileSync(target, 'utf8')).toBe('LIVE-ACTIVE')

        const newWrite = await queue.enqueue({
          pathname: target,
          revision: 1,
          revisionScope: newScope,
          baseFileVersion: queue.getFileCommitVersion(target),
          write: async() => { writeFileSync(target, 'NEW-TAB', 'utf8') }
        })
        expect(newWrite).toEqual({ written: true, skipped: false, revision: 1 })
        expect(readFileSync(target, 'utf8')).toBe('NEW-TAB')

        const stats = registry.getStats()
        expect(stats.overflowedWindowCount, `closedCount=${closedCount} must not poison window`).toBe(0)
        expect(stats.retiredIntervalCount).toBeLessThanOrEqual(128)
        expect(stats.retiredRawStringCount).toBe(0)

        queue.dispose()
        registry.dispose()
      } finally {
        rmSync(fixtureDir, { recursive: true, force: true })
      }
    }
  })

  it('A656-R3-04: rejects evicted stale rev1 on same path, allows low revision on another path, and bounds 4096 scopes / 1030 paths', async() => {
    const fixtureDir = mkdtempSync(path.join(tmpdir(), 'inkiva-wq-r3-evict-'))
    const queue = new DocumentWriteQueue()
    const boundedQueue = new DocumentWriteQueue()
    try {
      const pathA = path.join(fixtureDir, 'evict-a.md')
      const pathB = path.join(fixtureDir, 'evict-b.md')
      writeFileSync(pathA, 'init-a', 'utf8')
      writeFileSync(pathB, 'init-b', 'utf8')

      // 1. 65 scopes write rev1 on pathA so scope-1 (rev1) is evicted by scope-65
      for (let i = 1; i <= 65; i += 1) {
        await queue.enqueue({
          pathname: pathA,
          revision: 1,
          revisionScope: `scope-${i}`,
          write: async() => { writeFileSync(pathA, `DRAFT-${i}`, 'utf8') }
        })
      }
      expect(readFileSync(pathA, 'utf8')).toBe('DRAFT-65')

      // Delayed stale rev1 from evicted scope-1 MUST NOT overwrite DRAFT-65
      const staleRev1 = await queue.enqueue({
        pathname: pathA,
        revision: 1,
        revisionScope: 'scope-1',
        write: async() => { writeFileSync(pathA, 'STALE-1', 'utf8') }
      })
      expect(staleRev1.written, 'evicted same-path rev1 must not overwrite newer draft').toBe(false)
      expect(staleRev1.skipped).toBe(true)
      expect(readFileSync(pathA, 'utf8')).toBe('DRAFT-65')

      // 2. Cross-path: scope-cross writes rev5 on pathA, gets evicted, then writes rev1 on pathB
      await queue.enqueue({
        pathname: pathA,
        revision: 5,
        revisionScope: 'scope-cross',
        write: async() => { writeFileSync(pathA, 'CROSS-A-REV5', 'utf8') }
      })
      for (let i = 1; i <= 65; i += 1) {
        await queue.enqueue({
          pathname: pathA,
          revision: 1,
          revisionScope: `evictor-${i}`,
          write: async() => {}
        })
      }
      const crossPathRev1 = await queue.enqueue({
        pathname: pathB,
        revision: 1,
        revisionScope: 'scope-cross',
        write: async() => { writeFileSync(pathB, 'VALID-B-REV1', 'utf8') }
      })
      expect(crossPathRev1.written, 'evicted floor on pathA must not reject legitimate rev1 on pathB').toBe(true)
      expect(readFileSync(pathB, 'utf8')).toBe('VALID-B-REV1')

      // 3. Hot cache stays bounded at default thresholds across 4096 active scopes / 1030 paths;
      //    active floors stay alive only until their scope/window retires.
      const winPrefix = 'win:9:g:1:'
      for (let s = 0; s < 4096; s += 1) {
        const p = path.join(fixtureDir, `b-${s % 1030}.md`)
        await boundedQueue.enqueue({
          pathname: p,
          revision: 1,
          revisionScope: `${winPrefix}inst:w9-g1-t${s}:tab:mt-${s}`,
          write: async() => {}
        })
      }
      const stats = (boundedQueue as unknown as {
        getStats: () => { trackedPaths: number; evictedFloors: number; retiredScopes: number }
      }).getStats()
      expect(stats.trackedPaths).toBeLessThanOrEqual(1024)
      expect(stats.retiredScopes).toBeLessThanOrEqual(1024)
      boundedQueue.retireWindow(winPrefix)
      const afterRetire = (boundedQueue as unknown as {
        getStats: () => { trackedPaths: number; evictedFloors: number; retiredScopes: number }
      }).getStats()
      expect(afterRetire.trackedPaths).toBe(0)
      expect(afterRetire.evictedFloors).toBe(0)
      expect(afterRetire.retiredScopes).toBe(0)
    } finally {
      queue.dispose()
      boundedQueue.dispose()
      rmSync(fixtureDir, { recursive: true, force: true })
    }
  })

  it('A656-R4-01: rejects same/lower-rev retries after 129 and 257 scopes on one path while allowing cross-path rev1', async() => {
    for (const totalScopes of [129, 257]) {
      const fixtureDir = mkdtempSync(path.join(tmpdir(), 'inkiva-wq-r4-scopes-'))
      const queue = new DocumentWriteQueue()
      try {
        const pathA = path.join(fixtureDir, 'same.md')
        const pathB = path.join(fixtureDir, 'other.md')
        writeFileSync(pathA, 'init-a', 'utf8')
        writeFileSync(pathB, 'init-b', 'utf8')

        await queue.enqueue({
          pathname: pathA,
          revision: 5,
          revisionScope: 'scope-0',
          write: async() => { writeFileSync(pathA, 'SCOPE-0-REV5', 'utf8') }
        })
        for (let i = 1; i <= totalScopes; i += 1) {
          await queue.enqueue({
            pathname: pathA,
            revision: 1,
            revisionScope: `scope-${i}`,
            write: async() => { writeFileSync(pathA, `DRAFT-${i}`, 'utf8') }
          })
        }
        const newest = `DRAFT-${totalScopes}`
        expect(readFileSync(pathA, 'utf8')).toBe(newest)

        const retrySame = await queue.enqueue({
          pathname: pathA,
          revision: 5,
          revisionScope: 'scope-0',
          write: async() => { writeFileSync(pathA, 'STALE-SAME-REV5', 'utf8') }
        })
        expect(retrySame.written, `same-rev retry after ${totalScopes} scopes must be rejected`).toBe(false)
        expect(retrySame.skipped).toBe(true)
        expect(readFileSync(pathA, 'utf8')).toBe(newest)

        const retryLower = await queue.enqueue({
          pathname: pathA,
          revision: 1,
          revisionScope: 'scope-0',
          write: async() => { writeFileSync(pathA, 'STALE-LOW-REV1', 'utf8') }
        })
        expect(retryLower.written, `lower-rev retry after ${totalScopes} scopes must be rejected`).toBe(false)
        expect(retryLower.skipped).toBe(true)
        expect(retryLower.superseded).toBe(true)
        expect(readFileSync(pathA, 'utf8')).toBe(newest)

        const crossPath = await queue.enqueue({
          pathname: pathB,
          revision: 1,
          revisionScope: 'scope-0',
          write: async() => { writeFileSync(pathB, 'VALID-B-REV1', 'utf8') }
        })
        expect(crossPath.written, `cross-path rev1 after ${totalScopes} scopes must succeed`).toBe(true)
        expect(readFileSync(pathB, 'utf8')).toBe('VALID-B-REV1')
      } finally {
        queue.dispose()
        rmSync(fixtureDir, { recursive: true, force: true })
      }
    }
  })

  it('A656-R4-02: rejects same/lower-rev retries after 2049 and 4096 paths and reclaims on retireWindow', async() => {
    for (const totalPaths of [2049, 4096]) {
      const fixtureDir = mkdtempSync(path.join(tmpdir(), 'inkiva-wq-r4-paths-'))
      const queue = new DocumentWriteQueue()
      try {
        const path0 = path.join(fixtureDir, 'p-0.md')
        const pathCross = path.join(fixtureDir, 'p-cross.md')
        writeFileSync(path0, 'init-0', 'utf8')
        writeFileSync(pathCross, 'init-cross', 'utf8')

        const win1Prefix = 'win:1:g:1:'
        const scope0 = `${win1Prefix}inst:w1-g1-t0:tab:mt-0`
        await queue.enqueue({
          pathname: path0,
          revision: 5,
          revisionScope: scope0,
          write: async() => { writeFileSync(path0, 'WIN1-REV5', 'utf8') }
        })
        await queue.enqueue({
          pathname: path0,
          revision: 1,
          revisionScope: 'win:2:g:1:inst:w2-g1-t0:tab:mt-0',
          baseFileVersion: queue.getFileCommitVersion(path0),
          write: async() => { writeFileSync(path0, 'WIN2-NEW-DRAFT', 'utf8') }
        })

        for (let p = 1; p <= totalPaths; p += 1) {
          await queue.enqueue({
            pathname: path.join(fixtureDir, `p-${p}.md`),
            revision: 1,
            revisionScope: `${win1Prefix}inst:w1-g1-t${p}:tab:mt-${p}`,
            write: async() => {}
          })
        }

        const retrySame = await queue.enqueue({
          pathname: path0,
          revision: 5,
          revisionScope: scope0,
          write: async() => { writeFileSync(path0, 'ZOMBIE-SAME-REV5', 'utf8') }
        })
        expect(retrySame.written, `same-rev retry after ${totalPaths} paths must be rejected`).toBe(false)
        expect(retrySame.skipped).toBe(true)
        expect(readFileSync(path0, 'utf8')).toBe('WIN2-NEW-DRAFT')

        const retryLower = await queue.enqueue({
          pathname: path0,
          revision: 2,
          revisionScope: scope0,
          write: async() => { writeFileSync(path0, 'ZOMBIE-LOW-REV2', 'utf8') }
        })
        expect(retryLower.written, `lower-rev retry after ${totalPaths} paths must be rejected`).toBe(false)
        expect(retryLower.skipped).toBe(true)
        expect(retryLower.superseded).toBe(true)
        expect(readFileSync(path0, 'utf8')).toBe('WIN2-NEW-DRAFT')

        const crossPath = await queue.enqueue({
          pathname: pathCross,
          revision: 1,
          revisionScope: scope0,
          write: async() => { writeFileSync(pathCross, 'CROSS-VALID-REV1', 'utf8') }
        })
        expect(crossPath.written, `cross-path rev1 after ${totalPaths} paths must succeed`).toBe(true)
        expect(readFileSync(pathCross, 'utf8')).toBe('CROSS-VALID-REV1')

        queue.retireWindow(win1Prefix)
        const afterWin1 = (queue as unknown as {
          getStats: () => { evictedFloors: number }
        }).getStats()
        // Only window 2's still-active scope floor may remain; all win1 floors are reclaimed.
        expect(afterWin1.evictedFloors).toBe(1)

        queue.retireWindow('win:2:g:1:')
        const afterWin2 = (queue as unknown as {
          getStats: () => { evictedFloors: number }
        }).getStats()
        expect(afterWin2.evictedFloors).toBe(0)
      } finally {
        queue.dispose()
        rmSync(fixtureDir, { recursive: true, force: true })
      }
    }
  })

  it('A656-R4-03: keeps live/new tabs writable after retiring 129 sparse tabs across 4096-ID buckets and frees on window close', async() => {
    const fixtureDir = mkdtempSync(path.join(tmpdir(), 'inkiva-wq-r4-sparse-'))
    const mod = writeQueueModule as unknown as {
      DocumentWriteScopeRegistry: new () => {
        issueWindowGeneration: (windowId: number) => { windowGeneration: number; windowInstanceId: string }
        resolveBoundScope: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        retireTab: (
          windowId: number,
          tabId: string,
          meta?: { windowGeneration?: number; tabInstanceId?: string }
        ) => string | null
        retireWindow: (windowId: number) => string | null
        isScopeRetired: (scope: string) => boolean
        getStats: () => {
          retiredIntervalCount: number
          retiredBitmapChunkCount: number
          retiredRawStringCount: number
          overflowedWindowCount: number
        }
        dispose: () => void
      }
    }
    const registry = new mod.DocumentWriteScopeRegistry()
    const queue = new DocumentWriteQueue({
      isScopeRetired: (_pathname, scope) => registry.isScopeRetired(scope)
    })
    try {
      const target = path.join(fixtureDir, 'sparse.md')
      writeFileSync(target, 'init-sparse', 'utf8')
      const gen = registry.issueWindowGeneration(1)
      const closedScopes: string[] = []

      for (let b = 0; b < 129; b += 1) {
        const id = b * 4096
        const meta = { windowGeneration: gen.windowGeneration, tabInstanceId: `${gen.windowInstanceId}-t${id}` }
        closedScopes.push(registry.resolveBoundScope(1, `mt-${id}`, meta)!)
        registry.retireTab(1, `mt-${id}`, meta)
      }

      const liveScope = registry.resolveBoundScope(1, 'mt-1', {
        windowGeneration: gen.windowGeneration,
        tabInstanceId: `${gen.windowInstanceId}-t1`
      })!
      const newScope = registry.resolveBoundScope(1, 'mt-9999', {
        windowGeneration: gen.windowGeneration,
        tabInstanceId: `${gen.windowInstanceId}-t9999`
      })!

      for (const closed of closedScopes) {
        expect(registry.isScopeRetired(closed)).toBe(true)
      }
      expect(registry.isScopeRetired(liveScope), 'live tab must remain writable across 129 sparse buckets').toBe(false)
      expect(registry.isScopeRetired(newScope), 'new tab must remain writable across 129 sparse buckets').toBe(false)

      const zombie = await queue.enqueue({
        pathname: target,
        revision: 1,
        revisionScope: closedScopes[128],
        write: async() => { writeFileSync(target, 'ZOMBIE-SPARSE', 'utf8') }
      })
      expect(zombie).toMatchObject({ written: false, skipped: true, retired: true })
      expect(readFileSync(target, 'utf8')).toBe('init-sparse')

      const liveRes = await queue.enqueue({
        pathname: target,
        revision: 1,
        revisionScope: liveScope,
        write: async() => { writeFileSync(target, 'LIVE-SPARSE', 'utf8') }
      })
      expect(liveRes).toMatchObject({ written: true, skipped: false, revision: 1 })
      expect(readFileSync(target, 'utf8')).toBe('LIVE-SPARSE')

      const newRes = await queue.enqueue({
        pathname: target,
        revision: 1,
        revisionScope: newScope,
        baseFileVersion: queue.getFileCommitVersion(target),
        write: async() => { writeFileSync(target, 'NEW-SPARSE', 'utf8') }
      })
      expect(newRes).toMatchObject({ written: true, skipped: false, revision: 1 })
      expect(readFileSync(target, 'utf8')).toBe('NEW-SPARSE')

      expect(registry.getStats().overflowedWindowCount).toBe(0)

      const prefix = registry.retireWindow(1)!
      queue.retireWindow(prefix)
      const afterClose = registry.getStats()
      expect(afterClose.retiredIntervalCount).toBe(0)
      expect(afterClose.retiredBitmapChunkCount).toBe(0)
      expect(afterClose.retiredRawStringCount).toBe(0)
      expect(registry.isScopeRetired(liveScope)).toBe(true)
    } finally {
      queue.dispose()
      registry.dispose()
      rmSync(fixtureDir, { recursive: true, force: true })
    }
  })
})
