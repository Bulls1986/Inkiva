import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalHistoryService } from 'main_renderer/documentIntelligence/localHistoryService'
import type {
  LocalHistoryEntry,
  LocalHistorySnapshot,
  MarkdownBacklink
} from '@shared/types/documentIntelligence'
import { BackgroundTaskScheduler, BACKGROUND_PRIORITY } from '@/util/backgroundScheduler'
import {
  DocumentIntelligenceCoordinator,
  type DocumentIntelligenceApi,
  type DocumentIntelligenceDocument,
  type DocumentIntelligenceState
} from '@/services/documentIntelligence'

const document = (
  markdown: string,
  overrides: Partial<DocumentIntelligenceDocument> = {}
): DocumentIntelligenceDocument => ({
  id: 'doc-1',
  pathname: '/docs/note.md',
  markdown,
  isSaved: false,
  encoding: 'utf8',
  lineEnding: 'lf',
  ...overrides
})

const historyEntry = (filePath = '/docs/note.md'): LocalHistoryEntry => ({
  id: 'snapshot-1',
  filePath,
  createdAt: 1,
  reason: 'autosave',
  size: 4
})

const snapshot = (filePath = '/docs/note.md'): LocalHistorySnapshot => ({
  ...historyEntry(filePath),
  content: 'old'
})

const createApi = (): DocumentIntelligenceApi => ({
  indexWorkspace: vi.fn(async(rootPath) => ({
    rootPath,
    indexedFiles: 0,
    skippedFiles: 0,
    complete: true
  })),
  refreshWorkspaceFile: vi.fn(async() => undefined),
  indexDocument: vi.fn(async() => undefined),
  removeDocument: vi.fn(async() => undefined),
  getBacklinks: vi.fn(async() => []),
  getBrokenMarkdownLinks: vi.fn(async() => ({
    rootPath: '/docs', findings: [], checkedTargets: 0, complete: true, stale: false
  })),
  createSnapshot: vi.fn(async(request) => ({
    ...historyEntry(request.filePath),
    size: request.content.length,
    reason: request.reason ?? 'unknown'
  })),
  listSnapshots: vi.fn(async() => []),
  getSnapshot: vi.fn(async(filePath) => snapshot(filePath)),
  restoreSnapshot: vi.fn(async(request) => snapshot(request.filePath)),
  moveHistoryPath: vi.fn(async() => 0)
})

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

const deferred = <T>(): Deferred<T> => {
  let settle!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: settle }
}

const flushScheduler = async(): Promise<void> => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await vi.advanceTimersByTimeAsync(1)
  }
}

