import { lstat, readFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {
  AI_BRIDGE_MAX_FRAME_BYTES,
  type BridgeLockFile,
  type GetOutlineResponse,
  type ReadSectionInput,
  type ReadSectionResponse,
  type StagedProposalSummary,
  type StructuredWriteEnvelope,
  type StructuredWriteResult
} from '@inkiva/inkivaya/headless'

const DEFAULT_RPC_TIMEOUT_MS = 15_000
const DEFAULT_IME_RPC_TIMEOUT_MS = 25_000

export interface BridgeClientOptions {
  readonly lockFilePath?: string
  readonly userDataPath?: string
  readonly maxFrameBytes?: number
  readonly connectTimeoutMs?: number
}

export interface BridgeClient {
  isAvailable(): Promise<boolean>
  getOutline(input: { readonly path: string }): Promise<GetOutlineResponse>
  readSection(input: ReadSectionInput): Promise<ReadSectionResponse>
  executeWrite(envelope: StructuredWriteEnvelope): Promise<StructuredWriteResult>
  listProposals(input: { readonly path?: string }): Promise<readonly StagedProposalSummary[]>
  close(): void
}

export class BridgeOfflineError extends Error {
  readonly code = 'BRIDGE_OFFLINE' as const

  constructor(message = 'Inkiva desktop bridge is offline') {
    super(message)
    this.name = 'BridgeOfflineError'
  }
}

export function resolveDefaultBridgeLockPath(userDataPath?: string): string {
  if (process.env.INKIVA_BRIDGE_LOCK) {
    return path.resolve(process.env.INKIVA_BRIDGE_LOCK)
  }
  if (userDataPath) {
    return path.join(userDataPath, 'bridge.lock.json')
  }
  const home = os.homedir()
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Inkiva', 'bridge.lock.json')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming')
    return path.join(appData, 'Inkiva', 'bridge.lock.json')
  }
  const xdg = process.env.XDG_CONFIG_HOME ?? path.join(home, '.config')
  return path.join(xdg, 'Inkiva', 'bridge.lock.json')
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function readValidLockFile(lockPath: string): Promise<BridgeLockFile | null> {
  try {
    const st = await lstat(lockPath)
    if (st.isSymbolicLink() || !st.isFile()) return null
    const raw = await readFile(lockPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<BridgeLockFile>
    if (
      typeof parsed.pid !== 'number' ||
      typeof parsed.endpoint !== 'string' ||
      typeof parsed.token !== 'string' ||
      (parsed.transport !== 'unix' && parsed.transport !== 'named-pipe')
    ) {
      return null
    }
    if (!isProcessAlive(parsed.pid)) return null
    return parsed as BridgeLockFile
  } catch {
    return null
  }
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export function createBridgeClient(options: BridgeClientOptions = {}): BridgeClient {
  const lockPath = options.lockFilePath ?? resolveDefaultBridgeLockPath(options.userDataPath)
  const maxFrameBytes = options.maxFrameBytes ?? AI_BRIDGE_MAX_FRAME_BYTES
  const connectTimeoutMs = options.connectTimeoutMs ?? 2_000

  let socket: net.Socket | null = null
  let connectedLockToken: string | null = null
  let connecting: Promise<net.Socket> | null = null
  let nextId = 1
  let buffer = Buffer.alloc(0)
  const pending = new Map<number, PendingRpc>()

  const teardownSocket = (reason: Error): void => {
    const current = socket
    socket = null
    connectedLockToken = null
    buffer = Buffer.alloc(0)
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer)
      entry.reject(reason)
      pending.delete(id)
    }
    if (current && !current.destroyed) {
      current.destroy()
    }
  }

  const sendRaw = (sock: net.Socket, payload: Record<string, unknown>): void => {
    sock.write(`${JSON.stringify(payload)}\n`)
  }

  const ensureConnected = async(): Promise<net.Socket> => {
    const lock = await readValidLockFile(lockPath)
    if (!lock) {
      teardownSocket(new BridgeOfflineError())
      throw new BridgeOfflineError()
    }

    if (socket && !socket.destroyed && connectedLockToken === lock.token) {
      return socket
    }
    if (connecting) return connecting

    if (socket) {
      teardownSocket(new BridgeOfflineError('Bridge lock rotated'))
    }

    connecting = new Promise<net.Socket>((resolve, reject) => {
      const sock = net.createConnection({ path: lock.endpoint })
      let settled = false
      let authBuf = Buffer.alloc(0)
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        sock.destroy()
        reject(new BridgeOfflineError('Timed out connecting to Inkiva bridge'))
      }, connectTimeoutMs)
      timer.unref?.()

      const fail = (err: unknown): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        sock.destroy()
        reject(err instanceof Error ? err : new BridgeOfflineError(String(err)))
      }

      const onAuthData = (chunk: Buffer | string): void => {
        const next = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
        authBuf = Buffer.concat([authBuf, next])
        const nl = authBuf.indexOf(0x0a)
        if (nl === -1) {
          if (authBuf.byteLength > maxFrameBytes) {
            fail(new BridgeOfflineError('Bridge auth response exceeded frame limit'))
          }
          return
        }
        const line = authBuf.subarray(0, nl).toString('utf8').trim()
        const rest = authBuf.subarray(nl + 1)
        try {
          const msg = JSON.parse(line) as { result?: { ok?: boolean }; error?: { message?: string } }
          if (!msg.result?.ok) {
            fail(new BridgeOfflineError(msg.error?.message ?? 'Bridge auth failed'))
            return
          }
        } catch (err) {
          fail(err)
          return
        }

        if (settled) return
        settled = true
        clearTimeout(timer)
        sock.off('data', onAuthData)
        sock.off('error', fail)
        sock.off('close', onEarlyClose)

        socket = sock
        connectedLockToken = lock.token
        buffer = rest

        sock.on('data', (dataChunk: Buffer | string) => {
          const dataNext = typeof dataChunk === 'string' ? Buffer.from(dataChunk, 'utf8') : dataChunk
          buffer = Buffer.concat([buffer, dataNext])
          while (true) {
            const idx = buffer.indexOf(0x0a)
            if (idx === -1) {
              if (buffer.byteLength > maxFrameBytes) {
                teardownSocket(new Error('Bridge response frame exceeded 4 MiB limit'))
              }
              break
            }
            if (idx > maxFrameBytes) {
              teardownSocket(new Error('Bridge response frame exceeded 4 MiB limit'))
              return
            }
            const rawLine = buffer.subarray(0, idx).toString('utf8').trim()
            buffer = buffer.subarray(idx + 1)
            if (!rawLine) continue
            try {
              const parsed = JSON.parse(rawLine) as {
                id?: number
                result?: unknown
                error?: { message?: string }
              }
              if (typeof parsed.id === 'number' && pending.has(parsed.id)) {
                const entry = pending.get(parsed.id)!
                pending.delete(parsed.id)
                clearTimeout(entry.timer)
                if (parsed.error) {
                  entry.reject(new Error(parsed.error.message ?? 'Bridge RPC error'))
                } else {
                  entry.resolve(parsed.result)
                }
              }
            } catch {
              // ignore malformed frame
            }
          }
        })
        sock.once('close', () => teardownSocket(new BridgeOfflineError('Bridge connection closed')))
        sock.once('error', (err) => teardownSocket(new BridgeOfflineError(err.message)))
        resolve(sock)
      }

      const onEarlyClose = (): void => {
        fail(new BridgeOfflineError('Bridge closed socket during auth'))
      }

      sock.once('connect', () => {
        sendRaw(sock, {
          jsonrpc: '2.0',
          id: 0,
          method: 'bridge/auth',
          params: { token: lock.token }
        })
      })
      sock.on('data', onAuthData)
      sock.once('error', fail)
      sock.once('close', onEarlyClose)
    }).finally(() => {
      connecting = null
    })

    return connecting
  }

  const call = async<T>(method: string, params: Record<string, unknown>, timeoutMs = DEFAULT_RPC_TIMEOUT_MS): Promise<T> => {
    const sock = await ensureConnected()
    const id = nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`Bridge RPC timeout (${timeoutMs}ms): ${method}`))
      }, timeoutMs)
      timer.unref?.()
      pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
        timer
      })
      sendRaw(sock, { jsonrpc: '2.0', id, method, params })
    })
  }

  return {
    async isAvailable(): Promise<boolean> {
      try {
        await ensureConnected()
        return true
      } catch {
        return false
      }
    },

    getOutline(input) {
      return call<GetOutlineResponse>('bridge/getOutline', { ...input })
    },

    readSection(input) {
      return call<ReadSectionResponse>('bridge/readSection', { ...input })
    },

    executeWrite(envelope) {
      return call<StructuredWriteResult>(
        'bridge/executeWrite',
        envelope as unknown as Record<string, unknown>,
        DEFAULT_IME_RPC_TIMEOUT_MS
      )
    },

    listProposals(input) {
      return call<readonly StagedProposalSummary[]>('bridge/listProposals', { ...input })
    },

    close(): void {
      teardownSocket(new BridgeOfflineError('Bridge client closed'))
    }
  }
}
