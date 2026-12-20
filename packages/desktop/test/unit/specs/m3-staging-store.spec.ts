import * as fs from 'node:fs/promises'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createNodeStagingFsAdapter,
  resolveStagingPath,
  sha256Hex,
  StagingStore,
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

const sampleEnvelope = (text: string, requestId = 'req-1', baseFingerprint = 'fp-v1') => ({
  requestId,
  baseFingerprint,
  anchor: { blockIndex: 1, utf16Start: 0, utf16End: 5 },
  payload: { kind: 'replace-range' as const, text }
})

describe('M3-Stream B: StagingStore (0600 sidecar, zero .md pollution, RBAC, CAS, idempotency)', () => {
  it('computes FIPS 180-4 SHA-256 and deterministic sidecar path userData/staging/<docHash>.json', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const docPath = '/workspace/notes/secret.md'
    const expectedHash = sha256Hex(docPath)
    expect(resolveStagingPath('/app/userData', docPath)).toBe(
      `/app/userData/staging/${expectedHash}.json`
    )
    expect(() => resolveStagingPath('/app/userData', 'relative/note.md')).toThrow()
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
        baseFingerprint: 'fp-1',
        createdBy: { kind: 'mcp-client', id: 'claude-code' },
        envelope: sampleEnvelope('Proposed paragraph', 'req-0600', 'fp-1')
      })

      expect(created.ok).toBe(true)
      if (!created.ok) return

      const sidecarPath = resolveStagingPath(userDataDir, mdPath)
      expect(existsSync(sidecarPath)).toBe(true)
      expect(statSync(sidecarPath).mode & 0o777).toBe(0o600)

      // No temp files left behind in staging directory
      const stagingEntries = readdirSync(path.dirname(sidecarPath))
      expect(stagingEntries).toEqual([path.basename(sidecarPath)])

      // Original .md file is completely untouched (zero .md pollution)
      expect(readFileSync(mdPath, 'utf-8')).toBe('# Original\n')

      // Reload from disk with a fresh store instance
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
        expect(fetched.proposal.envelope.payload.text).toBe('Proposed paragraph')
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
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-alpha' },
      envelope: sampleEnvelope('alpha draft', 'req-rbac-1', 'fp-1')
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const { proposalId } = created.proposal

    // Same mcp-client attempting accept MUST fail with FORBIDDEN_ACTOR
    const acceptByCreator = await store.resolveProposal(
      docPath,
      proposalId,
      'accept',
      { kind: 'mcp-client', id: 'agent-alpha' },
      { verifyFingerprint: () => true }
    )
    expect(acceptByCreator).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })

    // Different mcp-client attempting get/reject/withdraw MUST fail with FORBIDDEN_ACTOR
    const getByOther = await store.getProposal(docPath, proposalId, { kind: 'mcp-client', id: 'agent-beta' })
    expect(getByOther).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })

    const rejectByOther = await store.resolveProposal(
      docPath,
      proposalId,
      'reject',
      { kind: 'mcp-client', id: 'agent-beta' }
    )
    expect(rejectByOther).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })

    const withdrawByOther = await store.resolveProposal(
      docPath,
      proposalId,
      'withdraw',
      { kind: 'mcp-client', id: 'agent-beta' }
    )
    expect(withdrawByOther).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' })

    // listProposals isolates external mcp-client to its own actor.id
    expect(await store.listProposals(docPath, { kind: 'mcp-client', id: 'agent-beta' })).toEqual([])
    expect(await store.listProposals(docPath, { kind: 'mcp-client', id: 'agent-alpha' })).toHaveLength(1)

    // Creator CAN withdraw its own pending proposal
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
      baseFingerprint: 'fp-old',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('new text', 'req-cas', 'fp-old')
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

    // Subsequent transition from terminal stale state is rejected
    const retry = await store.resolveProposal(
      docPath,
      created.proposal.proposalId,
      'accept',
      { kind: 'human-ui', id: 'user-1' },
      { verifyFingerprint: () => true }
    )
    expect(retry).toMatchObject({ ok: false, code: 'PROPOSAL_INVALID_STATE' })
  })

  it('accepts pending proposal when human-ui matches CAS fingerprint and supports reject', async() => {
    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })
    const docPath = '/repo/ok.md'

    const p1 = await store.createProposal({
      docPath,
      requestId: 'req-ok-1',
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('accept me', 'req-ok-1', 'fp-1')
    })
    const p2 = await store.createProposal({
      docPath,
      requestId: 'req-ok-2',
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('reject me', 'req-ok-2', 'fp-1')
    })
    expect(p1.ok && p2.ok).toBe(true)
    if (!p1.ok || !p2.ok) return

    const accepted = await store.resolveProposal(
      docPath,
      p1.proposal.proposalId,
      'accept',
      { kind: 'human-ui', id: 'user-1' },
      { verifyFingerprint: (rec) => rec.baseFingerprint === 'fp-1' }
    )
    expect(accepted.ok).toBe(true)
    if (accepted.ok) expect(accepted.proposal.status).toBe('accepted')

    const rejected = await store.resolveProposal(
      docPath,
      p2.proposal.proposalId,
      'reject',
      { kind: 'human-ui', id: 'user-1' },
      { reason: 'not needed' }
    )
    expect(rejected.ok).toBe(true)
    if (rejected.ok) {
      expect(rejected.proposal.status).toBe('rejected')
      expect(rejected.proposal.reason).toBe('not needed')
    }
  })

  it('enforces (docPath, requestId) two-layer idempotency and detects payloadHash conflict', async() => {
    const mem = createMemoryFsAdapter()
    const store = new StagingStore({ userDataDir: '/u', fs: mem.adapter })

    const first = await store.createProposal({
      docPath: '/repo/idem.md',
      requestId: 'req-idem-1',
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('same text', 'req-idem-1', 'fp-1')
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.idempotentReplay).toBe(false)

    // Same (docPath, requestId) + same payloadHash -> idempotent replay
    const replay = await store.createProposal({
      docPath: '/repo/idem.md',
      requestId: 'req-idem-1',
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('same text', 'req-idem-1', 'fp-1')
    })
    expect(replay.ok).toBe(true)
    if (replay.ok) {
      expect(replay.idempotentReplay).toBe(true)
      expect(replay.proposal.proposalId).toBe(first.proposal.proposalId)
    }

    // Same (docPath, requestId) + different payloadHash -> IDEMPOTENCY_CONFLICT
    const conflict = await store.createProposal({
      docPath: '/repo/idem.md',
      requestId: 'req-idem-1',
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('tampered text', 'req-idem-1', 'fp-1')
    })
    expect(conflict).toMatchObject({ ok: false, code: 'IDEMPOTENCY_CONFLICT' })

    // Different docPath with same requestId is independent
    const otherDoc = await store.createProposal({
      docPath: '/repo/other.md',
      requestId: 'req-idem-1',
      baseFingerprint: 'fp-1',
      createdBy: { kind: 'mcp-client', id: 'agent-1' },
      envelope: sampleEnvelope('tampered text', 'req-idem-1', 'fp-1')
    })
    expect(otherDoc.ok).toBe(true)
    if (otherDoc.ok) expect(otherDoc.idempotentReplay).toBe(false)
  })
})
