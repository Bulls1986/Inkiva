import {
  computePayloadHash,
  sha256Digest,
  sha256Hex,
  type BridgeActor,
  type DegradedReason,
  type ProposalRecord,
  type Sha256Digest,
  type StagedProposalSummary,
  type StepMap,
  type StructuredWriteOp,
  type WriteErrorCode
} from '@inkiva/inkivaya'

export { computePayloadHash, sha256Digest, sha256Hex }

export const STAGING_FILE_MODE = 0o600

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)
}

function stripTrailingSlashes(value: string): string {
  return value.replace(/[\\/]+$/, '')
}

/**
 * Resolves the sidecar path contract `userData/staging/<sha256(canonicalAbsPath)>.json`.
 * Never targets `.md` files.
 */
export function resolveStagingPath(userDataDir: string, canonicalAbsPath: string): string {
  if (!userDataDir || !userDataDir.trim()) {
    throw new Error('PATH_OUT_OF_SCOPE: userDataDir must be a non-empty path.')
  }
  if (!canonicalAbsPath || !canonicalAbsPath.trim() || !isAbsolutePath(canonicalAbsPath)) {
    throw new Error(`PATH_OUT_OF_SCOPE: canonicalAbsPath must be absolute, got "${canonicalAbsPath}".`)
  }
  const docHash = sha256Hex(canonicalAbsPath)
  const sep = userDataDir.includes('\\') && !userDataDir.includes('/') ? '\\' : '/'
  return `${stripTrailingSlashes(userDataDir)}${sep}staging${sep}${docHash}.json`
}

export function toStagedProposalSummary(record: ProposalRecord): StagedProposalSummary {
  return {
    proposalId: record.proposalId,
    requestId: record.requestId,
    docPath: record.docPath,
    actor: record.actor,
    status: record.status,
    baseDocRevision: record.baseDocRevision,
    degradedFromApply: record.degradedFromApply,
    degradedReason: record.degradedReason,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    opKind: record.op.kind
  }
}

export interface StagingFsAdapter {
  mkdirp(dirPath: string): Promise<void>
  readText(filePath: string): Promise<string | null>
  writeAtomic(filePath: string, content: string, mode: number): Promise<void>
}

export interface NodeFsPromisesLike {
  mkdir(path: string, options: { recursive: true; mode?: number }): Promise<unknown>
  readFile(path: string, encoding: 'utf8'): Promise<string>
  open(
    path: string,
    flags: 'w',
    mode: number
  ): Promise<{
    writeFile(data: string, encoding: 'utf8'): Promise<void>
    sync(): Promise<void>
    close(): Promise<void>
  }>
  chmod(path: string, mode: number): Promise<void>
  rename(oldPath: string, newPath: string): Promise<void>
  unlink(path: string): Promise<void>
}

export interface NodePathLike {
  dirname(p: string): string
  join(...paths: string[]): string
}

/**
 * Builds a durable POSIX `0600` `temp + fsync + chmod + rename` adapter from injected
 * Node `fs/promises` + `path` modules so renderer code retains zero static Node imports.
 */
export function createNodeStagingFsAdapter(
  fsPromises: NodeFsPromisesLike,
  pathModule: NodePathLike
): StagingFsAdapter {
  let tmpSeq = 0
  return {
    async mkdirp(dirPath: string): Promise<void> {
      await fsPromises.mkdir(dirPath, { recursive: true, mode: 0o700 })
    },
    async readText(filePath: string): Promise<string | null> {
      try {
        return await fsPromises.readFile(filePath, 'utf8')
      } catch (err) {
        if ((err as { code?: string } | null)?.code === 'ENOENT') return null
        throw err
      }
    },
    async writeAtomic(filePath: string, content: string, mode: number): Promise<void> {
      const dir = pathModule.dirname(filePath)
      const tmpPath = pathModule.join(dir, `.staging-${Date.now()}-${++tmpSeq}.tmp`)
      let handle: Awaited<ReturnType<NodeFsPromisesLike['open']>> | null = null
      try {
        handle = await fsPromises.open(tmpPath, 'w', mode)
        await handle.writeFile(content, 'utf8')
        await handle.sync()
        await handle.close()
        handle = null
        await fsPromises.chmod(tmpPath, mode)
        await fsPromises.rename(tmpPath, filePath)
      } catch (err) {
        if (handle) {
          try {
            await handle.close()
          } catch {
            // Best-effort close before cleanup
          }
        }
        try {
          await fsPromises.unlink(tmpPath)
        } catch {
          // Best-effort temp cleanup
        }
        throw err
      }
    }
  }
}

