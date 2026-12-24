import { Context, type ForkHandle } from '@inkiva/kernel'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  BRIDGE_SERVICE_NAME,
  sha256Digest,
  type BridgeRequestDispatcher,
  type Sha256Digest,
  type StagedProposalSummary,
  type StructuredWriteResult
} from '@inkiva/inkivaya/headless'
import { createDualStateDispatcher } from './bridgeDispatcher'
import { BridgeService } from './bridgeService'
import { PerFileMutex } from './fileMutex'
import {
  AI_BRIDGE_IPC_RESPONSE_CHANNEL,
  LiveTabIpcRouter,
  type LiveTabTarget
} from './liveTabIpcRouter'
import { StagingProposalStore } from './proposalStore'
import { BridgeWorkspaceScope } from './workspaceScope'

export const AI_BRIDGE_HUMAN_RESOLVE_CHANNEL = 'mt::ai-bridge-human-resolve-proposal' as const
export const AI_BRIDGE_HUMAN_LIST_PROPOSALS_CHANNEL = 'mt::ai-bridge-human-list-proposals' as const

const EMPTY_DOC_DIGEST = sha256Digest('')

export interface IpcMainEventLike {
  readonly sender: { readonly id: number }
}

export interface IpcMainLike {
  on(channel: string, listener: (event: IpcMainEventLike, ...args: unknown[]) => void): unknown
  removeListener(channel: string, listener: (event: IpcMainEventLike, ...args: unknown[]) => void): unknown
  handle(channel: string, listener: (event: IpcMainEventLike, ...args: unknown[]) => unknown): unknown
  removeHandler(channel: string): void
}

export interface HumanResolveProposalPayload {
  readonly requestId?: unknown
  readonly docPath?: unknown
  readonly proposalId?: unknown
  readonly decision?: unknown
  readonly baseDocRevision?: unknown
  readonly baseDocFingerprint?: unknown
}

export interface MainBridgeRuntimeOptions {
  readonly userDataPath: string
  readonly getWorkspaces: () => readonly string[]
  readonly resolveLiveTabTarget: (fileReal: string) => LiveTabTarget | undefined
  readonly isTrustedEditorSender: (senderWebContentsId: number) => boolean
  readonly isEncryptedPath?: (fileReal: string) => boolean
  readonly readTimeoutMs?: number
  readonly writeTimeoutMs?: number
  readonly authTimeoutMs?: number
  readonly maxFrameBytes?: number
  readonly onError?: (err: unknown, source: string) => void
}

function makeRejectedHumanResult(
  payload: HumanResolveProposalPayload | undefined,
  code: NonNullable<StructuredWriteResult['error']>['code'],
  message: string
): StructuredWriteResult {
  const fp =
    typeof payload?.baseDocFingerprint === 'string' && payload.baseDocFingerprint.startsWith('sha256:')
      ? payload.baseDocFingerprint as Sha256Digest
      : EMPTY_DOC_DIGEST
  return {
    requestId: typeof payload?.requestId === 'string' ? payload.requestId : '',
    status: 'rejected',
    docPath: typeof payload?.docPath === 'string' ? payload.docPath : '',
    docRevision: typeof payload?.baseDocRevision === 'number' ? payload.baseDocRevision : 0,
    docFingerprint: fp,
    error: { code, message }
  }
}

/**
 * Main-process assembly for `@inkiva/kernel` `BridgeService`, `LiveTabIpcRouter`,
 * and trusted in-process `human-ui` proposal approval IPC channels.
 *
 * External UDS/Named Pipe sockets remain strictly restricted to `actor.kind === 'mcp-client'`;
 * `human-ui` actors are constructed exclusively inside main-process IPC handlers after verifying
 * that `event.sender.id` belongs to a live `EditorWindow`.
 */
