import {
  IdempotencyCache,
  ImePendingQueue,
  PieceBTree,
  TransactionHistory,
  computeDocFingerprint,
  executeStructuredWrite,
  getOutlineFromMarkdown,
  readSectionFromMarkdown,
  sha256Digest,
  type GetOutlineResponse,
  type ProposalRecord,
  type ReadSectionInput,
  type ReadSectionResponse,
  type Sha256Digest,
  type StreamAbortParams,
  type StreamChunkParams,
  type StreamFinishParams,
  type StreamStartParams,
  type StructuredWriteEnvelope,
  type StructuredWriteResult,
  type TransactionOrigin,
  type WriteErrorCode
} from '@inkiva/inkivaya'

interface HostReplaceContentMeta {
  readonly isolate?: boolean
  readonly origin?: TransactionOrigin
  readonly undoGroupId?: string
  readonly undoLabel?: string
}

function applyHostReplaceContent(
  host: EditorHostPort,
  nextMarkdown: string,
  meta: HostReplaceContentMeta
): void {
  (host.replaceContent as (markdown: string, options?: HostReplaceContentMeta) => void)(
    nextMarkdown,
    meta
  )
}
import type { EditorHostPort } from '../EditorHostPort'
import { AiStreamSlotError, type AiStreamSlotManager } from './aiStreamSlot'
import type { StagingStore } from './stagingStore'

export const computeLiveTabDocFingerprint = computeDocFingerprint

export const AI_BRIDGE_ACTIVE_TYPING_WINDOW_MS = 1_500

export type LiveTabBridgeMethod =
  | 'getOutline'
  | 'readSection'
  | 'executeWrite'
  | 'streamStart'
  | 'streamChunk'
  | 'streamFinish'
  | 'streamAbort'

export interface LiveTabBridgeWriteOptions {
  readonly allowApprovedDelete?: boolean
}

export interface LiveTabBridgeRequestPayload {
  readonly requestId: string
  readonly method: LiveTabBridgeMethod
  readonly fileReal: string
  readonly tabPath?: string
  readonly params: unknown
  readonly options?: LiveTabBridgeWriteOptions
}

export interface LiveTabBridgeResponsePayload {
  readonly requestId: string
  readonly ok: boolean
  readonly result?: unknown
  readonly error?: { readonly code?: string; readonly message: string }
}

export interface LiveTabBridgeTransport {
  onRequest(listener: (payload: LiveTabBridgeRequestPayload) => void): () => void
  sendResponse(payload: LiveTabBridgeResponsePayload): void
}

export type PluginWriteCancelReason =
  | 'context_switched'
  | 'user_edit_conflict'
  | 'timeout_or_aborted'

export type PluginWriteCancelDetail =
  | 'tab_switched'
  | 'tab_closed'
  | 'host_mismatch'
  | 'consumer_disposed'
  | 'document_locked'
  | 'cas_doc_mismatch'
  | 'cas_anchor_mismatch'
  | 'active_typing_window'
  | 'doc_version_drift'
  | 'idle_gc'
  | 'ipc_timeout'
  | 'user_abort'
  | 'stream_abort'

export interface PluginWriteCancelEvent {
  readonly docPath: string
  readonly reason: PluginWriteCancelReason
  readonly detail: PluginWriteCancelDetail
  readonly requestId?: string
  readonly streamId?: string
  readonly rawReason?: string
  readonly timestamp: number
  readonly retryable: false
}

export interface PluginWriteCancelDedupResult {
  readonly key: string
  readonly isDuplicate: boolean
  readonly count: number
  readonly event: PluginWriteCancelEvent
}

export interface PluginWriteCancelDeduplicator {
  record(event: PluginWriteCancelEvent): PluginWriteCancelDedupResult
  clear(docPath: string, reason: PluginWriteCancelReason): void
  clearAll(): void
}

