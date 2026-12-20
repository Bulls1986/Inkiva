import { describe, expect, it, vi } from 'vitest'
import {
  AI_BRIDGE_MAX_PAYLOAD_BYTES,
  AI_BRIDGE_PROTOCOL_VERSION,
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  AI_STREAM_IDLE_GC_MS,
  AI_STREAM_MAX_CONCURRENT_PER_DOC,
  type BlockAnchor
} from '@inkiva/inkivaya'
import {
  AiStreamSlotError,
  AiStreamSlotManager,
  type StreamHighlightAdapter,
  type StreamOverlayHandle
} from '@/editor/ai/aiStreamSlot'

const SAMPLE_DIGEST = `sha256:${'a'.repeat(64)}` as const
const SAMPLE_ANCHOR: BlockAnchor = {
  headingPath: ['Intro'],
  blockIndexHint: 2,
  blockFingerprint: SAMPLE_DIGEST
}

function createFakeClock() {
  let current = 1000
  let nextTimerId = 1
  const timers = new Map<number, { fireAt: number; fn: () => void }>()
  return {
    now: () => current,
    setTimer: (fn: () => void, ms: number) => {
      const id = nextTimerId++
      timers.set(id, { fireAt: current + ms, fn })
      return id
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number)
    },
    advance(ms: number) {
      current += ms
      const due = Array.from(timers.entries())
        .filter(([, t]) => t.fireAt <= current)
        .sort((a, b) => a[1].fireAt - b[1].fireAt)
      for (const [id, t] of due) {
        if (timers.has(id)) {
          timers.delete(id)
          t.fn()
        }
      }
    },
    pendingCount: () => timers.size
  }
}

function createFakeRaf() {
  let nextId = 1
  const queue = new Map<number, (ts: number) => void>()
  return {
    raf: vi.fn((cb: (ts: number) => void) => {
      const id = nextId++
      queue.set(id, cb)
      return id
    }),
    cancelRaf: vi.fn((id: number) => {
      queue.delete(id)
    }),
    flush(ts = 16) {
      const pending = Array.from(queue.entries())
      queue.clear()
      for (const [, cb] of pending) {
        cb(ts)
      }
    },
    pendingCount: () => queue.size
  }
}

function createOverlayAndHighlightHarness() {
  const overlays = new Map<string, { texts: string[]; unmounted: boolean; handle: StreamOverlayHandle }>()
  const highlights = new Map<string, Set<string>>()

  const mountOverlay = vi.fn((_docId: string, streamId: string) => {
    const entry = {
      texts: [] as string[],
      unmounted: false,
      handle: {
        update(text: string) {
          entry.texts.push(text)
        },
        unmount() {
          entry.unmounted = true
        }
      }
    }
    overlays.set(streamId, entry)
    return entry.handle
  })

  const highlightAdapter: StreamHighlightAdapter = {
    set(namespace, docId, streamId) {
      let set = highlights.get(namespace)
      if (!set) {
        set = new Set()
        highlights.set(namespace, set)
      }
      set.add(`${docId}:${streamId}`)
    },
    clear(namespace, docId, streamId) {
      const set = highlights.get(namespace)
      if (!set) return
      set.delete(`${docId}:${streamId}`)
      if (set.size === 0) highlights.delete(namespace)
    }
  }

  return { overlays, highlights, mountOverlay, highlightAdapter }
}

