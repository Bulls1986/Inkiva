import { describe, it, expect } from 'vitest'
import * as inkivaya from '../src/index'
import * as headless from '../src/headless'
import type {
  BridgeActor,
  BlockAnchor,
  DegradedReason,
  GetOutlineResponse,
  ProposalRecord,
  ReadSectionInput,
  ReadSectionResponse,
  Sha256Digest,
  StreamAbortParams,
  StreamChunkParams,
  StreamFinishParams,
  StreamStartParams,
  StructuredWriteEnvelope,
  StructuredWriteOp,
  StructuredWriteResult,
  WriteErrorCode,
  WriteResultStatus,
  BridgeLockFile,
  BridgeRequestDispatcher,
  BridgeServiceConfig
} from '../src/protocol/aiBridge'

describe('M3 shared frozen protocol baseline (v1.1-freeze-final)', () => {
  it('exports all frozen protocol constants consistently from index and headless', () => {
    const expected = {
      AI_BRIDGE_PROTOCOL_VERSION: '1.0',
      BRIDGE_SERVICE_NAME: 'ai.bridge',
      AI_BRIDGE_MAX_FRAME_BYTES: 4 * 1024 * 1024,
      AI_BRIDGE_MAX_PAYLOAD_BYTES: 256 * 1024,
      AI_BRIDGE_IME_QUEUE_MAX: 16,
      AI_BRIDGE_DEFAULT_MAX_BLOCKS: 200,
      AI_BRIDGE_HARD_MAX_BLOCKS: 500,
      AI_STREAM_MAX_CONCURRENT_PER_DOC: 2,
      AI_STREAM_IDLE_GC_MS: 30_000,
      AI_STREAM_HIGHLIGHT_NAMESPACE: 'plugin:ai-bridge:stream'
    } as const

    for (const [key, value] of Object.entries(expected)) {
      expect((inkivaya as Record<string, unknown>)[key]).toBe(value)
      expect((headless as Record<string, unknown>)[key]).toBe(value)
    }

    expect(headless.AI_STREAM_HIGHLIGHT_NAMESPACE.startsWith(inkivaya.PLUGIN_HIGHLIGHT_PREFIX)).toBe(true)
    expect(headless.OutlineIndex).toBe(inkivaya.OutlineIndex)
  })

  it('type-checks Protocol 1/2/3 contracts including 5+1 primitives, P0-1..P0-8, and rAF StreamingSlot', () => {
    const fp: Sha256Digest = `sha256:${'a'.repeat(64)}`
    const actor: BridgeActor = { kind: 'mcp-client', id: 'mcp:test' }
    const anchor: BlockAnchor = {
      headingPath: ['Architecture', 'M3'],
      blockIndexHint: 3,
      blockFingerprint: fp
    }

    const ops: StructuredWriteOp[] = [
      { kind: 'replace_section', headingPath: ['Architecture'], headingFingerprint: fp, includeSubsections: false, preserveHeading: true, markdown: 'body' },
      { kind: 'insert_after_heading', headingPath: ['Architecture'], headingFingerprint: fp, position: 'end', markdown: 'item' },
      { kind: 'patch_block', anchor, markdown: 'patched' },
      { kind: 'insert_blocks', anchor: null, position: 'after', markdown: 'first block' },
      { kind: 'delete_block', anchor },
      { kind: 'resolve_proposal', proposalId: 'prop-1', decision: 'withdraw' }
    ]
    expect(ops).toHaveLength(6)

    const envelope: StructuredWriteEnvelope = {
      protocolVersion: inkivaya.AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'req-1',
      docPath: 'docs/spec.md',
      actor,
      mode: 'stage',
      baseDocRevision: 0,
      baseDocFingerprint: fp,
      op: ops[0],
      undoGroup: { groupId: 'ug-1', label: 'AI: Replace section' },
      streamSessionId: 'stream-1'
    }

    const status: WriteResultStatus = 'staged'
    const errorCode: WriteErrorCode = 'FORBIDDEN_ACTOR'
    const degradedReason: DegradedReason = 'IME_QUEUE_FULL'
    const result: StructuredWriteResult = {
      requestId: envelope.requestId,
      status,
      docPath: envelope.docPath,
      docRevision: 0,
      docFingerprint: fp,
      proposalId: 'prop-1',
      degradedFromApply: true,
      degradedReason,
      error: { code: errorCode, message: 'accept requires human-ui' }
    }
    expect(result.error?.code).toBe('FORBIDDEN_ACTOR')

    const proposal: ProposalRecord = {
      proposalId: 'prop-1',
      requestId: 'req-1',
      payloadHash: fp,
      docPath: 'docs/spec.md',
      actor,
      status: 'pending',
      baseDocRevision: 0,
      baseDocFingerprint: fp,
      op: { kind: 'delete_block', anchor },
      degradedFromApply: true,
      degradedReason: 'DELETE_GUARD',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z'
    }
    expect(proposal.status).toBe('pending')

    const outline: GetOutlineResponse = {
      path: 'docs/spec.md',
      source: 'disk-cold',
      docRevision: 0,
      docFingerprint: fp,
      totalTokens: 12,
      sections: [
        {
          id: 'L1:arch',
          level: 1,
          title: 'Arch',
          slug: 'arch',
          startLine: 1,
          endLine: 4,
          ownContentEndLine: 4,
          tokenEstimate: 12,
          headingPath: ['Arch'],
          blockIndex: 0,
          blockFingerprint: fp,
          headingFingerprint: fp,
          sectionBlockRange: [0, 3]
        }
      ]
    }
    expect(outline.sections[0].sectionBlockRange).toEqual([0, 3])

    const readInput: ReadSectionInput = {
      path: 'docs/spec.md',
      headingPath: ['Arch'],
      includeSubsections: true,
      includeBlocks: true,
      blockOffset: 0,
      maxBlocks: inkivaya.AI_BRIDGE_DEFAULT_MAX_BLOCKS
    }
    const readResp: ReadSectionResponse = {
      path: readInput.path,
      source: 'live-editor',
      docRevision: 2,
      docFingerprint: fp,
      section: {
        id: 'L1:arch',
        title: 'Arch',
        headingPath: ['Arch'],
        blockIndex: 0,
        blockFingerprint: fp,
        headingFingerprint: fp,
        startLine: 1,
        endLine: 4,
        content: '# Arch',
        tokens: 2,
        blocks: [{ blockIndex: 0, kind: 'heading', startLine: 1, endLine: 1, blockFingerprint: fp, content: '# Arch' }],
        totalSectionBlocks: 1,
        truncated: false
      }
    }
    expect(readResp.section.truncated).toBe(false)

    const lock: BridgeLockFile = {
      protocolVersion: '1.0',
      pid: 123,
      startedAt: '2026-12-20T00:00:00.000Z',
      transport: 'unix',
      endpoint: '/tmp/inkiva-501/bridge-123.sock',
      token: 'b'.repeat(64),
      workspaces: ['/workspace']
    }
    const start: StreamStartParams = { streamSessionId: 's1', docPath: 'docs/spec.md', anchor, actor }
    const chunk: StreamChunkParams = { streamSessionId: 's1', seq: 0, deltaText: 'hi' }
    const finish: StreamFinishParams = { streamSessionId: 's1', mode: 'stage', envelope }
    const abort: StreamAbortParams = { streamSessionId: 's1' }
    const _dispatcherCheck: BridgeRequestDispatcher | null = null
    const _configCheck: BridgeServiceConfig | null = null
    expect([lock.transport, start.streamSessionId, chunk.seq, finish.mode, abort.streamSessionId, _dispatcherCheck, _configCheck]).toHaveLength(7)
  })
})
