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
  retired?: boolean
}

export class WriteScopeRetiredError extends Error {
  readonly pathname: string
  readonly revisionScope: string

  constructor(pathname: string, revisionScope: string) {
    super(`Document write skipped because scope is retired: ${revisionScope} (${pathname})`)
    this.name = 'WriteScopeRetiredError'
    this.pathname = pathname
    this.revisionScope = revisionScope
  }
}

const REGISTRY_SCOPE_RE = /^win:(-?\d+):g:(\d+):tab:([\s\S]+)$/

/**
 * Authoritative main-process lifecycle registry binding write scopes to
 * `(windowId, windowGeneration, tabId)`. Closed windows are retired in O(1)
 * memory by dropping their active generation so reused OS window IDs or
 * per-renderer `mt-0` counters can never collide with or resurrect prior writes.
 */
export class DocumentWriteScopeRegistry {
  private _nextGeneration = 1
  private readonly _activeWindows = new Map<number, number>()
  private readonly _retiredTabsByWindow = new Map<number, Set<string>>()

  private _getOrCreateGeneration(windowId: number): number {
    let gen = this._activeWindows.get(windowId)
    if (gen === undefined) {
      gen = this._nextGeneration++
      this._activeWindows.set(windowId, gen)
    }
    return gen
  }

  getScope(windowId: number, tabId: string): string {
    const gen = this._getOrCreateGeneration(windowId)
    return `win:${windowId}:g:${gen}:tab:${tabId}`
  }

  retireTab(windowId: number, tabId: string): string {
    const gen = this._getOrCreateGeneration(windowId)
    let retiredTabs = this._retiredTabsByWindow.get(windowId)
    if (!retiredTabs) {
      retiredTabs = new Set<string>()
      this._retiredTabsByWindow.set(windowId, retiredTabs)
    }
    retiredTabs.add(tabId)
    return `win:${windowId}:g:${gen}:tab:${tabId}`
  }

  retireWindow(windowId: number): string | null {
    const gen = this._activeWindows.get(windowId)
    if (gen === undefined) return null
    this._activeWindows.delete(windowId)
    this._retiredTabsByWindow.delete(windowId)
    return `win:${windowId}:g:${gen}:`
  }

  isScopeRetired(scope: string): boolean {
    const match = REGISTRY_SCOPE_RE.exec(scope)
    if (!match) return false
    const windowId = Number(match[1])
    const gen = Number(match[2])
    const tabId = match[3]
    if (this._activeWindows.get(windowId) !== gen) return true
    return this._retiredTabsByWindow.get(windowId)?.has(tabId) ?? false
  }

  dispose(): void {
    this._activeWindows.clear()
    this._retiredTabsByWindow.clear()
  }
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
}

const getPathKey = (pathname: string): string =>
  canonicalizeFsPath(pathname)

const skippedResult = (
  revision?: number,
  superseded = false,
  retired = false
): DocumentWriteResult => ({
  written: false,
  skipped: true,
  revision,
  ...(superseded ? { superseded: true } : {}),
  ...(retired ? { retired: true } : {})
})

export interface DocumentWriteQueueOptions {
  maxTrackedPaths?: number
  maxScopesPerPath?: number
  maxRetiredScopesPerPath?: number
  isScopeRetired?: (pathname: string, revisionScope: string) => boolean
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
 * from within a given `revisionScope`; an already-written, superseded, or
 * retired scope write is skipped before executing.
 */
export class DocumentWriteQueue {
  private readonly _entries = new Map<string, WriteEntry>()
  private readonly _lastWrittenRevisions = new Map<string, Map<string | undefined, number>>()
  private readonly _retiredScopes = new Map<string, Set<string>>()
  private readonly _maxTrackedPaths: number
  private readonly _maxScopesPerPath: number
  private readonly _maxRetiredScopesPerPath: number
  private readonly _hasExplicitTrackedPathCap: boolean
  private readonly _hasExplicitScopeCap: boolean
  private readonly _externalIsScopeRetired?: (pathname: string, revisionScope: string) => boolean

