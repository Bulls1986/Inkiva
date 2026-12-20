import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchElectron, showSidebarPanel, waitForEditor, waitForWorkspaceReady } from './helpers'
import { isInkivayaActive } from './kernelSelectors'

interface BridgeLockFile {
  protocolVersion: string
  pid: number
  startedAt: string
  transport: 'unix' | 'named-pipe'
  endpoint: string
  token: string
  workspaces: string[]
}

interface OutlineResponse {
  source: string
  docPath: string
  docRevision: number
  docFingerprint: string
  sections: Array<{ headingPath: string[]; headingFingerprint: string }>
}

interface WriteResult {
  status: string
  docRevision: number
  docFingerprint: string
  error?: { code: string; message: string }
}

interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0'
  id: number | null
  result?: T
  error?: { code: number; message: string }
}

class LocalBridgeTestClient {
  private readonly socket: net.Socket
  private nextId = 1
  private buffer = Buffer.alloc(0)
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >()

  constructor(endpoint: string) {
    this.socket = net.createConnection({ path: endpoint })
    this.socket.on('data', (chunk: Buffer | string) => {
      const next = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      this.buffer = Buffer.concat([this.buffer, next])
      while (true) {
        const nl = this.buffer.indexOf(0x0a)
        if (nl === -1) break
        const line = this.buffer.subarray(0, nl).toString('utf8').trim()
        this.buffer = this.buffer.subarray(nl + 1)
        if (!line) continue
        const frame = JSON.parse(line) as JsonRpcResponse
        if (typeof frame.id === 'number') {
          const entry = this.pending.get(frame.id)
          if (!entry) continue
          this.pending.delete(frame.id)
          if (frame.error) {
            entry.reject(new Error(`RPC error ${frame.error.code}: ${frame.error.message}`))
          } else {
            entry.resolve(frame.result)
          }
        }
      }
    })
    this.socket.on('close', () => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error('Bridge socket closed'))
      }
      this.pending.clear()
    })
    this.socket.on('error', (err) => {
      for (const [, entry] of this.pending) {
        entry.reject(err)
      }
      this.pending.clear()
    })
  }

  async waitConnected(): Promise<void> {
    if (this.socket.readyState === 'open') return
    await new Promise<void>((resolve, reject) => {
      this.socket.once('connect', () => resolve())
      this.socket.once('error', reject)
    })
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject
      })
      this.socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  close(): void {
    this.socket.end()
    this.socket.destroy()
  }
}