export function normalizePluginWriteCancelReason(rawReason?: string): {
  readonly reason: PluginWriteCancelReason
  readonly detail: PluginWriteCancelDetail
} {
  const raw = (rawReason ?? '').trim()
  switch (raw) {
    case 'tab_switched':
    case 'doc_switched':
      return { reason: 'context_switched', detail: 'tab_switched' }
    case 'tab_closed':
    case 'doc_closed':
      return { reason: 'context_switched', detail: 'tab_closed' }
    case 'host_mismatch':
    case 'BRIDGE_OFFLINE':
      return { reason: 'context_switched', detail: 'host_mismatch' }
    case 'consumer_disposed':
    case 'dispose':
      return { reason: 'context_switched', detail: 'consumer_disposed' }
    case 'document_locked':
    case 'DOCUMENT_READONLY':
      return { reason: 'context_switched', detail: 'document_locked' }
    case 'CAS_DOC_MISMATCH':
      return { reason: 'user_edit_conflict', detail: 'cas_doc_mismatch' }
    case 'CAS_ANCHOR_MISMATCH':
    case 'ANCHOR_AMBIGUOUS':
      return { reason: 'user_edit_conflict', detail: 'cas_anchor_mismatch' }
    case 'ACTIVE_TYPING_WINDOW':
    case 'active_typing_window':
      return { reason: 'user_edit_conflict', detail: 'active_typing_window' }
    case 'doc_version_drift':
    case 'revision_drift':
      return { reason: 'user_edit_conflict', detail: 'doc_version_drift' }
    case 'idle_gc':
    case 'idle_timeout':
      return { reason: 'timeout_or_aborted', detail: 'idle_gc' }
    case 'ipc_timeout':
    case 'timeout':
      return { reason: 'timeout_or_aborted', detail: 'ipc_timeout' }
    case 'user_abort':
      return { reason: 'timeout_or_aborted', detail: 'user_abort' }
    default:
      if (/timed out/i.test(raw)) {
        return { reason: 'timeout_or_aborted', detail: 'ipc_timeout' }
      }
      return { reason: 'timeout_or_aborted', detail: 'stream_abort' }
  }
}

export function createPluginWriteCancelDeduplicator(
  normalizePath: (pathname: string) => string = defaultNormalizePath
): PluginWriteCancelDeduplicator {
  const active = new Map<string, { count: number; event: PluginWriteCancelEvent }>()
  const makeKey = (docPath: string, reason: PluginWriteCancelReason): string =>
    `${normalizePath(docPath)}::${reason}`

  return {
    record(event: PluginWriteCancelEvent): PluginWriteCancelDedupResult {
      const key = makeKey(event.docPath, event.reason)
      const prev = active.get(key)
      if (prev) {
        const count = prev.count + 1
        active.set(key, { count, event })
        return { key, isDuplicate: true, count, event }
      }
      active.set(key, { count: 1, event })
      return { key, isDuplicate: false, count: 1, event }
    },
    clear(docPath: string, reason: PluginWriteCancelReason): void {
      active.delete(makeKey(docPath, reason))
    },
    clearAll(): void {
      active.clear()
    }
  }
}

export interface LiveTabBridgeConsumerOptions {
  readonly transport: LiveTabBridgeTransport
  readonly getActiveDocPath: () => string | null
  readonly getHost: () => EditorHostPort | null
  readonly slotManager: AiStreamSlotManager
  readonly stagingStore?: StagingStore
  readonly onStagedProposal?: (record: ProposalRecord) => void
  readonly onWriteCancelled?: (event: PluginWriteCancelEvent) => void
  readonly beforeApplyPersist?: (context: {
    readonly docPath: string
    readonly envelope: StructuredWriteEnvelope
    readonly docVersion: number
  }) => Promise<void>
  readonly isReadOnly?: () => boolean
  readonly isEncrypted?: () => boolean
  readonly activeTypingWindowMs?: number
  readonly now?: () => number
  readonly normalizePath?: (pathname: string) => string
  readonly idempotencyCache?: IdempotencyCache
  readonly imeQueue?: ImePendingQueue<StructuredWriteEnvelope>
}

export interface LiveTabBridgeConsumerHandle {
  flushImeQueue(): StructuredWriteResult[]
  handleActiveDocChange(nextDocPath: string | null): void
  handleDocClosed(docPath: string): void
  handleStreamIdleGc(streamId: string, docId: string): void
  handleStreamAborted(streamId: string, docId: string, reason?: string): void
  reportIpcTimeout(docPath: string, requestId?: string, message?: string, streamId?: string): void
  dispose(options?: { readonly silent?: boolean }): void
}

const EMPTY_DOC_DIGEST: Sha256Digest = sha256Digest('')

function defaultNormalizePath(pathname: string): string {
  return pathname.replace(/\\/g, '/').replace(/\/+$/, '')
}

