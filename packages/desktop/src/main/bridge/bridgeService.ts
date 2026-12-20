import crypto from 'node:crypto'
import { chmod, lstat, unlink } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { type Context, Service } from '@inkiva/kernel'
import {
  AI_BRIDGE_MAX_FRAME_BYTES,
  AI_BRIDGE_PROTOCOL_VERSION,
  BRIDGE_SERVICE_NAME,
  sha256Digest,
  type BridgeLockFile,
  type BridgeServiceConfig,
  type ReadSectionInput,
  type StreamAbortParams,
  type StreamChunkParams,
  type StreamFinishParams,
  type StreamStartParams,
  type StructuredWriteEnvelope,
  type StructuredWriteResult
} from '@inkiva/inkivaya/headless'
import {
  BRIDGE_LOCK_FILENAME,
  acquireBridgeLock,
  assertBridgeLockCanAcquire,
  ensureSecureDir0700,
  releaseBridgeLock,
  resolveBridgeEndpoint
} from './bridgeLock'

const EMPTY_DOC_DIGEST = sha256Digest('')

function isAllowedExternalActor(actor: unknown): boolean {
  return Boolean(
    actor &&
    typeof actor === 'object' &&
    (actor as { kind?: unknown }).kind === 'mcp-client'
  )
}

function makeForbiddenActorEnvelopeResult(
  envelope: Record<string, unknown> | undefined,
  message: string
): StructuredWriteResult {
  return {
    requestId: typeof envelope?.requestId === 'string' ? envelope.requestId : '',
    status: 'rejected',
    docPath: typeof envelope?.docPath === 'string' ? envelope.docPath : '',
    docRevision: 0,
    docFingerprint: typeof envelope?.baseDocFingerprint === 'string' && envelope.baseDocFingerprint.startsWith('sha256:')
      ? envelope.baseDocFingerprint as `sha256:${string}`
      : EMPTY_DOC_DIGEST,
    error: {
      code: 'FORBIDDEN_ACTOR',
      message
    }
  }
}

const DEFAULT_AUTH_TIMEOUT_MS = 2_000
const DEFAULT_RPC_TIMEOUT_MS = 15_000
const DEFAULT_IME_RPC_TIMEOUT_MS = 25_000
const MAX_CONCURRENT_PER_CONNECTION = 8

interface JsonRpcRequestFrame {
  readonly jsonrpc?: string
  readonly id?: string | number | null
  readonly method?: string
  readonly params?: Record<string, unknown>
}