  constructor(options: DocumentWriteQueueOptions = {}) {
    this._hasExplicitTrackedPathCap = options.maxTrackedPaths !== undefined
    this._hasExplicitScopeCap = options.maxScopesPerPath !== undefined
    this._maxTrackedPaths = options.maxTrackedPaths ?? DEFAULT_MAX_TRACKED_PATHS
    this._maxScopesPerPath = options.maxScopesPerPath ?? DEFAULT_MAX_SCOPES_PER_PATH
    this._maxRetiredScopesPerPath =
      options.maxRetiredScopesPerPath ?? DEFAULT_MAX_RETIRED_SCOPES_PER_PATH
    this._externalIsScopeRetired = options.isScopeRetired
  }

  isScopeRetired(pathname: string, revisionScope: string): boolean {
    if (!revisionScope) return false
    const key = getPathKey(pathname)
    return this._isScopeRetiredByKey(key, revisionScope)
  }

  enqueue(request: DocumentWriteRequest): Promise<DocumentWriteResult> {
    const key = getPathKey(request.pathname)
    const { revision, revisionScope } = request
    if (
      revisionScope !== undefined &&
      this._isScopeRetiredByKey(key, revisionScope)
    ) {
      return Promise.resolve(skippedResult(revision, true, true))
    }

    const existingEntry = this._entries.get(key)

    if (revision !== undefined) {
      const lastWritten = this._lastWrittenRevisions.get(key)?.get(revisionScope)
      if (lastWritten !== undefined && revision <= lastWritten) {
        return Promise.resolve(
          skippedResult(revision, revision < lastWritten)
        )
      }

      if (existingEntry) {
        const running = existingEntry.running
        if (running && running.revision !== undefined && running.revisionScope === revisionScope) {
          if (revision === running.revision) {
            return this._join(running)
          }
          if (revision < running.revision) {
            return Promise.resolve(skippedResult(revision, true))
          }
        }

        for (let i = existingEntry.pending.length - 1; i >= 0; i -= 1) {
          const pendingTask = existingEntry.pending[i]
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
          if (i === existingEntry.pending.length - 1) {
            const task: WriteTask = {
              revision,
              revisionScope,
              write: request.write,
              waiters: pendingTask.waiters
            }
            existingEntry.pending[i] = task
            const result = this._join(task)
            if (!existingEntry.running) void this._drain(key, existingEntry)
            return result
          }
          break
        }
      }
    }

    let entry = existingEntry
    if (!entry) {
      entry = {
        running: null,
        pending: []
      }
      this._entries.set(key, entry)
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
    this._cancelPending(key, (scope) => scope === revisionScope)
    this._deleteLastWritten(key, (scope) => scope === revisionScope)
    if (!this._externalIsScopeRetired?.(key, revisionScope)) {
      const retired = this._retiredScopes.get(key) ?? new Set<string>()
      addLru(retired, revisionScope, this._maxRetiredScopesPerPath)
      setLru(this._retiredScopes, key, retired, this._maxTrackedPaths)
    }
  }

  retireScopeEverywhere(revisionScope: string): void {
    if (!revisionScope) return
    for (const key of [...this._entries.keys()]) {
      this._cancelPending(key, (scope) => scope === revisionScope)
    }
    for (const key of [...this._lastWrittenRevisions.keys()]) {
      this._deleteLastWritten(key, (scope) => scope === revisionScope)
    }
  }

  retireWindow(windowScopePrefix: string): void {
    if (!windowScopePrefix) return
    const matchesWindow = (scope: string | undefined): boolean =>
      scope !== undefined && scope.startsWith(windowScopePrefix)

    for (const key of [...this._entries.keys()]) {
      this._cancelPending(key, matchesWindow)
    }
    for (const key of [...this._lastWrittenRevisions.keys()]) {
      this._deleteLastWritten(key, matchesWindow)
    }
    for (const [key, retired] of [...this._retiredScopes.entries()]) {
      for (const scope of [...retired]) {
        if (matchesWindow(scope)) retired.delete(scope)
      }
      if (retired.size === 0) {
        this._retiredScopes.delete(key)
      }
    }
  }

  dispose(): void {
    this._entries.clear()
    this._lastWrittenRevisions.clear()
    this._retiredScopes.clear()
  }

  private _isScopeRetiredByKey(key: string, revisionScope: string): boolean {
    if (this._externalIsScopeRetired?.(key, revisionScope)) return true
    return this._retiredScopes.get(key)?.has(revisionScope) ?? false
  }

  private _cancelPending(
    key: string,
    predicate: (scope: string | undefined) => boolean
  ): void {
    const entry = this._entries.get(key)
    if (!entry) return
    const remaining: WriteTask[] = []
    for (const task of entry.pending) {
      if (predicate(task.revisionScope)) {
        const result = skippedResult(task.revision, true, true)
        task.waiters.forEach(({ resolve }) => resolve(result))
      } else {
        remaining.push(task)
      }
    }
    entry.pending = remaining
    if (!entry.running && entry.pending.length === 0) {
      this._entries.delete(key)
    }
  }

  private _deleteLastWritten(
    key: string,
    predicate: (scope: string | undefined) => boolean
  ): void {
    const byScope = this._lastWrittenRevisions.get(key)
    if (!byScope) return
    for (const scope of [...byScope.keys()]) {
      if (predicate(scope)) byScope.delete(scope)
    }
    if (byScope.size === 0) {
      this._lastWrittenRevisions.delete(key)
    }
  }

  private _recordLastWritten(key: string, revisionScope: string | undefined, revision: number): void {
    const byScope = this._lastWrittenRevisions.get(key) ?? new Map<string | undefined, number>()
    const previous = byScope.get(revisionScope)
    const nextRev = previous === undefined || revision > previous ? revision : previous

    if (this._externalIsScopeRetired) {
      for (const scope of [...byScope.keys()]) {
        if (scope !== undefined && this._externalIsScopeRetired(key, scope)) {
          byScope.delete(scope)
        }
      }
      if (this._hasExplicitScopeCap) {
        setLru(byScope, revisionScope, nextRev, this._maxScopesPerPath)
      } else {
        byScope.set(revisionScope, nextRev)
      }
      if (this._hasExplicitTrackedPathCap) {
        setLru(this._lastWrittenRevisions, key, byScope, this._maxTrackedPaths)
      } else {
        this._lastWrittenRevisions.set(key, byScope)
      }
      return
    }

    setLru(byScope, revisionScope, nextRev, this._maxScopesPerPath)
    setLru(this._lastWrittenRevisions, key, byScope, this._maxTrackedPaths)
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
      if (
        task.revisionScope !== undefined &&
        this._isScopeRetiredByKey(key, task.revisionScope)
      ) {
        const result = skippedResult(task.revision, true, true)
        task.waiters.forEach(({ resolve }) => resolve(result))
        entry.running = entry.pending.shift() ?? null
        continue
      }

      try {
        await task.write()
        const retiredMidWrite =
          task.revisionScope !== undefined &&
          this._isScopeRetiredByKey(key, task.revisionScope)
        if (task.revision !== undefined && !retiredMidWrite) {
          this._recordLastWritten(key, task.revisionScope, task.revision)
        }
        const result: DocumentWriteResult = {
          written: true,
          skipped: false,
          revision: task.revision
        }
        task.waiters.forEach(({ resolve }) => resolve(result))
      } catch (error) {
        if (error instanceof WriteScopeRetiredError) {
          const result = skippedResult(task.revision, true, true)
          task.waiters.forEach(({ resolve }) => resolve(result))
        } else {
          task.waiters.forEach(({ reject }) => reject(error))
        }
      }

      entry.running = entry.pending.shift() ?? null
    }

    if (!entry.running && entry.pending.length === 0) {
      this._entries.delete(key)
    }
  }
}