describe('renderer document intelligence coordinator', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reconciles file watcher changes queued during an initial workspace scan', async() => {
    const api = createApi()
    const initialScan = deferred<Awaited<ReturnType<DocumentIntelligenceApi['indexWorkspace']>>>()
    vi.mocked(api.indexWorkspace).mockReturnValue(initialScan.promise)
    const coordinator = new DocumentIntelligenceCoordinator({ api })

    const scanning = coordinator.indexWorkspace('/docs')
    await coordinator.refreshWorkspaceFile('/docs/unopened.md')
    expect(api.refreshWorkspaceFile).not.toHaveBeenCalled()

    initialScan.resolve({ rootPath: '/docs', indexedFiles: 2, skippedFiles: 0, complete: true })
    await flushScheduler()
    await scanning
    await flushScheduler()
    expect(api.refreshWorkspaceFile).toHaveBeenCalledWith('/docs/unopened.md')
    coordinator.dispose()
  })

  it('coalesces workspace watcher burst metadata refreshes without dropping file updates', async() => {
    const api = createApi()
    const coordinator = new DocumentIntelligenceCoordinator({ api })
    const initial = coordinator.indexWorkspace('/docs')
    await vi.advanceTimersByTimeAsync(30)
    await initial
    vi.mocked(api.getBrokenMarkdownLinks).mockClear()

    const paths = Array.from({ length: 64 }, (_, index) => `/docs/unopened-${index}.md`)
    const updates = paths.map((pathname) => coordinator.refreshWorkspaceFile(pathname))
    await vi.advanceTimersByTimeAsync(500)
    await Promise.all(updates)

    expect(vi.mocked(api.refreshWorkspaceFile).mock.calls.map(([pathname]) => pathname).sort())
      .toEqual([...paths].sort())
    expect(api.getBrokenMarkdownLinks).toHaveBeenCalled()
    expect(vi.mocked(api.getBrokenMarkdownLinks).mock.calls.length).toBeLessThanOrEqual(2)
    coordinator.dispose()
  })

  it('starts a new workspace scan before a superseded old root finishes', async() => {
    const api = createApi()
    const slow = deferred<Awaited<ReturnType<DocumentIntelligenceApi['indexWorkspace']>>>()
    vi.mocked(api.indexWorkspace).mockImplementation((rootPath) => rootPath === '/slow'
      ? slow.promise
      : Promise.resolve({ rootPath, indexedFiles: 1, skippedFiles: 0, complete: true }))
    const coordinator = new DocumentIntelligenceCoordinator({ api })

    const stale = coordinator.indexWorkspace('/slow')
    await vi.advanceTimersByTimeAsync(4)
    expect(api.indexWorkspace).toHaveBeenCalledWith('/slow')

    const current = coordinator.indexWorkspace('/fast')
    await vi.advanceTimersByTimeAsync(10)
    expect(api.indexWorkspace).toHaveBeenCalledWith('/fast')
    await current
    expect(coordinator.getState().workspaceIndex?.rootPath).toBe('/fast')

    slow.resolve({ rootPath: '/slow', indexedFiles: 2, skippedFiles: 0, complete: true })
    await vi.advanceTimersByTimeAsync(10)
    await stale
    expect(coordinator.getState().workspaceIndex?.rootPath).toBe('/fast')
    coordinator.dispose()
  })

  it('reports partial workspace index counts without misreporting document sync failure', async() => {
    const api = createApi()
    vi.mocked(api.indexWorkspace)
      .mockResolvedValueOnce({
        rootPath: '/docs',
        indexedFiles: 2,
        skippedFiles: 3,
        complete: false
      })
      .mockResolvedValueOnce({
        rootPath: '/docs',
        indexedFiles: 5,
        skippedFiles: 0,
        complete: true
      })
    const coordinator = new DocumentIntelligenceCoordinator({ api })
    const partial = coordinator.indexWorkspace('/docs')
    await flushScheduler()
    await partial
    expect(coordinator.getState().workspaceIndex).toEqual({
      rootPath: '/docs',
      indexedFiles: 2,
      skippedFiles: 3,
      complete: false
    })
    expect(coordinator.getState().error).toBeNull()

    const complete = coordinator.indexWorkspace('/docs')
    await flushScheduler()
    await complete
    expect(coordinator.getState().workspaceIndex).toEqual({
      rootPath: '/docs',
      indexedFiles: 5,
      skippedFiles: 0,
      complete: true
    })
    expect(coordinator.getState().error).toBeNull()
    coordinator.dispose()
  })

  it('debounces indexing and coalesces history snapshots to the newest content', async() => {
    const api = createApi()
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      indexDelayMs: 100,
      snapshotDelayMs: 200
    })

    coordinator.updateDocuments([document('one')], null)
    coordinator.updateDocuments([document('two')], null)
    coordinator.updateDocuments([document('three')], null)

    await vi.advanceTimersByTimeAsync(99)
    expect(api.indexDocument).not.toHaveBeenCalled()
    expect(api.createSnapshot).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await flushScheduler()
    expect(api.indexDocument).toHaveBeenCalledTimes(1)
    expect(api.indexDocument).toHaveBeenCalledWith('/docs/note.md', 'three')

    await vi.advanceTimersByTimeAsync(100)
    await flushScheduler()
    expect(api.createSnapshot).toHaveBeenCalledTimes(1)
    expect(api.createSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/docs/note.md',
        content: 'three',
        reason: 'autosave'
      })
    )

    coordinator.updateDocuments(
      [document('three', { pathname: '/docs/renamed.md' })],
      null
    )
    await vi.advanceTimersByTimeAsync(100)
    await flushScheduler()
    expect(api.removeDocument).toHaveBeenCalledWith('/docs/note.md')
    expect(api.indexDocument).toHaveBeenLastCalledWith('/docs/renamed.md', 'three')

    coordinator.dispose()
  })

  it('routes indexing and metadata through the priority scheduler', async() => {
    const api = createApi()
    const slices: Array<{ id: string; priority: number }> = []
    const scheduler = new BackgroundTaskScheduler({
      onSlice: (task) => slices.push({ id: task.id, priority: task.priority })
    })
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      scheduler,
      indexDelayMs: 10
    })

    coordinator.updateDocuments([document('one')], 'doc-1')
    await vi.advanceTimersByTimeAsync(10)
    await flushScheduler()

    expect(api.indexDocument).toHaveBeenCalledWith('/docs/note.md', 'one')
    expect(api.getBacklinks).toHaveBeenCalledWith('/docs/note.md')
    expect(api.listSnapshots).toHaveBeenCalledWith('/docs/note.md')
    expect(slices.map(({ priority }) => priority)).toEqual(
      expect.arrayContaining([
        BACKGROUND_PRIORITY.backgroundIndexing,
        BACKGROUND_PRIORITY.backlinkMetadataStatistics
      ])
    )

    coordinator.dispose()
  })

  it('holds P6 work while the editor interaction window is pending', async() => {
    const api = createApi()
    const scheduler = new BackgroundTaskScheduler()
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      scheduler,
      indexDelayMs: 10
    })

    coordinator.setInteractivePending(true)
    coordinator.updateDocuments([document('one')], null)
    await vi.advanceTimersByTimeAsync(10)
    expect(api.indexDocument).not.toHaveBeenCalled()

    coordinator.setInteractivePending(false)
    await flushScheduler()
    expect(api.indexDocument).toHaveBeenCalledWith('/docs/note.md', 'one')

    coordinator.dispose()
  })

  it('keeps document indexing single-flight and commits the latest queued revision last', async() => {
    const api = createApi()
    const firstIndex = deferred<void>()
    const indexed: string[] = []
    vi.mocked(api.indexDocument).mockImplementation(async(_pathname, markdown) => {
      indexed.push(markdown)
      if (markdown === 'one') await firstIndex.promise
    })
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      indexDelayMs: 10
    })

    coordinator.updateDocuments([document('one')], null)
    await vi.advanceTimersByTimeAsync(10)
    await vi.advanceTimersByTimeAsync(1)
    expect(indexed).toEqual(['one'])

    coordinator.updateDocuments([document('two')], null)
    coordinator.updateDocuments([document('three')], null)
    await vi.advanceTimersByTimeAsync(10)
    await vi.advanceTimersByTimeAsync(5)
    expect(indexed).toEqual(['one'])

    firstIndex.resolve()
    await flushScheduler()
    expect(indexed).toEqual(['one', 'three'])

    coordinator.dispose()
  })

  it('orders close removal after an in-flight index for the same pathname', async() => {
    const api = createApi()
    const firstIndex = deferred<void>()
    const operations: string[] = []
    vi.mocked(api.indexDocument).mockImplementation(async(pathname) => {
      operations.push('index:' + pathname)
      await firstIndex.promise
    })
    vi.mocked(api.removeDocument).mockImplementation(async(pathname) => {
      operations.push('remove:' + pathname)
    })
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      indexDelayMs: 10
    })

    coordinator.updateDocuments([document('one')], null)
    await vi.advanceTimersByTimeAsync(10)
    await vi.advanceTimersByTimeAsync(1)
    expect(operations).toEqual(['index:/docs/note.md'])

    coordinator.updateDocuments([], null)
    await vi.advanceTimersByTimeAsync(10)
    await vi.advanceTimersByTimeAsync(5)
    expect(operations).toEqual(['index:/docs/note.md'])

    firstIndex.resolve()
    await flushScheduler()
    expect(operations).toEqual([
      'index:/docs/note.md',
      'remove:/docs/note.md'
    ])

    coordinator.dispose()
  })

  it('keeps the latest current-document state when an older load resolves last', async() => {
    const api = createApi()
    const firstBacklinks = deferred<MarkdownBacklink[]>()
    const firstHistory = deferred<LocalHistoryEntry[]>()
    const states: DocumentIntelligenceState[] = []
    vi.mocked(api.getBacklinks).mockImplementation((pathname) =>
      pathname === '/docs/first.md' ? firstBacklinks.promise : Promise.resolve([])
    )
    vi.mocked(api.listSnapshots).mockImplementation((pathname) =>
      pathname === '/docs/first.md'
        ? firstHistory.promise
        : Promise.resolve([historyEntry(pathname)])
    )
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      onStateChange: (state) => states.push(state)
    })

    const first = document('first', { id: 'first', pathname: '/docs/first.md' })
    const second = document('second', { id: 'second', pathname: '/docs/second.md' })
    coordinator.updateDocuments([first, second], first.id)
    await flushScheduler()
    coordinator.updateDocuments([first, second], second.id)
    await flushScheduler()

    expect(coordinator.getState()).toMatchObject({
      currentDocumentId: second.id,
      currentPath: second.pathname,
      loading: false,
      backlinks: [],
      history: [historyEntry(second.pathname)]
    })

    firstBacklinks.resolve([
      {
        sourcePath: '/docs/source.md',
        label: 'first',
        destination: 'first.md',
        fragment: '',
        line: 1,
        start: 0,
        end: 5
      }
    ])
    firstHistory.resolve([historyEntry(first.pathname)])
    await flushScheduler()

    expect(coordinator.getState().currentDocumentId).toBe(second.id)
    expect(coordinator.getState().history).toEqual([historyEntry(second.pathname)])
    expect(states.at(-1)?.loading).toBe(false)

    coordinator.dispose()
  })

  it('loads a history snapshot for preview without restoring the file', async() => {
    const api = createApi()
    const coordinator = new DocumentIntelligenceCoordinator({ api })
    coordinator.updateDocuments([document('current', { isSaved: true })], 'doc-1')
    await vi.advanceTimersByTimeAsync(0)

    const preview = coordinator.getSnapshot('snapshot-1')
    await flushScheduler()

    await expect(preview).resolves.toMatchObject({ content: 'old' })
    expect(api.getSnapshot).toHaveBeenCalledWith('/docs/note.md', 'snapshot-1')
    expect(api.restoreSnapshot).not.toHaveBeenCalled()

    coordinator.dispose()
  })

  it('blocks dirty restores and reports a stale-content rejection', async() => {
    const api = createApi()
    const coordinator = new DocumentIntelligenceCoordinator({ api })
    coordinator.updateDocuments([document('current')], 'doc-1')
    await vi.advanceTimersByTimeAsync(0)

    await expect(coordinator.restoreSnapshot('snapshot-1')).resolves.toBeNull()
    expect(api.restoreSnapshot).not.toHaveBeenCalled()
    expect(coordinator.getState().error).toBe('restore-unsaved')

    coordinator.updateDocuments([document('current', { isSaved: true })], 'doc-1')
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(api.restoreSnapshot).mockRejectedValueOnce(
      new Error('The Markdown file changed while Local History restore was awaiting confirmation')
    )

    const staleRestore = coordinator.restoreSnapshot('snapshot-1')
    await flushScheduler()
    await expect(staleRestore).resolves.toBeNull()
    expect(api.restoreSnapshot).toHaveBeenCalledWith({
      filePath: '/docs/note.md',
      id: 'snapshot-1',
      expectedCurrentContent: 'current'
    })
    expect(coordinator.getState()).toMatchObject({
      restoringSnapshotId: null,
      error: 'restore-stale'
    })

    coordinator.dispose()
  })

  it('keeps before-save snapshots debounced instead of flushing immediately during save completion (RC-4)', async() => {
    const api = createApi()
    const coordinator = new DocumentIntelligenceCoordinator({
      api,
      indexDelayMs: 50,
      snapshotDelayMs: 200
    })

    coordinator.updateDocuments([document('edited', { isSaved: false })], 'doc-1')
    coordinator.updateDocuments([document('edited', { isSaved: true })], 'doc-1')
    await vi.advanceTimersByTimeAsync(150)
    await flushScheduler()
    expect(api.createSnapshot).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(50)
    await flushScheduler()
    expect(api.createSnapshot).toHaveBeenCalledTimes(1)
    expect(api.createSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/docs/note.md',
        content: 'edited',
        reason: 'before-save'
      })
    )

    coordinator.dispose()
  })

  describe('CRLF disk vs LF editor restore contract (coordinator entry)', () => {
    const tempDirs: string[] = []
    const makeTempDir = (): string => {
      const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-di-crlf-coord-'))
      tempDirs.push(dir)
      return dir
    }

    beforeEach(() => {
      vi.useRealTimers()
    })

    afterEach(() => {
      for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('restores unedited CRLF file from LF editor state and preserves lossless CRLF rollback', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'note.md')
      const originalDisk = 'line 1\r\nline 2\r\n'
      const targetDisk = 'restored 1\r\nrestored 2\r\n'
      writeFileSync(filePath, Buffer.from(originalDisk, 'utf8'))

      const ids = ['snap-target', 'snap-rollback']
      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: () => ids.shift() ?? 'snap-extra'
      })
      await history.createSnapshot({
        filePath,
        content: targetDisk,
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf'
      })

      const api = createApi()
      vi.mocked(api.listSnapshots).mockImplementation((p) => history.listSnapshots(p))
      vi.mocked(api.getSnapshot).mockImplementation((p, id) => history.getSnapshot(p, id))
      vi.mocked(api.restoreSnapshot).mockImplementation((req) => history.restoreSnapshot(req))

      const coordinator = new DocumentIntelligenceCoordinator({ api })
      coordinator.updateDocuments(
        [
          document('line 1\nline 2\n', {
            pathname: filePath,
            isSaved: true,
            lineEnding: 'crlf'
          })
        ],
        'doc-1'
      )

      const restored = await coordinator.restoreSnapshot('snap-target')

      expect(restored).not.toBeNull()
      expect(readFileSync(filePath)).toEqual(Buffer.from(targetDisk, 'utf8'))

      const rollback = await history.getSnapshot(filePath, 'snap-rollback')
      expect(rollback).toMatchObject({
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf',
        content: originalDisk
      })

      // Restoring rollback reproduces exact original CRLF bytes.
      await history.restoreSnapshot({ filePath, id: 'snap-rollback' })
      expect(readFileSync(filePath)).toEqual(Buffer.from(originalDisk, 'utf8'))

      coordinator.dispose()
    })

    it.each([
      {
        label: 'CRLF disk converted externally to LF',
        editorLineEnding: 'crlf' as const,
        externalDisk: 'line 1\nline 2\n'
      },
      {
        label: 'CRLF disk converted externally to mixed EOL',
        editorLineEnding: 'crlf' as const,
        externalDisk: 'line 1\r\nline 2\n'
      },
      {
        label: 'LF disk converted externally to CRLF',
        editorLineEnding: 'lf' as const,
        externalDisk: 'line 1\r\nline 2\r\n'
      }
    ])('rejects restore on EOL-only external change: $label', async({ editorLineEnding, externalDisk }) => {
      const root = makeTempDir()
      const filePath = path.join(root, 'note-eol.md')
      writeFileSync(filePath, Buffer.from(externalDisk, 'utf8'))

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: () => 'snap-target'
      })
      await history.createSnapshot({
        filePath,
        content: 'old\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: editorLineEnding
      })

      const api = createApi()
      vi.mocked(api.listSnapshots).mockImplementation((p) => history.listSnapshots(p))
      vi.mocked(api.getSnapshot).mockImplementation((p, id) => history.getSnapshot(p, id))
      vi.mocked(api.restoreSnapshot).mockImplementation((req) => history.restoreSnapshot(req))

      const coordinator = new DocumentIntelligenceCoordinator({ api })
      coordinator.updateDocuments(
        [
          document('line 1\nline 2\n', {
            pathname: filePath,
            isSaved: true,
            lineEnding: editorLineEnding
          })
        ],
        'doc-1'
      )

      await expect(coordinator.restoreSnapshot('snap-target')).resolves.toBeNull()
      expect(coordinator.getState().error).toBe('restore-stale')
      expect(readFileSync(filePath)).toEqual(Buffer.from(externalDisk, 'utf8'))

      coordinator.dispose()
    })

    it.each([
      {
        label: 'BOM removed externally (isBom: true -> false)',
        editorIsBom: true,
        diskBytes: Buffer.from('line 1\r\nline 2\r\n', 'utf8'),
        shouldFail: true
      },
      {
        label: 'BOM added externally (isBom: false -> true)',
        editorIsBom: false,
        diskBytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('line 1\r\nline 2\r\n', 'utf8')]),
        shouldFail: true
      },
      {
        label: 'unedited UTF-8 BOM file matches (isBom: true)',
        editorIsBom: true,
        diskBytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('line 1\r\nline 2\r\n', 'utf8')]),
        shouldFail: false
      }
    ])('handles expectedIsBom via coordinator restore: $label', async({ editorIsBom, diskBytes, shouldFail }) => {
      const root = makeTempDir()
      const filePath = path.join(root, 'note-bom.md')
      writeFileSync(filePath, diskBytes)

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-target').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({
        filePath,
        content: 'restored\r\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf'
      })

      const api = createApi()
      vi.mocked(api.listSnapshots).mockImplementation((p) => history.listSnapshots(p))
      vi.mocked(api.getSnapshot).mockImplementation((p, id) => history.getSnapshot(p, id))
      vi.mocked(api.restoreSnapshot).mockImplementation((req) => history.restoreSnapshot(req))

      const coordinator = new DocumentIntelligenceCoordinator({ api })
      coordinator.updateDocuments(
        [
          document('line 1\nline 2\n', {
            pathname: filePath,
            isSaved: true,
            isBom: editorIsBom,
            lineEnding: 'crlf'
          })
        ],
        'doc-1'
      )

      if (shouldFail) {
        await expect(coordinator.restoreSnapshot('snap-target')).resolves.toBeNull()
        expect(coordinator.getState().error).toBe('restore-stale')
        expect(readFileSync(filePath)).toEqual(diskBytes)
      } else {
        await expect(coordinator.restoreSnapshot('snap-target')).resolves.not.toBeNull()
        expect(readFileSync(filePath)).toEqual(Buffer.from('restored\r\n', 'utf8'))
      }

      coordinator.dispose()
    })
  })
})
