import DiffWorker from './diffWorker?worker'
import type { DiffWorkerResponse } from './diffWorker'
import { computeLineDiff, type DiffResult } from './lineDiffEngine'

export interface DiffWorkerLike {
  postMessage: (message: unknown) => void
  terminate: () => void
  addEventListener: (type: 'message' | 'error', listener: (event: unknown) => void) => void
  removeEventListener: (type: 'message' | 'error', listener: (event: unknown) => void) => void
}

/**
 * Runs line diff computation in a dedicated Web Worker with latest-wins
 * request sequencing so large 50K+ document comparisons stay off the main thread.
 */
export class DiffWorkerClient {
  private readonly workerFactory?: () => DiffWorkerLike
  private worker: DiffWorkerLike | null = null
  private nextRequestId = 0
  private latestRequestId = 0
  private disposed = false
  private readonly pending = new Map<
    number,
    { resolve: (result: DiffResult | null) => void; reject: (error: Error) => void }
  >()

  private messageListener: ((event: unknown) => void) | null = null
  private errorListener: ((event: unknown) => void) | null = null

  constructor(workerFactory?: () => DiffWorkerLike) {
    this.workerFactory = workerFactory
  }

  compute(oldText: string, newText: string): Promise<DiffResult | null> {
    if (this.disposed) return Promise.resolve(null)

    const requestId = ++this.nextRequestId
    this.latestRequestId = requestId

    // Supersede any in-flight older diff comparison immediately.
    for (const [pendingId, entry] of this.pending) {
      if (pendingId !== requestId) {
        this.pending.delete(pendingId)
        entry.resolve(null)
      }
    }

    const worker = this.ensureWorker()
    if (!worker) {
      return Promise.resolve().then(() => {
        if (this.disposed || requestId !== this.latestRequestId) return null
        return computeLineDiff(oldText, newText)
      })
    }

    return new Promise<DiffResult | null>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject })
      worker.postMessage({ requestId, oldText, newText })
    })
  }

  dispose(): void {
    this.disposed = true
    this.latestRequestId += 1
    for (const entry of this.pending.values()) entry.resolve(null)
    this.pending.clear()
    if (this.worker) {
      if (this.messageListener) this.worker.removeEventListener('message', this.messageListener)
      if (this.errorListener) this.worker.removeEventListener('error', this.errorListener)
      this.worker.terminate()
      this.worker = null
    }
    this.messageListener = null
    this.errorListener = null
  }

  private ensureWorker(): DiffWorkerLike | null {
    if (this.worker) return this.worker
    if (!this.workerFactory && typeof Worker === 'undefined') return null

    const worker = this.workerFactory
      ? this.workerFactory()
      : (new DiffWorker() as unknown as DiffWorkerLike)

    this.messageListener = (event: unknown) => {
      const payload = (event as { data?: DiffWorkerResponse } | null)?.data
      if (!payload || typeof payload.requestId !== 'number') return
      const entry = this.pending.get(payload.requestId)
      if (!entry) return
      this.pending.delete(payload.requestId)

      if (this.disposed || payload.requestId !== this.latestRequestId) {
        entry.resolve(null)
        return
      }
      if (payload.error) {
        entry.reject(new Error(payload.error))
        return
      }
      entry.resolve(payload.result ?? null)
    }

    this.errorListener = (event: unknown) => {
      const message =
        (event as { message?: unknown } | null)?.message &&
        typeof (event as { message: unknown }).message === 'string'
          ? (event as { message: string }).message
          : 'Diff worker execution failed'
      const entries = [...this.pending.values()]
      this.pending.clear()
      for (const entry of entries) entry.reject(new Error(message))
    }

    worker.addEventListener('message', this.messageListener)
    worker.addEventListener('error', this.errorListener)
    this.worker = worker
    return worker
  }
}