export interface ProposalAnchorSpan {
  readonly start: number
  readonly end: number
  readonly lineStart?: number
  readonly lineEnd?: number
}

interface StagingSidecarFile {
  readonly schemaVersion: 1
  readonly docHash: string
  readonly docPath: string
  readonly proposals: ProposalRecord[]
  readonly anchorSpans?: Record<string, ProposalAnchorSpan>
}

export type ProposalOp = Exclude<StructuredWriteOp, { kind: 'resolve_proposal' }>
export type ProposalDecision = 'accept' | 'reject' | 'withdraw'

export interface CreateProposalInput {
  readonly docPath: string
  readonly requestId: string
  readonly baseDocRevision: number
  readonly baseDocFingerprint: Sha256Digest
  readonly actor: BridgeActor
  readonly op: ProposalOp
  readonly mode?: 'apply' | 'stage'
  readonly degradedFromApply?: boolean
  readonly degradedReason?: DegradedReason
  readonly rebased?: boolean
  readonly streamSessionId?: string
  readonly proposalId?: string
  readonly anchorSpan?: ProposalAnchorSpan
}

export type CreateProposalResult =
  | { readonly ok: true; readonly idempotentReplay: boolean; readonly proposal: ProposalRecord }
  | { readonly ok: false; readonly code: WriteErrorCode; readonly message: string }

export interface ResolveProposalOptions {
  readonly verifyFingerprint?: (record: ProposalRecord) => boolean | Promise<boolean>
  readonly verifyTargetFingerprint?: (record: ProposalRecord) => boolean | Promise<boolean>
  readonly currentDocFingerprint?: Sha256Digest
}

export interface RemapPendingProposalsOptions {
  readonly lineStepMap?: StepMap
  readonly currentDocRevision?: number
  readonly verifyTargetFingerprint?: (record: ProposalRecord) => boolean
}

export interface RemapPendingProposalsResult {
  readonly rebasedIds: readonly string[]
  readonly staleIds: readonly string[]
}

export type ResolveProposalResult =
  | { readonly ok: true; readonly proposal: ProposalRecord }
  | {
    readonly ok: false
    readonly code: WriteErrorCode
    readonly message: string
    readonly proposal?: ProposalRecord
  }

export type GetProposalResult =
  | { readonly ok: true; readonly proposal: ProposalRecord }
  | { readonly ok: false; readonly code: WriteErrorCode; readonly message: string }

export interface StagingStoreOptions {
  readonly userDataDir: string
  readonly fs: StagingFsAdapter
  readonly hashHexFn?: (input: string) => string
  readonly now?: () => string
  readonly fileMode?: number
}

function parentDirOf(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return idx > 0 ? filePath.slice(0, idx) : '/'
}

/**
 * Protocol P0-1 zero-`.md`-pollution sidecar store (`userData/staging/<docHash>.json`).
 *
 * Uses `@inkiva/inkivaya` frozen `v1.1-freeze-final` types directly.
 */
export class StagingStore {
  private readonly userDataDir: string
  private readonly fs: StagingFsAdapter
  private readonly hashHexFn: (input: string) => string
  private readonly now: () => string
  private readonly fileMode: number
  private readonly docQueues = new Map<string, Promise<unknown>>()
  private readonly anchorSpansByDoc = new Map<string, Map<string, ProposalAnchorSpan>>()
  private proposalSeq = 0

  constructor(options: StagingStoreOptions) {
    this.userDataDir = options.userDataDir
    this.fs = options.fs
    this.hashHexFn = options.hashHexFn ?? sha256Hex
    this.now = options.now ?? (() => new Date().toISOString())
    this.fileMode = options.fileMode ?? STAGING_FILE_MODE
  }