describe('M3-Stream B: AiStreamSlot (v1.1-freeze-final shared types, rAF coalescing, 256 KiB cap)', () => {
  it('coalesces multiple chunks within one frame into a single rAF overlay commit and converges to StructuredWriteEnvelope', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const harness = createOverlayAndHighlightHarness()
    const manager = new AiStreamSlotManager({
      mountOverlay: harness.mountOverlay,
      highlightAdapter: harness.highlightAdapter,
      raf: raf.raf,
      cancelRaf: raf.cancelRaf,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })

    const id = manager.start({
      docId: 'doc-1',
      docPath: '/repo/doc.md',
      anchor: SAMPLE_ANCHOR,
      blockSpan: { blockIndex: 2, utf16Start: 0, utf16End: 10 },
      requestId: 'req-1',
      baseDocRevision: 3,
      baseDocFingerprint: SAMPLE_DIGEST,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      mode: 'stage'
    })

    expect(harness.highlights.get(AI_STREAM_HIGHLIGHT_NAMESPACE)?.has(`doc-1:${id}`)).toBe(true)

    manager.chunk(id, { seq: 1, deltaText: 'Hello' })
    manager.chunk(id, { seq: 2, deltaText: ' ' })
    manager.chunk(id, { seq: 3, deltaText: 'World' })

    expect(raf.raf).toHaveBeenCalledTimes(1)
    expect(harness.overlays.get(id)?.texts).toEqual([])

    raf.flush(16)
    expect(harness.overlays.get(id)?.texts).toEqual(['Hello World'])

    const finished = manager.finish(id)
    expect(finished.text).toBe('Hello World')
    expect(finished.chunkCount).toBe(3)
    expect(finished.envelope).toEqual({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'req-1',
      docPath: '/repo/doc.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      mode: 'stage',
      baseDocRevision: 3,
      baseDocFingerprint: SAMPLE_DIGEST,
      op: { kind: 'patch_block', anchor: SAMPLE_ANCHOR, markdown: 'Hello World' },
      streamSessionId: id
    })
    expect(harness.overlays.get(id)?.unmounted).toBe(true)
    expect(harness.highlights.size).toBe(0)
    expect(manager.getActiveCount('doc-1')).toBe(0)
  })

  it('orders chunks deterministically by seq and rejects duplicate seq values', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const harness = createOverlayAndHighlightHarness()
    const manager = new AiStreamSlotManager({
      mountOverlay: harness.mountOverlay,
      highlightAdapter: harness.highlightAdapter,
      raf: raf.raf,
      cancelRaf: raf.cancelRaf,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })

    const id = manager.start({ docId: 'doc-seq', anchor: null })

    manager.chunk(id, { seq: 2, deltaText: 'B' })
    manager.chunk(id, { seq: 1, deltaText: 'A' })
    manager.chunk(id, { seq: 3, deltaText: 'C' })

    expect(() => manager.chunk(id, { seq: 2, deltaText: 'DUP' })).toThrowError(AiStreamSlotError)
    try {
      manager.chunk(id, { seq: 2, deltaText: 'DUP' })
    } catch (err) {
      expect((err as AiStreamSlotError).code).toBe('INVALID_SEQUENCE')
    }

    raf.flush(16)
    expect(harness.overlays.get(id)?.texts).toEqual(['ABC'])
    expect(manager.finish(id).text).toBe('ABC')
  })

  it('enforces 256 KiB UTF-8 buffer cap fail-closed', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const harness = createOverlayAndHighlightHarness()
    const manager = new AiStreamSlotManager({
      mountOverlay: harness.mountOverlay,
      highlightAdapter: harness.highlightAdapter,
      raf: raf.raf,
      cancelRaf: raf.cancelRaf,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })

    expect(AI_BRIDGE_MAX_PAYLOAD_BYTES).toBe(256 * 1024)
    const id = manager.start({ docId: 'doc-cap', anchor: null })

    const fill = 'a'.repeat(AI_BRIDGE_MAX_PAYLOAD_BYTES)
    manager.chunk(id, { seq: 1, deltaText: fill })

    let caught: AiStreamSlotError | null = null
    try {
      manager.chunk(id, { seq: 2, deltaText: 'x' })
    } catch (err) {
      caught = err as AiStreamSlotError
    }
    expect(caught?.code).toBe('BUFFER_LIMIT_EXCEEDED')

    const finished = manager.finish(id)
    expect(finished.byteLength).toBe(AI_BRIDGE_MAX_PAYLOAD_BYTES)
  })

  it('enforces max 2 concurrent slots per document and allows independent docs', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const harness = createOverlayAndHighlightHarness()
    const manager = new AiStreamSlotManager({
      mountOverlay: harness.mountOverlay,
      highlightAdapter: harness.highlightAdapter,
      raf: raf.raf,
      cancelRaf: raf.cancelRaf,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })

    expect(AI_STREAM_MAX_CONCURRENT_PER_DOC).toBe(2)
    const s1 = manager.start({ docId: 'doc-a', blockSpan: { blockIndex: 0, utf16Start: 0, utf16End: 1 } })
    const s2 = manager.start({ docId: 'doc-a', blockSpan: { blockIndex: 1, utf16Start: 0, utf16End: 1 } })

    let caught: AiStreamSlotError | null = null
    try {
      manager.start({ docId: 'doc-a', blockSpan: { blockIndex: 2, utf16Start: 0, utf16End: 1 } })
    } catch (err) {
      caught = err as AiStreamSlotError
    }
    expect(caught?.code).toBe('SLOT_LIMIT_EXCEEDED')

    const other = manager.start({ docId: 'doc-b', blockSpan: { blockIndex: 0, utf16Start: 0, utf16End: 1 } })
    expect(manager.getActiveCount('doc-a')).toBe(2)
    expect(manager.getActiveCount('doc-b')).toBe(1)

    manager.abort(s1)
    manager.abort(s2)
    manager.abort(other)
  })

  it('abort() immediately unmounts overlay DOM, cancels pending rAF, and leaves zero highlight residue', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const harness = createOverlayAndHighlightHarness()
    const manager = new AiStreamSlotManager({
      mountOverlay: harness.mountOverlay,
      highlightAdapter: harness.highlightAdapter,
      raf: raf.raf,
      cancelRaf: raf.cancelRaf,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })

    const id = manager.start({ docId: 'doc-abort', blockSpan: { blockIndex: 3, utf16Start: 0, utf16End: 5 } })
    manager.chunk(id, { seq: 1, deltaText: 'partial draft' })
    expect(raf.pendingCount()).toBe(1)

    manager.abort(id)

    expect(raf.cancelRaf).toHaveBeenCalledTimes(1)
    expect(raf.pendingCount()).toBe(0)
    expect(harness.overlays.get(id)?.unmounted).toBe(true)
    expect(harness.overlays.get(id)?.texts).toEqual([])
    expect(harness.highlights.size).toBe(0)
    expect(manager.getActiveCount('doc-abort')).toBe(0)
    expect(clock.pendingCount()).toBe(0)
  })

  it('auto-GC collects idle slots after 30_000ms and resets the timer on chunk()', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const harness = createOverlayAndHighlightHarness()
    const onIdleGc = vi.fn()
    const manager = new AiStreamSlotManager({
      mountOverlay: harness.mountOverlay,
      highlightAdapter: harness.highlightAdapter,
      raf: raf.raf,
      cancelRaf: raf.cancelRaf,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onIdleGc
    })

    expect(AI_STREAM_IDLE_GC_MS).toBe(30_000)
    const id = manager.start({ docId: 'doc-gc', anchor: null })

    clock.advance(20_000)
    expect(manager.getActiveCount('doc-gc')).toBe(1)

    manager.chunk(id, { seq: 1, deltaText: 'keepalive' })
    clock.advance(20_000)
    expect(manager.getActiveCount('doc-gc')).toBe(1)

    clock.advance(10_000)
    expect(manager.getActiveCount('doc-gc')).toBe(0)
    expect(harness.overlays.get(id)?.unmounted).toBe(true)
    expect(harness.highlights.size).toBe(0)
    expect(onIdleGc).toHaveBeenCalledWith(id, 'doc-gc')
  })

  it('uses default DOM overlay element with data-ai-stream-slot and removes it on abort()', () => {
    const clock = createFakeClock()
    const raf = createFakeRaf()
    const root = document.createElement('div')
    document.body.appendChild(root)

    try {
      const manager = new AiStreamSlotManager({
        overlayRoot: root,
        raf: raf.raf,
        cancelRaf: raf.cancelRaf,
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer
      })
      const id = manager.start({ docId: 'doc-dom', blockSpan: { blockIndex: 0, utf16Start: 0, utf16End: 2 } })
      manager.chunk(id, { seq: 1, deltaText: '<b>safe text</b>' })
      raf.flush(16)

      const slotEl = root.querySelector(`[data-ai-stream-slot="${id}"]`)
      expect(slotEl).not.toBeNull()
      expect(slotEl?.textContent).toBe('<b>safe text</b>')
      expect(slotEl?.querySelector('b')).toBeNull()

      manager.abort(id)
      expect(root.querySelector(`[data-ai-stream-slot="${id}"]`)).toBeNull()
      expect(root.childElementCount).toBe(0)
    } finally {
      root.remove()
    }
  })
})