export class MainBridgeRuntime {
  readonly ctx: Context
  readonly proposals: StagingProposalStore
  readonly fileMutex: PerFileMutex
  readonly workspaceScope: BridgeWorkspaceScope
  readonly liveTabRouter: LiveTabIpcRouter
  readonly dispatcher: BridgeRequestDispatcher

  private readonly _options: MainBridgeRuntimeOptions
  private _handle: ForkHandle | null = null
  private _service: BridgeService | null = null
  private _startPromise: Promise<void> | null = null
  private _disposePromise: Promise<void> | null = null
  private _ipcCleanup: (() => void) | null = null
  private _pendingStartReject: ((err: unknown) => void) | null = null

  constructor(options: MainBridgeRuntimeOptions) {
    this._options = options
    this.ctx = new Context({
      onError: (err, source) => {
        if (source === `service(${BRIDGE_SERVICE_NAME}).start` && this._pendingStartReject) {
          const reject = this._pendingStartReject
          this._pendingStartReject = null
          reject(err)
        }
        options.onError?.(err, source)
      }
    })
    this.proposals = new StagingProposalStore()
    this.fileMutex = new PerFileMutex()
    this.workspaceScope = new BridgeWorkspaceScope(options.getWorkspaces)
    this.liveTabRouter = new LiveTabIpcRouter({
      resolveTarget: options.resolveLiveTabTarget,
      readTimeoutMs: options.readTimeoutMs,
      writeTimeoutMs: options.writeTimeoutMs
    })
    this.dispatcher = createDualStateDispatcher({
      workspaceScope: this.workspaceScope,
      fileMutex: this.fileMutex,
      proposals: this.proposals,
      liveTabRouter: this.liveTabRouter,
      ...(options.isEncryptedPath ? { isEncryptedPath: options.isEncryptedPath } : {})
    })
  }

  get isStarted(): boolean {
    return this._service !== null || this._startPromise !== null
  }

  get isRunning(): boolean {
    return Boolean(this._service?.isRunning)
  }

  registerIpc(ipcMain: IpcMainLike): void {
    if (this._ipcCleanup) return

    const onLiveTabResponse = (event: IpcMainEventLike, payload: unknown): void => {
      this.liveTabRouter.handleResponse(event.sender.id, payload)
    }

    const onHumanResolve = async(
      event: IpcMainEventLike,
      rawPayload: unknown
    ): Promise<StructuredWriteResult> => {
      const payload =
        rawPayload && typeof rawPayload === 'object'
          ? rawPayload as HumanResolveProposalPayload
          : undefined

      if (!this._options.isTrustedEditorSender(event.sender.id)) {
        return makeRejectedHumanResult(
          payload,
          'FORBIDDEN_ACTOR',
          'Proposal resolution is only permitted from trusted editor windows'
        )
      }

      if (
        !payload ||
        typeof payload.requestId !== 'string' ||
        payload.requestId.length === 0 ||
        typeof payload.docPath !== 'string' ||
        payload.docPath.length === 0 ||
        typeof payload.proposalId !== 'string' ||
        payload.proposalId.length === 0 ||
        (payload.decision !== 'accept' &&
          payload.decision !== 'reject' &&
          payload.decision !== 'withdraw') ||
        typeof payload.baseDocRevision !== 'number' ||
        typeof payload.baseDocFingerprint !== 'string' ||
        !payload.baseDocFingerprint.startsWith('sha256:')
      ) {
        return makeRejectedHumanResult(
          payload,
          'INVALID_ENVELOPE',
          'Invalid proposal resolution IPC payload'
        )
      }

      // Always construct human-ui actor server-side; never trust renderer-supplied actor fields.
      return this.dispatcher.executeWrite({
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: payload.requestId,
        docPath: payload.docPath,
        actor: { kind: 'human-ui', id: `desktop-ui:${event.sender.id}` },
        mode: 'apply',
        baseDocRevision: payload.baseDocRevision,
        baseDocFingerprint: payload.baseDocFingerprint as Sha256Digest,
        op: {
          kind: 'resolve_proposal',
          proposalId: payload.proposalId,
          decision: payload.decision
        }
      })
    }

    const onHumanListProposals = async(
      event: IpcMainEventLike,
      rawPayload: unknown
    ): Promise<readonly StagedProposalSummary[]> => {
      if (!this._options.isTrustedEditorSender(event.sender.id)) {
        throw new Error('FORBIDDEN_ACTOR: Listing proposals is only permitted from trusted editor windows')
      }
      const docPath =
        rawPayload &&
        typeof rawPayload === 'object' &&
        typeof (rawPayload as { path?: unknown }).path === 'string'
          ? (rawPayload as { path: string }).path
          : undefined
      return this.dispatcher.listProposals(docPath ? { path: docPath } : {})
    }

    ipcMain.on(AI_BRIDGE_IPC_RESPONSE_CHANNEL, onLiveTabResponse)
    ipcMain.handle(AI_BRIDGE_HUMAN_RESOLVE_CHANNEL, onHumanResolve)
    ipcMain.handle(AI_BRIDGE_HUMAN_LIST_PROPOSALS_CHANNEL, onHumanListProposals)

    this._ipcCleanup = () => {
      ipcMain.removeListener(AI_BRIDGE_IPC_RESPONSE_CHANNEL, onLiveTabResponse)
      ipcMain.removeHandler(AI_BRIDGE_HUMAN_RESOLVE_CHANNEL)
      ipcMain.removeHandler(AI_BRIDGE_HUMAN_LIST_PROPOSALS_CHANNEL)
    }
  }

