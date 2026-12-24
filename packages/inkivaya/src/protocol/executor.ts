/**
 * Pure TypeScript write-envelope validator, two-layer CAS evaluator, idempotency
 * LRU cache, cross-block cursor neighborhood guard, 5-primitive patch compiler,
 * and dual-phase IME pending queue for Inkivaya M3 (v1.1-freeze-final).
 */
import type { PieceBTree } from '../core/buffer/pieceTree'
import { sharedTextDecoder, sharedTextEncoder } from '../core/buffer/utf8'
import type { BytePatch, TransactionHistory } from '../core/history/transaction'
import type { BlockIndexTree } from '../core/index/blockTree'
import {
  AI_BRIDGE_IME_QUEUE_MAX,
  AI_BRIDGE_MAX_PAYLOAD_BYTES,
  AI_BRIDGE_PROTOCOL_VERSION,
  type BlockAnchor,
  type DegradedReason,
  type Sha256Digest,
  type StructuredWriteEnvelope,
  type StructuredWriteOp,
  type StructuredWriteResult,
  type WriteErrorCode
} from './aiBridge'
import {
  buildAnchoredSections,
  getHeadingRawSpan,
  resolveHeadingSection,
  scanDocumentForProtocol
} from './outline'
import {
  applyEol,
  computeBlockFingerprint,
  computeDocFingerprint,
  computeHeadingFingerprint,
  computePayloadHash,
  detectEol
} from './sha256'

export interface SelectionBlockSpan {
  readonly startBlock: number
  readonly endBlock: number
}

export interface IdempotencyCacheOptions {
  readonly maxEntries?: number
  readonly ttlMs?: number
  readonly now?: () => number
}

interface IdempotencyEntry {
  readonly payloadHash: Sha256Digest
  readonly result: StructuredWriteResult
  readonly expiresAt: number
}

export type IdempotencyLookup =
  | { readonly hit: false }
  | { readonly hit: true; readonly conflict: true }
  | { readonly hit: true; readonly conflict: false; readonly result: StructuredWriteResult }

const DEFAULT_IDEMPOTENCY_MAX_ENTRIES = 1000
const DEFAULT_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000

/**
 * In-memory `(docPath, requestId)` LRU + TTL cache (P0-3).
 */
export class IdempotencyCache {
  private readonly _maxEntries: number
  private readonly _ttlMs: number
  private readonly _now: () => number
  private readonly _entries = new Map<string, IdempotencyEntry>()

  constructor(options?: IdempotencyCacheOptions) {
    this._maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_IDEMPOTENCY_MAX_ENTRIES)
    this._ttlMs = Math.max(1, options?.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS)
    this._now = options?.now ?? (() => Date.now())
  }

  get size(): number {
    return this._entries.size
  }

  private makeKey(docPath: string, requestId: string): string {
    return `${docPath}\0${requestId}`
  }

  lookup(docPath: string, requestId: string, payloadHash: Sha256Digest): IdempotencyLookup {
    const key = this.makeKey(docPath, requestId)
    const entry = this._entries.get(key)
    if (!entry) return { hit: false }

    if (this._now() >= entry.expiresAt) {
      this._entries.delete(key)
      return { hit: false }
    }

    if (entry.payloadHash !== payloadHash) {
      return { hit: true, conflict: true }
    }

    // Refresh LRU recency
    this._entries.delete(key)
    this._entries.set(key, entry)
    return { hit: true, conflict: false, result: entry.result }
  }

  record(
    docPath: string,
    requestId: string,
    payloadHash: Sha256Digest,
    result: StructuredWriteResult
  ): void {
    const key = this.makeKey(docPath, requestId)
    if (this._entries.has(key)) {
      this._entries.delete(key)
    } else if (this._entries.size >= this._maxEntries) {
      const oldestKey = this._entries.keys().next().value
      if (oldestKey !== undefined) {
        this._entries.delete(oldestKey)
      }
    }
    this._entries.set(key, {
      payloadHash,
      result,
      expiresAt: this._now() + this._ttlMs
    })
  }

  clear(): void {
    this._entries.clear()
  }
}

export type ImeEnqueueOutcome =
  | { readonly status: 'ready_now' }
  | { readonly status: 'queued'; readonly position: number }
  | { readonly status: 'degrade_stage'; readonly degradedReason: 'IME_QUEUE_FULL' }

