import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export interface CliAdditionalData {
  waitSocketPath?: string
  stdinTempPath?: string
  fromClipboard?: boolean
  wait?: boolean
}

export interface WaitCompletionMessage {
  exitCode: number
  reason: 'tab-closed' | 'window-closed' | 'app-quit' | 'error'
}

export interface CliWaitServerHandle {
  socketPath: string
  waitPromise: Promise<WaitCompletionMessage>
  close: () => void
}

export interface CliWaitServerOptions {
  handshakeTimeoutMs?: number
}

export interface RegisterWaitSessionOptions {
  waitSocketPath?: string
  fileKeys?: Iterable<string>
  windowIds?: Iterable<number>
  onComplete?: (message: WaitCompletionMessage) => void
}

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000

/**
 * Build a per-process local IPC socket/pipe path for `--wait` handoff.
 */
export function createWaitSocketPath(pid: number = process.pid): string {
  const suffix = `${pid}-${crypto.randomBytes(6).toString('hex')}`
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\inkiva-wait-${suffix}`
  }
  return path.join(os.tmpdir(), `inkiva-wait-${suffix}.sock`)
}

function unlinkSocketFile(socketPath: string): void {
  if (process.platform === 'win32') return
  try {
    fs.unlinkSync(socketPath)
  } catch {
    // Ignore ENOENT
  }
}

/**
 * Start a local IPC server in the secondary CLI process before requesting the single-instance lock.
 * The primary instance connects immediately upon receiving `second-instance` and writes a
 * `WaitCompletionMessage` JSON line once all tracked targets close.
 */
export function startCliWaitServer(
  socketPath: string,
  options: CliWaitServerOptions = {}
): Promise<CliWaitServerHandle> {
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS

  return new Promise<CliWaitServerHandle>((resolve, reject) => {
    unlinkSocketFile(socketPath)

    let settled = false
    let handshakeDone = false
    let handshakeTimer: NodeJS.Timeout | null = null
    let activeSocket: net.Socket | null = null

    let resolveWait!: (msg: WaitCompletionMessage) => void
    const waitPromise = new Promise<WaitCompletionMessage>((resolve) => {
      resolveWait = resolve
    })

    const cleanup = (): void => {
      if (handshakeTimer) {
        clearTimeout(handshakeTimer)
        handshakeTimer = null
      }
      if (activeSocket && !activeSocket.destroyed) {
        activeSocket.destroy()
      }
      server.close()
      unlinkSocketFile(socketPath)
    }

    const finish = (msg: WaitCompletionMessage): void => {
      if (settled) return
      settled = true
      cleanup()
      resolveWait(msg)
    }

    const server = net.createServer((socket) => {
      if (activeSocket) {
        socket.destroy()
        return
      }
      activeSocket = socket
      handshakeDone = true
      if (handshakeTimer) {
        clearTimeout(handshakeTimer)
        handshakeTimer = null
      }

      let buffer = ''
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => {
        buffer += chunk
        const newlineIdx = buffer.indexOf('\n')
        if (newlineIdx === -1) return
        const line = buffer.slice(0, newlineIdx).trim()
        try {
          const parsed = JSON.parse(line) as WaitCompletionMessage
          if (typeof parsed.exitCode === 'number') {
            finish(parsed)
            return
          }
        } catch {
          // Fall through to graceful close handling if malformed
        }
        finish({ exitCode: 0, reason: 'app-quit' })
      })

      socket.on('close', () => {
        // Primary instance exited or crashed before sending completion message
        finish({ exitCode: 0, reason: 'app-quit' })
      })

      socket.on('error', () => {
        finish({ exitCode: 0, reason: 'app-quit' })
      })
    })

    server.once('error', (err) => {
      if (!settled) {
        cleanup()
        reject(err)
      }
    })

    server.listen(socketPath, () => {
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(socketPath, 0o600)
        } catch {
          // Best-effort permission restriction
        }
      }

      if (handshakeTimeoutMs > 0) {
        handshakeTimer = setTimeout(() => {
          if (!handshakeDone) {
            finish({ exitCode: 1, reason: 'error' })
          }
        }, handshakeTimeoutMs)
      }

      resolve({
        socketPath,
        waitPromise,
        close: () => finish({ exitCode: 0, reason: 'app-quit' })
      })
    })
  })
}

interface ActiveWaitSession {
  id: number
  pendingFileKeys: Set<string>
  pendingWindowIds: Set<number>
  socket: net.Socket | null
  onComplete?: (message: WaitCompletionMessage) => void
  lastCloseReason: WaitCompletionMessage['reason']
}

/**
 * Tracks `--wait` sessions in the primary Inkiva process and notifies waiting CLI processes
 * when all tracked files or draft windows have closed.
 */
export class MainWaitSessionManager {
  private _nextId = 1
  private _sessions = new Map<number, ActiveWaitSession>()

  get activeCount(): number {
    return this._sessions.size
  }

  registerSession(options: RegisterWaitSessionOptions): boolean {
    const pendingFileKeys = new Set(options.fileKeys ?? [])
    const pendingWindowIds = new Set(options.windowIds ?? [])

    let socket: net.Socket | null = null
    if (options.waitSocketPath) {
      socket = net.connect(options.waitSocketPath)
      socket.on('error', () => {
        // Client may have exited via SIGINT
      })
    }

    const session: ActiveWaitSession = {
      id: this._nextId++,
      pendingFileKeys,
      pendingWindowIds,
      socket,
      onComplete: options.onComplete,
      lastCloseReason: 'tab-closed'
    }

    if (pendingFileKeys.size === 0 && pendingWindowIds.size === 0) {
      this._finishSession(session, { exitCode: 0, reason: 'tab-closed' })
      return true
    }

    this._sessions.set(session.id, session)
    return true
  }

  markFileClosed(fileKey: string): void {
    if (!fileKey) return
    for (const session of Array.from(this._sessions.values())) {
      if (session.pendingFileKeys.delete(fileKey)) {
        session.lastCloseReason = 'tab-closed'
        this._checkSessionCompleted(session)
      }
    }
  }

  markWindowClosed(
    windowId: number,
    isFileStillOpenElsewhere: (fileKey: string) => boolean
  ): void {
    for (const session of Array.from(this._sessions.values())) {
      let changed = false
      if (session.pendingWindowIds.delete(windowId)) {
        session.lastCloseReason = 'window-closed'
        changed = true
      }
      for (const fileKey of Array.from(session.pendingFileKeys)) {
        if (!isFileStillOpenElsewhere(fileKey)) {
          session.pendingFileKeys.delete(fileKey)
          session.lastCloseReason = 'window-closed'
          changed = true
        }
      }
      if (changed) {
        this._checkSessionCompleted(session)
      }
    }
  }

  completeAll(reason: WaitCompletionMessage['reason'] = 'app-quit', exitCode: number = 0): void {
    for (const session of Array.from(this._sessions.values())) {
      this._sessions.delete(session.id)
      this._finishSession(session, { exitCode, reason })
    }
  }

  private _checkSessionCompleted(session: ActiveWaitSession): void {
    if (session.pendingFileKeys.size === 0 && session.pendingWindowIds.size === 0) {
      this._sessions.delete(session.id)
      this._finishSession(session, { exitCode: 0, reason: session.lastCloseReason })
    }
  }

  private _finishSession(session: ActiveWaitSession, message: WaitCompletionMessage): void {
    if (session.socket && !session.socket.destroyed) {
      try {
        session.socket.end(`${JSON.stringify(message)}\n`)
      } catch {
        session.socket.destroy()
      }
    }
    session.onComplete?.(message)
  }
}

/**
 * Send an immediate completion message to a waiting secondary instance without tracking targets.
 */
export function sendWaitCompletionError(waitSocketPath: string, exitCode: number = 1): void {
  const socket = net.connect(waitSocketPath)
  socket.on('connect', () => {
    socket.end(`${JSON.stringify({ exitCode, reason: 'error' } satisfies WaitCompletionMessage)}\n`)
  })
  socket.on('error', () => {
    // Ignore if client already exited
  })
}
