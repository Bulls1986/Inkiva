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

interface LastWrittenRevision {
  revision: number
  scope?: string
}

interface WriteEntry {
  running: WriteTask | null
  pending: WriteTask[]
  lastWritten?: LastWrittenRevision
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
  private readonly _lastWrittenRevisions = new Map<string, LastWrittenRevision>()

  enqueue(request: DocumentWriteRequest): Promise<DocumentWriteResult> {
    const key = getPathKey(request.pathname)
    let entry = this._entries.get(key)
    if (!entry) {
      entry = {
        running: null,
        pending: [],
        lastWritten: this._lastWrittenRevisions.get(key)
      }
      this._entries.set(key, entry)
    }

    const { revision, revisionScope } = request
    if (revision !== undefined) {
      if (
        entry.lastWritten !== undefined &&
        entry.lastWritten.scope === revisionScope &&
        revision <= entry.lastWritten.revision
      ) {
        return Promise.resolve(
          skippedResult(revision, revision < entry.lastWritten.revision)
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

      const pendingRevisionIndex = entry.pending.findIndex(
        (task) => task.revision !== undefined && task.revisionScope === revisionScope
      )
      if (pendingRevisionIndex !== -1) {
        const pendingTask = entry.pending[pendingRevisionIndex]
        const pendingRevision = pendingTask.revision
        if (pendingTask.revision === revision) {
          return this._join(pendingTask)
        }
        if (pendingRevision !== undefined && pendingRevision > revision) {
          return Promise.resolve(skippedResult(revision, true))
        }

        // A newer snapshot supersedes a queued older snapshot. Keep callers
        // waiting on the replaced task attached to the newer write.
        const task: WriteTask = {
          revision,
          revisionScope,
          write: request.write,
          waiters: pendingTask.waiters
        }
        entry.pending[pendingRevisionIndex] = task
        const result = this._join(task)
        if (!entry.running) void this._drain(key, entry)
        return result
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
        if (task.revision === undefined) {
          entry.lastWritten = undefined
          this._lastWrittenRevisions.delete(key)
        } else {
          const next: LastWrittenRevision = { revision: task.revision, scope: task.revisionScope }
          entry.lastWritten = next
          this._lastWrittenRevisions.set(key, next)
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
