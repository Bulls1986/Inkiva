import type { SaveOptions } from '@shared/types/files'

export interface AutosaveRequest {
  id: string
  revision: number
  filename: string
  pathname: string
  markdown: string
  options: SaveOptions
  defaultPath?: string
  trigger?: 'autosave' | 'manual'
  windowGeneration?: number
  tabInstanceId?: string
  requestId?: string
  basePathOpSeq?: number
}

export interface AutosaveAck {
  request: AutosaveRequest
  success: boolean
  isLatest: boolean
  error?: unknown
}

type TimerHandle = ReturnType<typeof setTimeout>
type SetTimer = (handler: () => void, timeout: number) => TimerHandle
type ClearTimer = (timer: TimerHandle) => void

interface QueueEntry {
  latestRevision: number
  pending: AutosaveRequest | null
  inFlight: AutosaveRequest | null
  timer: TimerHandle | null
}

export interface AutosaveQueueOptions {
  send: (request: AutosaveRequest) => void
  onDiscard?: (request: AutosaveRequest) => void
  setTimeout?: SetTimer
  clearTimeout?: ClearTimer
}

/**
 * Per-document debounce + single-flight autosave queue. New dirty revisions
 * replace pending work, but never start while an older write is in flight.
 */
export class AutosaveQueue {
  private readonly send: (request: AutosaveRequest) => void
  private readonly onDiscard?: (request: AutosaveRequest) => void
  private readonly setTimer: SetTimer
  private readonly clearTimer: ClearTimer
  private readonly entries = new Map<string, QueueEntry>()

  constructor(options: AutosaveQueueOptions) {
    this.send = options.send
    this.onDiscard = options.onDiscard
    this.setTimer = options.setTimeout ?? ((handler, timeout) => setTimeout(handler, timeout))
    this.clearTimer = options.clearTimeout ?? ((timer) => clearTimeout(timer))
  }

  schedule(request: AutosaveRequest, delayMs: number): void {
    if (!request.id || !request.pathname) return
    let entry = this.entries.get(request.id)
    if (!entry) {
      entry = {
        latestRevision: request.revision,
        pending: null,
        inFlight: null,
        timer: null
      }
      this.entries.set(request.id, entry)
    }

    entry.latestRevision = Math.max(entry.latestRevision, request.revision)
    if (entry.pending !== null) {
      this.onDiscard?.(entry.pending)
    }
    entry.pending = request
    if (entry.timer !== null) this.clearTimer(entry.timer)
    entry.timer = this.setTimer(() => {
      entry!.timer = null
      this.drain(request.id)
    }, delayMs)
  }

  flush(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.timer !== null) {
      this.clearTimer(entry.timer)
      entry.timer = null
    }
    this.drain(id)
  }

  hasWork(id: string): boolean {
    return this.entries.has(id)
  }

  peekInFlight(id: string): AutosaveRequest | null {
    return this.entries.get(id)?.inFlight ?? null
  }

  /**
   * Cancel a queued pending write whose target pathname no longer matches the
   * tab's committed pathname, returning it so the caller can retarget the
   * latest document content to the new path.
   */
  cancelPendingForPathChange(id: string, newPathname: string): AutosaveRequest | null {
    const entry = this.entries.get(id)
    if (!entry?.pending || entry.pending.pathname === newPathname) return null
    if (entry.timer !== null) {
      this.clearTimer(entry.timer)
      entry.timer = null
    }
    const canceled = entry.pending
    entry.pending = null
    this.onDiscard?.(canceled)
    if (entry.inFlight === null) {
      this.entries.delete(id)
    }
    return canceled
  }

  /**
   * Release an in-flight write whose target pathname was superseded by a
   * committed Save As / Rename / Move so subsequent saves to the new path
   * are never blocked waiting behind the obsolete path's IPC receipt.
   */
  supersedeInFlight(id: string, expectedRequestId?: string): AutosaveRequest | null {
    const entry = this.entries.get(id)
    if (!entry?.inFlight) return null
    if (expectedRequestId !== undefined && entry.inFlight.requestId !== expectedRequestId) {
      return null
    }
    const superseded = entry.inFlight
    entry.inFlight = null
    this.onDiscard?.(superseded)
    if (entry.pending === null && entry.timer === null) {
      this.entries.delete(id)
    }
    return superseded
  }

  acknowledge(id: string, revision?: number, error?: unknown, requestId?: string): AutosaveAck | null {
    const entry = this.entries.get(id)
    if (!entry?.inFlight) return null
    if (revision !== undefined && entry.inFlight.revision !== revision) return null
    if (
      entry.inFlight.requestId !== undefined &&
      (typeof requestId !== 'string' || entry.inFlight.requestId !== requestId)
    ) {
      return null
    }

    const request = entry.inFlight
    entry.inFlight = null
    const result: AutosaveAck = {
      request,
      success: error == null,
      isLatest: request.revision === entry.latestRevision && entry.pending === null,
      ...(error == null ? {} : { error })
    }

    if (entry.pending === null && entry.timer === null) {
      this.entries.delete(id)
    } else if (entry.timer === null) {
      this.drain(id)
    }
    return result
  }

  cancel(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.timer !== null) this.clearTimer(entry.timer)
    entry.timer = null
    if (entry.pending !== null) {
      const discarded = entry.pending
      entry.pending = null
      this.onDiscard?.(discarded)
    }
    if (entry.inFlight === null) this.entries.delete(id)
  }

  /**
   * Cancel queued pending work only when it belongs to the same tab instance
   * and is not a newer explicit manual save.
   */
  cancelPendingForRetiredReceipt(id: string, tabInstanceId?: string, requestId?: string): void {
    const entry = this.entries.get(id)
    if (!entry?.pending) return
    if (tabInstanceId !== undefined && entry.pending.tabInstanceId !== tabInstanceId) return
    if (
      entry.pending.requestId !== undefined &&
      (typeof requestId !== 'string' || entry.pending.requestId !== requestId)
    ) {
      return
    }
    if (entry.pending.trigger === 'manual' && entry.inFlight?.requestId !== entry.pending.requestId) {
      return
    }
    this.cancel(id)
  }

  /**
   * Drop queued background autosave work without discarding an explicit
   * user-triggered manual save waiting behind an in-flight write.
   */
  cancelPendingAutosave(id: string): void {
    const entry = this.entries.get(id)
    if (entry?.pending && entry.pending.trigger !== 'manual') {
      this.cancel(id)
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer !== null) this.clearTimer(entry.timer)
    }
    this.entries.clear()
  }

  private drain(id: string): void {
    const entry = this.entries.get(id)
    if (!entry || entry.inFlight || entry.pending === null) return

    const request = entry.pending
    entry.pending = null
    entry.inFlight = request
    try {
      this.send(request)
    } catch (error) {
      // IPC send is normally asynchronous and non-throwing. If the renderer
      // is already tearing down, settle the queue locally so it cannot remain
      // permanently blocked behind a failed dispatch.
      this.acknowledge(id, request.revision, error, request.requestId)
      this.onDiscard?.(request)
    }
  }
}
