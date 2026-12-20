/**
 * Inkivaya M2→M3 Frozen AI Bridge Protocol Contract (v1.1-freeze-final).
 * Pure TypeScript types and constants only — zero runtime dependencies.
 */

export const AI_BRIDGE_PROTOCOL_VERSION = '1.0' as const
export const BRIDGE_SERVICE_NAME = 'ai.bridge' as const
export const AI_BRIDGE_MAX_FRAME_BYTES = 4 * 1024 * 1024
export const AI_BRIDGE_MAX_PAYLOAD_BYTES = 256 * 1024
export const AI_BRIDGE_IME_QUEUE_MAX = 16
export const AI_BRIDGE_DEFAULT_MAX_BLOCKS = 200
export const AI_BRIDGE_HARD_MAX_BLOCKS = 500
export const AI_STREAM_MAX_CONCURRENT_PER_DOC = 2
export const AI_STREAM_IDLE_GC_MS = 30_000
export const AI_STREAM_HIGHLIGHT_NAMESPACE = 'plugin:ai-bridge:stream' as const

export type Sha256Digest = `sha256:${string}`

export interface BridgeActor {
  readonly kind: 'human-ui' | 'mcp-client' | 'plugin'
  readonly id: string
}

export interface BlockAnchor {
  readonly headingPath: readonly string[]
  readonly blockIndexHint?: number
  readonly blockFingerprint: Sha256Digest
  readonly prevBlockFingerprint?: Sha256Digest
  readonly nextBlockFingerprint?: Sha256Digest
}

export type StructuredWriteOp =
  | { readonly kind: 'replace_section'; readonly headingPath: readonly string[]; readonly headingFingerprint: Sha256Digest; readonly includeSubsections?: boolean; readonly preserveHeading?: boolean; readonly markdown: string }
  | { readonly kind: 'insert_after_heading'; readonly headingPath: readonly string[]; readonly headingFingerprint: Sha256Digest; readonly position: 'start' | 'end'; readonly markdown: string }
  | { readonly kind: 'patch_block'; readonly anchor: BlockAnchor; readonly markdown: string }
  | { readonly kind: 'insert_blocks'; readonly anchor: BlockAnchor | null; readonly position: 'before' | 'after'; readonly markdown: string }
  | { readonly kind: 'delete_block'; readonly anchor: BlockAnchor }
  | { readonly kind: 'resolve_proposal'; readonly proposalId: string; readonly decision: 'accept' | 'reject' | 'withdraw' }

export interface StructuredWriteEnvelope {
  readonly protocolVersion: typeof AI_BRIDGE_PROTOCOL_VERSION
  readonly requestId: string
  readonly docPath: string
  readonly actor: BridgeActor
  readonly mode: 'apply' | 'stage'
  readonly baseDocRevision: number
  readonly baseDocFingerprint: Sha256Digest
  readonly op: StructuredWriteOp
  readonly undoGroup?: { readonly groupId: string; readonly label: string }
  readonly streamSessionId?: string
}

export type WriteResultStatus = 'applied' | 'staged' | 'queued_for_ime' | 'rejected'
export type WriteErrorCode =
  | 'CAS_DOC_MISMATCH' | 'CAS_ANCHOR_MISMATCH' | 'ANCHOR_AMBIGUOUS'
  | 'PATH_OUT_OF_SCOPE' | 'DOCUMENT_READONLY' | 'PROPOSAL_NOT_FOUND'
  | 'PROPOSAL_STALE' | 'QUEUE_FULL' | 'INVALID_ENVELOPE'
  | 'FORBIDDEN_ACTOR' | 'IDEMPOTENCY_CONFLICT' | 'BRIDGE_OFFLINE'

export type DegradedReason =
  | 'CURSOR_NEIGHBORHOOD' | 'ACTIVE_TYPING_WINDOW' | 'IME_CAS_DRIFT'
  | 'IME_QUEUE_FULL' | 'DELETE_GUARD'

export interface StructuredWriteResult {
  readonly requestId: string
  readonly status: WriteResultStatus
  readonly docPath: string
  readonly docRevision: number
  readonly docFingerprint: Sha256Digest
  readonly proposalId?: string
  readonly undoGroupId?: string
  readonly rebased?: boolean
  readonly degradedFromApply?: boolean
  readonly degradedReason?: DegradedReason
  readonly error?: { readonly code: WriteErrorCode; readonly message: string; readonly retryHint?: 'REFETCH_OUTLINE' | 'USE_STAGE_MODE' | 'RETRY_AFTER_IME' }
}