async function waitForLockFile(lockPath: string, timeoutMs = 15_000): Promise<BridgeLockFile> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown = null
  while (Date.now() < deadline) {
    try {
      const raw = await readFile(lockPath, 'utf8')
      const parsed = JSON.parse(raw) as BridgeLockFile
      if (parsed && typeof parsed.endpoint === 'string' && typeof parsed.token === 'string') {
        return parsed
      }
    } catch (err) {
      lastError = err
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for bridge.lock.json at ${lockPath}: ${String(lastError)}`)
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[idx].toFixed(3))
}

function summarize(samples: readonly number[]): {
  count: number
  p50: number
  p95: number
  p99: number
  max: number
} {
  const sorted = samples.slice().sort((a, b) => a - b)
  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted.length > 0 ? Number(sorted[sorted.length - 1].toFixed(3)) : 0
  }
}

test.describe('AI Stream Slot real-Electron frame benchmark (Redline 6)', () => {
  test.skip(process.env.INKIVA_KERNEL === 'muya', 'Not applicable on legacy INKIVA_KERNEL=muya fallback')

  test('streams >=300 chunks at >=100 chunks/s for >=3s with zero mid-stream writes and clean finish/abort teardown', async() => {
    test.setTimeout(60_000)

    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-stream-perf-ws-'))
    const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-stream-perf-ud-'))
    const docPath = path.join(workspaceDir, 'stream-perf.md')
    const initialMarkdown = '# Stream Perf\n\nTarget paragraph.\n\n# Footer\n\nStable footer.\n'
    await writeFile(docPath, initialMarkdown, 'utf8')

    let client: LocalBridgeTestClient | null = null
    let app: Awaited<ReturnType<typeof launchElectron>>['app'] | null = null

    try {
      const launched = await launchElectron([workspaceDir], {
        userDataDir,
        suppressErrorDialog: true
      })
      app = launched.app
      const { page } = launched

      await waitForWorkspaceReady(page)
      await showSidebarPanel(app, page, 'files')
      const fileEntry = page.locator('.side-bar .tree-view').getByRole('button', { name: /stream-perf\.md/ }).first()
      await expect(fileEntry).toBeVisible({ timeout: 10_000 })
      await fileEntry.click()
      await waitForEditor(page, 20_000)
      expect(await isInkivayaActive(page)).toBe(true)

      const lockPath = path.join(userDataDir, 'bridge.lock.json')
      const lock = await waitForLockFile(lockPath)
      if (process.platform !== 'win32') {
        expect((await stat(lockPath)).mode & 0o777).toBe(0o600)
      }

      client = new LocalBridgeTestClient(lock.endpoint)
      await client.waitConnected()
      const auth = await client.call<{ ok: boolean }>('bridge/auth', { token: lock.token })
      expect(auth.ok).toBe(true)

      let baselineOutline: OutlineResponse | null = null
      await expect
        .poll(
          async() => {
            try {
              const res = await client!.call<OutlineResponse>('bridge/getOutline', { path: docPath })
              baselineOutline = res
              return res.source
            } catch {
              return 'pending'
            }
          },
          { timeout: 10_000, intervals: [150, 250, 500] }
        )
        .toBe('live-editor')

      const before = baselineOutline as unknown as OutlineResponse
      const targetSection = before.sections[0]
      const streamId = 'redline6-stream-finish-1'
      const actor = { kind: 'mcp-client' as const, id: 'redline6-bench' }
      const bridgeClient = client

      const readOverlayState = () =>
        page.evaluate(() => {
          const slots = document.querySelectorAll('[data-ai-stream-slot]')
          const nsNodes = document.querySelectorAll('[data-ai-highlight-namespace="plugin:ai-bridge:stream"]')
          const hasCssHighlight = Boolean(
            (globalThis as { CSS?: { highlights?: { has?: (k: string) => boolean } } }).CSS?.highlights?.has?.(
              'plugin:ai-bridge:stream'
            )
          )
          return {
            slotCount: slots.length,
            namespaceNodeCount: nsNodes.length,
            hasCssHighlight,
            previewText: slots[0]?.textContent ?? ''
          }
        })

      // Measure a brief idle rAF baseline (detects 60Hz ~16.67ms vs 120Hz ~8.33ms display vsync).
      const idleVsyncP50 = await page.evaluate(async() => {
        const samples: number[] = []
        let prev: number | null = null
        await new Promise<void>((resolve) => {
          let remaining = 12
          const step = (ts: number) => {
            if (prev !== null) samples.push(ts - prev)
            prev = ts
            remaining -= 1
            if (remaining <= 0) {
              resolve()
              return
            }
            requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        })
        samples.sort((a, b) => a - b)
        return samples[Math.floor(samples.length / 2)] ?? 16.67
      })

      // Start rAF sampler inside Electron renderer (tracks rAF frame delta and callback/DOM read work cost).
      await page.evaluate(() => {
        const w = window as unknown as {
          __REDLINE6_RAF__?: {
            running: boolean
            rafId: number
            lastTs: number | null
            deltas: number[]
            workDurations: number[]
            mutationCount: number
            observer: MutationObserver | null
          }
        }
        const state = {
          running: true,
          rafId: 0,
          lastTs: null as number | null,
          deltas: [] as number[],
          workDurations: [] as number[],
          mutationCount: 0,
          observer: null as MutationObserver | null
        }
        const editorEl = document.querySelector('.editor-component')
        if (editorEl) {
          state.observer = new MutationObserver((records) => {
            state.mutationCount += records.length
          })
          state.observer.observe(editorEl, { childList: true, subtree: true, characterData: true })
        }
        w.__REDLINE6_RAF__ = state
        const tick = (ts: number) => {
          if (!state.running) return
          const t0 = performance.now()
          if (state.lastTs !== null) {
            state.deltas.push(ts - state.lastTs)
          }
          state.lastTs = ts
          // Read live overlay DOM node lightly to confirm layout/paint stays non-blocking
          const el = document.querySelector('[data-ai-stream-slot]')
          if (el) void el.textContent?.length
          state.workDurations.push(performance.now() - t0)
          state.rafId = requestAnimationFrame(tick)
        }
        state.rafId = requestAnimationFrame(tick)
      })

      await bridgeClient.call('bridge/stream_start', {
        protocolVersion: lock.protocolVersion,
        streamSessionId: streamId,
        docPath,
        actor,
        anchor: {
          headingPath: targetSection.headingPath,
          headingFingerprint: targetSection.headingFingerprint,
          blockIndexHint: 2
        }
      })

      await expect.poll(async() => (await readOverlayState()).slotCount, { timeout: 5_000 }).toBe(1)

      // Push 340 chunks paced for >= 3000ms at >= 100 chunks/s
      const totalChunks = 340
      const targetDurationMs = 3_150
      const startPerf = performance.now()
      const intervalMs = targetDurationMs / totalChunks
      let midOutline: OutlineResponse | null = null
      let midOverlayPreviewLen = 0
      const inFlight: Array<Promise<unknown>> = []

      for (let seq = 0; seq < totalChunks; seq++) {
        const targetTime = startPerf + seq * intervalMs
        const waitMs = targetTime - performance.now()
        if (waitMs > 1) {
          await new Promise((resolve) => setTimeout(resolve, waitMs))
        }
        inFlight.push(
          bridgeClient.call('bridge/stream_chunk', {
            streamSessionId: streamId,
            seq,
            deltaText: `t${seq} `
          })
        )
        if (seq === 170) {
          await Promise.all(inFlight.splice(0))
          midOutline = await bridgeClient.call<OutlineResponse>('bridge/getOutline', { path: docPath })
          const midOverlay = await readOverlayState()
          midOverlayPreviewLen = midOverlay.previewText.length
          expect(midOverlay.slotCount).toBe(1)
        }
      }
      await Promise.all(inFlight)
      const streamDurationMs = performance.now() - startPerf
      const chunksPerSec = (totalChunks * 1000) / streamDurationMs

      // Verify zero writes to PieceBTree/BlockIndexTree during streaming
      if (!midOutline) {
        throw new Error('Expected mid-stream outline sample')
      }
      expect(midOutline.docRevision).toBe(before.docRevision)
      expect(midOutline.docFingerprint).toBe(before.docFingerprint)
      expect(midOverlayPreviewLen).toBeGreaterThan(0)

      // Converge via single stream_finish write envelope
      const finished = await bridgeClient.call<WriteResult>('bridge/stream_finish', {
        streamSessionId: streamId,
        mode: 'apply',
        envelope: {
          protocolVersion: lock.protocolVersion,
          requestId: 'redline6-finish-1',
          docPath,
          actor,
          mode: 'apply',
          baseDocRevision: before.docRevision,
          baseDocFingerprint: before.docFingerprint,
          op: {
            kind: 'insert_after_heading',
            headingPath: targetSection.headingPath,
            headingFingerprint: targetSection.headingFingerprint,
            position: 'end',
            markdown: 'STREAM_FINALIZED_MARKER'
          }
        }
      })
      expect(finished.status).toBe('applied')
      expect(finished.docRevision).toBeGreaterThan(before.docRevision)

      // Wait 2 rAFs so overlay teardown settles, then stop sampler
      const perfData = await page.evaluate(async() => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const w = window as unknown as {
          __REDLINE6_RAF__?: {
            running: boolean
            rafId: number
            deltas: number[]
            workDurations: number[]
            mutationCount: number
            observer: MutationObserver | null
          }
        }
        const state = w.__REDLINE6_RAF__
        if (!state) throw new Error('rAF sampler missing')
        state.running = false
        cancelAnimationFrame(state.rafId)
        state.observer?.disconnect()
        delete w.__REDLINE6_RAF__
        return {
          deltas: state.deltas,
          workDurations: state.workDurations,
          mutationCount: state.mutationCount
        }
      })

      const deltaStats = summarize(perfData.deltas)
      const workStats = summarize(perfData.workDurations)
      const vsyncOverruns = perfData.deltas.map((dt) => Math.max(0, dt - idleVsyncP50))
      const overrunStats = summarize(vsyncOverruns)
      const droppedFrames25ms = perfData.deltas.filter((dt) => dt > 25).length
      console.log(
        `[REDLINE6_METRICS] chunks=${totalChunks} durationMs=${streamDurationMs.toFixed(1)} ` +
          `chunksPerSec=${chunksPerSec.toFixed(1)} idleVsyncP50=${idleVsyncP50.toFixed(2)} ` +
          `domMutations=${perfData.mutationCount} droppedFrames25ms=${droppedFrames25ms} ` +
          `rafDelta={n:${deltaStats.count},p50:${deltaStats.p50},p95:${deltaStats.p95},p99:${deltaStats.p99},max:${deltaStats.max}} ` +
          `vsyncOverrun={p50:${overrunStats.p50},p95:${overrunStats.p95},p99:${overrunStats.p99},max:${overrunStats.max}} ` +
          `rafWork={n:${workStats.count},p50:${workStats.p50},p95:${workStats.p95},p99:${workStats.p99},max:${workStats.max}}`
      )

      expect(totalChunks).toBeGreaterThanOrEqual(300)
      expect(streamDurationMs).toBeGreaterThanOrEqual(3_000)
      expect(chunksPerSec).toBeGreaterThanOrEqual(100)
      expect(perfData.mutationCount).toBeGreaterThan(0)
      // Frame JS/DOM work and vsync overrun must both stay strictly < 16ms with 0 dropped frames
      expect(workStats.p99).toBeLessThan(16)
      expect(overrunStats.p99).toBeLessThan(16)
      expect(droppedFrames25ms).toBe(0)

      // Verify zero overlay & highlight residue after stream_finish
      const afterFinish = await readOverlayState()
      expect(afterFinish.slotCount).toBe(0)
      expect(afterFinish.namespaceNodeCount).toBe(0)
      expect(afterFinish.hasCssHighlight).toBe(false)

      // Single Undo reverts the entire stream_finish envelope back to baseline (proves zero per-chunk history entries)
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('mt::editor-edit-action', 'undo')
      })
      await page.waitForTimeout(150)
      const afterUndoOutline = await client.call<OutlineResponse>('bridge/getOutline', { path: docPath })
      expect(afterUndoOutline.docFingerprint).toBe(before.docFingerprint)

      // Phase B: stream_abort must leave zero doc mutation, zero overlay DOM, and zero highlight residue
      const abortStreamId = 'redline6-stream-abort-1'
      await client.call('bridge/stream_start', {
        protocolVersion: lock.protocolVersion,
        streamSessionId: abortStreamId,
        docPath,
        actor,
        anchor: {
          headingPath: targetSection.headingPath,
          headingFingerprint: targetSection.headingFingerprint,
          blockIndexHint: 2
        }
      })
      await expect.poll(async() => (await readOverlayState()).slotCount, { timeout: 5_000 }).toBe(1)

      for (let seq = 0; seq < 20; seq++) {
        await client.call('bridge/stream_chunk', {
          streamSessionId: abortStreamId,
          seq,
          deltaText: `abort${seq} `
        })
      }
      await client.call('bridge/stream_abort', {
        streamSessionId: abortStreamId,
        reason: 'redline6-abort-verification'
      })

      await expect.poll(async() => (await readOverlayState()).slotCount, { timeout: 5_000 }).toBe(0)
      const afterAbort = await readOverlayState()
      expect(afterAbort.slotCount).toBe(0)
      expect(afterAbort.namespaceNodeCount).toBe(0)
      expect(afterAbort.hasCssHighlight).toBe(false)

      const afterAbortOutline = await client.call<OutlineResponse>('bridge/getOutline', { path: docPath })
      expect(afterAbortOutline.docRevision).toBe(afterUndoOutline.docRevision)
      expect(afterAbortOutline.docFingerprint).toBe(before.docFingerprint)
      expect(await readFile(docPath, 'utf8')).toBe(initialMarkdown)
    } finally {
      client?.close()
      if (app) {
        await app.close()
      }
      await rm(workspaceDir, { recursive: true, force: true })
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
})
