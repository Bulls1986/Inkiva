import { open, readFile, stat } from 'node:fs/promises'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  AI_STREAM_IDLE_GC_MS,
  AI_STREAM_MAX_CONCURRENT_PER_DOC,
  IdempotencyCache,
  PieceBTree,
  TransactionHistory,
  computeDocFingerprint,
  computePayloadHash,
  executeStructuredWrite,
  getOutlineFromMarkdown,
  readSectionFromMarkdown,
  sha256Digest,
  type BridgeRequestDispatcher,
  type GetOutlineResponse,
  type ReadSectionInput,
  type ReadSectionResponse,
  type StagedProposalSummary,
  type StreamAbortParams,
  type StreamChunkParams,
  type StreamFinishParams,
  type StreamStartParams,
  type StructuredWriteEnvelope,
  type StructuredWriteResult
} from '@inkiva/inkivaya/headless'
import { isEncryptedDocumentContent } from '../../shared/encryption/documentEncryptionFormat'
import { atomicWriteFileWithMode } from './bridgeLock'
import type { PerFileMutex } from './fileMutex'
import type { StagingProposalStore } from './proposalStore'
import { BridgeScopeError, MAX_DOC_BYTES, type BridgeWorkspaceScope } from './workspaceScope'

export interface LiveTabWriteOptions {
  readonly allowApprovedDelete?: boolean
}

export interface LiveTabRouter {
  hasLiveTab(fileReal: string): boolean
  getOutline(fileReal: string, relativePath: string): Promise<GetOutlineResponse>
  readSection(fileReal: string, input: ReadSectionInput): Promise<ReadSectionResponse>
  executeWrite(
    fileReal: string,
    envelope: StructuredWriteEnvelope,
    options?: LiveTabWriteOptions
  ): Promise<StructuredWriteResult>
  streamStart?(fileReal: string, params: StreamStartParams): Promise<void>
  streamChunk?(fileReal: string, params: StreamChunkParams): Promise<void>
  streamFinish?(fileReal: string, params: StreamFinishParams): Promise<StructuredWriteResult>
  streamAbort?(fileReal: string, params: StreamAbortParams): Promise<void>
}

export interface DualStateDispatcherOptions {
  readonly workspaceScope: BridgeWorkspaceScope
  readonly fileMutex: PerFileMutex
  readonly proposals: StagingProposalStore
  readonly liveTabRouter?: LiveTabRouter
  readonly idempotencyCache?: IdempotencyCache
  readonly streamIdleGcMs?: number
  readonly isEncryptedPath?: (fileReal: string) => boolean
}

interface StreamSessionState {
  readonly params: StreamStartParams
  readonly fileReal: string
  lastSeq: number
  text: string
  byteLength: number
  timer: ReturnType<typeof setTimeout> | null
}

const EMPTY_DIGEST = sha256Digest('')

const ENCRYPTED_DOCUMENT_MESSAGE =
  'Refusing plaintext bridge access to encrypted document (INKIVA-ENC-v1).'

const assertNotEncryptedEnvelope = (content: string, docPath: string): void => {
  if (isEncryptedDocumentContent(content)) {
    throw new Error(`ENCRYPTED_DOCUMENT_BLOCKED: ${ENCRYPTED_DOCUMENT_MESSAGE} (${docPath})`)
  }
}

function makeRejectedResult(
  envelope: StructuredWriteEnvelope,
  code: NonNullable<StructuredWriteResult['error']>['code'],
  message: string,
  docRevision = 0,
  docFingerprint = EMPTY_DIGEST
): StructuredWriteResult {
  return {
    requestId: envelope.requestId,
    status: 'rejected',
    docPath: envelope.docPath,
    docRevision,
    docFingerprint,
    error: { code, message }
  }
}

