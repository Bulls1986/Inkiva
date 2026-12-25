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

/**
 * Serializes writes per document while allowing different documents to write
 * concurrently. A revision identifies the dirty snapshot that a write came
 * from within a given `revisionScope`; an already-written or superseded
 * revision in the same scope is not written again.
 */
export class DocumentWriteQueue {
  private readonly _entries = new Map<string, WriteEntry>()
  private readonly _lastWrittenRevisions = new Map<string, Map<string | undefined, number>>()

  enqueue(request: DocumentWriteRequest): Promise<DocumentWriteResult> {
    const key = getPathKey(request.pathname)
    let entry = this._entries.get(key)
    if (!entry) {
      entry = {
        running: null,
        pending: [],
        lastWrittenByScope: this._lastWrittenRevisions.get(key)
      }
      this._entries.set(key, entry)
    }

    const { revision, revisionScope } = request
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

  dispose(): void {
    this._entries.clear()
    this._lastWrittenRevisions.clear()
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
            this._lastWrittenRevisions.set(key, byScope)
          }
          entry.lastWrittenByScope = byScope
          const previous = byScope.get(task.revisionScope)
          if (previous === undefined || task.revision > previous) {
            byScope.set(task.revisionScope, task.revision)
          }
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
