import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  computeDocFingerprint,
  sha256Digest,
  type StructuredWriteEnvelope
} from '@inkiva/inkivaya/headless'
import {
  BridgeWorkspaceScope,
  PerFileMutex,
  StagingProposalStore,
  createDualStateDispatcher,
  type LiveTabRouter
} from 'main_renderer/bridge'
import { MAX_DOC_BYTES } from 'main_renderer/bridge/workspaceScope'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'

const tempDirs: string[] = []

const makeTempDir = async(): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-sec-'))
  tempDirs.push(dir)
  return dir
}

const makeEnvelope = (docPath: string, markdown = '# Note', requestId = 'req-1'): StructuredWriteEnvelope => ({
  protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
  requestId,
  docPath,
  actor: { kind: 'mcp-client', id: 'agent-1' },
  mode: 'apply',
  baseDocRevision: 0,
  baseDocFingerprint: computeDocFingerprint(markdown),
  op: {
    kind: 'insert_blocks',
    anchor: null,
    position: 'after',
    markdown: 'New line'
  }
})

afterEach(async() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('bridgeDispatcher encryption envelope guards (A-1)', () => {
  it('blocks cold outline, section read, cold write, streamStart, and resolve_proposal on encrypted envelopes', async() => {
    const dir = await makeTempDir()
    const secretPath = path.join(dir, 'secret.md')
    const { envelope: ciphertext } = await encryptDocumentEnvelope('# Top Secret', 'pw-bridge')
    await writeFile(secretPath, ciphertext, 'utf8')

    const proposals = new StagingProposalStore()
    const staged = proposals.stage({
      proposalId: 'prop-enc-1',
      envelope: makeEnvelope('secret.md', '# Top Secret', 'req-stage'),
      payloadHash: sha256Digest('hash-1'),
      rebased: false,
      degradedFromApply: false
    })

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals
    })

    await expect(dispatcher.getOutline({ path: 'secret.md' })).rejects.toThrow(/encrypted/i)
    await expect(
      dispatcher.readSection({ path: 'secret.md', headingPath: [] } as never)
    ).rejects.toThrow(/encrypted/i)

    const coldWrite = await dispatcher.executeWrite(makeEnvelope('secret.md', ciphertext, 'req-w'))
    expect(coldWrite.status).toBe('rejected')
    await expect(readFile(secretPath, 'utf8')).resolves.toBe(ciphertext)

    await expect(
      dispatcher.streamStart?.({
        streamSessionId: 's-enc',
        docPath: 'secret.md',
        actor: { kind: 'mcp-client', id: 'agent-1' },
        targetBlockId: 'b1'
      } as never)
    ).rejects.toThrow(/encrypted/i)

    const resolveReject = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'req-reject',
      docPath: 'secret.md',
      actor: { kind: 'human-ui', id: 'user' },
      mode: 'apply',
      baseDocRevision: 0,
      baseDocFingerprint: computeDocFingerprint(ciphertext),
      op: { kind: 'resolve_proposal', proposalId: staged.proposalId, decision: 'reject' }
    })
    expect(resolveReject.error).toBeDefined()
    expect(resolveReject.status).toBe('rejected')
  })
})

describe('bridgeDispatcher streaming session safety (A-2)', () => {
  it('notifies liveTabRouter.streamAbort on initial idle timeout without needing a chunk', async() => {
    vi.useFakeTimers()
    const dir = await makeTempDir()
    const docPath = path.join(dir, 'doc.md')
    await writeFile(docPath, '# Hello\n', 'utf8')

    const streamAbort = vi.fn(async() => undefined)
    const liveTabRouter: LiveTabRouter = {
      hasLiveTab: () => true,
      getOutline: vi.fn(),
      readSection: vi.fn(),
      executeWrite: vi.fn(),
      streamStart: vi.fn(async() => undefined),
      streamAbort
    }

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore(),
      liveTabRouter,
      streamIdleGcMs: 100
    })

    await dispatcher.streamStart?.({
      streamSessionId: 's-idle',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      targetBlockId: 'b1'
    } as never)

    await vi.advanceTimersByTimeAsync(150)
    expect(streamAbort).toHaveBeenCalledWith(expect.any(String), {
      streamSessionId: 's-idle',
      reason: 'idle_timeout'
    })
  })

  it('rejects duplicate streamSessionId and rolls back session if live streamStart fails', async() => {
    const dir = await makeTempDir()
    const docPath = path.join(dir, 'doc.md')
    await writeFile(docPath, '# Hello\n', 'utf8')

    const streamStart = vi
      .fn()
      .mockRejectedValueOnce(new Error('live start failed'))
      .mockResolvedValue(undefined)
    const liveTabRouter: LiveTabRouter = {
      hasLiveTab: () => true,
      getOutline: vi.fn(),
      readSection: vi.fn(),
      executeWrite: vi.fn(),
      streamStart
    }

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore(),
      liveTabRouter
    })

    const params = {
      streamSessionId: 's-dup',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      targetBlockId: 'b1'
    } as never

    await expect(dispatcher.streamStart?.(params)).rejects.toThrow('live start failed')
    // Rolled back, so starting again with the same sessionId succeeds.
    await expect(dispatcher.streamStart?.(params)).resolves.toBeUndefined()
    // Duplicate active sessionId must be rejected.
    await expect(dispatcher.streamStart?.(params)).rejects.toThrow(/duplicate/i)
  })

  it('rejects streamFinish for unknown/expired session instead of falling back to executeWrite', async() => {
    const dir = await makeTempDir()
    const docPath = path.join(dir, 'doc.md')
    await writeFile(docPath, '# Hello\n', 'utf8')

    const executeWrite = vi.fn()
    const liveTabRouter: LiveTabRouter = {
      hasLiveTab: () => true,
      getOutline: vi.fn(),
      readSection: vi.fn(),
      executeWrite
    }

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore(),
      liveTabRouter
    })

    const result = await dispatcher.streamFinish?.({
      streamSessionId: 's-expired',
      mode: 'apply',
      envelope: makeEnvelope('doc.md', '# Hello\n', 'req-expired')
    } as never)

    expect(result?.status).toBe('rejected')
    expect(executeWrite).not.toHaveBeenCalled()
  })

  it('rejects and drops session when streamChunk exceeds MAX_DOC_BYTES', async() => {
    const dir = await makeTempDir()
    const docPath = path.join(dir, 'doc.md')
    await writeFile(docPath, '# Hello\n', 'utf8')

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore()
    })

    await dispatcher.streamStart?.({
      streamSessionId: 's-big',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      targetBlockId: 'b1'
    } as never)

    const oversized = 'x'.repeat(MAX_DOC_BYTES + 1)
    await expect(
      dispatcher.streamChunk?.({
        streamSessionId: 's-big',
        seq: 1,
        deltaText: oversized
      } as never)
    ).rejects.toThrow(/STREAM_TOO_LARGE|exceeds/i)

    await expect(
      dispatcher.streamChunk?.({
        streamSessionId: 's-big',
        seq: 2,
        deltaText: 'ok'
      } as never)
    ).rejects.toThrow(/unknown stream session/i)
  })
})