const hasEncryptedHeaderOnDisk = async(filePath: string): Promise<boolean> => {
  if (!filePath || typeof filePath !== 'string' || filePath.includes('\0')) return false
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(filePath, 'r')
    const buf = Buffer.alloc(512)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    if (bytesRead <= 0) return false
    return isEncryptedDocumentContent(buf.subarray(0, bytesRead).toString('utf8'))
  } catch {
    return false
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export function createDualStateDispatcher(
  options: DualStateDispatcherOptions
): BridgeRequestDispatcher {
  const { workspaceScope, fileMutex, proposals, liveTabRouter } = options
  const idempotencyCache = options.idempotencyCache ?? new IdempotencyCache()
  const streamIdleGcMs = options.streamIdleGcMs ?? AI_STREAM_IDLE_GC_MS
  const isEncryptedPath = options.isEncryptedPath ?? (() => false)
  const streams = new Map<string, StreamSessionState>()

  const isFileEncrypted = async(fileReal: string): Promise<boolean> => {
    if (isEncryptedPath(fileReal)) return true
    return hasEncryptedHeaderOnDisk(fileReal)
  }

  const assertNotEncryptedFile = async(fileReal: string, docPath: string): Promise<void> => {
    if (await isFileEncrypted(fileReal)) {
      throw new Error(`ENCRYPTED_DOCUMENT_BLOCKED: ${ENCRYPTED_DOCUMENT_MESSAGE} (${docPath})`)
    }
  }

  const dropStream = (sessionId: string): StreamSessionState | undefined => {
    const existing = streams.get(sessionId)
    if (!existing) return undefined
    if (existing.timer) clearTimeout(existing.timer)
    streams.delete(sessionId)
    return existing
  }

  const refreshStreamTimer = (session: StreamSessionState): void => {
    if (session.timer) clearTimeout(session.timer)
    session.timer = setTimeout(() => {
      const removed = dropStream(session.params.streamSessionId)
      if (removed && liveTabRouter?.streamAbort) {
        void liveTabRouter.streamAbort(removed.fileReal, {
          streamSessionId: removed.params.streamSessionId,
          reason: 'idle_timeout'
        })
      }
    }, streamIdleGcMs)
    session.timer.unref?.()
  }

  const mirrorLiveStagedResult = (
    envelope: StructuredWriteEnvelope,
    relativePath: string,
    result: StructuredWriteResult
  ): void => {
    if (
      result.status !== 'staged' ||
      !result.proposalId ||
      envelope.op.kind === 'resolve_proposal'
    ) {
      return
    }
    const payloadHash = computePayloadHash({
      docPath: relativePath,
      mode: envelope.mode,
      baseDocRevision: envelope.baseDocRevision,
      baseDocFingerprint: envelope.baseDocFingerprint,
      op: envelope.op
    })
    proposals.stage({
      proposalId: result.proposalId,
      envelope: {
        ...envelope,
        docPath: relativePath
      },
      payloadHash,
      rebased: Boolean(result.rebased),
      degradedFromApply: Boolean(result.degradedFromApply),
      degradedReason: result.degradedReason
    })
  }

  const executeColdWrite = async(
    fileReal: string,
    relativePath: string,
    envelope: StructuredWriteEnvelope,
    writeOptions?: LiveTabWriteOptions
  ): Promise<StructuredWriteResult> => {
    const original = await readFile(fileReal, 'utf8')
    if (isEncryptedDocumentContent(original)) {
      return makeRejectedResult(envelope, 'DOCUMENT_READONLY', ENCRYPTED_DOCUMENT_MESSAGE)
    }
    const tree = PieceBTree.fromText(original)
    const history = new TransactionHistory()
    const normalizedEnvelope: StructuredWriteEnvelope = {
      ...envelope,
      docPath: relativePath
    }

    const result = executeStructuredWrite(normalizedEnvelope, {
      tree,
      history,
      docRevision: 0,
      idempotencyCache,
      ...(writeOptions?.allowApprovedDelete === true && envelope.actor.kind === 'human-ui'
        ? { allowApprovedDelete: true }
        : {}),
      onStage: (meta) => {
        const record = proposals.stage(meta)
        return { proposalId: record.proposalId }
      }
    })

    if (result.status === 'applied') {
      const nextText = tree.toText()
      const fileMode = (await stat(fileReal)).mode & 0o777
      await atomicWriteFileWithMode(fileReal, nextText, fileMode)
      return {
        ...result,
        docRevision: 0,
        docFingerprint: computeDocFingerprint(nextText)
      }
    }

    return result
  }

  const executeResolveProposal = async(
    fileReal: string,
    relativePath: string,
    envelope: StructuredWriteEnvelope
  ): Promise<StructuredWriteResult> => {
    if (envelope.op.kind !== 'resolve_proposal') {
      return makeRejectedResult(envelope, 'INVALID_ENVELOPE', 'Expected resolve_proposal operation')
    }
    const { proposalId, decision } = envelope.op
    if (decision === 'accept' && envelope.actor.kind !== 'human-ui') {
      return makeRejectedResult(
        envelope,
        'FORBIDDEN_ACTOR',
        'resolve_proposal(accept) requires actor.kind === "human-ui"'
      )
    }
    const record = proposals.get(proposalId)
    if (!record) {
      return makeRejectedResult(envelope, 'PROPOSAL_NOT_FOUND', `Proposal not found: ${proposalId}`)
    }
    if (record.docPath !== relativePath) {
      return makeRejectedResult(
        envelope,
        'PROPOSAL_NOT_FOUND',
        `Proposal ${proposalId} does not belong to document: ${relativePath}`
      )
    }
    if (!proposals.canResolve(record, envelope.actor, decision)) {
      return makeRejectedResult(
        envelope,
        'FORBIDDEN_ACTOR',
        `Actor "${envelope.actor.kind}:${envelope.actor.id}" cannot ${decision} proposal ${proposalId}`
      )
    }
    if (record.status !== 'pending') {
      return makeRejectedResult(
        envelope,
        'PROPOSAL_STALE',
        `Proposal ${proposalId} is already ${record.status}`
      )
    }

    if (decision === 'reject' || decision === 'withdraw') {
      if (await isFileEncrypted(fileReal)) {
        return makeRejectedResult(envelope, 'DOCUMENT_READONLY', ENCRYPTED_DOCUMENT_MESSAGE)
      }
      const currentMd = await readFile(fileReal, 'utf8').catch(() => '')
      if (isEncryptedDocumentContent(currentMd)) {
        return makeRejectedResult(envelope, 'DOCUMENT_READONLY', ENCRYPTED_DOCUMENT_MESSAGE)
      }
      const nextStatus = decision === 'reject' ? 'rejected' : 'withdrawn'
      proposals.updateStatus(proposalId, nextStatus)
      return {
        requestId: envelope.requestId,
        status: 'rejected',
        docPath: relativePath,
        docRevision: 0,
        docFingerprint: computeDocFingerprint(currentMd),
        proposalId
      }
    }

    if (await isFileEncrypted(fileReal)) {
      return makeRejectedResult(envelope, 'DOCUMENT_READONLY', ENCRYPTED_DOCUMENT_MESSAGE)
    }

    // human-ui accept: replay the staged write envelope against live or cold disk
    const replayEnvelope: StructuredWriteEnvelope = {
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: `${envelope.requestId}:accept:${proposalId}`,
      docPath: relativePath,
      actor: envelope.actor,
      mode: 'apply',
      baseDocRevision: record.baseDocRevision,
      baseDocFingerprint: record.baseDocFingerprint,
      op: record.op
    }
    const replayOptions: LiveTabWriteOptions | undefined =
      record.op.kind === 'delete_block' && envelope.actor.kind === 'human-ui'
        ? { allowApprovedDelete: true }
        : undefined
    const applyResult = liveTabRouter?.hasLiveTab(fileReal)
      ? await liveTabRouter.executeWrite(fileReal, replayEnvelope, replayOptions)
      : await executeColdWrite(fileReal, relativePath, replayEnvelope, replayOptions)

    proposals.updateStatus(proposalId, applyResult.status === 'applied' ? 'accepted' : 'stale')
    return {
      ...applyResult,
      requestId: envelope.requestId,
      proposalId
    }
  }

  return {
    async getOutline(input: { readonly path: string }): Promise<GetOutlineResponse> {
      const resolved = await workspaceScope.resolveInScope(input.path)
      await assertNotEncryptedFile(resolved.fileReal, resolved.relativePath)
      if (liveTabRouter?.hasLiveTab(resolved.fileReal)) {
        return liveTabRouter.getOutline(resolved.fileReal, resolved.relativePath)
      }
      const markdown = await readFile(resolved.fileReal, 'utf8')
      assertNotEncryptedEnvelope(markdown, resolved.relativePath)
      return getOutlineFromMarkdown({
        path: resolved.relativePath,
        markdown,
        source: 'disk-cold',
        docRevision: 0
      })
    },

    async readSection(input: ReadSectionInput): Promise<ReadSectionResponse> {
      const resolved = await workspaceScope.resolveInScope(input.path)
      await assertNotEncryptedFile(resolved.fileReal, resolved.relativePath)
      if (liveTabRouter?.hasLiveTab(resolved.fileReal)) {
        return liveTabRouter.readSection(resolved.fileReal, { ...input, path: resolved.relativePath })
      }
      const markdown = await readFile(resolved.fileReal, 'utf8')
      assertNotEncryptedEnvelope(markdown, resolved.relativePath)
      return readSectionFromMarkdown({
        ...input,
        path: resolved.relativePath,
        markdown,
        source: 'disk-cold',
        docRevision: 0
      })
    },

    async executeWrite(envelope: StructuredWriteEnvelope): Promise<StructuredWriteResult> {
      let resolved: { fileReal: string; relativePath: string }
      try {
        resolved = await workspaceScope.resolveInScope(envelope.docPath)
      } catch (err) {
        if (err instanceof BridgeScopeError) {
          return makeRejectedResult(envelope, 'PATH_OUT_OF_SCOPE', err.message)
        }
        throw err
      }

      return fileMutex.run(resolved.fileReal, async() => {
        if (envelope.op.kind === 'resolve_proposal') {
          return executeResolveProposal(resolved.fileReal, resolved.relativePath, envelope)
        }

        if (await isFileEncrypted(resolved.fileReal)) {
          return makeRejectedResult(envelope, 'DOCUMENT_READONLY', ENCRYPTED_DOCUMENT_MESSAGE)
        }

        if (liveTabRouter?.hasLiveTab(resolved.fileReal)) {
          const normalizedEnvelope: StructuredWriteEnvelope = {
            ...envelope,
            docPath: resolved.relativePath
          }
          const liveResult = await liveTabRouter.executeWrite(resolved.fileReal, normalizedEnvelope)
          mirrorLiveStagedResult(normalizedEnvelope, resolved.relativePath, liveResult)
          return liveResult
        }

        return executeColdWrite(resolved.fileReal, resolved.relativePath, envelope)
      })
    },

    async listProposals(input: { readonly path?: string }): Promise<readonly StagedProposalSummary[]> {
      if (!input.path) {
        return proposals.list()
      }
      const resolved = await workspaceScope.resolveInScope(input.path)
      return proposals.list(resolved.relativePath)
    },

    async streamStart(params: StreamStartParams): Promise<void> {
      const resolved = await workspaceScope.resolveInScope(params.docPath)
      return fileMutex.run(resolved.fileReal, async() => {
        if (streams.has(params.streamSessionId)) {
          throw new Error(`DUPLICATE_STREAM_SESSION: Stream session already exists: ${params.streamSessionId}`)
        }
        await assertNotEncryptedFile(resolved.fileReal, resolved.relativePath)
        let activeForDoc = 0
        for (const s of streams.values()) {
          if (s.fileReal === resolved.fileReal) activeForDoc++
        }
        if (activeForDoc >= AI_STREAM_MAX_CONCURRENT_PER_DOC) {
          throw new Error(`QUEUE_FULL: Max concurrent streams (${AI_STREAM_MAX_CONCURRENT_PER_DOC}) reached for ${resolved.relativePath}`)
        }
        const session: StreamSessionState = {
          params: { ...params, docPath: resolved.relativePath },
          fileReal: resolved.fileReal,
          lastSeq: -1,
          text: '',
          byteLength: 0,
          timer: null
        }
        streams.set(params.streamSessionId, session)
        refreshStreamTimer(session)
        if (liveTabRouter?.streamStart && liveTabRouter.hasLiveTab(resolved.fileReal)) {
          try {
            await liveTabRouter.streamStart(resolved.fileReal, session.params)
          } catch (err) {
            dropStream(params.streamSessionId)
            throw err
          }
        }
      })
    },

    async streamChunk(params: StreamChunkParams): Promise<void> {
      const existing = streams.get(params.streamSessionId)
      if (!existing) {
        throw new Error(`Unknown stream session: ${params.streamSessionId}`)
      }
      return fileMutex.run(existing.fileReal, async() => {
        const session = streams.get(params.streamSessionId)
        if (!session) {
          throw new Error(`Unknown stream session: ${params.streamSessionId}`)
        }
        if (params.seq <= session.lastSeq) {
          return
        }
        const deltaBytes = Buffer.byteLength(params.deltaText, 'utf8')
        if (session.byteLength + deltaBytes > MAX_DOC_BYTES) {
          const removed = dropStream(params.streamSessionId)
          if (removed && liveTabRouter?.streamAbort && liveTabRouter.hasLiveTab(removed.fileReal)) {
            await liveTabRouter.streamAbort(removed.fileReal, {
              streamSessionId: removed.params.streamSessionId,
              reason: 'stream_too_large'
            }).catch(() => {})
          }
          throw new Error(`STREAM_TOO_LARGE: Stream session exceeds ${MAX_DOC_BYTES} bytes`)
        }
        session.lastSeq = params.seq
        session.text += params.deltaText
        session.byteLength += deltaBytes
        refreshStreamTimer(session)
        if (liveTabRouter?.streamChunk && liveTabRouter.hasLiveTab(session.fileReal)) {
          await liveTabRouter.streamChunk(session.fileReal, params)
        }
      })
    },

    async streamFinish(params: StreamFinishParams): Promise<StructuredWriteResult> {
      const existing = streams.get(params.streamSessionId)
      const finishEnvelope: StructuredWriteEnvelope = {
        ...params.envelope,
        mode: params.mode,
        streamSessionId: params.streamSessionId
      }
      if (!existing) {
        return makeRejectedResult(
          finishEnvelope,
          'INVALID_ENVELOPE',
          `Unknown or expired stream session: ${params.streamSessionId}`
        )
      }
      return fileMutex.run(existing.fileReal, async() => {
        const session = dropStream(params.streamSessionId)
        if (!session) {
          return makeRejectedResult(
            finishEnvelope,
            'INVALID_ENVELOPE',
            `Unknown or expired stream session: ${params.streamSessionId}`
          )
        }
        if (await isFileEncrypted(session.fileReal)) {
          return makeRejectedResult(finishEnvelope, 'DOCUMENT_READONLY', ENCRYPTED_DOCUMENT_MESSAGE)
        }
        if (liveTabRouter?.streamFinish && liveTabRouter.hasLiveTab(session.fileReal)) {
          const liveResult = await liveTabRouter.streamFinish(session.fileReal, params)
          mirrorLiveStagedResult(finishEnvelope, session.params.docPath, liveResult)
          return liveResult
        }
        return executeColdWrite(session.fileReal, session.params.docPath, finishEnvelope)
      })
    },

    async streamAbort(params: StreamAbortParams): Promise<void> {
      const existing = streams.get(params.streamSessionId)
      if (!existing) return
      return fileMutex.run(existing.fileReal, async() => {
        const session = dropStream(params.streamSessionId)
        if (session && liveTabRouter?.streamAbort && liveTabRouter.hasLiveTab(session.fileReal)) {
          await liveTabRouter.streamAbort(session.fileReal, params)
        }
      })
    }
  }
}
