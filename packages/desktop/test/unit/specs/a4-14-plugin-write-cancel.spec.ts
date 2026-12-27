import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  ImePendingQueue,
  computeBlockFingerprint,
  computeDocFingerprint,
  type StructuredWriteEnvelope
} from '@inkiva/inkivaya'
import {
  AI_BRIDGE_IPC_REQUEST_CHANNEL,
  LiveTabIpcRouter
} from 'main_renderer/bridge/liveTabIpcRouter'
import { AiStreamSlotManager } from '@/editor/ai/aiStreamSlot'
import {
  createLiveTabBridgeConsumer,
  normalizePluginWriteCancelReason,
  createPluginWriteCancelDeduplicator,
  type LiveTabBridgeRequestPayload,
  type LiveTabBridgeResponsePayload,
  type LiveTabBridgeTransport,
  type PluginWriteCancelEvent
} from '@/editor/ai/liveTabBridgeConsumer'
import type { EditorHostPort } from '@/editor/EditorHostPort'

const DESKTOP_ROOT = resolve(import.meta.dirname, '../../..')
const LOCALES_DIR = resolve(DESKTOP_ROOT, 'static/locales')
const EXPECTED_LOCALES = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW'] as const

const DOC_A = '/workspace/docs/release-notes.md'
const DOC_B = '/workspace/docs/roadmap.md'
const INITIAL_MD = '# Intro\n\nParagraph one.\n\nParagraph two.\n'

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
    replaceContent: (next: string) => {
      replaceCalls.push(next)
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
    getMarkdown: () => markdown,
    getVersion: () => version
  }
}

function makeEnvelope(
  requestId: string,
  markdown: string,
  version: number,
  override?: Partial<StructuredWriteEnvelope>
): StructuredWriteEnvelope {
  const fp = computeDocFingerprint(markdown)
  const p1Fp = computeBlockFingerprint('paragraph', 'Paragraph one.')
  return {
    protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
    requestId,
    docPath: 'release-notes.md',
    actor: { kind: 'mcp-client', id: 'agent-1' },
    mode: 'apply',
    baseDocRevision: version,
    baseDocFingerprint: fp,
    op: {
      kind: 'patch_block',
      anchor: { headingPath: ['Intro'], blockIndexHint: 1, blockFingerprint: p1Fp },
      markdown: 'Updated by plugin.'
    },
    ...override
  }
}

async function flushAsync() {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function flattenLocale(
  obj: Record<string, unknown>,
  prefix = '',
  out = new Map<string, unknown>()
): Map<string, unknown> {
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenLocale(value as Record<string, unknown>, fullKey, out)
    } else {
      out.set(fullKey, value)
    }
  }
  return out
}