/**
 * Dual-phase IME pending queue aligned with `ImeBridge` (`isComposing || isReflowFrozen`) (P0-4).
 * Full queue (`>= 16`) degrades gracefully to `stage` (`IME_QUEUE_FULL`) with zero dropped writes.
 */
export class ImePendingQueue<T> {
  private readonly _maxSize: number
  private _isComposing = false
  private _isReflowFrozen = false
  private readonly _queue: T[] = []

  constructor(maxSize = AI_BRIDGE_IME_QUEUE_MAX) {
    this._maxSize = Math.max(1, maxSize)
  }

  get maxSize(): number {
    return this._maxSize
  }

  get size(): number {
    return this._queue.length
  }

  get isComposing(): boolean {
    return this._isComposing
  }

  get isReflowFrozen(): boolean {
    return this._isReflowFrozen
  }

  get isSuspended(): boolean {
    return this._isComposing || this._isReflowFrozen
  }

  onCompositionStart(): void {
    this._isComposing = true
  }

  onCommit(): void {
    this._isComposing = false
  }

  onCancel(): void {
    this._isComposing = false
  }

  onReflowFreeze(): void {
    this._isReflowFrozen = true
  }

  onDeferredReflow(): void {
    this._isReflowFrozen = false
  }

  tryEnqueue(item: T): ImeEnqueueOutcome {
    if (!this.isSuspended) {
      return { status: 'ready_now' }
    }
    if (this._queue.length >= this._maxSize) {
      return { status: 'degrade_stage', degradedReason: 'IME_QUEUE_FULL' }
    }
    this._queue.push(item)
    return { status: 'queued', position: this._queue.length - 1 }
  }

  drain<R>(handler: (item: T) => R): R[] {
    if (this.isSuspended || this._queue.length === 0) return []
    const batch = this._queue.splice(0, this._queue.length)
    return batch.map((item) => handler(item))
  }

  scheduleDrainIfReady<R>(handler: (item: T) => R): boolean {
    if (this.isSuspended || this._queue.length === 0) return false
    const globalWithMicrotask = globalThis as { queueMicrotask?: (cb: () => void) => void }
    const schedule =
      typeof globalWithMicrotask.queueMicrotask === 'function'
        ? globalWithMicrotask.queueMicrotask.bind(globalWithMicrotask)
        : (fn: () => void) => {
          void Promise.resolve().then(fn)
        }
    schedule(() => {
      if (!this.isSuspended && this._queue.length > 0) {
        this.drain(handler)
      }
    })
    return true
  }
}

/**
 * Checks whether the expanded cross-block neighborhood `[startBlock - 1, endBlock + 1]`
 * overlaps the user's active cursor/selection block span (P0-4).
 */
export function isInCursorNeighborhood(
  targetStartBlock: number,
  targetEndBlockInclusive: number,
  selection: SelectionBlockSpan | null | undefined
): boolean {
  if (!selection) return false
  const selStart = Math.min(selection.startBlock, selection.endBlock)
  const selEnd = Math.max(selection.startBlock, selection.endBlock)
  const guardStart = Math.max(0, targetStartBlock - 1)
  const guardEnd = targetEndBlockInclusive + 1
  return selStart <= guardEnd && selEnd >= guardStart
}

export interface TwoLayerCasInput {
  readonly baseDocRevision: number
  readonly baseDocFingerprint: Sha256Digest
  readonly liveDocRevision: number
  readonly liveDocFingerprint: Sha256Digest
  readonly mode: 'apply' | 'stage'
  readonly anchorUnique: boolean
}

export type TwoLayerCasDecision =
  | { readonly ok: true; readonly rebased: boolean }
  | { readonly ok: false; readonly code: WriteErrorCode; readonly message: string }

/**
 * Evaluates the frozen P0-2 two-layer CAS truth table.
 */
