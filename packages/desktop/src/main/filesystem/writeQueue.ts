import { canonicalizeFsPath } from './pathCaseSensitivity'

export interface DocumentWriteRequest {
  pathname: string
  revision?: number
  /**
   * Optional session/tab scope for `revision`. Two writes with the same
   * pathname only compare/coalesce revisions when their scopes match, so a
   * reopened tab or Save As overwrite from another tab never skips writing.
   */
  revisionScope?: string
  write: () => Promise<void>
}

export interface DocumentWriteResult {
  written: boolean
  skipped: boolean
  revision?: number
  superseded?: boolean
}

interface WriteWaiter {
  resolve: (result: DocumentWriteResult) => void
  reject: (error: unknown) => void
}

interface WriteTask {
  revision?: number
  revisionScope?: string
  write: () => Promise<void>
  waiters: WriteWaiter[]
}

interface WriteEntry {
  running: WriteTask | null
  pending: WriteTask[]
  lastWrittenByScope?: Map<string | undefined, number>
}

const getPathKey = (pathname: string): string =>
  canonicalizeFsPath(pathname)

const skippedResult = (revision?: number, superseded = false): DocumentWriteResult => ({
  written: false,
  skipped: true,
  revision,
  ...(superseded ? { superseded: true } : {})
})

export interface DocumentWriteQueueOptions {
  maxTrackedPaths?: number
  maxScopesPerPath?: number
  maxRetiredScopesPerPath?: number
}

const DEFAULT_MAX_TRACKED_PATHS = 1024
const DEFAULT_MAX_SCOPES_PER_PATH = 64
const DEFAULT_MAX_RETIRED_SCOPES_PER_PATH = 64

const setLru = <K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void => {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxSize) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

const addLru = <T>(set: Set<T>, value: T, maxSize: number): void => {
  if (set.has(value)) set.delete(value)
  set.add(value)
  while (set.size > maxSize) {
    const oldest = set.values().next().value
    if (oldest === undefined) break
    set.delete(oldest)
  }
}

/**
 * Serializes writes per document while allowing different documents to write
 * concurrently. A revision identifies the dirty snapshot that a write came
 * from within a given `revisionScope`; an already-written or superseded
 * revision in the same scope is not written again.
 */
export class DocumentWriteQueue {
  private readonly _entries = new Map<string, WriteEntry>()
  private readonly _lastWrittenRevisions = new Map<string, Map<string | undefined, number>>()
  private readonly _retiredScopes = new Map<string, Set<string>>()
  private readonly _maxTrackedPaths: number
  private readonly _maxScopesPerPath: number
  private readonly _maxRetiredScopesPerPath: number

  constructor(options: DocumentWriteQueueOptions = {}) {
    this._maxTrackedPaths = options.maxTrackedPaths ?? DEFAULT_MAX_TRACKED_PATHS
    this._maxScopesPerPath = options.maxScopesPerPath ?? DEFAULT_MAX_SCOPES_PER_PATH
    this._maxRetiredScopesPerPath =
      options.maxRetiredScopesPerPath ?? DEFAULT_MAX_RETIRED_SCOPES_PER_PATH
  }