export interface ProposalRecord {
  readonly proposalId: string
  readonly requestId: string
  readonly payloadHash: Sha256Digest
  readonly docPath: string
  readonly actor: BridgeActor
  readonly status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'stale'
  readonly baseDocRevision: number
  readonly baseDocFingerprint: Sha256Digest
  readonly op: Exclude<StructuredWriteOp, { kind: 'resolve_proposal' }>
  readonly rebased?: boolean
  readonly degradedFromApply: boolean
  readonly degradedReason?: DegradedReason
  readonly streamSessionId?: string
  readonly createdAt: string
  readonly updatedAt: string
}

export type StagedProposalSummary = Pick<
  ProposalRecord,
  'proposalId' | 'requestId' | 'docPath' | 'actor' | 'status' | 'baseDocRevision' | 'degradedFromApply' | 'degradedReason' | 'createdAt' | 'updatedAt'
> & { readonly opKind: ProposalRecord['op']['kind'] }

export interface AnchoredOutlineSection {
  readonly id: string
  readonly level: 1 | 2 | 3 | 4 | 5 | 6
  readonly title: string
  readonly slug: string
  readonly startLine: number
  readonly endLine: number
  readonly ownContentEndLine: number
  readonly tokenEstimate: number
  readonly headingPath: readonly string[]
  readonly blockIndex: number
  readonly blockFingerprint: Sha256Digest
  readonly headingFingerprint: Sha256Digest
  readonly sectionBlockRange: readonly [startBlock: number, endBlockExclusive: number]
}

export interface GetOutlineResponse {
  readonly path: string
  readonly source: 'live-editor' | 'disk-cold'
  readonly docRevision: number
  readonly docFingerprint: Sha256Digest
  readonly totalTokens: number
  readonly sections: readonly AnchoredOutlineSection[]
}

export interface ReadSectionInput {
  readonly path: string
  readonly heading?: string
  readonly headingPath?: readonly string[]
  readonly includeSubsections?: boolean
  readonly includeBlocks?: boolean
  readonly blockOffset?: number
  readonly maxBlocks?: number
}

export interface AnchoredBlockDescriptor {
  readonly blockIndex: number
  readonly kind: string
  readonly startLine: number
  readonly endLine: number
  readonly blockFingerprint: Sha256Digest
  readonly content: string
}

export interface ReadSectionResponse {
  readonly path: string
  readonly source: 'live-editor' | 'disk-cold'
  readonly docRevision: number
  readonly docFingerprint: Sha256Digest
  readonly section: {
    readonly id: string
    readonly title: string
    readonly headingPath: readonly string[]
    readonly blockIndex: number
    readonly blockFingerprint: Sha256Digest
    readonly headingFingerprint: Sha256Digest
    readonly startLine: number
    readonly endLine: number
    readonly content: string
    readonly tokens: number
    readonly blocks?: readonly AnchoredBlockDescriptor[]
    readonly totalSectionBlocks?: number
    readonly truncated?: boolean
  }
}

export interface BridgeLockFile {
  readonly protocolVersion: typeof AI_BRIDGE_PROTOCOL_VERSION
  readonly pid: number
  readonly startedAt: string
  readonly transport: 'unix' | 'named-pipe'
  readonly endpoint: string
  readonly token: string
  readonly workspaces: readonly string[]
}

export interface StreamStartParams { readonly streamSessionId: string; readonly docPath: string; readonly anchor: BlockAnchor | null; readonly actor: BridgeActor }
export interface StreamChunkParams { readonly streamSessionId: string; readonly seq: number; readonly deltaText: string }
export interface StreamFinishParams { readonly streamSessionId: string; readonly mode: 'stage' | 'apply'; readonly envelope: StructuredWriteEnvelope }
export interface StreamAbortParams { readonly streamSessionId: string; readonly reason?: string }

export interface BridgeRequestDispatcher {
  getOutline(input: { readonly path: string }): Promise<GetOutlineResponse>
  readSection(input: ReadSectionInput): Promise<ReadSectionResponse>
  executeWrite(envelope: StructuredWriteEnvelope): Promise<StructuredWriteResult>
  listProposals(input: { readonly path?: string }): Promise<readonly StagedProposalSummary[]>
  streamStart?(params: StreamStartParams): Promise<void>
  streamChunk?(params: StreamChunkParams): Promise<void>
  streamFinish?(params: StreamFinishParams): Promise<StructuredWriteResult>
  streamAbort?(params: StreamAbortParams): Promise<void>
}

export interface BridgeServiceConfig {
  readonly userDataPath: string
  readonly getWorkspaces: () => readonly string[]
  readonly dispatcher: BridgeRequestDispatcher
  readonly maxFrameBytes?: number
  readonly authTimeoutMs?: number
}
