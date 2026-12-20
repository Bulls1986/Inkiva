import { describe, expect, it, vi } from 'vitest'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  computeBlockFingerprint,
  computeDocFingerprint,
  type GetOutlineResponse,
  type StructuredWriteEnvelope
} from '@inkiva/inkivaya'
import { AiStreamSlotManager } from '@/editor/ai/aiStreamSlot'
import {
  createLiveTabBridgeConsumer,
  type LiveTabBridgeRequestPayload,
  type LiveTabBridgeResponsePayload,
  type LiveTabBridgeTransport
} from '@/editor/ai/liveTabBridgeConsumer'
import type { EditorHostPort } from '@/editor/EditorHostPort'

function createFakeTransport() {
  let listener: ((payload: LiveTabBridgeRequestPayload) => void) | null = null
  const responses: LiveTabBridgeResponsePayload[] = []
  const transport: LiveTabBridgeTransport = {
    onRequest(fn) {
      listener = fn
      return () => {
        if (listener === fn) listener = null
      }
    },
    sendResponse(payload) {
      responses.push(payload)
    }
  }
  return {
    transport,
    responses,
    get hasListener() {
      return listener !== null
    },
    emit: (payload: LiveTabBridgeRequestPayload) => listener?.(payload)
  }
}

function createFakeHost(initialMarkdown: string, overrides?: {
  imeBusy?: boolean
  selectionBlockRange?: readonly [number, number] | null
  lastUserInputAt?: number
}) {
  let markdown = initialMarkdown
  let version = 3
  const replaceCalls: string[] = []
  const replaceMetaCalls: Array<{ markdown: string; options?: unknown }> = []
  const state = {
    imeBusy: overrides?.imeBusy ?? false,
    selectionBlockRange: overrides?.selectionBlockRange ?? null,
    lastUserInputAt: overrides?.lastUserInputAt ?? 0
  }

  const host = {
    kernel: 'inkivaya' as const,
    surface: {
      revealBlock: () => true,
      getBlockOffset: () => 0,
      isWindowed: () => false,
      prepareForNavigation: () => {}
    },
    mount: () => {},
    attachTab: () => {},
    detachTab: (tabId: string) => ({ tabId, kernel: 'inkivaya' as const, estimatedBytes: 0, dispose: () => {} }),
    destroy: () => {},
    captureSnapshot: () => ({
      docVersion: version,
      * toUtf8Chunks() {
        yield new TextEncoder().encode(markdown)
      },
      toMarkdownString: () => markdown,
      release: () => {}
    }),
    setContent: (next: string) => {
      markdown = next
      version++
    },
    replaceContent: (next: string, options?: unknown) => {
      replaceCalls.push(next)
      replaceMetaCalls.push({ markdown: next, options })
      markdown = next
      version++
    },
    undo: () => {},
    redo: () => {},
    focus: () => {},
    blur: () => {},
    hasFocus: () => false,
    selectAll: () => {},
    search: () => ({ total: 0, jumpTo: () => false, clear: () => {} }),
    getTOC: () => [],
    setOptions: () => {},
    on: () => () => {},
    isImeBusy: () => state.imeBusy,
    getSelectionBlockRange: () => state.selectionBlockRange,
    getLastUserInputAt: () => state.lastUserInputAt
  } satisfies EditorHostPort

  return {
    host,
    state,
    replaceCalls,
    replaceMetaCalls,
    getMarkdown: () => markdown,
    getVersion: () => version
  }
}

