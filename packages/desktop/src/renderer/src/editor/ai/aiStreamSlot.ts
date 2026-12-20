import {
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  AI_STREAM_IDLE_GC_MS,
  AI_STREAM_MAX_BUFFER_BYTES,
  AI_STREAM_MAX_CONCURRENT_SLOTS,
  type AiBridgeErrorCode,
  type AiStreamAnchor,
  type ProposalActor,
  type StructuredWriteEnvelope
} from './types'

export {
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  AI_STREAM_IDLE_GC_MS,
  AI_STREAM_MAX_BUFFER_BYTES,
  AI_STREAM_MAX_CONCURRENT_SLOTS
}

const textEncoder = new TextEncoder()

export class AiStreamSlotError extends Error {
  readonly code: AiBridgeErrorCode

  constructor(code: AiBridgeErrorCode, message: string) {
    super(message)
    this.name = 'AiStreamSlotError'
    this.code = code
  }
}

export interface StreamOverlayHandle {
  update(text: string): void
  unmount(): void
}

export interface StreamHighlightAdapter {
  set(
    namespace: typeof AI_STREAM_HIGHLIGHT_NAMESPACE,
    docId: string,
    streamId: string,
    anchor: AiStreamAnchor
  ): void
  clear(
    namespace: typeof AI_STREAM_HIGHLIGHT_NAMESPACE,
    docId: string,
    streamId: string
  ): void
}

export interface AiStreamStartParams {
  readonly docId: string
  readonly streamId?: string
  readonly anchor: AiStreamAnchor
  readonly requestId?: string
  readonly baseFingerprint?: string
  readonly actor?: ProposalActor
}

export interface AiStreamChunkParams {
  readonly seq: number
  readonly text: string
}

export interface AiStreamFinishResult {
  readonly streamId: string
  readonly docId: string
  readonly text: string
  readonly byteLength: number
  readonly chunkCount: number
  readonly envelope: StructuredWriteEnvelope
}

export interface AiStreamSlotManagerOptions {
  readonly overlayRoot?: HTMLElement | null
  readonly mountOverlay?: (
    docId: string,
    streamId: string,
    anchor: AiStreamAnchor
  ) => StreamOverlayHandle
  readonly highlightAdapter?: StreamHighlightAdapter
  readonly raf?: (cb: (ts: number) => void) => number
  readonly cancelRaf?: (id: number) => void
  readonly now?: () => number
  readonly setTimer?: (fn: () => void, ms: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
  readonly maxConcurrentSlots?: number
  readonly maxBufferBytes?: number
  readonly idleTimeoutMs?: number
  readonly onIdleGc?: (streamId: string, docId: string) => void
  readonly onAbort?: (streamId: string, docId: string, reason?: string) => void
}

interface InternalSlotState {
  readonly streamId: string
  readonly docId: string
  readonly anchor: AiStreamAnchor
  readonly requestId: string
  readonly baseFingerprint: string
  readonly chunks: Map<number, string>
  totalBytes: number
  dirty: boolean
  rafId: number | null
  idleTimer: unknown
  lastActivityAt: number
  closed: boolean
  readonly overlay: StreamOverlayHandle
}

function createNoopOverlay(): StreamOverlayHandle {
  return { update() {}, unmount() {} }
}

function createDefaultDomOverlay(
  overlayRoot: HTMLElement | null | undefined,
  docId: string,
  streamId: string,
  anchor: AiStreamAnchor
): StreamOverlayHandle {
  if (!overlayRoot || typeof overlayRoot.ownerDocument?.createElement !== 'function') {
    return createNoopOverlay()
  }
  const el = overlayRoot.ownerDocument.createElement('div')
  el.setAttribute('data-ai-stream-slot', streamId)
  el.setAttribute('data-ai-stream-doc', docId)
  el.setAttribute('data-ai-stream-block', String(anchor.blockIndex))
  el.setAttribute('data-ai-highlight-namespace', AI_STREAM_HIGHLIGHT_NAMESPACE)
  el.setAttribute('aria-live', 'polite')
  overlayRoot.appendChild(el)
  return {
    update(text: string) {
      el.textContent = text
    },
    unmount() {
      el.textContent = ''
      el.remove()
    }
  }
}

function createTrackingHighlightAdapter(): StreamHighlightAdapter & {
  getCount(docId?: string): number
} {
  const entries = new Map<string, Set<string>>()

  const syncCssRegistry = (): void => {
    const g = globalThis as unknown as {
      CSS?: { highlights?: { delete(name: string): void } }
    }
    const registry = g.CSS?.highlights
    if (!registry || typeof registry.delete !== 'function') return
    if (entries.size === 0) {
      registry.delete(AI_STREAM_HIGHLIGHT_NAMESPACE)
    }
  }

  return {
    set(_namespace, docId, streamId) {
      let set = entries.get(docId)
      if (!set) {
        set = new Set()
        entries.set(docId, set)
      }
      set.add(streamId)
    },
    clear(_namespace, docId, streamId) {
      const set = entries.get(docId)
      if (!set) return
      set.delete(streamId)
      if (set.size === 0) entries.delete(docId)
      syncCssRegistry()
    },
    getCount(docId?: string): number {
      if (docId !== undefined) return entries.get(docId)?.size ?? 0
      let total = 0
      for (const set of entries.values()) total += set.size
      return total
    }
  }
}

function assembleChunks(chunks: Map<number, string>): string {
  if (chunks.size === 0) return ''
  const seqs = Array.from(chunks.keys()).sort((a, b) => a - b)
  const parts: string[] = new Array(seqs.length)
  for (let i = 0; i < seqs.length; i++) {
    parts[i] = chunks.get(seqs[i]) ?? ''
  }
  return parts.join('')
}

/**
 * Isolated per-document `rAF` streaming slot manager (protocol 3.4).
 *
 * Strictly forbids per-token writes to `PieceBTree` / `BlockIndexTree` / `TransactionHistory`.
 * Chunks coalesce into at most one `requestAnimationFrame` update per frame onto an isolated
 * overlay DOM element, marked via the `plugin:ai-bridge:stream` highlight namespace.
 */
export class AiStreamSlotManager {
  private readonly slots = new Map<string, InternalSlotState>()
  private readonly docSlots = new Map<string, Set<string>>()
  private readonly maxConcurrentSlots: number
  private readonly maxBufferBytes: number
  private readonly idleTimeoutMs: number
  private readonly mountOverlay: (
    docId: string,
    streamId: string,
    anchor: AiStreamAnchor
  ) => StreamOverlayHandle

