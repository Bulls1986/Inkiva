import {
  AI_BRIDGE_MAX_PAYLOAD_BYTES,
  AI_BRIDGE_PROTOCOL_VERSION,
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  AI_STREAM_IDLE_GC_MS,
  AI_STREAM_MAX_CONCURRENT_PER_DOC,
  type BlockAnchor,
  type BridgeActor,
  type HighlightDecorationRange,
  type Sha256Digest,
  type StructuredWriteEnvelope,
  type StructuredWriteOp
} from '@inkiva/inkivaya'

export {
  AI_BRIDGE_MAX_PAYLOAD_BYTES,
  AI_BRIDGE_PROTOCOL_VERSION,
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  AI_STREAM_IDLE_GC_MS,
  AI_STREAM_MAX_CONCURRENT_PER_DOC
}

export type AiStreamSlotErrorCode =
  | 'BUFFER_LIMIT_EXCEEDED'
  | 'SLOT_LIMIT_EXCEEDED'
  | 'SLOT_NOT_FOUND'
  | 'SLOT_CLOSED'
  | 'INVALID_SEQUENCE'

const textEncoder = new TextEncoder()
const ZERO_DIGEST: Sha256Digest = `sha256:${'0'.repeat(64)}`
const DEFAULT_ACTOR: BridgeActor = { kind: 'plugin', id: 'ai-stream-slot' }

export class AiStreamSlotError extends Error {
  readonly code: AiStreamSlotErrorCode

  constructor(code: AiStreamSlotErrorCode, message: string) {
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
    blockSpan: HighlightDecorationRange
  ): void
  clear(
    namespace: typeof AI_STREAM_HIGHLIGHT_NAMESPACE,
    docId: string,
    streamId: string
  ): void
}

export interface AiStreamStartParams {
  readonly docId: string
  readonly docPath?: string
  readonly streamId?: string
  readonly anchor?: BlockAnchor | null
  readonly blockSpan?: HighlightDecorationRange
  readonly requestId?: string
  readonly baseDocRevision?: number
  readonly baseDocFingerprint?: Sha256Digest
  readonly actor?: BridgeActor
  readonly mode?: 'apply' | 'stage'
}

export interface AiStreamChunkParams {
  readonly seq: number
  readonly deltaText: string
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
    blockSpan: HighlightDecorationRange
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
  readonly onStateChange?: () => void
}

