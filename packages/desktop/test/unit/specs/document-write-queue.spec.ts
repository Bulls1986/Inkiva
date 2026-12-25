import { describe, expect, it, vi } from 'vitest'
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
})