  private readonly highlightAdapter: StreamHighlightAdapter
  private readonly trackingHighlight: ReturnType<typeof createTrackingHighlightAdapter> | null
  private readonly raf: (cb: (ts: number) => void) => number
  private readonly cancelRaf: (id: number) => void
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private readonly onIdleGc?: (streamId: string, docId: string) => void
  private readonly onAbort?: (streamId: string, docId: string, reason?: string) => void
  private nextId = 1

  constructor(options: AiStreamSlotManagerOptions = {}) {
    this.maxConcurrentSlots = options.maxConcurrentSlots ?? AI_STREAM_MAX_CONCURRENT_SLOTS
    this.maxBufferBytes = options.maxBufferBytes ?? AI_STREAM_MAX_BUFFER_BYTES
    this.idleTimeoutMs = options.idleTimeoutMs ?? AI_STREAM_IDLE_GC_MS
    this.mountOverlay =
      options.mountOverlay ??
      ((docId, streamId, anchor) =>
        createDefaultDomOverlay(options.overlayRoot, docId, streamId, anchor))
    if (options.highlightAdapter) {
      this.highlightAdapter = options.highlightAdapter
      this.trackingHighlight = null
    } else {
      const tracker = createTrackingHighlightAdapter()
      this.highlightAdapter = tracker
      this.trackingHighlight = tracker
    }
    this.raf =
      options.raf ??
      ((cb) => {
        if (typeof globalThis.requestAnimationFrame === 'function') {
          return globalThis.requestAnimationFrame(cb)
        }
        return globalThis.setTimeout(() => cb(this.now()), 16) as unknown as number
      })
    this.cancelRaf =
      options.cancelRaf ??
      ((id) => {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(id)
          return
        }
        globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>)
      })
    this.now = options.now ?? (() => Date.now())
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
    this.clearTimer =
      options.clearTimer ?? ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.onIdleGc = options.onIdleGc
    this.onAbort = options.onAbort
  }

  start(params: AiStreamStartParams): string {
    const { docId, anchor } = params
    const existingSet = this.docSlots.get(docId)
    if (existingSet && existingSet.size >= this.maxConcurrentSlots) {
      throw new AiStreamSlotError(
        'SLOT_LIMIT_EXCEEDED',
        `Document "${docId}" already has ${existingSet.size} active AI stream slots (max ${this.maxConcurrentSlots}).`
      )
    }

    const streamId = params.streamId ?? `ai-stream-${this.nextId++}`
    if (this.slots.has(streamId)) {
      throw new AiStreamSlotError(
        'SLOT_LIMIT_EXCEEDED',
        `AI stream slot "${streamId}" is already active.`
      )
    }

    const overlay = this.mountOverlay(docId, streamId, anchor)
    const slot: InternalSlotState = {
      streamId,
      docId,
      anchor,
      requestId: params.requestId ?? streamId,
      baseFingerprint: params.baseFingerprint ?? '',
      chunks: new Map(),
      totalBytes: 0,
      dirty: false,
      rafId: null,
      idleTimer: null,
      lastActivityAt: this.now(),
      closed: false,
      overlay
    }

    this.slots.set(streamId, slot)
    if (existingSet) {
      existingSet.add(streamId)
    } else {
      this.docSlots.set(docId, new Set([streamId]))
    }

    this.highlightAdapter.set(AI_STREAM_HIGHLIGHT_NAMESPACE, docId, streamId, anchor)
    this.armIdleTimer(slot)
    return streamId
  }

  chunk(streamId: string, params: AiStreamChunkParams): void {
    const slot = this.getActiveSlot(streamId)
    const { seq, text } = params

    if (!Number.isInteger(seq) || seq < 0 || slot.chunks.has(seq)) {
      throw new AiStreamSlotError(
        'INVALID_SEQUENCE',
        `Invalid or duplicate chunk sequence ${String(seq)} for AI stream "${streamId}".`
      )
    }

    const chunkBytes = textEncoder.encode(text).byteLength
    if (slot.totalBytes + chunkBytes > this.maxBufferBytes) {
      throw new AiStreamSlotError(
        'BUFFER_LIMIT_EXCEEDED',
        `AI stream "${streamId}" exceeded max buffer cap (${this.maxBufferBytes} bytes).`
      )
    }

    slot.chunks.set(seq, text)
    slot.totalBytes += chunkBytes
    slot.lastActivityAt = this.now()
    slot.dirty = true
    this.armIdleTimer(slot)
    this.scheduleFrame(slot)
  }

  finish(streamId: string): AiStreamFinishResult {
    const slot = this.getActiveSlot(streamId)
    const text = assembleChunks(slot.chunks)
    const byteLength = slot.totalBytes
    const chunkCount = slot.chunks.size
    const envelope: StructuredWriteEnvelope = {
      requestId: slot.requestId,
      baseFingerprint: slot.baseFingerprint,
      anchor: slot.anchor,
      payload: {
        kind: 'replace-range',
        text
      }
    }

    this.teardownSlot(slot)
    return {
      streamId: slot.streamId,
      docId: slot.docId,
      text,
      byteLength,
      chunkCount,
      envelope
    }
  }

  abort(streamId: string, reason?: string): void {
    const slot = this.slots.get(streamId)
    if (!slot || slot.closed) return
    this.teardownSlot(slot)
    this.onAbort?.(slot.streamId, slot.docId, reason)
  }

  getActiveCount(docId?: string): number {
    if (docId !== undefined) return this.docSlots.get(docId)?.size ?? 0
    return this.slots.size
  }

  getActiveHighlightCount(docId?: string): number {
    return this.trackingHighlight ? this.trackingHighlight.getCount(docId) : this.getActiveCount(docId)
  }

  dispose(): void {
    for (const streamId of Array.from(this.slots.keys())) {
      this.abort(streamId, 'dispose')
    }
  }

  private getActiveSlot(streamId: string): InternalSlotState {
    const slot = this.slots.get(streamId)
    if (!slot) {
      throw new AiStreamSlotError('SLOT_NOT_FOUND', `AI stream slot "${streamId}" not found.`)
    }
    if (slot.closed) {
      throw new AiStreamSlotError('SLOT_CLOSED', `AI stream slot "${streamId}" is already closed.`)
    }
    return slot
  }

  private armIdleTimer(slot: InternalSlotState): void {
    if (slot.idleTimer !== null) {
      this.clearTimer(slot.idleTimer)
      slot.idleTimer = null
    }
    slot.idleTimer = this.setTimer(() => {
      if (slot.closed) return
      const { streamId, docId } = slot
      this.teardownSlot(slot)
      this.onIdleGc?.(streamId, docId)
    }, this.idleTimeoutMs)
  }

  private scheduleFrame(slot: InternalSlotState): void {
    if (slot.rafId !== null) return
    slot.rafId = this.raf(() => {
      slot.rafId = null
      if (slot.closed || !slot.dirty) return
      slot.dirty = false
      slot.overlay.update(assembleChunks(slot.chunks))
    })
  }

  private teardownSlot(slot: InternalSlotState): void {
    slot.closed = true
    if (slot.rafId !== null) {
      this.cancelRaf(slot.rafId)
      slot.rafId = null
    }
    if (slot.idleTimer !== null) {
      this.clearTimer(slot.idleTimer)
      slot.idleTimer = null
    }
    slot.chunks.clear()
    slot.totalBytes = 0
    slot.dirty = false
    slot.overlay.unmount()
    this.highlightAdapter.clear(AI_STREAM_HIGHLIGHT_NAMESPACE, slot.docId, slot.streamId)
    this.slots.delete(slot.streamId)
    const set = this.docSlots.get(slot.docId)
    if (set) {
      set.delete(slot.streamId)
      if (set.size === 0) this.docSlots.delete(slot.docId)
    }
  }
}
