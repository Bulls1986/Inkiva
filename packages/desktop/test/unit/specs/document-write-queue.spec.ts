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
})