export function evaluateTwoLayerCas(input: TwoLayerCasInput): TwoLayerCasDecision {
  const revMatch = input.baseDocRevision === input.liveDocRevision
  const fpMatch = input.baseDocFingerprint === input.liveDocFingerprint

  if (revMatch && fpMatch) {
    return { ok: true, rebased: false }
  }

  if (input.mode === 'apply') {
    return {
      ok: false,
      code: 'CAS_DOC_MISMATCH',
      message: revMatch
        ? 'Document fingerprint mismatch'
        : `Document revision mismatch (base=${input.baseDocRevision}, live=${input.liveDocRevision})`
    }
  }

  if (input.anchorUnique) {
    return { ok: true, rebased: true }
  }

  return {
    ok: false,
    code: 'CAS_ANCHOR_MISMATCH',
    message: 'Document changed and block anchor could not be uniquely rebased'
  }
}

export function validateEnvelopeInput(
  envelope: StructuredWriteEnvelope
): { readonly ok: true } | { readonly ok: false; readonly code: WriteErrorCode; readonly message: string } {
  if (envelope.protocolVersion !== AI_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, code: 'INVALID_ENVELOPE', message: `Unsupported protocolVersion: ${envelope.protocolVersion}` }
  }
  if (!envelope.requestId || typeof envelope.requestId !== 'string') {
    return { ok: false, code: 'INVALID_ENVELOPE', message: 'Missing requestId' }
  }
  if (!envelope.docPath || typeof envelope.docPath !== 'string') {
    return { ok: false, code: 'INVALID_ENVELOPE', message: 'Missing docPath' }
  }
  if (envelope.mode !== 'apply' && envelope.mode !== 'stage') {
    return { ok: false, code: 'INVALID_ENVELOPE', message: `Invalid mode: ${String(envelope.mode)}` }
  }
  if ('markdown' in envelope.op) {
    const md = envelope.op.markdown
    if (md.includes('\0')) {
      return { ok: false, code: 'INVALID_ENVELOPE', message: 'Markdown payload must not contain NUL byte' }
    }
    if (sharedTextEncoder.encode(md).byteLength > AI_BRIDGE_MAX_PAYLOAD_BYTES) {
      return {
        ok: false,
        code: 'INVALID_ENVELOPE',
        message: `Markdown payload exceeds maxPayloadBytes (${AI_BRIDGE_MAX_PAYLOAD_BYTES})`
      }
    }
  }
  return { ok: true }
}

function readBlockText(index: BlockIndexTree, tree: PieceBTree, blockIndex: number): string {
  const blk = index.getBlock(blockIndex)
  return sharedTextDecoder.decode(tree.readSlice(blk.byteStart, blk.byteEnd))
}

function isEmptyDocument(index: BlockIndexTree, tree: PieceBTree): boolean {
  if (index.count === 0 || tree.byteLength === 0) return true
  if (index.count === 1) {
    return readBlockText(index, tree, 0).trim() === ''
  }
  return false
}

export type AnchorResolution =
  | { readonly ok: true; readonly blockIndex: number }
  | { readonly ok: false; readonly code: 'CAS_ANCHOR_MISMATCH' | 'ANCHOR_AMBIGUOUS'; readonly message: string }

