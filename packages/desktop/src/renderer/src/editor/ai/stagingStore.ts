import type {
  BridgeActor,
  DegradedReason,
  ProposalRecord,
  Sha256Digest,
  StagedProposalSummary,
  StructuredWriteOp,
  WriteErrorCode
} from '@inkiva/inkivaya'

export const STAGING_FILE_MODE = 0o600

const textEncoder = new TextEncoder()

// Pure-TS FIPS 180-4 SHA-256 so renderer modules stay zero-dependency and free of `node:crypto`.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

export function sha256Hex(input: string): string {
  const bytes = textEncoder.encode(input)
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(bytes)
  padded[bytes.length] = 0x80

  const view = new DataView(padded.buffer)
  const highBits = Math.floor(bitLen / 0x100000000)
  const lowBits = bitLen >>> 0
  view.setUint32(paddedLen - 8, highBits, false)
  view.setUint32(paddedLen - 4, lowBits, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (s0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('')
}

export function sha256Digest(input: string): Sha256Digest {
  return `sha256:${sha256Hex(input)}`
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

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

interface StagingSidecarFile {
  readonly schemaVersion: 1
  readonly docHash: string
  readonly docPath: string
  readonly proposals: ProposalRecord[]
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
  readonly degradedFromApply?: boolean
  readonly degradedReason?: DegradedReason
  readonly rebased?: boolean
  readonly streamSessionId?: string
  readonly proposalId?: string
}

export type CreateProposalResult =
  | { readonly ok: true; readonly idempotentReplay: boolean; readonly proposal: ProposalRecord }
  | { readonly ok: false; readonly code: WriteErrorCode; readonly message: string }

export interface ResolveProposalOptions {
  readonly verifyFingerprint?: (record: ProposalRecord) => boolean | Promise<boolean>
  readonly currentDocFingerprint?: Sha256Digest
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
      const payloadHash: Sha256Digest = `sha256:${this.hashHexFn(
        canonicalJson({
          baseDocRevision: input.baseDocRevision,
          baseDocFingerprint: input.baseDocFingerprint,
          op: input.op
        })
      )}`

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

      await this.saveSidecar(input.docPath, {
        ...sidecar,
        proposals: [...sidecar.proposals, proposal]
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
    return {
      schemaVersion: 1,
      docHash: typeof parsed.docHash === 'string' ? parsed.docHash : docHash,
      docPath: typeof parsed.docPath === 'string' ? parsed.docPath : docPath,
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : []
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
