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

export interface LiveTabBridgeConsumerOptions {
  readonly transport: LiveTabBridgeTransport
  readonly getActiveDocPath: () => string | null
  readonly getHost: () => EditorHostPort | null
  readonly slotManager: AiStreamSlotManager
  readonly stagingStore?: StagingStore
  readonly onStagedProposal?: (record: ProposalRecord) => void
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
  dispose(): void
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
  const ownedStreamIds = new Set<string>()
  let localProposalCounter = 0
  let disposed = false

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
    if (options.isEncrypted?.()) {
      return makeRejectedWriteResult(
        envelope,
        'DOCUMENT_READONLY',
        'Encrypted document is blocked from AI bridge access'
      )
    }
    if (options.isReadOnly?.()) {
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
        replyErr('BRIDGE_OFFLINE', `Live tab is not active for ${payload.fileReal}`)
        return
      }
      if (payload.method !== 'streamAbort' && options.isEncrypted?.()) {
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
          const params = payload.params as StreamAbortParams
          ownedStreamIds.delete(params.streamSessionId)
          options.slotManager.abort(params.streamSessionId, params.reason)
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
      if (disposed || options.isReadOnly?.() || options.isEncrypted?.()) return []
      const activePath = options.getActiveDocPath()
      const host = options.getHost()
      if (!activePath || !host || host.isImeBusy?.()) return []
      imeQueue.onCommit()
      const results: StructuredWriteResult[] = []
      const pendingPersist: Array<Promise<void>> = []
      const pendingProposals: ProposalRecord[] = []
      const onStage = createOnStageHandler(activePath, pendingPersist, pendingProposals)
      imeQueue.drain((envelope) => {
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
    dispose(): void {
      if (disposed) return
      disposed = true
      unsubscribe()
      for (const id of ownedStreamIds) {
        options.slotManager.abort(id, 'consumer_disposed')
      }
      ownedStreamIds.clear()
    }
  }
}
