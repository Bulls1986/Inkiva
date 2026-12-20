import * as fs from 'node:fs/promises'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computePayloadHash,
  sha256Digest as sharedSha256Digest,
  sha256Hex as sharedSha256Hex,
  type Sha256Digest
} from '@inkiva/inkivaya'
import {
  createNodeStagingFsAdapter,
  resolveStagingPath,
  sha256Digest,
  sha256Hex,
  StagingStore,
  toStagedProposalSummary,
  type ProposalOp,
  type StagingFsAdapter
} from '@/editor/ai/stagingStore'

const tempDirs: string[] = []
function makeTempDir(prefix = 'inkiva-m3-staging-'): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function createMemoryFsAdapter() {
  const files = new Map<string, { content: string; mode: number }>()
  const adapter: StagingFsAdapter = {
    async mkdirp() {},
    async readText(filePath) {
      return files.get(filePath)?.content ?? null
    },
    async writeAtomic(filePath, content, mode) {
      files.set(filePath, { content, mode })
    }
  }
  return { files, adapter }
}

const FP_V1: Sha256Digest = sharedSha256Digest('v1')
const FP_OLD: Sha256Digest = sharedSha256Digest('old')

const sampleOp = (markdown: string): ProposalOp => ({
  kind: 'patch_block',
  anchor: {
    headingPath: ['Intro'],
    blockIndexHint: 1,
    blockFingerprint: FP_V1
  },
  markdown
})