export function resolveBlockAnchor(
  index: BlockIndexTree,
  tree: PieceBTree,
  anchor: BlockAnchor,
  docVersion = tree.version
): AnchorResolution {
  const count = index.count
  const sections = buildAnchoredSections(index, tree, docVersion)
  let scanStart = 0
  let scanEnd = count

  if (anchor.headingPath.length > 0) {
    const resolved = resolveHeadingSection(sections, { headingPath: anchor.headingPath })
    if (!resolved.ok) {
      return {
        ok: false,
        code: resolved.reason === 'AMBIGUOUS' ? 'ANCHOR_AMBIGUOUS' : 'CAS_ANCHOR_MISMATCH',
        message: `Anchor headingPath ${resolved.reason.toLowerCase()}: ${anchor.headingPath.join(' > ')}`
      }
    }
    ;[scanStart, scanEnd] = resolved.section.sectionBlockRange
  } else if (sections.length > 0) {
    // Empty headingPath scopes matching strictly to the preamble before the first heading
    scanEnd = sections[0].blockIndex
  }

  const matchesNeighbor = (bi: number): boolean => {
    if (anchor.prevBlockFingerprint !== undefined) {
      if (bi === 0) return false
      const prevBlk = index.getBlock(bi - 1)
      const prevFp = computeBlockFingerprint(prevBlk.kind, readBlockText(index, tree, bi - 1))
      if (prevFp !== anchor.prevBlockFingerprint) return false
    }
    if (anchor.nextBlockFingerprint !== undefined) {
      if (bi >= count - 1) return false
      const nextBlk = index.getBlock(bi + 1)
      const nextFp = computeBlockFingerprint(nextBlk.kind, readBlockText(index, tree, bi + 1))
      if (nextFp !== anchor.nextBlockFingerprint) return false
    }
    return true
  }

  // Fast path via blockIndexHint when inside the scoped range and uniquely verified
  if (
    anchor.blockIndexHint !== undefined &&
    anchor.blockIndexHint >= scanStart &&
    anchor.blockIndexHint < scanEnd
  ) {
    const hi = anchor.blockIndexHint
    const blk = index.getBlock(hi)
    const fp = computeBlockFingerprint(blk.kind, readBlockText(index, tree, hi))
    if (fp === anchor.blockFingerprint && matchesNeighbor(hi)) {
      return { ok: true, blockIndex: hi }
    }
  }

  const hits: number[] = []
  for (let i = scanStart; i < scanEnd; i++) {
    const blk = index.getBlock(i)
    const fp = computeBlockFingerprint(blk.kind, readBlockText(index, tree, i))
    if (fp === anchor.blockFingerprint && matchesNeighbor(i)) {
      hits.push(i)
    }
  }

  if (hits.length === 1) return { ok: true, blockIndex: hits[0] }
  if (hits.length > 1) {
    return { ok: false, code: 'ANCHOR_AMBIGUOUS', message: `Block anchor matched ${hits.length} blocks` }
  }
  return { ok: false, code: 'CAS_ANCHOR_MISMATCH', message: 'Block anchor fingerprint not found' }
}

export type CompiledWriteOp =
  | {
    readonly ok: true
    readonly patches: readonly BytePatch[]
    readonly targetStartBlock: number
    readonly targetEndBlockInclusive: number
  }
  | {
    readonly ok: false
    readonly code: WriteErrorCode
    readonly message: string
  }

function ensureTrailingEol(text: string, eol: '\r\n' | '\n'): string {
  if (text.length === 0) return ''
  return text.endsWith(eol) ? text : `${text}${eol}`
}