function makeRejectedWriteResult(
  envelope: StructuredWriteEnvelope,
  code: WriteErrorCode,
  message: string
): StructuredWriteResult {
  return {
    requestId: envelope.requestId,
    status: 'rejected',
    docPath: envelope.docPath,
    docRevision: envelope.baseDocRevision,
    docFingerprint: envelope.baseDocFingerprint?.startsWith('sha256:')
      ? envelope.baseDocFingerprint
      : EMPTY_DOC_DIGEST,
    error: { code, message }
  }
}

function mapSlotErrorCode(err: unknown): WriteErrorCode {
  if (err instanceof AiStreamSlotError) {
    if (err.code === 'SLOT_LIMIT_EXCEEDED' || err.code === 'BUFFER_LIMIT_EXCEEDED') {
      return 'QUEUE_FULL'
    }
    return 'INVALID_ENVELOPE'
  }
  return 'BRIDGE_OFFLINE'
}

function readLiveSnapshot(host: EditorHostPort): { markdown: string; docVersion: number } {
  const snapshot = host.captureSnapshot()
  try {
    return {
      markdown: snapshot.toMarkdownString(),
      docVersion: snapshot.docVersion
    }
  } finally {
    snapshot.release()
  }
}

/**
 * Renderer-side consumer for main-process `mt::ai-bridge-request` IPC messages.
 *
 * - Reads live buffer snapshots (`source: 'live-editor'`) without retaining full doc copies.
 * - Executes structured writes via pure `@inkiva/inkivaya` `executeStructuredWrite`,
 *   honoring active-typing window (1500ms), cursor neighborhood, IME queue, and delete guard.
 * - Keeps streaming token previews strictly inside `AiStreamSlotManager` rAF overlay slots
 *   until `streamFinish` converges them into one write transaction.
 */