  async createProposal(input: CreateProposalInput): Promise<CreateProposalResult> {
    if (!input.docPath || !isAbsolutePath(input.docPath)) {
      return {
        ok: false,
        code: 'PATH_OUT_OF_SCOPE',
        message: `docPath must be an absolute path, got "${input.docPath}".`
      }
    }
    const docHash = this.hashHexFn(input.docPath)
    return this.runExclusive(docHash, async() => {
      const sidecar = await this.loadSidecar(input.docPath, docHash)
      const payloadHash: Sha256Digest = computePayloadHash({
        docPath: input.docPath,
        mode: input.mode ?? 'stage',
        baseDocRevision: input.baseDocRevision,
        baseDocFingerprint: input.baseDocFingerprint,
        op: input.op
      })

      const existing = sidecar.proposals.find((p) => p.requestId === input.requestId)
      if (existing) {
        if (existing.payloadHash === payloadHash) {
          return { ok: true, idempotentReplay: true, proposal: existing }
        }
        return {
          ok: false,
          code: 'IDEMPOTENCY_CONFLICT',
          message: `requestId "${input.requestId}" already exists for "${input.docPath}" with a different payloadHash.`
        }
      }

      const timestamp = this.now()
      const proposal: ProposalRecord = {
        proposalId: input.proposalId ?? `prop-${docHash.slice(0, 8)}-${Date.now()}-${++this.proposalSeq}`,
        requestId: input.requestId,
        payloadHash,
        docPath: input.docPath,
        actor: input.actor,
        status: 'pending',
        baseDocRevision: input.baseDocRevision,
        baseDocFingerprint: input.baseDocFingerprint,
        op: input.op,
        rebased: input.rebased,
        degradedFromApply: Boolean(input.degradedFromApply),
        degradedReason: input.degradedReason,
        streamSessionId: input.streamSessionId,
        createdAt: timestamp,
        updatedAt: timestamp
      }

      const nextAnchorSpans = sidecar.anchorSpans ? { ...sidecar.anchorSpans } : {}
      if (input.anchorSpan) {
        nextAnchorSpans[proposal.proposalId] = { ...input.anchorSpan }
        let docMap = this.anchorSpansByDoc.get(docHash)
        if (!docMap) {
          docMap = new Map()
          this.anchorSpansByDoc.set(docHash, docMap)
        }
        docMap.set(proposal.proposalId, { ...input.anchorSpan })
      }

      await this.saveSidecar(input.docPath, {
        ...sidecar,
        proposals: [...sidecar.proposals, proposal],
        ...(Object.keys(nextAnchorSpans).length > 0 ? { anchorSpans: nextAnchorSpans } : {})
      })
      return { ok: true, idempotentReplay: false, proposal }
    })
  }

  async getProposal(
    docPath: string,
    proposalId: string,
    actor: BridgeActor
  ): Promise<GetProposalResult> {
    const docHash = this.hashHexFn(docPath)
    const sidecar = await this.loadSidecar(docPath, docHash)
    const record = sidecar.proposals.find((p) => p.proposalId === proposalId)
    if (!record) {
      return {
        ok: false,
        code: 'PROPOSAL_NOT_FOUND',
        message: `Proposal "${proposalId}" not found for "${docPath}".`
      }
    }
    if (actor.kind === 'mcp-client' && record.actor.id !== actor.id) {
      return {
        ok: false,
        code: 'FORBIDDEN_ACTOR',
        message: `External actor "${actor.id}" cannot access proposal owned by "${record.actor.id}".`
      }
    }
    return { ok: true, proposal: record }
  }

  async listProposals(docPath: string, actor: BridgeActor): Promise<readonly ProposalRecord[]> {
    const docHash = this.hashHexFn(docPath)
    const sidecar = await this.loadSidecar(docPath, docHash)
    if (actor.kind === 'mcp-client') {
      return sidecar.proposals.filter((p) => p.actor.id === actor.id)
    }
    return sidecar.proposals
  }

  getAnchorSpan(docPath: string, proposalId: string): ProposalAnchorSpan | null {
    const docHash = this.hashHexFn(docPath)
    const span = this.anchorSpansByDoc.get(docHash)?.get(proposalId)
    return span ? { ...span } : null
  }