export function compileWriteOpToPatches(
  op: Exclude<StructuredWriteOp, { kind: 'resolve_proposal' }>,
  tree: PieceBTree,
  index: BlockIndexTree,
  docVersion = tree.version
): CompiledWriteOp {
  const rawDoc = tree.toText()
  const eol = detectEol(rawDoc)
  const blockCount = index.count

  if (op.kind === 'replace_section' || op.kind === 'insert_after_heading') {
    const sections = buildAnchoredSections(index, tree, docVersion)
    const resolved = resolveHeadingSection(sections, { headingPath: op.headingPath })
    if (!resolved.ok) {
      return {
        ok: false,
        code: resolved.reason === 'AMBIGUOUS' ? 'ANCHOR_AMBIGUOUS' : 'CAS_ANCHOR_MISMATCH',
        message: `Heading ${resolved.reason.toLowerCase()}: ${op.headingPath.join(' > ')}`
      }
    }

    const section = resolved.section
    const headingSpan = getHeadingRawSpan(index, tree, section.blockIndex)
    const headingRaw = sharedTextDecoder.decode(tree.readSlice(headingSpan.byteStart, headingSpan.byteEnd))
    const actualHeadingFp = computeHeadingFingerprint(section.level, headingRaw)
    if (actualHeadingFp !== op.headingFingerprint) {
      return {
        ok: false,
        code: 'CAS_ANCHOR_MISMATCH',
        message: 'Heading fingerprint mismatch'
      }
    }

    const formatted = applyEol(op.markdown, eol)

    if (op.kind === 'replace_section') {
      const includeSubsections = op.includeSubsections ?? false
      const preserveHeading = op.preserveHeading ?? true

      let endBlock = section.sectionBlockRange[1]
      if (!includeSubsections) {
        const nextIdx = sections.findIndex((s) => s.blockIndex > section.blockIndex)
        endBlock = nextIdx >= 0 ? sections[nextIdx].blockIndex : blockCount
      }

      const startBlock = preserveHeading ? headingSpan.headingEndBlockExclusive : section.blockIndex
      const byteStart = startBlock < blockCount
        ? index.getBlock(startBlock).byteStart
        : tree.byteLength
      const byteEnd = endBlock < blockCount
        ? index.getBlock(endBlock).byteStart
        : tree.byteLength

      const prefix = preserveHeading && startBlock >= blockCount && rawDoc.length > 0 && !/\r?\n$/.test(rawDoc) ? eol : ''
      const bodyText = endBlock < blockCount ? ensureTrailingEol(formatted, eol) : formatted
      const insertText = formatted.length > 0 ? prefix + bodyText : bodyText
      return {
        ok: true,
        patches: [{ byteOffset: byteStart, deleteLength: Math.max(0, byteEnd - byteStart), insertBytes: sharedTextEncoder.encode(insertText) }],
        targetStartBlock: startBlock,
        targetEndBlockInclusive: Math.max(startBlock, endBlock - 1)
      }
    }

    // insert_after_heading
    if (op.position === 'start') {
      const insertAtBlock = headingSpan.headingEndBlockExclusive
      const byteOffset = insertAtBlock < blockCount
        ? index.getBlock(insertAtBlock).byteStart
        : tree.byteLength
      const prefix = insertAtBlock >= blockCount && !rawDoc.endsWith(eol) && rawDoc.length > 0 ? eol : ''
      const insertText = prefix + ensureTrailingEol(formatted, eol)
      return {
        ok: true,
        patches: [{ byteOffset, deleteLength: 0, insertBytes: sharedTextEncoder.encode(insertText) }],
        targetStartBlock: headingSpan.blockIndex,
        targetEndBlockInclusive: Math.max(headingSpan.blockIndex, insertAtBlock)
      }
    }

    // position === 'end'
    const nextIdx = sections.findIndex((s) => s.blockIndex > section.blockIndex)
    const endBlock = nextIdx >= 0 ? sections[nextIdx].blockIndex : blockCount
    const byteOffset = endBlock < blockCount
      ? index.getBlock(endBlock).byteStart
      : tree.byteLength
    const prefix = endBlock >= blockCount && !rawDoc.endsWith(eol) && rawDoc.length > 0 ? eol : ''
    const insertText = prefix + ensureTrailingEol(formatted, eol)
    return {
      ok: true,
      patches: [{ byteOffset, deleteLength: 0, insertBytes: sharedTextEncoder.encode(insertText) }],
      targetStartBlock: Math.max(section.blockIndex, endBlock - 1),
      targetEndBlockInclusive: Math.max(section.blockIndex, endBlock - 1)
    }
  }

  if (op.kind === 'insert_blocks' && op.anchor === null) {
    if (!isEmptyDocument(index, tree)) {
      return {
        ok: false,
        code: 'INVALID_ENVELOPE',
        message: 'anchor: null is only allowed when the document is empty'
      }
    }
    const formatted = applyEol(op.markdown, eol)
    return {
      ok: true,
      patches: [{ byteOffset: 0, deleteLength: tree.byteLength, insertBytes: sharedTextEncoder.encode(formatted) }],
      targetStartBlock: 0,
      targetEndBlockInclusive: 0
    }
  }

  if (!op.anchor) {
    return {
      ok: false,
      code: 'INVALID_ENVELOPE',
      message: 'Missing required block anchor'
    }
  }
  const anchorRes = resolveBlockAnchor(index, tree, op.anchor, docVersion)
  if (!anchorRes.ok) {
    return anchorRes
  }
  const bi = anchorRes.blockIndex
  const blk = index.getBlock(bi)

  if (op.kind === 'delete_block') {
    return {
      ok: true,
      patches: [{ byteOffset: blk.byteStart, deleteLength: blk.byteEnd - blk.byteStart, insertBytes: new Uint8Array(0) }],
      targetStartBlock: bi,
      targetEndBlockInclusive: bi
    }
  }

  const formatted = applyEol(op.markdown, eol)
  if (op.kind === 'patch_block') {
    const rawBlk = readBlockText(index, tree, bi)
    const hadTrailingLf = rawBlk.endsWith('\n')
    const replacement = hadTrailingLf ? ensureTrailingEol(formatted, eol) : formatted
    return {
      ok: true,
      patches: [{ byteOffset: blk.byteStart, deleteLength: blk.byteEnd - blk.byteStart, insertBytes: sharedTextEncoder.encode(replacement) }],
      targetStartBlock: bi,
      targetEndBlockInclusive: bi
    }
  }

  // insert_blocks with non-null anchor
  if (op.position === 'before') {
    const insertText = ensureTrailingEol(formatted, eol)
    return {
      ok: true,
      patches: [{ byteOffset: blk.byteStart, deleteLength: 0, insertBytes: sharedTextEncoder.encode(insertText) }],
      targetStartBlock: bi,
      targetEndBlockInclusive: bi
    }
  }

  const rawBlk = readBlockText(index, tree, bi)
  const prefix = rawBlk.length > 0 && !rawBlk.endsWith('\n') ? eol : ''
  const insertText = prefix + ensureTrailingEol(formatted, eol)
  return {
    ok: true,
    patches: [{ byteOffset: blk.byteEnd, deleteLength: 0, insertBytes: sharedTextEncoder.encode(insertText) }],
    targetStartBlock: bi,
    targetEndBlockInclusive: bi
  }
}

