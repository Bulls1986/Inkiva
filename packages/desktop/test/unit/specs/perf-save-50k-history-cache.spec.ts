import type * as FsPromises from 'node:fs/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const readFileCalls: string[] = []
const writeAtomicCalls: Array<{ filePath: string; options: unknown }> = []

vi.mock('node:fs/promises', async(importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  return {
    ...actual,
    readFile: vi.fn((...args: Parameters<typeof FsPromises.readFile>) => {
      readFileCalls.push(String(args[0]))
      return actual.readFile(...args)
    })
  }
})

vi.mock('write-file-atomic', async(importOriginal) => {
  const actual = await importOriginal<{ default: (...args: unknown[]) => Promise<void> }>()
  return {
    default: vi.fn((filePath: string, data: unknown, options: unknown) => {
      writeAtomicCalls.push({ filePath, options })
      return actual.default(filePath, data, options)
    })
  }
})

const { LocalHistoryStore } = await import('main_renderer/documentIntelligence/localHistoryStore')

const temporaryDirectories: string[] = []
const createTemporaryDirectory = (): string => {
  const directory = mkdtempSync(path.join(tmpdir(), 'inkiva-perf-history-cache-'))
  temporaryDirectories.push(directory)
  return directory
}

beforeEach(() => {
  readFileCalls.length = 0
  writeAtomicCalls.length = 0
})

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('LocalHistoryStore incremental metadata cache and fsync policy (RC-4)', () => {
  it('prunes rolling snapshots without re-reading existing snapshot contents on subsequent saves', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'note.md')
    let seq = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      maxSnapshotsPerFile: 2,
      now: () => 10_000,
      createId: () => `snap-${++seq}`
    })

    await store.save({ filePath, content: 'v1', reason: 'autosave', createdAt: 1_000 })
    await store.save({ filePath, content: 'v2', reason: 'before-save', createdAt: 2_000 })

    // After the initial cache hydration, saving and pruning newer snapshots must
    // not re-read older snapshot JSON bodies from disk.
    readFileCalls.length = 0
    await store.save({ filePath, content: 'v3', reason: 'autosave', createdAt: 3_000 })
    await store.save({ filePath, content: 'v4', reason: 'autosave', createdAt: 4_000 })

    const snapshotBodyReads = readFileCalls.filter((target) => target.endsWith('.json'))
    expect(snapshotBodyReads).toHaveLength(0)

    const entries = await store.list(filePath)
    expect(entries.map((entry) => entry.id)).toEqual(['snap-4', 'snap-3'])
    await expect(store.read(filePath, 'snap-4')).resolves.toMatchObject({ content: 'v4' })
  })

  it('disables fsync for automatic snapshots while preserving durable fsync for manual and before-restore', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'note.md')
    let seq = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: () => `snap-${++seq}`
    })

    await store.save({ filePath, content: 'auto', reason: 'autosave' })
    await store.save({ filePath, content: 'before save', reason: 'before-save' })
    await store.save({ filePath, content: 'checkpoint', reason: 'manual', label: 'CP1' })
    await store.save({ filePath, content: 'rollback', reason: 'before-restore' })

    expect(writeAtomicCalls).toHaveLength(4)
    expect(writeAtomicCalls[0]?.options).toMatchObject({ fsync: false })
    expect(writeAtomicCalls[1]?.options).toMatchObject({ fsync: false })
    expect((writeAtomicCalls[2]?.options as { fsync?: boolean } | undefined)?.fsync).not.toBe(false)
    expect((writeAtomicCalls[3]?.options as { fsync?: boolean } | undefined)?.fsync).not.toBe(false)
  })
})