interface JsonRpcResponseFrame {
  readonly jsonrpc: '2.0'
  readonly id: string | number | null
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

function timingSafeTokenMatch(expectedHex: string, candidate: unknown): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0) return false
  const expectedBuf = Buffer.from(expectedHex, 'utf8')
  const candidateBuf = Buffer.from(candidate, 'utf8')
  if (expectedBuf.byteLength !== candidateBuf.byteLength) {
    // Still execute a constant-time compare on equal-length dummy buffers
    crypto.timingSafeEqual(expectedBuf, expectedBuf)
    return false
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf)
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`RPC timeout after ${timeoutMs}ms: ${label}`))
    }, timeoutMs)
    timer.unref?.()
    promise.then(
      (val) => {
        clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

/**
 * Main-process 0600 local IPC BridgeService registered as `'ai.bridge'` in `@inkiva/kernel`.
 * Strictly zero TCP/HTTP transport: listens solely on a 0600 Unix Domain Socket (POSIX)
 * or per-user Named Pipe (Windows).
 */
export class BridgeService extends Service<BridgeServiceConfig> {
  private _server: net.Server | null = null
  private _lock: BridgeLockFile | null = null
  private _sockets = new Set<net.Socket>()
  private _stopping = false
  private _startPromise: Promise<void> | null = null
  private _stopPromise: Promise<void> | null = null
  private _endpoint: string | null = null
  private _transport: 'unix' | 'named-pipe' = process.platform === 'win32' ? 'named-pipe' : 'unix'

  constructor(ctx: Context, config: BridgeServiceConfig) {
    super(ctx, BRIDGE_SERVICE_NAME, config)
  }

  get endpoint(): string | null {
    return this._endpoint
  }

  get lockPath(): string {
    return path.join(this.config.userDataPath, BRIDGE_LOCK_FILENAME)
  }

  get isRunning(): boolean {
    return this._server !== null && !this._stopping
  }

  ready(): Promise<void> {
    if (this._startPromise) return this._startPromise
    return this.start()
  }

  waitForStop(): Promise<void> {
    return this._stopPromise ?? Promise.resolve()
  }

  override start(): Promise<void> {
    if (this._startPromise) return this._startPromise
    this._startPromise = this.doStart()
    return this._startPromise
  }

  override stop(): Promise<void> {
    if (this._stopPromise) return this._stopPromise
    this._stopPromise = this.doStop()
    return this._stopPromise
  }

  private async doStart(): Promise<void> {
    this._stopping = false
    const resolved = resolveBridgeEndpoint(this.config.userDataPath, process.pid)
    let socketBound = false

    try {
      // Check lock availability before touching any existing socket or listening
      await assertBridgeLockCanAcquire(this.config.userDataPath, process.pid)

      this._endpoint = resolved.endpoint
      this._transport = resolved.transport

      if (resolved.transport === 'unix' && resolved.socketDir) {
        await ensureSecureDir0700(resolved.socketDir)
        try {
          const st = await lstat(resolved.endpoint)
          if (!st.isDirectory()) {
            await unlink(resolved.endpoint)
          }
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
        }
      }

      const server = net.createServer((socket) => this.handleConnection(socket))
      this._server = server

      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(resolved.endpoint, () => {
          socketBound = true
          server.off('error', reject)
          resolve()
        })
      })

      if (resolved.transport === 'unix') {
        await chmod(resolved.endpoint, 0o600)
      }

      this._lock = await acquireBridgeLock(this.config.userDataPath, {
        endpoint: resolved.endpoint,
        transport: resolved.transport,
        workspaces: this.config.getWorkspaces(),
        pid: process.pid
      })
    } catch (err) {
      if (this._server) {
        const server = this._server
        this._server = null
        await new Promise<void>((resolve) => {
          server.close(() => resolve())
        })
      }
      if (socketBound && resolved.transport === 'unix') {
        try {
          const st = await lstat(resolved.endpoint)
          if (!st.isSymbolicLink() && !st.isDirectory()) {
            await unlink(resolved.endpoint)
          }
        } catch {
          // ignore rollback cleanup failure
        }
      }
      this._endpoint = null
      this._startPromise = null
      throw err
    }
  }

  private async doStop(): Promise<void> {
    this._stopping = true
    for (const sock of this._sockets) {
      try {
        sock.destroy()
      } catch {
        // ignore socket teardown error
      }
    }
    this._sockets.clear()

    if (this._server) {
      const server = this._server
      this._server = null
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
    }

    if (this._transport === 'unix' && this._endpoint) {
      try {
        const st = await lstat(this._endpoint)
        if (!st.isSymbolicLink() && !st.isDirectory()) {
          await unlink(this._endpoint)
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.ctx.reportError(err, 'BridgeService.unlinkSocket')
        }
      }
    }

    if (this._lock) {
      const lock = this._lock
      this._lock = null
      try {
        await releaseBridgeLock(this.config.userDataPath, lock.pid, lock.token)
      } catch (err) {
        this.ctx.reportError(err, 'BridgeService.releaseLock')
      }
    }
  }

  private handleConnection(socket: net.Socket): void {
    if (this._stopping || !this._lock) {
      socket.destroy()
      return
    }

    const expectedToken = this._lock.token
    const maxFrameBytes = this.config.maxFrameBytes ?? AI_BRIDGE_MAX_FRAME_BYTES
    const authTimeoutMs = this.config.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS

    this._sockets.add(socket)
    let authenticated = false
    let inFlight = 0
    let buffer = Buffer.alloc(0)

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        socket.destroy()
      }
    }, authTimeoutMs)
    authTimer.unref?.()

    const sendFrame = (frame: JsonRpcResponseFrame): void => {
      if (socket.destroyed || !socket.writable) return
      socket.write(`${JSON.stringify(frame)}\n`)
    }

    const handleFrame = async(rawLine: string): Promise<void> => {
      if (this._stopping) {
        socket.destroy()
        return
      }
      let frame: JsonRpcRequestFrame
      try {
        frame = JSON.parse(rawLine) as JsonRpcRequestFrame
      } catch {
        if (!authenticated) {
          socket.destroy()
          return
        }
        sendFrame({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        return
      }

      const id = frame.id !== undefined ? frame.id : null
      const method = typeof frame.method === 'string' ? frame.method : ''
      const params = frame.params && typeof frame.params === 'object' ? frame.params : {}

      if (!authenticated) {
        if (method !== 'bridge/auth' || !timingSafeTokenMatch(expectedToken, params.token)) {
          clearTimeout(authTimer)
          socket.destroy()
          return
        }
        authenticated = true
        clearTimeout(authTimer)
        sendFrame({
          jsonrpc: '2.0',
          id,
          result: { ok: true, protocolVersion: AI_BRIDGE_PROTOCOL_VERSION }
        })
        return
      }

      if (inFlight >= MAX_CONCURRENT_PER_CONNECTION) {
        sendFrame({
          jsonrpc: '2.0',
          id,
          error: { code: -32001, message: 'Too many concurrent requests on connection' }
        })
        return
      }

      inFlight++
      try {
        const result = await this.dispatchMethod(method, params)
        sendFrame({ jsonrpc: '2.0', id, result })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendFrame({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message }
        })
      } finally {
        inFlight--
      }
    }

    socket.on('data', (chunk: Buffer | string) => {
      const next = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      buffer = Buffer.concat([buffer, next])

      while (true) {
        const nlIdx = buffer.indexOf(0x0a)
        if (nlIdx === -1) {
          if (buffer.byteLength > maxFrameBytes) {
            socket.destroy()
          }
          break
        }
        if (nlIdx > maxFrameBytes) {
          socket.destroy()
          return
        }
        const line = buffer.subarray(0, nlIdx).toString('utf8').trim()
        buffer = buffer.subarray(nlIdx + 1)
        if (line.length > 0) {
          void handleFrame(line)
        }
      }
    })

    const cleanup = (): void => {
      clearTimeout(authTimer)
      this._sockets.delete(socket)
    }
    socket.once('close', cleanup)
    socket.once('error', cleanup)
  }

  private async dispatchMethod(method: string, params: Record<string, unknown>): Promise<unknown> {
    const dispatcher = this.config.dispatcher
    switch (method) {
      case 'bridge/ping':
        return { ok: true, protocolVersion: AI_BRIDGE_PROTOCOL_VERSION }

      case 'bridge/getOutline':
        return withTimeout(
          dispatcher.getOutline({ path: String(params.path ?? '') }),
          DEFAULT_RPC_TIMEOUT_MS,
          method
        )

      case 'bridge/readSection':
        return withTimeout(
          dispatcher.readSection(params as unknown as ReadSectionInput),
          DEFAULT_RPC_TIMEOUT_MS,
          method
        )

      case 'bridge/executeWrite':
        if (!isAllowedExternalActor(params.actor)) {
          return makeForbiddenActorEnvelopeResult(
            params,
            'External bridge socket only allows actor.kind === "mcp-client"; human-ui is restricted to in-process IPC'
          )
        }
        return withTimeout(
          dispatcher.executeWrite(params as unknown as StructuredWriteEnvelope),
          DEFAULT_IME_RPC_TIMEOUT_MS,
          method
        )

      case 'bridge/listProposals':
        return withTimeout(
          dispatcher.listProposals({
            ...(typeof params.path === 'string' ? { path: params.path } : {})
          }),
          DEFAULT_RPC_TIMEOUT_MS,
          method
        )

      case 'bridge/stream_start':
        if (!isAllowedExternalActor(params.actor)) {
          throw new Error('FORBIDDEN_ACTOR: External bridge socket only allows actor.kind === "mcp-client"')
        }
        if (!dispatcher.streamStart) throw new Error('Stream transport not supported')
        return withTimeout(
          dispatcher.streamStart(params as unknown as StreamStartParams),
          DEFAULT_RPC_TIMEOUT_MS,
          method
        )

      case 'bridge/stream_chunk':
        if (!dispatcher.streamChunk) throw new Error('Stream transport not supported')
        return withTimeout(
          dispatcher.streamChunk(params as unknown as StreamChunkParams),
          DEFAULT_RPC_TIMEOUT_MS,
          method
        )

      case 'bridge/stream_finish': {
        const envelope =
          params.envelope && typeof params.envelope === 'object'
            ? (params.envelope as Record<string, unknown>)
            : undefined
        if (!envelope || !isAllowedExternalActor(envelope.actor)) {
          return makeForbiddenActorEnvelopeResult(
            envelope,
            'External bridge socket only allows actor.kind === "mcp-client"; human-ui is restricted to in-process IPC'
          )
        }
        if (!dispatcher.streamFinish) throw new Error('Stream transport not supported')
        return withTimeout(
          dispatcher.streamFinish(params as unknown as StreamFinishParams),
          DEFAULT_IME_RPC_TIMEOUT_MS,
          method
        )
      }

      case 'bridge/stream_abort':
        if (!dispatcher.streamAbort) throw new Error('Stream transport not supported')
        return withTimeout(
          dispatcher.streamAbort(params as unknown as StreamAbortParams),
          DEFAULT_RPC_TIMEOUT_MS,
          method
        )

      default:
        throw new Error(`Unknown bridge method: ${method}`)
    }
  }
}