function extractPlaceholders(value: string): string[] {
  return Array.from(value.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort()
}

describe('A4-14: Plugin async write race cancellation & single-button toast', () => {
  it('normalizes all 3 strongly-typed cancellation reasons with retryable=false', () => {
    expect(normalizePluginWriteCancelReason('tab_switched')).toEqual({
      reason: 'context_switched',
      detail: 'tab_switched'
    })
    expect(normalizePluginWriteCancelReason('tab_closed')).toEqual({
      reason: 'context_switched',
      detail: 'tab_closed'
    })
    expect(normalizePluginWriteCancelReason('host_mismatch')).toEqual({
      reason: 'context_switched',
      detail: 'host_mismatch'
    })
    expect(normalizePluginWriteCancelReason('consumer_disposed')).toEqual({
      reason: 'context_switched',
      detail: 'consumer_disposed'
    })
    expect(normalizePluginWriteCancelReason('document_locked')).toEqual({
      reason: 'context_switched',
      detail: 'document_locked'
    })
    expect(normalizePluginWriteCancelReason('CAS_DOC_MISMATCH')).toEqual({
      reason: 'user_edit_conflict',
      detail: 'cas_doc_mismatch'
    })
    expect(normalizePluginWriteCancelReason('CAS_ANCHOR_MISMATCH')).toEqual({
      reason: 'user_edit_conflict',
      detail: 'cas_anchor_mismatch'
    })
    expect(normalizePluginWriteCancelReason('ACTIVE_TYPING_WINDOW')).toEqual({
      reason: 'user_edit_conflict',
      detail: 'active_typing_window'
    })
    expect(normalizePluginWriteCancelReason('doc_version_drift')).toEqual({
      reason: 'user_edit_conflict',
      detail: 'doc_version_drift'
    })
    expect(normalizePluginWriteCancelReason('idle_timeout')).toEqual({
      reason: 'timeout_or_aborted',
      detail: 'idle_gc'
    })
    expect(normalizePluginWriteCancelReason('Live tab IPC request timed out after 25000ms (executeWrite)')).toEqual({
      reason: 'timeout_or_aborted',
      detail: 'ipc_timeout'
    })
    expect(normalizePluginWriteCancelReason('user_abort')).toEqual({
      reason: 'timeout_or_aborted',
      detail: 'user_abort'
    })
    expect(normalizePluginWriteCancelReason('cancelled')).toEqual({
      reason: 'timeout_or_aborted',
      detail: 'stream_abort'
    })
  })

  it('reports context_switched, user_edit_conflict, and timeout_or_aborted without auto-replay', async() => {
    const t = createFakeTransport()
    let nowMs = 10_000
    let activePath: string | null = DOC_A
    let encrypted = false
    const hostA = createFakeHost(INITIAL_MD)
    const cancelled: PluginWriteCancelEvent[] = []
    const timerBox: { fn: (() => void) | null } = { fn: null }
    const slots = new AiStreamSlotManager({
      setTimer: (fn) => {
        timerBox.fn = fn
        return 1
      },
      clearTimer: () => {
        timerBox.fn = null
      },
      onIdleGc: (streamId, docId) => consumer.handleStreamIdleGc(streamId, docId),
      onAbort: (streamId, docId, reason) => consumer.handleStreamAborted(streamId, docId, reason)
    })

    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => activePath,
      getHost: () => hostA.host,
      slotManager: slots,
      isEncrypted: () => encrypted,
      now: () => nowMs,
      onWriteCancelled: (event) => cancelled.push(event)
    })

    // 1. resolveMatchingHost mismatch -> context_switched / host_mismatch
    t.emit({
      requestId: 'req-mismatch',
      method: 'executeWrite',
      fileReal: DOC_B,
      params: makeEnvelope('w-mismatch', INITIAL_MD, hostA.getVersion())
    })
    await flushAsync()
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_B,
      reason: 'context_switched',
      detail: 'host_mismatch',
      retryable: false
    })

    // 2. locked/encrypted -> context_switched / document_locked
    encrypted = true
    t.emit({
      requestId: 'req-locked',
      method: 'executeWrite',
      fileReal: DOC_A,
      params: makeEnvelope('w-locked', INITIAL_MD, hostA.getVersion())
    })
    await flushAsync()
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'context_switched',
      detail: 'document_locked',
      retryable: false
    })
    encrypted = false

    // 3. activeTypingWindow -> user_edit_conflict / active_typing_window
    hostA.state.lastUserInputAt = 9_500
    t.emit({
      requestId: 'req-typing',
      method: 'executeWrite',
      fileReal: DOC_A,
      params: makeEnvelope('w-typing', INITIAL_MD, hostA.getVersion())
    })
    await flushAsync()
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'user_edit_conflict',
      detail: 'active_typing_window',
      retryable: false
    })
    hostA.state.lastUserInputAt = 0

    // 4. CAS_DOC_MISMATCH -> user_edit_conflict / cas_doc_mismatch
    t.emit({
      requestId: 'req-cas-doc',
      method: 'executeWrite',
      fileReal: DOC_A,
      params: makeEnvelope('w-cas-doc', '# Different\n\nBody.\n', 99)
    })
    await flushAsync()
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'user_edit_conflict',
      detail: 'cas_doc_mismatch',
      retryable: false
    })

    // 5. onIdleGc -> timeout_or_aborted / idle_gc (and subsequent streamFinish MUST NOT replay!)
    t.emit({
      requestId: 's-gc-start',
      method: 'streamStart',
      fileReal: DOC_A,
      params: { streamSessionId: 'sess-gc', docPath: 'release-notes.md', anchor: null, actor: { kind: 'mcp-client', id: 'agent-1' } }
    })
    await flushAsync()
    expect(slots.getActiveCount(DOC_A)).toBe(1)
    timerBox.fn?.()
    expect(slots.getActiveCount(DOC_A)).toBe(0)
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'timeout_or_aborted',
      detail: 'idle_gc',
      streamId: 'sess-gc',
      retryable: false
    })
    t.emit({
      requestId: 's-gc-finish',
      method: 'streamFinish',
      fileReal: DOC_A,
      params: {
        streamSessionId: 'sess-gc',
        mode: 'apply',
        envelope: makeEnvelope('w-gc-late', INITIAL_MD, hostA.getVersion())
      }
    })
    await flushAsync()
    expect(hostA.replaceCalls).toHaveLength(0)

    // 6. IPC timeout report
    consumer.reportIpcTimeout(DOC_A, 'req-timeout', 'Live tab IPC request timed out after 25000ms (executeWrite)')
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'timeout_or_aborted',
      detail: 'ipc_timeout',
      requestId: 'req-timeout',
      retryable: false
    })

    // 7. user_abort & consumer_disposed
    t.emit({
      requestId: 's-abort-start',
      method: 'streamStart',
      fileReal: DOC_A,
      params: { streamSessionId: 'sess-u', docPath: 'release-notes.md', anchor: null, actor: { kind: 'mcp-client', id: 'agent-1' } }
    })
    await flushAsync()
    slots.abort('sess-u', 'user_abort')
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'timeout_or_aborted',
      detail: 'user_abort',
      retryable: false
    })

    t.emit({
      requestId: 's-disp-start',
      method: 'streamStart',
      fileReal: DOC_A,
      params: { streamSessionId: 'sess-d', docPath: 'release-notes.md', anchor: null, actor: { kind: 'mcp-client', id: 'agent-1' } }
    })
    await flushAsync()
    activePath = DOC_A
    consumer.dispose()
    expect(cancelled.at(-1)).toMatchObject({
      docPath: DOC_A,
      reason: 'context_switched',
      detail: 'consumer_disposed',
      retryable: false
    })
    expect(hostA.replaceCalls).toHaveLength(0)
    nowMs = 20_000
  })

  it('aborts inactive doc streams and clears imeQueue on tab switch so flushImeQueue never injects stale writes into new doc', async() => {
    const t = createFakeTransport()
    let activePath: string | null = DOC_A
    const hostA = createFakeHost(INITIAL_MD, { imeBusy: true })
    const hostB = createFakeHost(INITIAL_MD, { imeBusy: false })
    const cancelled: PluginWriteCancelEvent[] = []
    const unmounted = vi.fn()
    const slots = new AiStreamSlotManager({
      mountOverlay: () => ({ update: () => {}, unmount: unmounted }),
      onAbort: (streamId, docId, reason) => consumer.handleStreamAborted(streamId, docId, reason)
    })

    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => activePath,
      getHost: () => (activePath === DOC_A ? hostA.host : hostB.host),
      slotManager: slots,
      onWriteCancelled: (event) => cancelled.push(event)
    })

    // Start in-flight stream on Doc A
    t.emit({
      requestId: 's-doc-a',
      method: 'streamStart',
      fileReal: DOC_A,
      params: { streamSessionId: 'sess-a', docPath: 'release-notes.md', anchor: null, actor: { kind: 'mcp-client', id: 'agent-1' } }
    })
    // Queue IME write on Doc A
    t.emit({
      requestId: 'req-ime-a',
      method: 'executeWrite',
      fileReal: DOC_A,
      params: makeEnvelope('w-ime-a', INITIAL_MD, hostA.getVersion(), {
        op: {
          kind: 'patch_block',
          anchor: {
            headingPath: ['Intro'],
            blockIndexHint: 1,
            blockFingerprint: computeBlockFingerprint('paragraph', 'Paragraph one.')
          },
          markdown: 'STALE DOC A WRITE'
        }
      })
    })
    await flushAsync()
    expect(slots.getActiveCount(DOC_A)).toBe(1)
    expect((t.responses.at(-1)?.result as { status: string }).status).toBe('queued_for_ime')

    // Switch tab to Doc B
    activePath = DOC_B
    consumer.handleActiveDocChange(DOC_B)

    // In-flight stream for Doc A must be aborted
    expect(slots.getActiveCount(DOC_A)).toBe(0)
    expect(unmounted).toHaveBeenCalledTimes(1)
    expect(cancelled.some((e) => e.docPath === DOC_A && e.reason === 'context_switched' && e.detail === 'tab_switched')).toBe(true)

    // Simulate compositionend on Doc B -> flushImeQueue MUST NOT inject Doc A's queued write into Doc B
    const drained = consumer.flushImeQueue()
    expect(drained).toEqual([])
    expect(hostB.replaceCalls).toHaveLength(0)
    expect(hostB.getMarkdown()).not.toContain('STALE DOC A WRITE')

    // Late streamFinish for aborted sess-a MUST NOT replay
    t.emit({
      requestId: 's-doc-a-finish',
      method: 'streamFinish',
      fileReal: DOC_A,
      params: {
        streamSessionId: 'sess-a',
        mode: 'apply',
        envelope: makeEnvelope('w-a-late', INITIAL_MD, hostA.getVersion())
      }
    })
    await flushAsync()
    expect(hostA.replaceCalls).toHaveLength(0)
    expect(hostB.replaceCalls).toHaveLength(0)

    consumer.dispose()
  })

  it('re-validates disposed, active docPath, lock state, and docVersion after await before applyHostReplaceContent', async() => {
    const scenarios = ['disposed', 'doc_switched', 'doc_version_drift', 'locked'] as const
    for (const scenario of scenarios) {
      const t = createFakeTransport()
      let activePath: string | null = DOC_A
      let encrypted = false
      const host = createFakeHost(INITIAL_MD)
      const cancelled: PluginWriteCancelEvent[] = []
      let releaseAwait!: () => void
      const gate = new Promise<void>((resolve) => {
        releaseAwait = resolve
      })

      const consumer = createLiveTabBridgeConsumer({
        transport: t.transport,
        getActiveDocPath: () => activePath,
        getHost: () => host.host,
        slotManager: new AiStreamSlotManager(),
        isEncrypted: () => encrypted,
        beforeApplyPersist: async() => {
          await gate
        },
        onWriteCancelled: (event) => cancelled.push(event)
      })

      t.emit({
        requestId: `req-${scenario}`,
        method: 'executeWrite',
        fileReal: DOC_A,
        params: makeEnvelope(`w-${scenario}`, INITIAL_MD, host.getVersion())
      })
      await flushAsync()

      if (scenario === 'disposed') {
        consumer.dispose()
      } else if (scenario === 'doc_switched') {
        activePath = DOC_B
      } else if (scenario === 'doc_version_drift') {
        host.host.setContent('# Intro\n\nParagraph one.\n\nUser edited concurrently.\n')
      } else if (scenario === 'locked') {
        encrypted = true
      }

      releaseAwait()
      await flushAsync()

      expect(host.replaceCalls, scenario).toHaveLength(0)
      if (scenario === 'doc_switched') {
        expect(cancelled.at(-1), scenario).toMatchObject({
          docPath: DOC_A,
          reason: 'context_switched',
          detail: 'tab_switched',
          retryable: false
        })
      } else if (scenario === 'doc_version_drift') {
        expect(cancelled.at(-1), scenario).toMatchObject({
          docPath: DOC_A,
          reason: 'user_edit_conflict',
          detail: 'doc_version_drift',
          retryable: false
        })
      } else if (scenario === 'locked') {
        expect(cancelled.at(-1), scenario).toMatchObject({
          docPath: DOC_A,
          reason: 'context_switched',
          detail: 'document_locked',
          retryable: false
        })
      } else if (scenario === 'disposed') {
        expect(cancelled.at(-1), scenario).toMatchObject({
          docPath: DOC_A,
          reason: 'context_switched',
          detail: 'consumer_disposed',
          retryable: false
        })
      }

      consumer.dispose()
    }
  })

  it('deduplicates notifications by (docPath, reason) without storms and keeps hot path free of state notifications', () => {
    const dedup = createPluginWriteCancelDeduplicator()
    const first = dedup.record({
      docPath: DOC_A,
      reason: 'user_edit_conflict',
      detail: 'active_typing_window',
      timestamp: 100,
      retryable: false
    })
    const second = dedup.record({
      docPath: DOC_A,
      reason: 'user_edit_conflict',
      detail: 'cas_doc_mismatch',
      timestamp: 120,
      retryable: false
    })
    const otherReason = dedup.record({
      docPath: DOC_A,
      reason: 'timeout_or_aborted',
      detail: 'user_abort',
      timestamp: 130,
      retryable: false
    })
    const otherDoc = dedup.record({
      docPath: DOC_B,
      reason: 'user_edit_conflict',
      detail: 'cas_doc_mismatch',
      timestamp: 140,
      retryable: false
    })

    expect(first.isDuplicate).toBe(false)
    expect(first.count).toBe(1)
    expect(second.isDuplicate).toBe(true)
    expect(second.count).toBe(2)
    expect(otherReason.isDuplicate).toBe(false)
    expect(otherDoc.isDuplicate).toBe(false)

    // After dismiss, a new cancellation may notify cleanly again
    dedup.clear(DOC_A, 'user_edit_conflict')
    const afterClear = dedup.record({
      docPath: DOC_A,
      reason: 'user_edit_conflict',
      detail: 'cas_doc_mismatch',
      timestamp: 200,
      retryable: false
    })
    expect(afterClear.isDuplicate).toBe(false)
    expect(afterClear.count).toBe(1)

    // Hot path check: chunk() + rAF MUST NOT fire onStateChange / onAbort / onIdleGc
    const onStateChange = vi.fn()
    const onAbort = vi.fn()
    const onIdleGc = vi.fn()
    const rafQueue: Array<(ts: number) => void> = []
    const manager = new AiStreamSlotManager({
      raf: (cb) => {
        rafQueue.push(cb)
        return rafQueue.length
      },
      cancelRaf: () => {},
      mountOverlay: () => ({ update: () => {}, unmount: () => {} }),
      onStateChange,
      onAbort,
      onIdleGc
    })
    const id = manager.start({ docId: DOC_A, anchor: null })
    onStateChange.mockClear()
    for (let i = 0; i < 20; i++) {
      manager.chunk(id, { seq: i, deltaText: `tok${i}` })
    }
    while (rafQueue.length > 0) rafQueue.shift()?.(16)
    expect(onStateChange).not.toHaveBeenCalled()
    expect(onAbort).not.toHaveBeenCalled()
    expect(onIdleGc).not.toHaveBeenCalled()
    manager.dispose()
  })

  it('keeps PluginWriteCancelToast single-button/non-focus-stealing and preserves editor.vue lazy imports', () => {
    const toastSrc = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/PluginWriteCancelToast.vue'),
      'utf8'
    )
    expect(toastSrc).toContain('tabindex="-1"')
    expect(toastSrc).toContain('@mousedown.prevent')
    expect(toastSrc).not.toContain('.focus()')
    expect(toastSrc).toContain('pluginWriteCancel.switchBack')
    expect(toastSrc).toContain('pluginWriteCancel.unlock')
    expect(toastSrc).toContain('pluginWriteCancel.reasonEdit')
    expect(toastSrc).not.toContain('replay')

    const editorSrc = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorSrc).toContain("import('@/editor/ai/aiStreamSlot')")
    expect(editorSrc).toContain("import('@/editor/ai/liveTabBridgeConsumer')")
    expect(editorSrc).toContain('onIdleGc')
    expect(editorSrc).toContain('onAbort')
    expect(editorSrc).toContain('onWriteCancelled')
    expect(editorSrc).toContain('handleActiveDocChange')
  })

  it('mounts PluginWriteCancelToast in editorWithTabs/index.vue outside editor v-else and disposes silently in editor.vue', () => {
    const indexSrc = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/index.vue'),
      'utf8'
    )
    const toastTagIdx = indexSrc.indexOf('<PluginWriteCancelToast')
    const elseEndIdx = indexSrc.indexOf('</template>\n      </div>')
    expect(toastTagIdx).toBeGreaterThan(-1)
    expect(toastTagIdx).toBeGreaterThan(elseEndIdx)
    expect(indexSrc).toMatch(
      /defineAsyncComponent\(\s*\(\)\s*=>\s*import\('\.\/PluginWriteCancelToast\.vue'\)\s*\)/
    )
    expect(indexSrc).toContain("bus.on('plugin-write:cancelled'")
    expect(indexSrc).toContain("bus.off('plugin-write:cancelled'")
    // Unmatched switch-back must NOT show variant: 'info' switched confirmation
    const switchFnMatch = indexSrc.match(/const handlePluginWriteCancelSwitchBack[\s\S]*?\n\}/)?.[0] ?? ''
    expect(switchFnMatch).toContain('if (!target)')
    expect(switchFnMatch).toContain("detail: 'tab_closed'")
    expect(switchFnMatch).toContain("variant: 'warn'")

    const editorSrc = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorSrc).not.toContain('<PluginWriteCancelToast')
    expect(editorSrc).toContain("bus.emit('plugin-write:cancelled'")
    expect(editorSrc).toContain('liveTabBridgeConsumer.dispose({ silent: true })')
    expect(editorSrc).toMatch(/watch\(tabs,[\s\S]{0,900}\{\s*immediate:\s*true\s*\}\)/)
  })

  it('preserves isReflowFrozen and isComposing flags while filtering stale doc entries out of imeQueue', async() => {
    const t = createFakeTransport()
    let activePath: string | null = DOC_A
    const hostA = createFakeHost(INITIAL_MD, { imeBusy: false })
    const hostB = createFakeHost(INITIAL_MD, { imeBusy: false })
    const sharedQueue = new ImePendingQueue<StructuredWriteEnvelope>()
    const cancelled: PluginWriteCancelEvent[] = []
    const consumer = createLiveTabBridgeConsumer({
      transport: t.transport,
      getActiveDocPath: () => activePath,
      getHost: () => (activePath === DOC_A ? hostA.host : hostB.host),
      slotManager: new AiStreamSlotManager(),
      imeQueue: sharedQueue,
      onWriteCancelled: (event) => cancelled.push(event)
    })

    // Freeze reflow (isComposing = false, isReflowFrozen = true) and queue Doc A write
    sharedQueue.onReflowFreeze()
    t.emit({
      requestId: 'req-reflow-a',
      method: 'executeWrite',
      fileReal: DOC_A,
      params: makeEnvelope('w-reflow-a', INITIAL_MD, hostA.getVersion())
    })
    await flushAsync()
    expect(sharedQueue.size).toBe(1)
    expect(sharedQueue.isReflowFrozen).toBe(true)

    // Switch to Doc B and queue Doc B write while still reflow-frozen
    activePath = DOC_B
    // Keep queue directly seeded via handleDocClosed scenario: test handleDocClosed(DOC_A) after re-enqueueing
    t.emit({
      requestId: 'req-reflow-b',
      method: 'executeWrite',
      fileReal: DOC_B,
      params: makeEnvelope('w-reflow-b', INITIAL_MD, hostB.getVersion(), { docPath: 'roadmap.md' })
    })
    await flushAsync()
    expect(sharedQueue.size).toBe(2)

    // Close Doc A while isReflowFrozen=true -> must drop Doc A ONLY, keep Doc B, preserve isReflowFrozen=true and isComposing=false
    consumer.handleDocClosed(DOC_A)
    expect(sharedQueue.size).toBe(1)
    expect(sharedQueue.isReflowFrozen).toBe(true)
    expect(sharedQueue.isComposing).toBe(false)
    expect(cancelled.filter((e) => e.docPath === DOC_A && e.detail === 'tab_closed')).toHaveLength(1)
    expect(cancelled.filter((e) => e.docPath === DOC_B)).toHaveLength(0)

    // Once reflow unfreezes, flushImeQueue drains ONLY Doc B write
    sharedQueue.onDeferredReflow()
    const drained = consumer.flushImeQueue()
    expect(drained).toHaveLength(1)
    expect(drained[0].requestId).toBe('w-reflow-b')
    expect(hostA.replaceCalls).toHaveLength(0)
    expect(hostB.replaceCalls).toHaveLength(1)

    // Silent dispose must NOT emit onWriteCancelled and must block replay
    cancelled.length = 0
    consumer.dispose({ silent: true })
    expect(cancelled).toHaveLength(0)
  })

  it('forwards LiveTabIpcRouter write/stream timeouts to renderer reportIpcTimeout and blocks late streamFinish', async() => {
    vi.useFakeTimers()
    try {
      const sentPayloads: Array<{ channel: string; payload: LiveTabBridgeRequestPayload }> = []
      const t = createFakeTransport()
      const hostA = createFakeHost(INITIAL_MD)
      const cancelled: PluginWriteCancelEvent[] = []
      const slots = new AiStreamSlotManager({
        onAbort: (streamId, docId, reason) => consumer.handleStreamAborted(streamId, docId, reason)
      })
      const consumer = createLiveTabBridgeConsumer({
        transport: t.transport,
        getActiveDocPath: () => DOC_A,
        getHost: () => hostA.host,
        slotManager: slots,
        onWriteCancelled: (event) => cancelled.push(event)
      })

      // Start an active stream in renderer
      t.emit({
        requestId: 's-ipc-start',
        method: 'streamStart',
        fileReal: DOC_A,
        params: {
          streamSessionId: 'sess-ipc-to',
          docPath: 'release-notes.md',
          anchor: null,
          actor: { kind: 'mcp-client', id: 'agent-1' }
        }
      })
      await flushAsync()
      expect(slots.getActiveCount(DOC_A)).toBe(1)

      const router = new LiveTabIpcRouter({
        resolveTarget: () => ({
          windowId: 1,
          tabPath: DOC_A,
          webContents: {
            id: 42,
            send(channel, payload) {
              sentPayloads.push({ channel, payload: payload as LiveTabBridgeRequestPayload })
            },
            once: () => {},
            removeListener: () => {}
          }
        }),
        writeTimeoutMs: 50
      })

      const finishPromise = router.streamFinish(DOC_A, {
        streamSessionId: 'sess-ipc-to',
        mode: 'apply',
        envelope: makeEnvelope('w-ipc-to', INITIAL_MD, hostA.getVersion())
      })
      await vi.advanceTimersByTimeAsync(60)
      const routerResult = await finishPromise
      expect(routerResult.status).toBe('rejected')

      const timeoutAbort = sentPayloads.find(
        (m) => m.channel === AI_BRIDGE_IPC_REQUEST_CHANNEL && m.payload.method === 'streamAbort'
      )
      expect(timeoutAbort).toBeTruthy()
      t.emit(timeoutAbort!.payload)
      await flushAsync()

      expect(slots.getActiveCount(DOC_A)).toBe(0)
      expect(cancelled).toHaveLength(1)
      expect(cancelled[0]).toMatchObject({
        docPath: DOC_A,
        reason: 'timeout_or_aborted',
        detail: 'ipc_timeout',
        streamId: 'sess-ipc-to',
        retryable: false
      })

      // Late streamFinish MUST NOT replay
      t.emit({
        requestId: 's-ipc-late',
        method: 'streamFinish',
        fileReal: DOC_A,
        params: {
          streamSessionId: 'sess-ipc-to',
          mode: 'apply',
          envelope: makeEnvelope('w-ipc-late', INITIAL_MD, hostA.getVersion())
        }
      })
      await flushAsync()
      expect(hostA.replaceCalls).toHaveLength(0)

      // Also verify executeWrite timeout without streamSessionId
      cancelled.length = 0
      sentPayloads.length = 0
      const execPromise = router.executeWrite(DOC_A, makeEnvelope('w-exec-to', INITIAL_MD, hostA.getVersion()))
      await vi.advanceTimersByTimeAsync(60)
      const execResult = await execPromise
      expect(execResult.status).toBe('rejected')
      const execAbort = sentPayloads.find((m) => m.payload.method === 'streamAbort')
      expect(execAbort).toBeTruthy()
      t.emit(execAbort!.payload)
      await flushAsync()
      expect(cancelled).toHaveLength(1)
      expect(cancelled[0]).toMatchObject({
        docPath: DOC_A,
        reason: 'timeout_or_aborted',
        detail: 'ipc_timeout',
        retryable: false
      })

      router.dispose()
      consumer.dispose({ silent: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses --z-toast token, narrow-window wrapping, centered close icon, and focus/Esc handlers in PluginWriteCancelToast.vue', () => {
    const toastSrc = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/PluginWriteCancelToast.vue'),
      'utf8'
    )
    expect(toastSrc).toContain('z-index: var(--z-toast, 180);')
    expect(toastSrc).not.toContain('var(--z-floating, 120)')
    expect(toastSrc).toMatch(/\.toast-title\s*\{[^}]*flex-wrap:\s*wrap;/)
    expect(toastSrc).toMatch(/\.toast-count\s*\{[^}]*flex-shrink:\s*0;/)
    expect(toastSrc).toMatch(/\.toast-count\s*\{[^}]*white-space:\s*nowrap;/)
    expect(toastSrc).toMatch(/\.toast-close\s*\{[^}]*display:\s*inline-flex;/)
    expect(toastSrc).toMatch(/\.toast-close\s*\{[^}]*align-items:\s*center;/)
    expect(toastSrc).toMatch(/\.toast-close\s*\{[^}]*justify-content:\s*center;/)
    expect(toastSrc).toContain('@focusin="pauseTimer"')
    expect(toastSrc).toContain('@focusout="resumeTimer"')
    expect(toastSrc).toContain('@keydown.esc.stop="dismiss"')
  })

  it('ships complete pluginWriteCancel keys with matching placeholders across all 10 locales', () => {
    const files = readdirSync(LOCALES_DIR)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.min.json'))
      .sort()
    expect(files).toEqual(EXPECTED_LOCALES.map((l) => `${l}.json`))

    const enJson = JSON.parse(readFileSync(resolve(LOCALES_DIR, 'en.json'), 'utf8')) as {
      pluginWriteCancel?: Record<string, unknown>
    }
    expect(enJson.pluginWriteCancel).toBeTruthy()
    const enFlat = flattenLocale(enJson.pluginWriteCancel as Record<string, unknown>, 'pluginWriteCancel')
    expect(enFlat.size).toBeGreaterThanOrEqual(10)

    for (const file of files) {
      const json = JSON.parse(readFileSync(resolve(LOCALES_DIR, file), 'utf8')) as {
        pluginWriteCancel?: Record<string, unknown>
      }
      expect(json.pluginWriteCancel, `${file} missing pluginWriteCancel`).toBeTruthy()
      const flat = flattenLocale(json.pluginWriteCancel as Record<string, unknown>, 'pluginWriteCancel')
      expect([...flat.keys()].sort(), `${file} key set`).toEqual([...enFlat.keys()].sort())
      for (const [key, enVal] of enFlat.entries()) {
        const val = flat.get(key)
        expect(typeof val, `${file}:${key}`).toBe('string')
        expect((val as string).trim().length, `${file}:${key} empty`).toBeGreaterThan(0)
        expect(extractPlaceholders(val as string), `${file}:${key} placeholders`).toEqual(
          extractPlaceholders(enVal as string)
        )
      }
    }

    const zhJson = JSON.parse(readFileSync(resolve(LOCALES_DIR, 'zh-CN.json'), 'utf8')) as {
      pluginWriteCancel: Record<string, string>
    }
    expect(zhJson.pluginWriteCancel.title).toBe('已取消插件写入')
    expect(zhJson.pluginWriteCancel.switchBack).toBe('切回原文档')
    expect(zhJson.pluginWriteCancel.unlock).toBe('解锁文档')
    expect(enJson.pluginWriteCancel?.title).toBe('Plugin write cancelled')
    expect(enJson.pluginWriteCancel?.switchBack).toBe('Switch to Original Document')
    expect(enJson.pluginWriteCancel?.unlock).toBe('Unlock Document')
  })
})