interface InternalSlotState {
  readonly streamId: string
  readonly docId: string
  readonly docPath: string
  readonly anchor: BlockAnchor | null
  readonly blockSpan: HighlightDecorationRange
  readonly actor: BridgeActor
  readonly mode: 'apply' | 'stage'
  readonly requestId: string
  readonly baseDocRevision: number
  readonly baseDocFingerprint: Sha256Digest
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
  blockSpan: HighlightDecorationRange
): StreamOverlayHandle {
  if (!overlayRoot || typeof overlayRoot.ownerDocument?.createElement !== 'function') {
    return createNoopOverlay()
  }
  const el = overlayRoot.ownerDocument.createElement('div')
  el.setAttribute('data-ai-stream-slot', streamId)
  el.setAttribute('data-ai-stream-doc', docId)
  el.setAttribute('data-ai-stream-block', String(blockSpan.blockIndex))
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

function deriveBlockSpan(params: AiStreamStartParams): HighlightDecorationRange {
  if (params.blockSpan) return params.blockSpan
  return {
    blockIndex: params.anchor?.blockIndexHint ?? 0,
    utf16Start: 0,
    utf16End: 0
  }
}

/**
 * Isolated per-document `rAF` streaming slot manager (protocol 3.4).
 *
 * Uses `@inkiva/inkivaya` frozen `v1.1-freeze-final` types directly.
 * Never writes per-token to `PieceBTree` / `BlockIndexTree` / `TransactionHistory`.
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
    blockSpan: HighlightDecorationRange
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
  private readonly onStateChange?: () => void

  private nextId = 1

  constructor(options: AiStreamSlotManagerOptions = {}) {
    this.maxConcurrentSlots = options.maxConcurrentSlots ?? AI_STREAM_MAX_CONCURRENT_PER_DOC
    this.maxBufferBytes = options.maxBufferBytes ?? AI_BRIDGE_MAX_PAYLOAD_BYTES
    this.idleTimeoutMs = options.idleTimeoutMs ?? AI_STREAM_IDLE_GC_MS
    this.mountOverlay =
      options.mountOverlay ??
      ((docId, streamId, blockSpan) =>
        createDefaultDomOverlay(options.overlayRoot, docId, streamId, blockSpan))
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
    this.onStateChange = options.onStateChange
  }

  start(params: AiStreamStartParams): string {
    const { docId } = params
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

    const blockSpan = deriveBlockSpan(params)
    const overlay = this.mountOverlay(docId, streamId, blockSpan)
    const slot: InternalSlotState = {
      streamId,
      docId,
      docPath: params.docPath ?? docId,
      anchor: params.anchor ?? null,
      blockSpan,
      actor: params.actor ?? DEFAULT_ACTOR,
      mode: params.mode ?? 'stage',
      requestId: params.requestId ?? streamId,
      baseDocRevision: params.baseDocRevision ?? 0,
      baseDocFingerprint: params.baseDocFingerprint ?? ZERO_DIGEST,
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

    this.highlightAdapter.set(AI_STREAM_HIGHLIGHT_NAMESPACE, docId, streamId, blockSpan)
    this.armIdleTimer(slot)
    this.onStateChange?.()
    return streamId
  }

  chunk(streamId: string, params: AiStreamChunkParams): void {
    const slot = this.getActiveSlot(streamId)
    const { seq, deltaText } = params

    if (!Number.isInteger(seq) || seq < 0 || slot.chunks.has(seq)) {
      throw new AiStreamSlotError(
        'INVALID_SEQUENCE',
        `Invalid or duplicate chunk sequence ${String(seq)} for AI stream "${streamId}".`
      )
    }

    const chunkBytes = textEncoder.encode(deltaText).byteLength
    if (slot.totalBytes + chunkBytes > this.maxBufferBytes) {
      throw new AiStreamSlotError(
        'BUFFER_LIMIT_EXCEEDED',
        `AI stream "${streamId}" exceeded max buffer cap (${this.maxBufferBytes} bytes).`
      )
    }

    slot.chunks.set(seq, deltaText)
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
    const op: StructuredWriteOp = slot.anchor
      ? { kind: 'patch_block', anchor: slot.anchor, markdown: text }
      : { kind: 'insert_blocks', anchor: null, position: 'after', markdown: text }
    const envelope: StructuredWriteEnvelope = {
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: slot.requestId,
      docPath: slot.docPath,
      actor: slot.actor,
      mode: slot.mode,
      baseDocRevision: slot.baseDocRevision,
      baseDocFingerprint: slot.baseDocFingerprint,
      op,
      streamSessionId: slot.streamId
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

  abortByDoc(
    docId: string,
    reason?: string,
    normalizeDocId: (id: string) => string = (id) => id
  ): string[] {
    const target = normalizeDocId(docId)
    const aborted: string[] = []
    for (const [streamId, slot] of Array.from(this.slots.entries())) {
      if (slot.closed) continue
      if (normalizeDocId(slot.docId) === target) {
        this.abort(streamId, reason)
        aborted.push(streamId)
      }
    }
    return aborted
  }

  abortExceptDoc(
    activeDocId: string | null,
    reason?: string,
    normalizeDocId: (id: string) => string = (id) => id
  ): string[] {
    const target = activeDocId ? normalizeDocId(activeDocId) : null
    const aborted: string[] = []
    for (const [streamId, slot] of Array.from(this.slots.entries())) {
      if (slot.closed) continue
      if (target === null || normalizeDocId(slot.docId) !== target) {
        this.abort(streamId, reason)
        aborted.push(streamId)
      }
    }
    return aborted
  }

  getActiveCount(docId?: string): number {
    if (docId !== undefined) return this.docSlots.get(docId)?.size ?? 0
    return this.slots.size
  }

  getActiveStreams(docId?: string): Array<{
    readonly streamId: string
    readonly docId: string
    readonly previewText: string
    readonly byteLength: number
  }> {
    const out: Array<{
      readonly streamId: string
      readonly docId: string
      readonly previewText: string
      readonly byteLength: number
    }> = []
    for (const slot of this.slots.values()) {
      if (slot.closed) continue
      if (docId !== undefined && slot.docId !== docId) continue
      const full = assembleChunks(slot.chunks)
      out.push({
        streamId: slot.streamId,
        docId: slot.docId,
        previewText: full.length > 480 ? `${full.slice(0, 480)}\n…` : full,
        byteLength: slot.totalBytes
      })
    }
    return out
  }

  getActiveHighlightCount(docId?: string): number {
    return this.trackingHighlight ? this.trackingHighlight.getCount(docId) : this.getActiveCount(docId)
  }

  getActiveAnchorRanges(firstBlock: number, lastBlock: number): HighlightDecorationRange[] {
    const result: HighlightDecorationRange[] = []
    for (const slot of this.slots.values()) {
      if (slot.closed) continue
      const span = slot.blockSpan
      if (span.blockIndex >= firstBlock && span.blockIndex <= lastBlock) {
        result.push(span)
      }
    }
    return result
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
    this.onStateChange?.()
  }
}
