import crypto from 'node:crypto'
import type {
  BridgeActor,
  DegradedReason,
  ProposalRecord,
  Sha256Digest,
  StagedProposalSummary,
  StructuredWriteEnvelope
} from '@inkiva/inkivaya/headless'

export class StagingProposalStore {
  private readonly _records = new Map<string, ProposalRecord>()

  stage(input: {
    readonly proposalId?: string
    readonly envelope: StructuredWriteEnvelope
    readonly payloadHash: Sha256Digest
    readonly rebased: boolean
    readonly degradedFromApply: boolean
    readonly degradedReason?: DegradedReason
  }): ProposalRecord {
    if (input.envelope.op.kind === 'resolve_proposal') {
      throw new Error('Cannot stage a resolve_proposal operation')
    }
    const proposalId = input.proposalId?.trim() || `prop_${crypto.randomBytes(8).toString('hex')}`
    const existing = this._records.get(proposalId)
    if (existing) {
      if (existing.docPath !== input.envelope.docPath) {
        throw new Error(
          `Proposal ID ${proposalId} already exists for document ${existing.docPath}`
        )
      }
      if (existing.payloadHash === input.payloadHash) {
        return existing
      }
    }
    const now = new Date().toISOString()
    const record: ProposalRecord = {
      proposalId,
      requestId: input.envelope.requestId,
      payloadHash: input.payloadHash,
      docPath: input.envelope.docPath,
      actor: input.envelope.actor,
      status: existing?.status ?? 'pending',
      baseDocRevision: input.envelope.baseDocRevision,
      baseDocFingerprint: input.envelope.baseDocFingerprint,
      op: input.envelope.op,
      ...(input.rebased ? { rebased: true } : {}),
      degradedFromApply: input.degradedFromApply,
      ...(input.degradedReason ? { degradedReason: input.degradedReason } : {}),
      ...(input.envelope.streamSessionId ? { streamSessionId: input.envelope.streamSessionId } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    this._records.set(proposalId, record)
    return record
  }

  get(proposalId: string): ProposalRecord | undefined {
    return this._records.get(proposalId)
  }

  list(docPath?: string): StagedProposalSummary[] {
    const out: StagedProposalSummary[] = []
    for (const rec of this._records.values()) {
      if (docPath && rec.docPath !== docPath) continue
      out.push({
        proposalId: rec.proposalId,
        requestId: rec.requestId,
        docPath: rec.docPath,
        actor: rec.actor,
        status: rec.status,
        baseDocRevision: rec.baseDocRevision,
        degradedFromApply: rec.degradedFromApply,
        degradedReason: rec.degradedReason,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        opKind: rec.op.kind
      })
    }
    return out
  }

  updateStatus(
    proposalId: string,
    status: ProposalRecord['status']
  ): ProposalRecord | undefined {
    const existing = this._records.get(proposalId)
    if (!existing) return undefined
    const updated: ProposalRecord = {
      ...existing,
      status,
      updatedAt: new Date().toISOString()
    }
    this._records.set(proposalId, updated)
    return updated
  }

  canResolve(
    record: ProposalRecord,
    actor: BridgeActor,
    decision: 'accept' | 'reject' | 'withdraw'
  ): boolean {
    if (decision === 'accept') {
      return actor.kind === 'human-ui'
    }
    if (actor.kind === 'human-ui') {
      return true
    }
    // mcp-client / plugin may only reject or withdraw their own proposals
    return record.actor.kind === actor.kind && record.actor.id === actor.id
  }
}
