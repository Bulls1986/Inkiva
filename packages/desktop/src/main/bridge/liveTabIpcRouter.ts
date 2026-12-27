import {
  sha256Digest,
  type GetOutlineResponse,
  type ReadSectionInput,
  type ReadSectionResponse,
  type StreamAbortParams,
  type StreamChunkParams,
  type StreamFinishParams,
  type StreamStartParams,
  type StructuredWriteEnvelope,
  type StructuredWriteResult,
  type WriteErrorCode
} from '@inkiva/inkivaya/headless'
import type { LiveTabRouter, LiveTabWriteOptions } from './bridgeDispatcher'

export const AI_BRIDGE_IPC_REQUEST_CHANNEL = 'mt::ai-bridge-request' as const
export const AI_BRIDGE_IPC_RESPONSE_CHANNEL = 'mt::ai-bridge-response' as const

const DEFAULT_READ_TIMEOUT_MS = 15_000
const DEFAULT_WRITE_TIMEOUT_MS = 25_000
const EMPTY_DOC_DIGEST = sha256Digest('')

export interface LiveTabWebContentsLike {
  readonly id: number
  send(channel: string, payload: unknown): void
  isDestroyed?(): boolean
  once(event: 'destroyed', listener: () => void): unknown
  removeListener(event: 'destroyed', listener: () => void): unknown
}

export interface LiveTabTarget {
  readonly windowId: number
  readonly webContents: LiveTabWebContentsLike
  readonly tabPath?: string
}

export type LiveTabIpcMethod =
  | 'getOutline'
  | 'readSection'
  | 'executeWrite'
  | 'streamStart'
  | 'streamChunk'
  | 'streamFinish'
  | 'streamAbort'

export interface LiveTabIpcRequestPayload {
  readonly requestId: string
  readonly method: LiveTabIpcMethod
  readonly fileReal: string
  readonly tabPath?: string
  readonly params: unknown
  readonly options?: LiveTabWriteOptions
}

export interface LiveTabIpcResponsePayload {
  readonly requestId: string
  readonly ok: boolean
  readonly result?: unknown
  readonly error?: { readonly code?: string; readonly message: string }
}

export interface LiveTabIpcRouterOptions {
  readonly resolveTarget: (fileReal: string) => LiveTabTarget | undefined
  readonly readTimeoutMs?: number
  readonly writeTimeoutMs?: number
}

interface PendingIpcRequest {
  readonly webContentsId: number
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly dispose: () => void
}

function makeFallbackWriteResult(
  envelope: StructuredWriteEnvelope,
  code: WriteErrorCode,
  message: string
): StructuredWriteResult {
  return {
    requestId: envelope.requestId,
    status: 'rejected',
    docPath: envelope.docPath,
    docRevision: envelope.baseDocRevision,
    docFingerprint: envelope.baseDocFingerprint.startsWith('sha256:')
      ? envelope.baseDocFingerprint
      : EMPTY_DOC_DIGEST,
    error: { code, message }
  }
}

function extractStreamSessionId(params: unknown): string {
  if (!params || typeof params !== 'object') return ''
  const obj = params as { streamSessionId?: unknown; envelope?: { streamSessionId?: unknown } }
  if (typeof obj.streamSessionId === 'string') return obj.streamSessionId
  if (typeof obj.envelope?.streamSessionId === 'string') return obj.envelope.streamSessionId
  return ''
}

function isWriteOrStreamMethod(method: LiveTabIpcMethod): boolean {
  return (
    method === 'executeWrite' ||
    method === 'streamStart' ||
    method === 'streamChunk' ||
    method === 'streamFinish'
  )
}

function isWriteErrorCode(value: unknown): value is WriteErrorCode {
  return (
    value === 'CAS_DOC_MISMATCH' ||
    value === 'CAS_ANCHOR_MISMATCH' ||
    value === 'ANCHOR_AMBIGUOUS' ||
    value === 'PATH_OUT_OF_SCOPE' ||
    value === 'DOCUMENT_READONLY' ||
    value === 'PROPOSAL_NOT_FOUND' ||
    value === 'PROPOSAL_STALE' ||
    value === 'QUEUE_FULL' ||
    value === 'INVALID_ENVELOPE' ||
    value === 'FORBIDDEN_ACTOR' ||
    value === 'IDEMPOTENCY_CONFLICT' ||
    value === 'BRIDGE_OFFLINE'
  )
}

/**
 * Main-process controlled IPC router for open editor tabs.
 * Never allows a response from a different `webContents.id` to settle a pending request.
 * Never silently falls back to cold disk overwrites when a live tab write fails or times out.
 */
export class LiveTabIpcRouter implements LiveTabRouter {
  private readonly _resolveTarget: (fileReal: string) => LiveTabTarget | undefined
  private readonly _readTimeoutMs: number
  private readonly _writeTimeoutMs: number
  private readonly _pending = new Map<string, PendingIpcRequest>()
  private _sequence = 0
  private _disposed = false

  constructor(options: LiveTabIpcRouterOptions) {
    this._resolveTarget = options.resolveTarget
    this._readTimeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS
    this._writeTimeoutMs = options.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS
  }

  hasLiveTab(fileReal: string): boolean {
    if (this._disposed) return false
    const target = this._resolveTarget(fileReal)
    return Boolean(target && !target.webContents.isDestroyed?.())
  }

  async getOutline(fileReal: string, relativePath: string): Promise<GetOutlineResponse> {
    return await this.sendRequest(fileReal, 'getOutline', { path: relativePath }, this._readTimeoutMs) as GetOutlineResponse
  }