  start(): Promise<void> {
    if (this._disposePromise) {
      return Promise.reject(new Error('MainBridgeRuntime has been disposed'))
    }
    if (this._startPromise) return this._startPromise

    this._startPromise = (async() => {
      let handle: ForkHandle | null = null
      let service: BridgeService | null = null
      let unsubscribeService: () => void = () => {}
      const serviceReady = new Promise<BridgeService>((resolve, reject) => {
        this._pendingStartReject = reject
        unsubscribeService = this.ctx.on('internal/service', (name, value) => {
          if (name === BRIDGE_SERVICE_NAME && value) {
            this._pendingStartReject = null
            resolve(value as BridgeService)
          }
        })
      })

      try {
        handle = this.ctx.plugin(BridgeService, {
          userDataPath: this._options.userDataPath,
          getWorkspaces: this._options.getWorkspaces,
          dispatcher: this.dispatcher,
          ...(this._options.authTimeoutMs !== undefined ? { authTimeoutMs: this._options.authTimeoutMs } : {}),
          ...(this._options.maxFrameBytes !== undefined ? { maxFrameBytes: this._options.maxFrameBytes } : {})
        })
        this._handle = handle

        const immediate = this.ctx.get<BridgeService>(BRIDGE_SERVICE_NAME)
        if (immediate) {
          this._pendingStartReject = null
          service = immediate
        } else {
          service = await serviceReady
        }
        this._service = service
        await service.ready()
      } catch (err) {
        this._pendingStartReject = null
        this._handle = null
        this._service = null
        this._startPromise = null
        handle?.dispose()
        if (service) {
          await service.waitForStop()
        }
        throw err
      } finally {
        unsubscribeService()
        this._pendingStartReject = null
      }
    })()

    return this._startPromise
  }

  dispose(): Promise<void> {
    if (this._disposePromise) return this._disposePromise
    this._disposePromise = (async() => {
      this._ipcCleanup?.()
      this._ipcCleanup = null
      this.liveTabRouter.dispose()

      const service = this._service
      const handle = this._handle
      this._handle = null

      if (handle) {
        handle.dispose()
      }
      this.ctx.dispose()

      if (service) {
        await service.waitForStop()
      }
    })()
    return this._disposePromise
  }
}
