import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createDocumentIntelligenceHandlers,
  type DocumentIntelligenceHandlerService
} from 'main_renderer/documentIntelligence/ipcHandlers'
import { LocalHistoryService } from 'main_renderer/documentIntelligence/localHistoryService'
import {
  LOCAL_HISTORY_SCHEMA_VERSION,
  LocalHistoryStore
} from 'main_renderer/documentIntelligence/localHistoryStore'

const temporaryDirectories: string[] = []

const createTemporaryDirectory = (): string => {
  const directory = mkdtempSync(path.join(tmpdir(), 'inkiva-m2-checkpoints-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('M2 Slice 1: Local History named checkpoints and dual-pool pruning', () => {
  it('saves named checkpoints with schema v1, trims 1-40 char labels, and rejects invalid labels', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'notes', 'spec.md')
    let seq = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: () => `cp-${++seq}`
    })

    expect(LOCAL_HISTORY_SCHEMA_VERSION).toBe(1)

    const saved = await store.save({
      filePath,
      content: '# Draft 1',
      reason: 'manual',
      label: '  初稿定稿  ',
      createdAt: 1_000
    })

    expect(saved).toMatchObject({
      id: 'cp-1',
      reason: 'manual',
      label: '初稿定稿'
    })
    const loaded = await store.read(filePath, 'cp-1')
    expect(loaded).toMatchObject({
      id: 'cp-1',
      label: '初稿定稿',
      content: '# Draft 1'
    })

    await expect(
      store.save({ filePath, content: '# Draft', reason: 'manual', label: '   ' })
    ).rejects.toThrow(/1.*40|checkpoint label/i)

    await expect(
      store.save({ filePath, content: '# Draft', reason: 'manual', label: 'x'.repeat(41) })
    ).rejects.toThrow(/1.*40|checkpoint label/i)
  })

  it('uses dual-pool pruning so automatic rolling snapshots never evict manual checkpoints', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'guide.md')
    const now = 10_000
    let seq = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      maxSnapshotsPerFile: 2,
      maxAgeMs: 500,
      now: () => now,
      createId: () => `snap-${++seq}`
    })

    await store.save({
      filePath,
      content: 'checkpoint v1',
      reason: 'manual',
      label: 'Milestone 1',
      createdAt: 1_000
    })

    // Save 4 auto snapshots with timestamps that make earlier ones expire and overflow maxSnapshotsPerFile=2.
    await store.save({ filePath, content: 'auto 1', reason: 'autosave', createdAt: 9_100 })
    await store.save({ filePath, content: 'auto 2', reason: 'autosave', createdAt: 9_600 })
    await store.save({ filePath, content: 'auto 3', reason: 'before-save', createdAt: 9_700 })
    await store.save({ filePath, content: 'auto 4', reason: 'autosave', createdAt: 9_800 })

    const entries = await store.list(filePath)
    expect(entries.filter((e) => e.reason === 'manual').map((e) => e.label)).toEqual(['Milestone 1'])
    expect(entries.filter((e) => e.reason !== 'manual').map((e) => e.id)).toEqual([
      'snap-5',
      'snap-4'
    ])
  })

  it('caps manual checkpoints at 20 per file and requires explicit delete rather than evicting old ones', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'book.md')
    writeFileSync(filePath, '# Source stays untouched', 'utf8')
    let seq = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: () => `cp-${++seq}`
    })

    for (let i = 1; i <= 20; i += 1) {
      await store.save({
        filePath,
        content: `v${i}`,
        reason: 'manual',
        label: `CP-${i}`,
        createdAt: 1_000 + i
      })
    }

    await expect(
      store.save({
        filePath,
        content: 'v21',
        reason: 'manual',
        label: 'CP-21',
        createdAt: 2_000
      })
    ).rejects.toThrow(/20/)

    const beforeDelete = await store.list(filePath)
    expect(beforeDelete.filter((e) => e.reason === 'manual')).toHaveLength(20)

    expect(await store.delete(filePath, 'cp-1')).toBe(true)
    expect(readFileSync(filePath, 'utf8')).toBe('# Source stays untouched')

    const addedAfterFree = await store.save({
      filePath,
      content: 'v21',
      reason: 'manual',
      label: 'CP-21',
      createdAt: 2_000
    })
    expect(addedAfterFree.label).toBe('CP-21')
  })

  it('renames a manual checkpoint atomically via service without altering snapshot bytes', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let seq = 0
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => `cp-${++seq}`
    })

    const created = await service.createSnapshot({
      filePath,
      content: 'Body line 1\nBody line 2\n',
      reason: 'manual',
      label: 'Before refactor',
      encoding: 'utf8',
      isBom: true,
      lineEnding: 'crlf'
    })

    const renamed = await (
      service as unknown as {
        renameSnapshot: (req: { filePath: string; id: string; label: string }) => Promise<unknown>
      }
    ).renameSnapshot({
      filePath,
      id: created.id,
      label: '  After review  '
    })

    expect(renamed).toMatchObject({
      id: created.id,
      label: 'After review',
      reason: 'manual'
    })
    const snapshot = await service.getSnapshot(filePath, created.id)
    expect(snapshot).toMatchObject({
      id: created.id,
      label: 'After review',
      content: 'Body line 1\nBody line 2\n',
      encoding: 'utf8',
      isBom: true,
      lineEnding: 'crlf'
    })
  })

  it('validates checkpoint labels on the untrusted IPC handler boundary', async() => {
    const renameSnapshot = vi.fn(async() => ({
      id: 'cp-1',
      filePath: '/docs/note.md',
      createdAt: 1,
      reason: 'manual' as const,
      label: 'Updated',
      size: 4
    }))
    const service = {
      indexWorkspace: vi.fn(),
      refreshWorkspaceFile: vi.fn(),
      indexDocument: vi.fn(),
      removeDocument: vi.fn(),
      getBacklinks: vi.fn(),
      getBrokenMarkdownLinks: vi.fn(),
      getLinkCandidates: vi.fn(),
      searchWorkspaceLinkCandidates: vi.fn(),
      prepareRenameRepair: vi.fn(),
      applyRenameRepair: vi.fn(),
      createSnapshot: vi.fn(async() => ({
        id: 'cp-1',
        filePath: '/docs/note.md',
        createdAt: 1,
        reason: 'manual' as const,
        label: 'Valid',
        size: 0
      })),
      listSnapshots: vi.fn(),
      getSnapshot: vi.fn(),
      deleteSnapshot: vi.fn(),
      renameSnapshot,
      restoreSnapshot: vi.fn(),
      moveHistoryPath: vi.fn(),
      pruneHistory: vi.fn()
    } as unknown as DocumentIntelligenceHandlerService

    const handlers = createDocumentIntelligenceHandlers(service) as unknown as {
      createSnapshot: (req: unknown) => Promise<unknown>
      renameSnapshot: (req: unknown) => Promise<unknown>
    }

    expect(() =>
      handlers.createSnapshot({
        filePath: '/docs/note.md',
        content: '# Note',
        reason: 'manual',
        label: '   '
      })
    ).toThrow()

    await handlers.renameSnapshot({
      filePath: '/docs/note.md',
      id: 'cp-1',
      label: '  Updated  '
    })
    expect(renameSnapshot).toHaveBeenCalledWith({
      filePath: '/docs/note.md',
      id: 'cp-1',
      label: 'Updated'
    })
  })
})