describe('M3-Stream B: StagingStore (shared @inkiva/inkivaya SHA-256, 0600 sidecar, RBAC, CAS, idempotency)', () => {
  it('reuses @inkiva/inkivaya sha256Hex, sha256Digest, and computePayloadHash bit-for-bit', async() => {
    expect(sha256Hex).toBe(sharedSha256Hex)
    expect(sha256Digest).toBe(sharedSha256Digest)
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')

    const docPath = '/workspace/notes/secret.md'
    const expectedHash = sharedSha256Hex(docPath)
    expect(resolveStagingPath('/app/userData', docPath)).toBe(
      `/app/userData/staging/${expectedHash}.json`
    )
    expect(() => resolveStagingPath('/app/userData', 'relative/note.md')).toThrow()

    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })
    const op = sampleOp('hello world')
    const created = await store.createProposal({
      docPath,
      requestId: 'req-hash-match',
      baseDocRevision: 7,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const expectedPayloadHash = computePayloadHash({
      docPath,
      mode: 'stage',
      baseDocRevision: 7,
      baseDocFingerprint: FP_V1,
      op
    })
    expect(created.proposal.payloadHash).toBe(expectedPayloadHash)
  })

  it.skipIf(process.platform === 'win32')(
    'persists sidecar atomically with 0600 permissions via real Node fs and leaves original .md untouched',
    async() => {
      const root = makeTempDir()
      const userDataDir = path.join(root, 'userData')
      const mdPath = path.join(root, 'note.md')
      writeFileSync(mdPath, '# Original\n', 'utf-8')

      const store = new StagingStore({
        userDataDir,
        fs: createNodeStagingFsAdapter(fs, path)
      })

      const created = await store.createProposal({
        docPath: mdPath,
        requestId: 'req-0600',
        baseDocRevision: 1,
        baseDocFingerprint: FP_V1,
        actor: { kind: 'mcp-client', id: 'claude-code' },
        op: sampleOp('Proposed paragraph')
      })

      expect(created.ok).toBe(true)
      if (!created.ok) return

      const sidecarPath = resolveStagingPath(userDataDir, mdPath)
      expect(existsSync(sidecarPath)).toBe(true)
      expect(statSync(sidecarPath).mode & 0o777).toBe(0o600)
      expect(readdirSync(path.dirname(sidecarPath))).toEqual([path.basename(sidecarPath)])
      expect(readFileSync(mdPath, 'utf-8')).toBe('# Original\n')

      const reloaded = new StagingStore({
        userDataDir,
        fs: createNodeStagingFsAdapter(fs, path)
      })
      const fetched = await reloaded.getProposal(
        mdPath,
        created.proposal.proposalId,
        { kind: 'human-ui', id: 'local-user' }
      )
      expect(fetched.ok).toBe(true)
      if (fetched.ok) {
        expect(fetched.proposal.status).toBe('pending')
        expect(fetched.proposal.payloadHash.startsWith('sha256:')).toBe(true)
        const summary = toStagedProposalSummary(fetched.proposal)
        expect(summary.opKind).toBe('patch_block')
      }
    }
  )

  it('enforces hard RBAC: external mcp-client cannot accept or touch another actor proposal', async() => {
    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })
    const docPath = '/repo/doc.md'

    const created = await store.createProposal({
      docPath,
      requestId: 'req-rbac-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-alpha' },
      op: sampleOp('alpha draft')
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const { proposalId } = created.proposal

    const acceptByCreator = await store.resolveProposal(
      docPath,
      proposalId,
      'accept',
      { kind: 'mcp-client', id: 'agent-alpha' },
      { verifyFingerprint: () => true }
    )
    expect(acceptByCreator).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })

    expect(
      await store.getProposal(docPath, proposalId, { kind: 'mcp-client', id: 'agent-beta' })
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })
    expect(
      await store.resolveProposal(docPath, proposalId, 'reject', { kind: 'mcp-client', id: 'agent-beta' })
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })
    expect(
      await store.resolveProposal(docPath, proposalId, 'withdraw', { kind: 'mcp-client', id: 'agent-beta' })
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })

    expect(await store.listProposals(docPath, { kind: 'mcp-client', id: 'agent-beta' })).toEqual([])
    expect(await store.listProposals(docPath, { kind: 'mcp-client', id: 'agent-alpha' })).toHaveLength(1)

    const withdrawByCreator = await store.resolveProposal(
      docPath,
      proposalId,
      'withdraw',
      { kind: 'mcp-client', id: 'agent-alpha' }
    )
    expect(withdrawByCreator.ok).toBe(true)
    if (withdrawByCreator.ok) {
      expect(withdrawByCreator.proposal.status).toBe('withdrawn')
    }
  })

  it('transitions proposal to stale on accept CAS mismatch and forbids silent overwrite', async() => {
    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })
    const docPath = '/repo/cas.md'

    const created = await store.createProposal({
      docPath,
      requestId: 'req-cas',
      baseDocRevision: 1,
      baseDocFingerprint: FP_OLD,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('new text')
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const res = await store.resolveProposal(
      docPath,
      created.proposal.proposalId,
      'accept',
      { kind: 'human-ui', id: 'user-1' },
      { verifyFingerprint: () => false }
    )
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe('PROPOSAL_STALE')
      expect(res.proposal?.status).toBe('stale')
    }

    const retry = await store.resolveProposal(
      docPath,
      created.proposal.proposalId,
      'accept',
      { kind: 'human-ui', id: 'user-1' },
      { verifyFingerprint: () => true }
    )
    expect(retry).toMatchObject({ ok: false, code: 'INVALID_ENVELOPE' })
  })

  it('accepts pending proposal when human-ui matches CAS fingerprint and supports reject', async() => {
    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })
    const docPath = '/repo/ok.md'

    const p1 = await store.createProposal({
      docPath,
      requestId: 'req-ok-1',
      baseDocRevision: 2,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('accept me')
    })
    const p2 = await store.createProposal({
      docPath,
      requestId: 'req-ok-2',
      baseDocRevision: 2,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('reject me')
    })
    expect(p1.ok && p2.ok).toBe(true)
    if (!p1.ok || !p2.ok) return

    const accepted = await store.resolveProposal(
      docPath,
      p1.proposal.proposalId,
      'accept',
      { kind: 'human-ui', id: 'user-1' },
      { currentDocFingerprint: FP_V1 }
    )
    expect(accepted.ok).toBe(true)
    if (accepted.ok) expect(accepted.proposal.status).toBe('accepted')

    const rejected = await store.resolveProposal(
      docPath,
      p2.proposal.proposalId,
      'reject',
      { kind: 'human-ui', id: 'user-1' }
    )
    expect(rejected.ok).toBe(true)
    if (rejected.ok) expect(rejected.proposal.status).toBe('rejected')
  })

  it('enforces (docPath, requestId) two-layer idempotency and detects payloadHash conflict', async() => {
    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })

    const first = await store.createProposal({
      docPath: '/repo/idem.md',
      requestId: 'req-idem-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('same text')
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.idempotentReplay).toBe(false)

    const replay = await store.createProposal({
      docPath: '/repo/idem.md',
      requestId: 'req-idem-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('same text')
    })
    expect(replay.ok).toBe(true)
    if (replay.ok) {
      expect(replay.idempotentReplay).toBe(true)
      expect(replay.proposal.proposalId).toBe(first.proposal.proposalId)
    }

    const conflict = await store.createProposal({
      docPath: '/repo/idem.md',
      requestId: 'req-idem-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('tampered text')
    })
    expect(conflict).toMatchObject({ ok: false, code: 'IDEMPOTENCY_CONFLICT' })

    const otherDoc = await store.createProposal({
      docPath: '/repo/other.md',
      requestId: 'req-idem-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: sampleOp('tampered text')
    })
    expect(otherDoc.ok).toBe(true)
    if (otherDoc.ok) expect(otherDoc.idempotentReplay).toBe(false)
  })
})
