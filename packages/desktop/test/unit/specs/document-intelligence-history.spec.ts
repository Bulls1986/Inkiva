import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  LocalHistoryService,
  LocalHistoryRollbackUnavailableError,
  LocalHistorySnapshotNotFoundError,
  StaleLocalHistoryRestoreError
} from 'main_renderer/documentIntelligence/localHistoryService'
import { LocalHistoryStore } from 'main_renderer/documentIntelligence/localHistoryStore'

const temporaryDirectories: string[] = []

const canonicalTestPath = (filePath: string): string => {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved
}

const createTemporaryDirectory = (): string => {
  const directory = mkdtempSync(path.join(tmpdir(), 'inkiva-document-history-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('LocalHistoryStore', () => {
  it('stores complete Markdown snapshots outside the document directory', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'notes', 'draft.md')
    const historyRootPath = path.join(root, 'history')
    const createId = vi.fn().mockReturnValueOnce('snapshot-one').mockReturnValueOnce('snapshot-two')
    const store = new LocalHistoryStore({
      rootPath: historyRootPath,
      createId,
      now: () => 2_000
    })

    const first = await store.save({
      filePath,
      content: '---\ntitle: Draft\n---\n\nBody\n',
      createdAt: 1_000,
      reason: 'before-save',
      encoding: 'utf-8',
      lineEnding: 'lf'
    })
    await store.save({ filePath, content: 'new body', createdAt: 1_100, reason: 'manual' })

    expect(first).toMatchObject({
      id: 'snapshot-one',
      filePath: canonicalTestPath(filePath),
      reason: 'before-save',
      size: Buffer.byteLength('---\ntitle: Draft\n---\n\nBody\n', 'utf8'),
      encoding: 'utf-8',
      lineEnding: 'lf'
    })
    expect(
      (await store.list(filePath)).map((entry) => ({
        id: entry.id,
        size: entry.size,
        reason: entry.reason
      }))
    ).toEqual([
      { id: 'snapshot-two', size: Buffer.byteLength('new body'), reason: 'manual' },
      {
        id: 'snapshot-one',
        size: Buffer.byteLength('---\ntitle: Draft\n---\n\nBody\n'),
        reason: 'before-save'
      }
    ])
    await expect(store.read(filePath, 'snapshot-one')).resolves.toMatchObject({
      content: '---\ntitle: Draft\n---\n\nBody\n',
      encoding: 'utf-8',
      lineEnding: 'lf'
    })
    await expect(store.read(filePath, 'missing')).resolves.toBeNull()
    await expect(store.read(filePath, '../not-a-snapshot')).rejects.toThrow(
      'Invalid Local History snapshot id'
    )
  })

  it('migrates retained snapshots to the new document identity', async() => {
    const root = createTemporaryDirectory()
    const oldPath = path.join(root, 'notes', 'draft.md')
    const newPath = path.join(root, 'archive', 'draft.md')
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: vi.fn().mockReturnValueOnce('before-move')
    })

    await store.save({
      filePath: oldPath,
      content: 'dirty draft before move',
      reason: 'before-save'
    })

    await (store as unknown as { movePath: (fromPath: string, toPath: string) => Promise<void> })
      .movePath(oldPath, newPath)

    expect(await store.list(oldPath)).toEqual([])
    await expect(store.list(newPath)).resolves.toMatchObject([
      {
        id: 'before-move',
        filePath: canonicalTestPath(newPath),
        reason: 'before-save'
      }
    ])
    await expect(store.read(newPath, 'before-move')).resolves.toMatchObject({
      content: 'dirty draft before move',
      filePath: canonicalTestPath(newPath)
    })
  })

  it('migrates descendant history whose child name begins with two dots', async() => {
    const root = createTemporaryDirectory()
    const oldDirectory = path.join(root, 'notes')
    const newDirectory = path.join(root, 'archive', 'notes')
    const oldPath = path.join(oldDirectory, '..drafts', 'draft.md')
    const newPath = path.join(newDirectory, '..drafts', 'draft.md')
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: () => 'dot-child'
    })

    await store.save({ filePath: oldPath, content: 'draft' })
    await store.movePath(oldDirectory, newDirectory, 'directory')

    expect(await store.list(oldPath)).toEqual([])
    await expect(store.list(newPath)).resolves.toMatchObject([
      { id: 'dot-child', filePath: canonicalTestPath(newPath) }
    ])
  })

  it('applies per-file and age retention without touching the source file', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let now = 1_000
    let nextId = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      maxSnapshotsPerFile: 3,
      maxAgeMs: 100,
      maxTotalBytes: 1_000,
      now: () => now,
      createId: () => `snapshot-${++nextId}`
    })

    await store.save({ filePath, content: 'one', createdAt: 950 })
    await store.save({ filePath, content: 'two', createdAt: 990 })
    await store.save({ filePath, content: 'three', createdAt: 995 })
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual([
      'snapshot-3',
      'snapshot-2',
      'snapshot-1'
    ])

    now = 1_080
    await expect(store.prune()).resolves.toMatchObject({ deleted: 1, reclaimedBytes: 3 })
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual([
      'snapshot-3',
      'snapshot-2'
    ])

    await store.save({ filePath, content: 'four', createdAt: 1_070 })
    await store.save({ filePath, content: 'five', createdAt: 1_075 })
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual([
      'snapshot-5',
      'snapshot-4',
      'snapshot-3'
    ])
    expect(await store.delete(filePath, 'snapshot-3')).toBe(true)
    expect(await store.delete(filePath, 'snapshot-3')).toBe(false)
  })

  it('prunes unparseable corrupt json snapshot files while preserving valid snapshots (P2-5)', async() => {
    const root = createTemporaryDirectory()
    const historyRoot = path.join(root, 'history')
    const filePath = path.join(root, 'note.md')
    const store = new LocalHistoryStore({
      rootPath: historyRoot,
      createId: () => 'valid-1'
    })

    await store.save({ filePath, content: '# Valid' })
    const subDirs = readdirSync(historyRoot)
    const corruptPath = path.join(historyRoot, subDirs[0]!, 'corrupt.json')
    writeFileSync(corruptPath, '{not-json', 'utf8')

    const result = await store.prune()
    expect(result.deleted).toBe(1)
    expect(result.reclaimedBytes).toBeGreaterThan(0)
    expect(existsSync(corruptPath)).toBe(false)
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual(['valid-1'])
  })
})