  enqueue(request: DocumentWriteRequest): Promise<DocumentWriteResult> {
    const key = getPathKey(request.pathname)
    const { revision, revisionScope } = request
    if (
      revision !== undefined &&
      revisionScope !== undefined &&
      this._retiredScopes.get(key)?.has(revisionScope)
    ) {
      return Promise.resolve(skippedResult(revision, true))
    }

    let entry = this._entries.get(key)
    if (!entry) {
      entry = {
        running: null,
        pending: [],
        lastWrittenByScope: this._lastWrittenRevisions.get(key)
      }
      this._entries.set(key, entry)
    }

    if (revision !== undefined) {
      const lastWritten = entry.lastWrittenByScope?.get(revisionScope)
      if (lastWritten !== undefined && revision <= lastWritten) {
        return Promise.resolve(
          skippedResult(revision, revision < lastWritten)
        )
      }

      const running = entry.running
      if (running && running.revision !== undefined && running.revisionScope === revisionScope) {
        if (revision === running.revision) {
          return this._join(running)
        }
        if (revision < running.revision) {
          return Promise.resolve(skippedResult(revision, true))
        }
      }

      for (let i = entry.pending.length - 1; i >= 0; i -= 1) {
        const pendingTask = entry.pending[i]
        if (pendingTask.revision === undefined || pendingTask.revisionScope !== revisionScope) {
          continue
        }
        if (pendingTask.revision === revision) {
          return this._join(pendingTask)
        }
        if (pendingTask.revision > revision) {
          return Promise.resolve(skippedResult(revision, true))
        }

        // Only coalesce/supersede at the tail so a newer versioned write never
        // jumps ahead of an intervening unversioned task or another scope.
        if (i === entry.pending.length - 1) {
          const task: WriteTask = {
            revision,
            revisionScope,
            write: request.write,
            waiters: pendingTask.waiters
          }
          entry.pending[i] = task
          const result = this._join(task)
          if (!entry.running) void this._drain(key, entry)
          return result
        }
        break
      }
    }

    const task: WriteTask = {
      revision,
      revisionScope,
      write: request.write,
      waiters: []
    }
    entry.pending.push(task)
    const result = this._join(task)
    if (!entry.running) void this._drain(key, entry)
    return result
  }

  enqueueTask<T>(pathname: string, task: () => Promise<T>): Promise<T> {
    let taskResult!: T
    return this.enqueue({
      pathname,
      write: async() => {
        taskResult = await task()
      }
    }).then(() => taskResult)
  }

  retireScope(pathname: string, revisionScope: string): void {
    if (!pathname || !revisionScope) return
    const key = getPathKey(pathname)
    const byScope = this._lastWrittenRevisions.get(key)
    if (byScope) {
      byScope.delete(revisionScope)
      if (byScope.size === 0) {
        this._lastWrittenRevisions.delete(key)
      }
    }
    const entry = this._entries.get(key)
    if (entry && entry.lastWrittenByScope?.size === 0) {
      entry.lastWrittenByScope = undefined
    }
    const retired = this._retiredScopes.get(key) ?? new Set<string>()
    addLru(retired, revisionScope, this._maxRetiredScopesPerPath)
    setLru(this._retiredScopes, key, retired, this._maxTrackedPaths)
  }

  dispose(): void {
    this._entries.clear()
    this._lastWrittenRevisions.clear()
    this._retiredScopes.clear()
  }

  private _join(task: WriteTask): Promise<DocumentWriteResult> {
    return new Promise<DocumentWriteResult>((resolve, reject) => {
      task.waiters.push({ resolve, reject })
    })
  }

  private async _drain(key: string, entry: WriteEntry): Promise<void> {
    if (entry.running) return

    entry.running = entry.pending.shift() ?? null
    while (entry.running) {
      const task = entry.running
      try {
        await task.write()
        if (task.revision !== undefined) {
          // Keep per-scope high-water marks across unversioned tasks and other
          // tab scopes so late stale retries can never overwrite newer disk state.
          let byScope = this._lastWrittenRevisions.get(key)
          if (!byScope) {
            byScope = new Map<string | undefined, number>()
          }
          const previous = byScope.get(task.revisionScope)
          const nextRev = previous === undefined || task.revision > previous ? task.revision : previous
          setLru(byScope, task.revisionScope, nextRev, this._maxScopesPerPath)
          setLru(this._lastWrittenRevisions, key, byScope, this._maxTrackedPaths)
          entry.lastWrittenByScope = byScope
        }
        const result: DocumentWriteResult = {
          written: true,
          skipped: false,
          revision: task.revision
        }
        task.waiters.forEach(({ resolve }) => resolve(result))
      } catch (error) {
        task.waiters.forEach(({ reject }) => reject(error))
      }

      entry.running = entry.pending.shift() ?? null
    }

    if (!entry.running && entry.pending.length === 0) {
      this._entries.delete(key)
    }
  }
}