export interface ExecuteStructuredWriteContext {
  readonly tree: PieceBTree
  readonly index?: BlockIndexTree
  readonly history: TransactionHistory
  readonly docRevision: number
  readonly selection?: SelectionBlockSpan | null
  readonly isActiveTyping?: boolean
  readonly idempotencyCache?: IdempotencyCache
  readonly imeQueue?: ImePendingQueue<StructuredWriteEnvelope>
  readonly fromImeDrain?: boolean
  readonly allowApprovedDelete?: boolean
  readonly timestampMs?: number
  readonly onStage?: (meta: {
    readonly envelope: StructuredWriteEnvelope
    readonly payloadHash: Sha256Digest
    readonly rebased: boolean
    readonly degradedFromApply: boolean
    readonly degradedReason?: DegradedReason
  }) => { readonly proposalId: string }
}

/**
 * Pure execution pipeline for `StructuredWriteEnvelope` over `PieceBTree` +
 * `TransactionHistory`, honoring P0-1..P0-5 guards.
 */
export function executeStructuredWrite(
  envelope: StructuredWriteEnvelope,
  ctx: ExecuteStructuredWriteContext
): StructuredWriteResult {
  const liveRawDoc = ctx.tree.toText()
  const liveFp = computeDocFingerprint(liveRawDoc)

  const reject = (code: WriteErrorCode, message: string, retryHint?: 'REFETCH_OUTLINE' | 'USE_STAGE_MODE' | 'RETRY_AFTER_IME'): StructuredWriteResult => ({
    requestId: envelope.requestId,
    status: 'rejected',
    docPath: envelope.docPath,
    docRevision: ctx.docRevision,
    docFingerprint: liveFp,
    error: { code, message, ...(retryHint ? { retryHint } : {}) }
  })

  const validation = validateEnvelopeInput(envelope)
  if (!validation.ok) {
    return reject(validation.code, validation.message)
  }

  // P0-1 guard: resolve_proposal(accept) requires human-ui
  if (envelope.op.kind === 'resolve_proposal') {
    if (envelope.op.decision === 'accept' && envelope.actor.kind !== 'human-ui') {
      return reject('FORBIDDEN_ACTOR', 'resolve_proposal(accept) requires actor.kind === "human-ui"')
    }
    return reject('INVALID_ENVELOPE', 'resolve_proposal must be handled by StagingStore')
  }

  const payloadHash = computePayloadHash({
    docPath: envelope.docPath,
    mode: envelope.mode,
    baseDocRevision: envelope.baseDocRevision,
    baseDocFingerprint: envelope.baseDocFingerprint,
    op: envelope.op
  })

  if (ctx.idempotencyCache) {
    const cached = ctx.idempotencyCache.lookup(envelope.docPath, envelope.requestId, payloadHash)
    if (cached.hit) {
      if (cached.conflict) {
        return reject('IDEMPOTENCY_CONFLICT', `requestId "${envelope.requestId}" reused with different payload`)
      }
      return cached.result
    }
  }

  const finalize = (result: StructuredWriteResult): StructuredWriteResult => {
    ctx.idempotencyCache?.record(envelope.docPath, envelope.requestId, payloadHash, result)
    return result
  }

  const stage = (rebased: boolean, degradedFromApply: boolean, degradedReason?: DegradedReason): StructuredWriteResult => {
    const staged = ctx.onStage?.({
      envelope,
      payloadHash,
      rebased,
      degradedFromApply,
      degradedReason
    })
    return finalize({
      requestId: envelope.requestId,
      status: 'staged',
      docPath: envelope.docPath,
      docRevision: ctx.docRevision,
      docFingerprint: liveFp,
      ...(staged ? { proposalId: staged.proposalId } : {}),
      ...(rebased ? { rebased: true } : {}),
      ...(degradedFromApply ? { degradedFromApply: true } : {}),
      ...(degradedReason ? { degradedReason } : {})
    })
  }

  const index = ctx.index ?? scanDocumentForProtocol(ctx.tree).index
  const compiled = compileWriteOpToPatches(envelope.op, ctx.tree, index, ctx.docRevision)

  if (!compiled.ok && compiled.code === 'INVALID_ENVELOPE') {
    return finalize(reject(compiled.code, compiled.message))
  }

  const cas = evaluateTwoLayerCas({
    baseDocRevision: envelope.baseDocRevision,
    baseDocFingerprint: envelope.baseDocFingerprint,
    liveDocRevision: ctx.docRevision,
    liveDocFingerprint: liveFp,
    mode: envelope.mode,
    anchorUnique: compiled.ok
  })

  if (!cas.ok) {
    if (
      ctx.fromImeDrain &&
      envelope.mode === 'apply' &&
      cas.code === 'CAS_DOC_MISMATCH' &&
      compiled.ok
    ) {
      return stage(true, true, 'IME_CAS_DRIFT')
    }
    if (cas.code === 'CAS_DOC_MISMATCH') {
      return finalize(reject(cas.code, cas.message, 'REFETCH_OUTLINE'))
    }
    if (!compiled.ok && compiled.code === 'ANCHOR_AMBIGUOUS') {
      return finalize(reject(compiled.code, compiled.message, 'REFETCH_OUTLINE'))
    }
    return finalize(reject(cas.code, cas.message))
  }

  if (!compiled.ok) {
    return finalize(reject(compiled.code, compiled.message, 'REFETCH_OUTLINE'))
  }

  if (envelope.mode === 'stage') {
    return stage(cas.rebased, false)
  }

  if (
    envelope.op.kind === 'delete_block' &&
    !(ctx.allowApprovedDelete === true && envelope.actor.kind === 'human-ui')
  ) {
    return stage(false, true, 'DELETE_GUARD')
  }

  if (isInCursorNeighborhood(compiled.targetStartBlock, compiled.targetEndBlockInclusive, ctx.selection)) {
    return stage(false, true, 'CURSOR_NEIGHBORHOOD')
  }

  if (ctx.isActiveTyping) {
    return stage(false, true, 'ACTIVE_TYPING_WINDOW')
  }

  if (ctx.imeQueue && ctx.imeQueue.isSuspended) {
    const enq = ctx.imeQueue.tryEnqueue(envelope)
    if (enq.status === 'degrade_stage') {
      return stage(false, true, enq.degradedReason)
    }
    // queued_for_ime is non-terminal: never record in IdempotencyCache before drain settles
    return {
      requestId: envelope.requestId,
      status: 'queued_for_ime',
      docPath: envelope.docPath,
      docRevision: ctx.docRevision,
      docFingerprint: liveFp
    }
  }

  const undoGroupId = envelope.undoGroup?.groupId ?? `ai:${envelope.requestId}`
  const undoLabel = envelope.undoGroup?.label ?? `AI: ${envelope.op.kind}`
  ctx.history.apply(ctx.tree, compiled.patches, {
    isolate: true,
    origin: 'ai-bridge',
    undoGroupId,
    undoLabel,
    timestampMs: ctx.timestampMs
  })

  const afterFp = computeDocFingerprint(ctx.tree.toText())
  return finalize({
    requestId: envelope.requestId,
    status: 'applied',
    docPath: envelope.docPath,
    docRevision: ctx.tree.version,
    docFingerprint: afterFp,
    undoGroupId
  })
}