describe('LocalHistoryService', () => {
  it('rejects restore when total-byte retention prunes the before-restore rollback snapshot', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    const writeFile = vi.fn(async(_filePath: string, content: string | Uint8Array) => {
      current = typeof content === 'string' ? content : Buffer.from(content).toString('utf8')
    })
    const ids = ['snapshot-restore', 'snapshot-before-restore']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      maxTotalBytes: 3,
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile
      }
    })
    const entry = await service.createSnapshot({ filePath, content: 'old' })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).rejects.toBeInstanceOf(LocalHistoryRollbackUnavailableError)
    expect(current).toBe('current')
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('rejects restore when age retention prunes the before-restore rollback snapshot', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    let now = 1_000
    const writeFile = vi.fn(async(_filePath: string, content: string | Uint8Array) => {
      current = typeof content === 'string' ? content : Buffer.from(content).toString('utf8')
    })
    const ids = ['snapshot-restore', 'snapshot-before-restore']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      maxAgeMs: 0,
      now: () => now++,
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile
      }
    })
    const entry = await service.createSnapshot({ filePath, content: 'old', createdAt: 1_000 })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).rejects.toBeInstanceOf(LocalHistoryRollbackUnavailableError)
    expect(current).toBe('current')
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('restores UTF-8 BOM and CRLF snapshot bytes instead of normalizing them away', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    let written: string | Buffer | null = null
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: vi.fn().mockReturnValueOnce('snapshot-restore').mockReturnValueOnce('rollback'),
      files: {
        readFile: async() => current,
        writeFile: async(_filePath, content) => {
          written = content
          current = typeof content === 'string' ? content : Buffer.from(content).toString('utf8')
        }
      }
    })
    const entry = await service.createSnapshot({
      filePath,
      content: 'first\nsecond\n',
      encoding: 'utf8',
      isBom: true,
      lineEnding: 'crlf'
    })

    await service.restoreSnapshot({
      filePath,
      id: entry.id,
      expectedCurrentContent: 'current'
    })

    expect(Buffer.isBuffer(written)).toBe(true)
    if (!Buffer.isBuffer(written)) throw new Error('restore did not write bytes')
    expect(written).toEqual(Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('first\r\nsecond\r\n', 'utf8')]))
  })

  it('restores through an injected file adapter and rejects stale previews', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    const writeFile = vi.fn(async(_filePath: string, content: string | Buffer) => {
      current = typeof content === 'string' ? content : content.toString('utf8')
    })
    const ids = ['snapshot-restore', 'snapshot-before-restore']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile
      }
    })
    const entry = await service.createSnapshot({ filePath, content: 'old' })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).resolves.toMatchObject({ content: 'old' })
    expect(current).toBe('old')
    expect(writeFile).toHaveBeenCalledTimes(1)
    const snapshotsAfterRestore = await service.listSnapshots(filePath)
    const rollback = snapshotsAfterRestore.find((snapshot) => snapshot.id === 'snapshot-before-restore')
    expect(rollback).toMatchObject({ reason: 'before-restore', size: 'current'.length })
    await expect(service.getSnapshot(filePath, 'snapshot-before-restore')).resolves.toMatchObject({
      content: 'current'
    })

    current = 'newer'
    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).rejects.toBeInstanceOf(StaleLocalHistoryRestoreError)
    expect(writeFile).toHaveBeenCalledTimes(1)
    await expect(service.restoreSnapshot({ filePath, id: 'missing' })).rejects.toBeInstanceOf(
      LocalHistorySnapshotNotFoundError
    )
  })

  it('preserves UTF-8 BOM and CRLF metadata on before-restore rollback snapshots without duplicating BOM (P1-5)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'bom-crlf.md')
    let current = '\uFEFFline 1\r\nline 2\r\n'
    let written: string | Buffer | null = null
    const ids = ['snapshot-target', 'snapshot-rollback']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile: async(_filePath, content) => {
          written = content
          current = typeof content === 'string' ? content : content.toString('utf8')
        }
      }
    })
    const target = await service.createSnapshot({ filePath, content: 'target\n', lineEnding: 'lf' })

    await service.restoreSnapshot({
      filePath,
      id: target.id,
      expectedCurrentContent: current
    })

    const rollback = await service.getSnapshot(filePath, 'snapshot-rollback')
    expect(rollback).toMatchObject({
      encoding: 'utf8',
      isBom: true,
      lineEnding: 'crlf',
      content: 'line 1\r\nline 2\r\n'
    })

    await service.restoreSnapshot({ filePath, id: 'snapshot-rollback' })
    expect(Buffer.isBuffer(written)).toBe(true)
    expect(written).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('line 1\r\nline 2\r\n', 'utf8')])
    )
  })
})