async function flushAsync() {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const DOC_PATH = '/workspace/notes.md'
const INITIAL_MD = '# Intro\n\nParagraph one.\n\nParagraph two.\n'

describe('M3-Stream B-3a: LiveTabBridgeConsumer (mt::ai-bridge-request -> response)', () => {
  it('routes getOutline and readSection against live editor snapshot with source=live-editor', async() => {
    const t = createFakeTransport()
    const h = createFakeHost(INITIAL_MD)
    const slots = new AiStreamSlotManager()
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => DOC_PATH,
      getHost: () => h.host,
      slotManager: slots
    })

    t.emit({
      requestId: 'req-outline-1',
      method: 'getOutline',
      fileReal: DOC_PATH,
      params: { path: 'notes.md' }
    })
    t.emit({
      requestId: 'req-read-1',
      method: 'readSection',
      fileReal: DOC_PATH,
      params: { path: 'notes.md', headingPath: ['Intro'] }
    })
    await flushAsync()

    expect(t.responses).toHaveLength(2)
    expect(t.responses[0].ok).toBe(true)
    const outline = t.responses[0].result as GetOutlineResponse
    expect(outline.source).toBe('live-editor')
    expect(outline.docRevision).toBe(3)
    expect(outline.sections[0]?.title).toBe('Intro')

    expect(t.responses[1].ok).toBe(true)
    expect((t.responses[1].result as { source: string }).source).toBe('live-editor')

    consumer.dispose()
    expect(t.hasListener).toBe(false)
  })

  it('applies non-conflicting write, enforces active-typing/cursor/IME/delete guards, and replays approved delete', async() => {
    const t = createFakeTransport()
    let nowMs = 10_000
    const h = createFakeHost(INITIAL_MD, { lastUserInputAt: 0, selectionBlockRange: null })
    const slots = new AiStreamSlotManager()
    const staged: string[] = []

    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => DOC_PATH,
      getHost: () => h.host,
      slotManager: slots,
      now: () => nowMs,
      onStagedProposal: (rec) => staged.push(rec.proposalId)
    })

    const fp = computeDocFingerprint(INITIAL_MD)
    const p1Fp = computeBlockFingerprint('paragraph', 'Paragraph one.')
    const baseEnvelope = (requestId: string, override?: Partial<StructuredWriteEnvelope>): StructuredWriteEnvelope => ({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId,
      docPath: 'notes.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      mode: 'apply',
      baseDocRevision: h.getVersion(),
      baseDocFingerprint: fp,
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['Intro'], blockIndexHint: 1, blockFingerprint: p1Fp },
        markdown: 'Paragraph one updated.'
      },
      ...override
    })

    // 1. Active typing window (1500ms) degrades apply -> staged
    h.state.lastUserInputAt = 9_200
    t.emit({
      requestId: 'req-typing',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: baseEnvelope('w-typing')
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string; degradedReason?: string }).status).toBe('staged')
    expect((t.responses.at(-1)?.result as { degradedReason?: string }).degradedReason).toBe('ACTIVE_TYPING_WINDOW')
    expect(h.replaceCalls).toHaveLength(0)

    // 2. IME busy queues write
    h.state.lastUserInputAt = 0
    h.state.imeBusy = true
    t.emit({
      requestId: 'req-ime',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: baseEnvelope('w-ime')
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('queued_for_ime')
    expect(h.replaceCalls).toHaveLength(0)

    // 3. Normal apply updates live host
    h.state.imeBusy = false
    t.emit({
      requestId: 'req-apply',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: baseEnvelope('w-apply')
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('applied')
    expect(h.getMarkdown()).toContain('Paragraph one updated.')

    // 4. Delete guard stages external mcp-client delete, replays human-ui approved delete
    const afterFp = computeDocFingerprint(h.getMarkdown())
    const updatedP1Fp = computeBlockFingerprint('paragraph', 'Paragraph one updated.')
    const deleteOp = {
      kind: 'delete_block' as const,
      anchor: { headingPath: ['Intro'], blockIndexHint: 1, blockFingerprint: updatedP1Fp }
    }
    t.emit({
      requestId: 'req-del-mcp',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: baseEnvelope('w-del-mcp', { baseDocFingerprint: afterFp, op: deleteOp })
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string; degradedReason?: string }).degradedReason).toBe('DELETE_GUARD')

    t.emit({
      requestId: 'req-del-human',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: baseEnvelope('w-del-human', {
        actor: { kind: 'human-ui', id: 'desktop-ui:1' },
        baseDocFingerprint: afterFp,
        op: deleteOp
      }),
      options: { allowApprovedDelete: true }
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('applied')
    expect(h.getMarkdown()).not.toContain('Paragraph one updated.')
    expect(staged.length).toBeGreaterThanOrEqual(2)

    nowMs = 20_000
    consumer.dispose()
  })

  it('routes streamStart/chunk/finish through isolated AiStreamSlot and cleans up on streamAbort', async() => {
    const t = createFakeTransport()
    const h = createFakeHost(INITIAL_MD)
    const rafCbs: Array<(ts: number) => void> = []
    const overlayUpdates: string[] = []
    const unmounted = vi.fn()
    const highlightClear = vi.fn()
    const slots = new AiStreamSlotManager({
      raf: (cb) => {
        rafCbs.push(cb)
        return rafCbs.length
      },
      cancelRaf: () => {},
      mountOverlay: () => ({
        update: (text) => overlayUpdates.push(text),
        unmount: unmounted
      }),
      highlightAdapter: {
        set: () => {},
        clear: highlightClear
      }
    })
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => DOC_PATH,
      getHost: () => h.host,
      slotManager: slots
    })

    const fp = computeDocFingerprint(INITIAL_MD)
    const p1Fp = computeBlockFingerprint('paragraph', 'Paragraph one.')
    const envelope: StructuredWriteEnvelope = {
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'req-stream-final',
      docPath: 'notes.md',
      actor: { kind: 'mcp-client', id: 'agent-s' },
      mode: 'apply',
      baseDocRevision: 3,
      baseDocFingerprint: fp,
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['Intro'], blockIndexHint: 1, blockFingerprint: p1Fp },
        markdown: 'Streamed final text'
      }
    }

    t.emit({
      requestId: 's-start',
      method: 'streamStart',
      fileReal: DOC_PATH,
      params: { streamSessionId: 'sess-1', docPath: 'notes.md', anchor: null, actor: envelope.actor }
    })
    t.emit({
      requestId: 's-chunk',
      method: 'streamChunk',
      fileReal: DOC_PATH,
      params: { streamSessionId: 'sess-1', seq: 0, deltaText: 'Streamed ' }
    })
    await flushAsync()
    // Must NOT mutate live host while streaming
    expect(h.replaceCalls).toHaveLength(0)
    expect(slots.getActiveCount()).toBe(1)

    t.emit({
      requestId: 's-finish',
      method: 'streamFinish',
      fileReal: DOC_PATH,
      params: { streamSessionId: 'sess-1', mode: 'apply', envelope }
    })
    await flushAsync()
    expect(slots.getActiveCount()).toBe(0)
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('applied')
    expect(h.getMarkdown()).toContain('Streamed final text')

    // Abort cleans up overlay and highlight
    t.emit({
      requestId: 's-start-2',
      method: 'streamStart',
      fileReal: DOC_PATH,
      params: { streamSessionId: 'sess-2', docPath: 'notes.md', anchor: null, actor: envelope.actor }
    })
    t.emit({
      requestId: 's-abort-2',
      method: 'streamAbort',
      fileReal: DOC_PATH,
      params: { streamSessionId: 'sess-2', reason: 'cancelled' }
    })
    await flushAsync()
    expect(slots.getActiveCount()).toBe(0)
    expect(unmounted).toHaveBeenCalled()
    expect(highlightClear).toHaveBeenCalled()

    consumer.dispose()
  })

  it('returns ok=false with BRIDGE_OFFLINE when target doc is not active', async() => {
    const t = createFakeTransport()
    const h = createFakeHost(INITIAL_MD)
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => '/workspace/other.md',
      getHost: () => h.host,
      slotManager: new AiStreamSlotManager()
    })

    t.emit({
      requestId: 'req-mismatch',
      method: 'getOutline',
      fileReal: DOC_PATH,
      params: { path: 'notes.md' }
    })
    await flushAsync()
    expect(t.responses).toHaveLength(1)
    expect(t.responses[0].ok).toBe(false)
    expect(t.responses[0].error?.code).toBe('BRIDGE_OFFLINE')

    consumer.dispose()
  })

  it('B-3d: matches active symlink tab via optional tabPath field', async() => {
    const t = createFakeTransport()
    const h = createFakeHost(INITIAL_MD)
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => '/workspace/symlink-notes.md',
      getHost: () => h.host,
      slotManager: new AiStreamSlotManager()
    })

    t.emit({
      requestId: 'req-symlink',
      method: 'getOutline',
      fileReal: '/real/notes.md',
      tabPath: '/workspace/symlink-notes.md',
      params: { path: 'symlink-notes.md' }
    })
    await flushAsync()
    expect(t.responses).toHaveLength(1)
    expect(t.responses[0].ok).toBe(true)
    expect((t.responses[0].result as GetOutlineResponse).source).toBe('live-editor')

    consumer.dispose()
  })

  it('B-3d: flushImeQueue honors isReadOnly guard and passes onStage on IME_CAS_DRIFT', async() => {
    const t = createFakeTransport()
    const h = createFakeHost(INITIAL_MD, { imeBusy: true })
    let readOnly = false
    const staged: string[] = []
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => DOC_PATH,
      getHost: () => h.host,
      slotManager: new AiStreamSlotManager(),
      isReadOnly: () => readOnly,
      onStagedProposal: (rec) => staged.push(rec.proposalId)
    })

    const fp = computeDocFingerprint(INITIAL_MD)
    const p1Fp = computeBlockFingerprint('paragraph', 'Paragraph one.')
    t.emit({
      requestId: 'req-ime-q',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'w-ime-drift',
        docPath: 'notes.md',
        actor: { kind: 'mcp-client', id: 'agent-1' },
        mode: 'apply',
        baseDocRevision: h.getVersion(),
        baseDocFingerprint: fp,
        op: {
          kind: 'patch_block',
          anchor: { headingPath: ['Intro'], blockIndexHint: 1, blockFingerprint: p1Fp },
          markdown: 'Queued after IME'
        }
      } satisfies StructuredWriteEnvelope
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('queued_for_ime')

    // Read-only mode must block draining without mutating host
    h.state.imeBusy = false
    readOnly = true
    expect(consumer.flushImeQueue()).toEqual([])
    expect(h.replaceCalls).toHaveLength(0)

    // Simulate document drift in another block while IME was composing -> IME_CAS_DRIFT must stage with proposalId
    readOnly = false
    h.host.setContent('# Intro\n\nParagraph one.\n\nUser typed in paragraph two.\n')
    const drained = consumer.flushImeQueue()
    await flushAsync()
    expect(drained).toHaveLength(1)
    expect(drained[0].status).toBe('staged')
    expect(drained[0].degradedReason).toBe('IME_CAS_DRIFT')
    expect(drained[0].proposalId).toBeTruthy()
    expect(staged).toContain(drained[0].proposalId ?? '')

    consumer.dispose()
  })

  it('M4 Task #7 & #8: forwards ai-bridge undo metadata on replaceContent and exempts human-ui Accept from ACTIVE_TYPING_WINDOW', async() => {
    const t = createFakeTransport()
    const nowMs = 10_000
    const h = createFakeHost(INITIAL_MD, { lastUserInputAt: 9_800, selectionBlockRange: null })
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => DOC_PATH,
      getHost: () => h.host,
      slotManager: new AiStreamSlotManager(),
      now: () => nowMs
    })

    const fp = computeDocFingerprint(INITIAL_MD)
    const p1Fp = computeBlockFingerprint('paragraph', 'Paragraph one.')
    const makeEnv = (requestId: string, actor: StructuredWriteEnvelope['actor']): StructuredWriteEnvelope => ({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId,
      docPath: 'notes.md',
      actor,
      mode: 'apply',
      baseDocRevision: h.getVersion(),
      baseDocFingerprint: fp,
      undoGroup: { groupId: `grp:${requestId}`, label: 'AI Test Edit' },
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['Intro'], blockIndexHint: 1, blockFingerprint: p1Fp },
        markdown: 'Paragraph one accepted.'
      }
    })

    // External mcp-client MUST still be degraded inside the 1500ms active typing window
    t.emit({
      requestId: 'req-ext-typing',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: makeEnv('w-ext-typing', { kind: 'mcp-client', id: 'agent-1' })
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string; degradedReason?: string }).status).toBe('staged')
    expect((t.responses.at(-1)?.result as { degradedReason?: string }).degradedReason).toBe('ACTIVE_TYPING_WINDOW')
    expect(h.replaceCalls).toHaveLength(0)

    // Trusted human-ui explicit Accept MUST bypass ACTIVE_TYPING_WINDOW and pass undo metadata
    t.emit({
      requestId: 'req-human-accept',
      method: 'executeWrite',
      fileReal: DOC_PATH,
      params: makeEnv('w-human-accept', { kind: 'human-ui', id: 'desktop-ui:1' })
    })
    await flushAsync()
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('applied')
    expect(h.replaceMetaCalls).toHaveLength(1)
    expect(h.replaceMetaCalls[0]?.options).toEqual({
      isolate: true,
      origin: 'ai-bridge',
      undoGroupId: 'grp:w-human-accept',
      undoLabel: 'AI Test Edit'
    })

    consumer.dispose()
  })
})