  /**
   * Remaps pending proposal byte/line anchors across a human edit `StepMap`.
   * Non-overlapping edits safely shift offsets and keep the proposal pending (`rebased: true`);
   * overlapping edits or target fingerprint mismatches fail closed to `stale`.
   */
  async remapPendingProposals(
    docPath: string,
    stepMap: StepMap,
    options: RemapPendingProposalsOptions = {}
  ): Promise<RemapPendingProposalsResult> {
    if (!docPath || !isAbsolutePath(docPath)) {
      return { rebasedIds: [], staleIds: [] }
    }
    const docHash = this.hashHexFn(docPath)
    return this.runExclusive(docHash, async() => {
      const sidecar = await this.loadSidecar(docPath, docHash)
      if (sidecar.proposals.length === 0) {
        return { rebasedIds: [], staleIds: [] }
      }

      const timestamp = this.now()
      const rebasedIds: string[] = []
      const staleIds: string[] = []
      let mutated = false

      const nextSpans: Record<string, ProposalAnchorSpan> = sidecar.anchorSpans
        ? { ...sidecar.anchorSpans }
        : {}
      let memSpans = this.anchorSpansByDoc.get(docHash)
      if (!memSpans) {
        memSpans = new Map()
        this.anchorSpansByDoc.set(docHash, memSpans)
      }
      const spanMap = memSpans

      const nextProposals = sidecar.proposals.map((record) => {
        if (record.status !== 'pending') return record
        const span = nextSpans[record.proposalId] ?? spanMap.get(record.proposalId)
        if (!span) {
          // No tracked byte/line span: conservatively fail closed if target verifier rejects
          if (options.verifyTargetFingerprint && !options.verifyTargetFingerprint(record)) {
            mutated = true
            staleIds.push(record.proposalId)
            return { ...record, status: 'stale' as const, updatedAt: timestamp }
          }
          return record
        }

        const mappedBytes = stepMap.mapSpan(span.start, span.end)
        let lineOverlapped = false
        let nextLineStart = span.lineStart
        let nextLineEnd = span.lineEnd
        if (
          options.lineStepMap &&
          span.lineStart !== undefined &&
          span.lineEnd !== undefined
        ) {
          const mappedLines = options.lineStepMap.mapSpan(span.lineStart, span.lineEnd)
          lineOverlapped = mappedLines.overlapped
          nextLineStart = mappedLines.start
          nextLineEnd = mappedLines.end
        }

        const fpOk = options.verifyTargetFingerprint
          ? options.verifyTargetFingerprint(record)
          : true

        if (mappedBytes.overlapped || lineOverlapped || !fpOk) {
          mutated = true
          staleIds.push(record.proposalId)
          return { ...record, status: 'stale' as const, updatedAt: timestamp }
        }

        const updatedSpan: ProposalAnchorSpan = {
          start: mappedBytes.start,
          end: mappedBytes.end,
          ...(nextLineStart !== undefined ? { lineStart: nextLineStart } : {}),
          ...(nextLineEnd !== undefined ? { lineEnd: nextLineEnd } : {})
        }
        nextSpans[record.proposalId] = updatedSpan
        spanMap.set(record.proposalId, updatedSpan)

        let nextOp = record.op
        if (
          options.lineStepMap &&
          'anchor' in record.op &&
          record.op.anchor &&
          record.op.anchor.blockIndexHint !== undefined
        ) {
          const nextBlockHint = options.lineStepMap.map(record.op.anchor.blockIndexHint, 1)
          nextOp = {
            ...record.op,
            anchor: {
              ...record.op.anchor,
              blockIndexHint: nextBlockHint
            }
          } as ProposalOp
        }

        mutated = true
        rebasedIds.push(record.proposalId)
        return {
          ...record,
          op: nextOp,
          rebased: true,
          ...(options.currentDocRevision !== undefined
            ? { baseDocRevision: options.currentDocRevision }
            : {}),
          updatedAt: timestamp
        }
      })

      if (mutated) {
        await this.saveSidecar(docPath, {
          ...sidecar,
          proposals: nextProposals,
          ...(Object.keys(nextSpans).length > 0 ? { anchorSpans: nextSpans } : {})
        })
      }

      return { rebasedIds, staleIds }
    })
  }