  async readSection(fileReal: string, input: ReadSectionInput): Promise<ReadSectionResponse> {
    return await this.sendRequest(fileReal, 'readSection', input, this._readTimeoutMs) as ReadSectionResponse
  }

  async executeWrite(
    fileReal: string,
    envelope: StructuredWriteEnvelope,
    options?: LiveTabWriteOptions
  ): Promise<StructuredWriteResult> {
    try {
      return await this.sendRequest(
        fileReal,
        'executeWrite',
        envelope,
        this._writeTimeoutMs,
        options
      ) as StructuredWriteResult
    } catch (err) {
      const code = (err as { code?: unknown }).code
      const message = err instanceof Error ? err.message : String(err)
      return makeFallbackWriteResult(
        envelope,
        isWriteErrorCode(code) ? code : 'BRIDGE_OFFLINE',
        message
      )
    }
  }

  async streamStart(fileReal: string, params: StreamStartParams): Promise<void> {
    await this.sendRequest(fileReal, 'streamStart', params, this._readTimeoutMs)
  }

  async streamChunk(fileReal: string, params: StreamChunkParams): Promise<void> {
    await this.sendRequest(fileReal, 'streamChunk', params, this._readTimeoutMs)
  }

  async streamFinish(fileReal: string, params: StreamFinishParams): Promise<StructuredWriteResult> {
    try {
      return await this.sendRequest(
        fileReal,
        'streamFinish',
        params,
        this._writeTimeoutMs
      ) as StructuredWriteResult
    } catch (err) {
      const code = (err as { code?: unknown }).code
      const message = err instanceof Error ? err.message : String(err)
      return makeFallbackWriteResult(
        params.envelope,
        isWriteErrorCode(code) ? code : 'BRIDGE_OFFLINE',
        message
      )
    }
  }

  async streamAbort(fileReal: string, params: StreamAbortParams): Promise<void> {
    await this.sendRequest(fileReal, 'streamAbort', params, this._readTimeoutMs)
  }

  handleResponse(senderWebContentsId: number, payload: unknown): boolean {
    if (!payload || typeof payload !== 'object') return false
    const response = payload as Partial<LiveTabIpcResponsePayload>
    if (typeof response.requestId !== 'string' || response.requestId.length === 0) return false

    const pending = this._pending.get(response.requestId)
    if (!pending) return false

    // Prevent cross-window response spoofing
    if (senderWebContentsId !== pending.webContentsId) {
      return false
    }

    this._pending.delete(response.requestId)
    pending.dispose()

    if (response.ok) {
      pending.resolve(response.result)
    } else {
      const err = new Error(response.error?.message || 'Live tab IPC request failed')
      if (response.error?.code) {
        ;(err as { code?: string }).code = response.error.code
      }
      pending.reject(err)
    }
    return true
  }

  dispose(): void {
    this._disposed = true
    const error = new Error('LiveTabIpcRouter disposed')
    for (const [requestId, pending] of this._pending) {
      this._pending.delete(requestId)
      pending.dispose()
      pending.reject(error)
    }
  }

  private sendRequest(
    fileReal: string,
    method: LiveTabIpcMethod,
    params: unknown,
    timeoutMs: number,
    options?: LiveTabWriteOptions
  ): Promise<unknown> {
    if (this._disposed) {
      return Promise.reject(new Error('LiveTabIpcRouter is disposed'))
    }
    const target = this._resolveTarget(fileReal)
    if (!target || target.webContents.isDestroyed?.()) {
      return Promise.reject(new Error(`Live tab unavailable for ${fileReal}`))
    }

    const wc = target.webContents
    const requestId = `aib-${target.windowId}-${Date.now()}-${this._sequence++}`
    const payload: LiveTabIpcRequestPayload = {
      requestId,
      method,
      fileReal,
      ...(typeof target.tabPath === 'string' && target.tabPath.length > 0
        ? { tabPath: target.tabPath }
        : {}),
      params,
      ...(options ? { options } : {})
    }

    return new Promise<unknown>((resolve, reject) => {
      const rejectPending = (err: Error): void => {
        const entry = this._pending.get(requestId)
        if (!entry) return
        this._pending.delete(requestId)
        entry.dispose()
        entry.reject(err)
      }

      const onDestroyed = (): void => {
        rejectPending(new Error(`Live tab webContents destroyed for window ${target.windowId}`))
      }

      const timer = setTimeout(() => {
        const message = `Live tab IPC request timed out after ${timeoutMs}ms (${method})`
        if (!this._disposed && isWriteOrStreamMethod(method) && !wc.isDestroyed?.()) {
          const streamSessionId = extractStreamSessionId(params)
          try {
            wc.send(AI_BRIDGE_IPC_REQUEST_CHANNEL, {
              requestId: `timeout-${requestId}`,
              method: 'streamAbort',
              fileReal,
              ...(typeof target.tabPath === 'string' && target.tabPath.length > 0
                ? { tabPath: target.tabPath }
                : {}),
              params: {
                streamSessionId,
                reason: message,
                timedOutRequestId: requestId
              }
            })
          } catch {
            // Fire-and-forget cancellation notification; never retry timed-out writes.
          }
        }
        rejectPending(new Error(message))
      }, timeoutMs)
      timer.unref?.()

      const dispose = (): void => {
        clearTimeout(timer)
        wc.removeListener('destroyed', onDestroyed)
      }

      wc.once('destroyed', onDestroyed)
      this._pending.set(requestId, {
        webContentsId: wc.id,
        resolve,
        reject,
        dispose
      })

      try {
        wc.send(AI_BRIDGE_IPC_REQUEST_CHANNEL, payload)
      } catch (err) {
        rejectPending(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }
}
