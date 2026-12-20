/**
 * Local protocol mirror for M2→M3 architecture freeze `v1.1-freeze-final`.
 *
 * Mirror of `packages/inkivaya/src/protocol/aiBridge.ts`.
 * Switch to direct imports from `@inkiva/inkivaya` once Stream A's baseline PR merges into `develop`.
 */

export const AI_STREAM_HIGHLIGHT_NAMESPACE = 'plugin:ai-bridge:stream' as const
export const AI_STREAM_MAX_BUFFER_BYTES = 256 * 1024
export const AI_STREAM_MAX_CONCURRENT_SLOTS = 2
export const AI_STREAM_IDLE_GC_MS = 30_000
export const STAGING_FILE_MODE = 0o600

export type ActorKind = 'human-ui' | 'mcp-client' | 'plugin' | 'internal'

export interface ProposalActor {
  readonly kind: ActorKind
  readonly id: string
  readonly label?: string
}

export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'stale'
export type ProposalResolutionAction = 'accept' | 'reject' | 'withdraw'

export type AiBridgeErrorCode =
  | 'BUFFER_LIMIT_EXCEEDED'
  | 'SLOT_LIMIT_EXCEEDED'
  | 'SLOT_NOT_FOUND'
  | 'SLOT_CLOSED'
  | 'INVALID_SEQUENCE'
  | 'FORBIDDEN_ACTOR'
  | 'PROPOSAL_NOT_FOUND'
  | 'PROPOSAL_INVALID_STATE'
  | 'PROPOSAL_STALE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'STAGING_IO_ERROR'
  | 'INVALID_DOC_PATH'

export interface AiStreamAnchor {
  readonly blockIndex: number
  readonly utf16Start: number
  readonly utf16End: number
}

export interface StructuredWritePayload {
  readonly kind: 'replace-range' | 'insert-block' | 'append-block'
  readonly text: string
}

export interface StructuredWriteEnvelope {
  readonly requestId: string
  readonly baseFingerprint: string
  readonly anchor: AiStreamAnchor
  readonly payload: StructuredWritePayload
}

export interface ProposalRecord {
  readonly proposalId: string
  readonly docPath: string
  readonly docHash: string
  readonly requestId: string
  readonly payloadHash: string
  readonly createdBy: ProposalActor
  readonly status: ProposalStatus
  readonly baseFingerprint: string
  readonly envelope: StructuredWriteEnvelope
  readonly createdAt: string
  readonly updatedAt: string
  readonly resolvedAt?: string
  readonly resolvedBy?: ProposalActor
  readonly reason?: string
}