export function createLiveTabBridgeConsumer(
  options: LiveTabBridgeConsumerOptions
): LiveTabBridgeConsumerHandle {
  const normalizePath = options.normalizePath ?? defaultNormalizePath
  const now = options.now ?? (() => Date.now())
  const activeTypingWindowMs = options.activeTypingWindowMs ?? AI_BRIDGE_ACTIVE_TYPING_WINDOW_MS
  const idempotencyCache = options.idempotencyCache ?? new IdempotencyCache()
  const imeQueue = options.imeQueue ?? new ImePendingQueue<StructuredWriteEnvelope>()
  const envelopeDocPaths = new WeakMap<StructuredWriteEnvelope, string>()
  const ownedStreamIds = new Set<string>()
  const cancelledStreamIds = new Set<string>()
  const suppressedAbortEmitIds = new Set<string>()
  const MAX_CANCELLED_STREAM_IDS = 256
  let suppressNextDisposeEmit = false
  let lastActiveDocPath = options.getActiveDocPath()
  let localProposalCounter = 0
  let disposed = false

  const rememberCancelledStream = (streamId: string): void => {
    if (!streamId) return
    cancelledStreamIds.delete(streamId)
    cancelledStreamIds.add(streamId)
    if (cancelledStreamIds.size > MAX_CANCELLED_STREAM_IDS) {
      const oldest = cancelledStreamIds.values().next().value
      if (oldest !== undefined) cancelledStreamIds.delete(oldest)
    }
  }

  const emitCancelled = (
    docPath: string,
    rawReason: string | undefined,
    meta?: { readonly requestId?: string; readonly streamId?: string }
  ): void => {
    if (!options.onWriteCancelled) return
    const { reason, detail } = normalizePluginWriteCancelReason(rawReason)
    options.onWriteCancelled({
      docPath,
      reason,
      detail,
      ...(meta?.requestId ? { requestId: meta.requestId } : {}),
      ...(meta?.streamId ? { streamId: meta.streamId } : {}),
      ...(rawReason ? { rawReason } : {}),
      timestamp: now(),
      retryable: false
    })
  }

  const filterImeQueue = (
    shouldDrop: (ownerPath: string) => boolean,
    cancelRawReason: 'tab_switched' | 'tab_closed',
    silent = false
  ): void => {
    if (imeQueue.size === 0) return
    const wasComposing = imeQueue.isComposing
    const wasReflowFrozen = imeQueue.isReflowFrozen
    imeQueue.onCancel()
    imeQueue.onDeferredReflow()
    const droppedDocs = new Set<string>()
    const kept: StructuredWriteEnvelope[] = []
    imeQueue.drain((envelope) => {
      const ownerPath = envelopeDocPaths.get(envelope) ?? envelope.docPath
      if (shouldDrop(ownerPath)) {
        droppedDocs.add(ownerPath)
      } else {
        kept.push(envelope)
      }
      return undefined
    })
    if (kept.length > 0) {
      if (wasComposing) imeQueue.onCompositionStart()
      if (wasReflowFrozen) imeQueue.onReflowFreeze()
      if (!imeQueue.isSuspended) imeQueue.onCompositionStart()
      for (const item of kept) {
        imeQueue.tryEnqueue(item)
      }
      if (!wasComposing && !wasReflowFrozen) {
        imeQueue.onCancel()
      }
    } else {
      if (wasComposing) imeQueue.onCompositionStart()
      if (wasReflowFrozen) imeQueue.onReflowFreeze()
    }
    if (!silent) {
      for (const docPath of droppedDocs) {
        emitCancelled(docPath, cancelRawReason)
      }
    }
  }

  const reportIpcTimeout = (
    docPath: string,
    requestId?: string,
    message?: string,
    streamId?: string
  ): void => {
    if (streamId) {
      ownedStreamIds.delete(streamId)
      rememberCancelledStream(streamId)
      suppressedAbortEmitIds.add(streamId)
      try {
        options.slotManager.abort(streamId, message ?? 'ipc_timeout')
      } finally {
        suppressedAbortEmitIds.delete(streamId)
      }
    }
    emitCancelled(docPath, message ?? 'ipc_timeout', {
      ...(requestId ? { requestId } : {}),
      ...(streamId ? { streamId } : {})
    })
  }

  const handleActiveDocChange = (nextDocPath: string | null): void => {
    const prevNorm = lastActiveDocPath ? normalizePath(lastActiveDocPath) : null
    const nextNorm = nextDocPath ? normalizePath(nextDocPath) : null
    if (prevNorm === nextNorm) return
    lastActiveDocPath = nextDocPath
    const aborted = options.slotManager.abortExceptDoc(nextDocPath, 'tab_switched', normalizePath)
    for (const id of aborted) {
      ownedStreamIds.delete(id)
      rememberCancelledStream(id)
    }
    filterImeQueue(
      (ownerPath) => nextNorm === null || normalizePath(ownerPath) !== nextNorm,
      'tab_switched'
    )
  }

  const handleDocClosed = (docPath: string): void => {
    const targetNorm = normalizePath(docPath)
    const aborted = options.slotManager.abortByDoc(docPath, 'tab_closed', normalizePath)
    for (const id of aborted) {
      ownedStreamIds.delete(id)
      rememberCancelledStream(id)
    }
    if (lastActiveDocPath && normalizePath(lastActiveDocPath) === targetNorm) {
      lastActiveDocPath = null
    }
    filterImeQueue((ownerPath) => normalizePath(ownerPath) === targetNorm, 'tab_closed')
  }

  const resolveMatchingHost = (
    fileReal: string,
    tabPath?: string
  ): { host: EditorHostPort; docPath: string } | null => {
    const activePath = options.getActiveDocPath()
    const host = options.getHost()
    if (!activePath || !host) return null
    const normalizedActive = normalizePath(activePath)
    const matchesReal = normalizedActive === normalizePath(fileReal)
    const matchesTabPath =
      typeof tabPath === 'string' &&
      tabPath.length > 0 &&
      normalizedActive === normalizePath(tabPath)
    if (!matchesReal && !matchesTabPath) return null
    return { host, docPath: activePath }
  }

  const createOnStageHandler = (
    activeDocPath: string,
    pendingPersist: Array<Promise<void>>,
    pendingProposals: ProposalRecord[]
  ) => (meta: {
    envelope: StructuredWriteEnvelope
    payloadHash: Sha256Digest
    rebased: boolean
    degradedFromApply: boolean
    degradedReason?: ProposalRecord['degradedReason']
  }) => {
    if (meta.envelope.op.kind === 'resolve_proposal') {
      throw new Error('Cannot stage resolve_proposal')
    }
    const proposalId = `prop_live_${now().toString(36)}_${++localProposalCounter}`
    const ts = new Date(now()).toISOString()
    const record: ProposalRecord = {
      proposalId,
      requestId: meta.envelope.requestId,
      payloadHash: meta.payloadHash,
      docPath: activeDocPath,
      actor: meta.envelope.actor,
      status: 'pending',
      baseDocRevision: meta.envelope.baseDocRevision,
      baseDocFingerprint: meta.envelope.baseDocFingerprint,
      op: meta.envelope.op,
      ...(meta.rebased ? { rebased: true } : {}),
      degradedFromApply: meta.degradedFromApply,
      ...(meta.degradedReason ? { degradedReason: meta.degradedReason } : {}),
      ...(meta.envelope.streamSessionId ? { streamSessionId: meta.envelope.streamSessionId } : {}),
      createdAt: ts,
      updatedAt: ts
    }
    pendingProposals.push(record)
    if (options.stagingStore) {
      pendingPersist.push(
        options.stagingStore
          .createProposal({
            docPath: activeDocPath,
            requestId: meta.envelope.requestId,
            mode: meta.envelope.mode,
            baseDocRevision: meta.envelope.baseDocRevision,
            baseDocFingerprint: meta.envelope.baseDocFingerprint,
            actor: meta.envelope.actor,
            op: meta.envelope.op,
            degradedFromApply: meta.degradedFromApply,
            ...(meta.degradedReason ? { degradedReason: meta.degradedReason } : {}),
            ...(meta.rebased ? { rebased: true } : {}),
            ...(meta.envelope.streamSessionId ? { streamSessionId: meta.envelope.streamSessionId } : {})
          })
          .then((saved) => {
            if (saved.ok) {
              options.onStagedProposal?.(saved.proposal)
            }
          })
          .catch(() => {})
      )
    }
    return { proposalId }
  }

  const runWriteOnLiveHost = async(
    host: EditorHostPort,
    activeDocPath: string,
    envelope: StructuredWriteEnvelope,
    writeOptions?: LiveTabBridgeWriteOptions,
    fromImeDrain = false
  ): Promise<StructuredWriteResult> => {
    const streamMeta = {
      requestId: envelope.requestId,
      ...(envelope.streamSessionId ? { streamId: envelope.streamSessionId } : {})
    }
    if (options.isEncrypted?.()) {
      emitCancelled(activeDocPath, 'document_locked', streamMeta)
      return makeRejectedWriteResult(
        envelope,
        'DOCUMENT_READONLY',
        'Encrypted document is blocked from AI bridge access'
      )
    }
    if (options.isReadOnly?.()) {
      emitCancelled(activeDocPath, 'document_locked', streamMeta)
      return makeRejectedWriteResult(envelope, 'DOCUMENT_READONLY', 'Document is read-only')
    }

    const { markdown, docVersion } = readLiveSnapshot(host)
    const tree = PieceBTree.fromText(markdown)
    const history = new TransactionHistory()

    const selectionTuple = host.getSelectionBlockRange?.() ?? null
    const selection = selectionTuple
      ? { startBlock: selectionTuple[0], endBlock: selectionTuple[1] }
      : null
    const lastInputAt = host.getLastUserInputAt?.() ?? 0
    // Exempt trusted human-ui explicit Accept/apply replay from the 1500ms active-typing window.
    // External mcp-client automatic apply requests strictly retain the guard.
    const isHumanUiExplicitApply = envelope.actor.kind === 'human-ui' && envelope.mode === 'apply'
    const isActiveTyping = isHumanUiExplicitApply
      ? false
      : lastInputAt > 0 && now() - lastInputAt < activeTypingWindowMs

    if (host.isImeBusy?.()) {
      if (!imeQueue.isSuspended) imeQueue.onCompositionStart()
    } else if (imeQueue.isSuspended) {
      imeQueue.onCommit()
    }

    envelopeDocPaths.set(envelope, activeDocPath)

    const pendingPersist: Array<Promise<void>> = []
    const pendingProposals: ProposalRecord[] = []

    const result = executeStructuredWrite(envelope, {
      tree,
      history,
      docRevision: docVersion,
      selection,
      isActiveTyping,
      idempotencyCache,
      imeQueue,
      fromImeDrain,
      ...(writeOptions?.allowApprovedDelete === true && envelope.actor.kind === 'human-ui'
        ? { allowApprovedDelete: true }
        : {}),
      timestampMs: now(),
      onStage: createOnStageHandler(activeDocPath, pendingPersist, pendingProposals)
    })

    if (pendingPersist.length > 0) {
      await Promise.all(pendingPersist)
    } else if (pendingProposals.length > 0) {
      for (const rec of pendingProposals) {
        options.onStagedProposal?.(rec)
      }
    }

    if (result.status === 'applied') {
      if (options.beforeApplyPersist) {
        await options.beforeApplyPersist({ docPath: activeDocPath, envelope, docVersion })
      }
      if (disposed) {
        emitCancelled(activeDocPath, 'consumer_disposed', streamMeta)
        return makeRejectedWriteResult(envelope, 'BRIDGE_OFFLINE', 'Live tab bridge consumer disposed')
      }
      if (options.isEncrypted?.() || options.isReadOnly?.()) {
        emitCancelled(activeDocPath, 'document_locked', streamMeta)
        return makeRejectedWriteResult(
          envelope,
          'DOCUMENT_READONLY',
          'Document became locked or read-only before write commit'
        )
      }
      const currentActivePath = options.getActiveDocPath()
      const currentHost = options.getHost()
      if (
        !currentActivePath ||
        !currentHost ||
        normalizePath(currentActivePath) !== normalizePath(activeDocPath) ||
        currentHost !== host
      ) {
        emitCancelled(activeDocPath, 'tab_switched', streamMeta)
        return makeRejectedWriteResult(envelope, 'BRIDGE_OFFLINE', 'Active document switched before write commit')
      }
      if (readLiveSnapshot(host).docVersion !== docVersion) {
        emitCancelled(activeDocPath, 'doc_version_drift', streamMeta)
        return makeRejectedWriteResult(
          envelope,
          'CAS_DOC_MISMATCH',
          'Document revision changed before write commit'
        )
      }
      const nextMarkdown = tree.toText()
      applyHostReplaceContent(host, nextMarkdown, {
        isolate: true,
        origin: 'ai-bridge',
        undoGroupId: result.undoGroupId ?? envelope.undoGroup?.groupId ?? `ai:${envelope.requestId}`,
        undoLabel: envelope.undoGroup?.label ?? `AI: ${envelope.op.kind}`
      })
      const afterSnapshot = readLiveSnapshot(host)
      return {
        ...result,
        docRevision: afterSnapshot.docVersion,
        docFingerprint: computeDocFingerprint(afterSnapshot.markdown)
      }
    }

    if (result.status === 'staged' && result.degradedReason === 'ACTIVE_TYPING_WINDOW') {
      emitCancelled(activeDocPath, 'ACTIVE_TYPING_WINDOW', streamMeta)
    } else if (result.status === 'rejected' && result.error) {
      const code = result.error.code
      if (
        code === 'CAS_DOC_MISMATCH' ||
        code === 'CAS_ANCHOR_MISMATCH' ||
        code === 'ANCHOR_AMBIGUOUS' ||
        code === 'DOCUMENT_READONLY' ||
        code === 'BRIDGE_OFFLINE'
      ) {
        emitCancelled(activeDocPath, code, streamMeta)
      }
    }

    return result
  }

  const handleRequest = async(payload: LiveTabBridgeRequestPayload): Promise<void> => {
    if (disposed || !payload || typeof payload.requestId !== 'string') return

    const replyOk = (result?: unknown): void => {
      if (disposed) return
      options.transport.sendResponse({ requestId: payload.requestId, ok: true, result })
    }
    const replyErr = (code: WriteErrorCode | undefined, message: string): void => {
      if (disposed) return
      options.transport.sendResponse({
        requestId: payload.requestId,
        ok: false,
        error: { ...(code ? { code } : {}), message }
      })
    }

    try {
      const matched = resolveMatchingHost(payload.fileReal, payload.tabPath)
      if (!matched) {
        if (payload.method === 'streamAbort') {
          const params = payload.params as StreamAbortParams & { readonly timedOutRequestId?: string }
          const rawReason = params?.reason ?? 'stream_abort'
          const isIpcTimeout = /timed out/i.test(rawReason) || Boolean(params?.timedOutRequestId)
          if (params?.streamSessionId) {
            ownedStreamIds.delete(params.streamSessionId)
            rememberCancelledStream(params.streamSessionId)
            suppressedAbortEmitIds.add(params.streamSessionId)
            try {
              options.slotManager.abort(params.streamSessionId, rawReason)
            } finally {
              suppressedAbortEmitIds.delete(params.streamSessionId)
            }
          }
          if (isIpcTimeout) {
            reportIpcTimeout(
              payload.tabPath || payload.fileReal,
              params?.timedOutRequestId ?? payload.requestId,
              rawReason
            )
          }
          replyOk(undefined)
          return
        }
        if (
          payload.method === 'executeWrite' ||
          payload.method === 'streamStart' ||
          payload.method === 'streamChunk' ||
          payload.method === 'streamFinish'
        ) {
          emitCancelled(payload.tabPath || payload.fileReal, 'host_mismatch', {
            requestId: payload.requestId
          })
        }
        replyErr('BRIDGE_OFFLINE', `Live tab is not active for ${payload.fileReal}`)
        return
      }
      if (payload.method !== 'streamAbort' && options.isEncrypted?.()) {
        if (
          payload.method === 'executeWrite' ||
          payload.method === 'streamStart' ||
          payload.method === 'streamChunk' ||
          payload.method === 'streamFinish'
        ) {
          emitCancelled(matched.docPath, 'document_locked', { requestId: payload.requestId })
        }
        replyErr('DOCUMENT_READONLY', 'Encrypted document is blocked from AI bridge access')
        return
      }
      const { host, docPath } = matched

      switch (payload.method) {
        case 'getOutline': {
          const input = payload.params as { path?: string } | undefined
          const { markdown, docVersion } = readLiveSnapshot(host)
          const res: GetOutlineResponse = getOutlineFromMarkdown({
            path: input?.path ?? docPath,
            markdown,
            source: 'live-editor',
            docRevision: docVersion
          })
          replyOk(res)
          return
        }
        case 'readSection': {
          const input = payload.params as ReadSectionInput
          const { markdown, docVersion } = readLiveSnapshot(host)
          const res: ReadSectionResponse = readSectionFromMarkdown({
            ...input,
            path: input?.path ?? docPath,
            markdown,
            source: 'live-editor',
            docRevision: docVersion
          })
          replyOk(res)
          return
        }
        case 'executeWrite': {
          const envelope = payload.params as StructuredWriteEnvelope
          const res = await runWriteOnLiveHost(host, docPath, envelope, payload.options)
          replyOk(res)
          return
        }
        case 'streamStart': {
          const params = payload.params as StreamStartParams
          const fp = computeDocFingerprint(readLiveSnapshot(host).markdown)
          options.slotManager.start({
            docId: docPath,
            docPath: params.docPath,
            streamId: params.streamSessionId,
            anchor: params.anchor,
            blockSpan: {
              blockIndex: params.anchor?.blockIndexHint ?? 0,
              utf16Start: 0,
              utf16End: 0
            },
            actor: params.actor,
            baseDocFingerprint: fp
          })
          ownedStreamIds.add(params.streamSessionId)
          replyOk(undefined)
          return
        }
        case 'streamChunk': {
          const params = payload.params as StreamChunkParams
          options.slotManager.chunk(params.streamSessionId, {
            seq: params.seq,
            deltaText: params.deltaText
          })
          replyOk(undefined)
          return
        }
        case 'streamFinish': {
          const params = payload.params as StreamFinishParams
          if (cancelledStreamIds.has(params.streamSessionId)) {
            ownedStreamIds.delete(params.streamSessionId)
            replyOk(
              makeRejectedWriteResult(
                {
                  ...params.envelope,
                  mode: params.mode,
                  streamSessionId: params.streamSessionId
                },
                'BRIDGE_OFFLINE',
                `Stream session ${params.streamSessionId} was already cancelled`
              )
            )
            return
          }
          try {
            options.slotManager.finish(params.streamSessionId)
          } catch {
            // Stream slot may already have been GC'd or aborted; still validate CAS/envelope cleanly.
          } finally {
            ownedStreamIds.delete(params.streamSessionId)
          }
          const res = await runWriteOnLiveHost(host, docPath, {
            ...params.envelope,
            mode: params.mode,
            streamSessionId: params.streamSessionId
          })
          replyOk(res)
          return
        }
        case 'streamAbort': {
          const params = payload.params as StreamAbortParams & { readonly timedOutRequestId?: string }
          const rawReason = params.reason ?? 'stream_abort'
          const isIpcTimeout = /timed out/i.test(rawReason) || Boolean(params.timedOutRequestId)
          if (isIpcTimeout) {
            reportIpcTimeout(
              docPath,
              params.timedOutRequestId ?? payload.requestId,
              rawReason,
              params.streamSessionId || undefined
            )
          } else {
            ownedStreamIds.delete(params.streamSessionId)
            rememberCancelledStream(params.streamSessionId)
            options.slotManager.abort(params.streamSessionId, params.reason)
          }
          replyOk(undefined)
          return
        }
        default: {
          replyErr('INVALID_ENVELOPE', `Unsupported bridge method: ${String(payload.method)}`)
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      replyErr(mapSlotErrorCode(err), message)
    }
  }

  const unsubscribe = options.transport.onRequest((payload) => {
    void handleRequest(payload)
  })

  return {
    flushImeQueue(): StructuredWriteResult[] {
      if (disposed) return []
      const activePath = options.getActiveDocPath()
      if (
        (lastActiveDocPath ? normalizePath(lastActiveDocPath) : null) !==
        (activePath ? normalizePath(activePath) : null)
      ) {
        handleActiveDocChange(activePath)
      }
      if (options.isReadOnly?.() || options.isEncrypted?.()) return []
      const host = options.getHost()
      if (!activePath || !host || host.isImeBusy?.()) return []
      const activeNorm = normalizePath(activePath)
      imeQueue.onCommit()
      const results: StructuredWriteResult[] = []
      const pendingPersist: Array<Promise<void>> = []
      const pendingProposals: ProposalRecord[] = []
      const onStage = createOnStageHandler(activePath, pendingPersist, pendingProposals)
      imeQueue.drain((envelope) => {
        const ownerPath = envelopeDocPaths.get(envelope)
        if (ownerPath && normalizePath(ownerPath) !== activeNorm) {
          emitCancelled(ownerPath, 'tab_switched', { requestId: envelope.requestId })
          return makeRejectedWriteResult(
            envelope,
            'BRIDGE_OFFLINE',
            'Queued write discarded because active document changed'
          )
        }
        const { markdown, docVersion } = readLiveSnapshot(host)
        const tree = PieceBTree.fromText(markdown)
        const history = new TransactionHistory()
        const selectionTuple = host.getSelectionBlockRange?.() ?? null
        const selection = selectionTuple
          ? { startBlock: selectionTuple[0], endBlock: selectionTuple[1] }
          : null
        const res = executeStructuredWrite(envelope, {
          tree,
          history,
          docRevision: docVersion,
          selection,
          idempotencyCache,
          imeQueue,
          fromImeDrain: true,
          timestampMs: now(),
          onStage
        })
        let finalResult = res
        if (res.status === 'applied') {
          applyHostReplaceContent(host, tree.toText(), {
            isolate: true,
            origin: 'ai-bridge',
            undoGroupId: res.undoGroupId ?? envelope.undoGroup?.groupId ?? `ai:${envelope.requestId}`,
            undoLabel: envelope.undoGroup?.label ?? `AI: ${envelope.op.kind}`
          })
          const afterSnapshot = readLiveSnapshot(host)
          finalResult = {
            ...res,
            docRevision: afterSnapshot.docVersion,
            docFingerprint: computeDocFingerprint(afterSnapshot.markdown)
          }
        }
        results.push(finalResult)
        return finalResult
      })
      if (pendingPersist.length > 0) {
        void Promise.all(pendingPersist)
      } else if (pendingProposals.length > 0) {
        for (const rec of pendingProposals) {
          options.onStagedProposal?.(rec)
        }
      }
      return results
    },
    handleActiveDocChange,
    handleDocClosed,
    handleStreamIdleGc(streamId: string, docId: string): void {
      ownedStreamIds.delete(streamId)
      rememberCancelledStream(streamId)
      emitCancelled(docId, 'idle_timeout', { streamId })
    },
    handleStreamAborted(streamId: string, docId: string, reason?: string): void {
      ownedStreamIds.delete(streamId)
      rememberCancelledStream(streamId)
      if (suppressedAbortEmitIds.has(streamId) || suppressNextDisposeEmit) return
      emitCancelled(docId, reason ?? 'stream_abort', { streamId })
    },
    reportIpcTimeout,
    dispose(disposeOptions?: { readonly silent?: boolean }): void {
      if (disposed) return
      disposed = true
      const silent = Boolean(disposeOptions?.silent)
      suppressNextDisposeEmit = silent
      try {
        unsubscribe()
        for (const id of Array.from(ownedStreamIds)) {
          rememberCancelledStream(id)
          options.slotManager.abort(id, 'consumer_disposed')
        }
        ownedStreamIds.clear()
        filterImeQueue(() => true, 'tab_closed', silent)
      } finally {
        suppressNextDisposeEmit = false
      }
    }
  }
}