  async resolveProposal(
    docPath: string,
    proposalId: string,
    action: ProposalDecision,
    actor: BridgeActor,
    options: ResolveProposalOptions = {}
  ): Promise<ResolveProposalResult> {
    // Hard RBAC redline before reading or mutating any proposal state.
    if (action === 'accept' && actor.kind !== 'human-ui') {
      return {
        ok: false,
        code: 'FORBIDDEN_ACTOR',
        message: `Only human-ui may accept proposals; rejected actor kind "${actor.kind}".`
      }
    }

    const docHash = this.hashHexFn(docPath)
    return this.runExclusive(docHash, async() => {
      const sidecar = await this.loadSidecar(docPath, docHash)
      const index = sidecar.proposals.findIndex((p) => p.proposalId === proposalId)
      if (index === -1) {
        return {
          ok: false,
          code: 'PROPOSAL_NOT_FOUND',
          message: `Proposal "${proposalId}" not found for "${docPath}".`
        }
      }

      const record = sidecar.proposals[index]
      if (actor.kind === 'mcp-client' && record.actor.id !== actor.id) {
        return {
          ok: false,
          code: 'FORBIDDEN_ACTOR',
          message: `External actor "${actor.id}" cannot ${action} proposal owned by "${record.actor.id}".`
        }
      }

      if (record.status !== 'pending') {
        return {
          ok: false,
          code: 'INVALID_ENVELOPE',
          message: `Cannot ${action} proposal "${proposalId}" in status "${record.status}".`,
          proposal: record
        }
      }

      const timestamp = this.now()
      if (action === 'accept') {
        let casValid = false
        if (options.verifyFingerprint) {
          casValid = Boolean(await options.verifyFingerprint(record))
        } else if (record.rebased && options.verifyTargetFingerprint) {
          casValid = Boolean(await options.verifyTargetFingerprint(record))
        } else if (options.currentDocFingerprint !== undefined) {
          casValid = options.currentDocFingerprint === record.baseDocFingerprint
        }

        if (!casValid) {
          const staleRecord: ProposalRecord = {
            ...record,
            status: 'stale',
            updatedAt: timestamp
          }
          const updated = sidecar.proposals.slice()
          updated[index] = staleRecord
          await this.saveSidecar(docPath, { ...sidecar, proposals: updated })
          return {
            ok: false,
            code: 'PROPOSAL_STALE',
            message: `Proposal "${proposalId}" is stale; document/block fingerprint changed since creation.`,
            proposal: staleRecord
          }
        }
      }

      const nextStatus: ProposalRecord['status'] =
        action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'withdrawn'
      const nextRecord: ProposalRecord = {
        ...record,
        status: nextStatus,
        updatedAt: timestamp
      }
      const updated = sidecar.proposals.slice()
      updated[index] = nextRecord
      await this.saveSidecar(docPath, { ...sidecar, proposals: updated })
      return { ok: true, proposal: nextRecord }
    })
  }

  private getSidecarPath(docPath: string): string {
    return resolveStagingPath(this.userDataDir, docPath)
  }

  private async loadSidecar(docPath: string, docHash: string): Promise<StagingSidecarFile> {
    const filePath = this.getSidecarPath(docPath)
    const raw = await this.fs.readText(filePath)
    if (raw === null) {
      return { schemaVersion: 1, docHash, docPath, proposals: [] }
    }
    const parsed = JSON.parse(raw) as Partial<StagingSidecarFile>
    const anchorSpans =
      parsed.anchorSpans && typeof parsed.anchorSpans === 'object'
        ? parsed.anchorSpans
        : undefined
    if (anchorSpans) {
      let memSpans = this.anchorSpansByDoc.get(docHash)
      if (!memSpans) {
        memSpans = new Map()
        this.anchorSpansByDoc.set(docHash, memSpans)
      }
      for (const [id, span] of Object.entries(anchorSpans)) {
        if (span && typeof span.start === 'number' && typeof span.end === 'number') {
          memSpans.set(id, { ...span })
        }
      }
    }
    return {
      schemaVersion: 1,
      docHash: typeof parsed.docHash === 'string' ? parsed.docHash : docHash,
      docPath: typeof parsed.docPath === 'string' ? parsed.docPath : docPath,
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      ...(anchorSpans ? { anchorSpans } : {})
    }
  }

  private async saveSidecar(docPath: string, data: StagingSidecarFile): Promise<void> {
    const filePath = this.getSidecarPath(docPath)
    await this.fs.mkdirp(parentDirOf(filePath))
    await this.fs.writeAtomic(filePath, JSON.stringify(data, null, 2), this.fileMode)
  }

  private runExclusive<T>(docHash: string, task: () => Promise<T>): Promise<T> {
    const prev = this.docQueues.get(docHash) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(task)
    this.docQueues.set(docHash, next)
    void next.finally(() => {
      if (this.docQueues.get(docHash) === next) {
        this.docQueues.delete(docHash)
      }
    })
    return next
  }
}
