export {
  BRIDGE_LOCK_FILENAME,
  UNIX_SOCKET_MAX_PATH_BYTES,
  acquireBridgeLock,
  assertBridgeLockCanAcquire,
  assertNotSymlinkIfExists,
  atomicWriteFile0600,
  atomicWriteFileWithMode,
  ensureSecureDir0700,
  generateSessionToken,
  isProcessAlive,
  releaseBridgeLock,
  resolveBridgeEndpoint,
  type AcquireBridgeLockInput,
  type ResolvedBridgeEndpoint
} from './bridgeLock'
export {
  BridgeScopeError,
  BridgeWorkspaceScope,
  type ResolvedWorkspaceFile
} from './workspaceScope'
export { PerFileMutex } from './fileMutex'
export { StagingProposalStore } from './proposalStore'
export {
  createDualStateDispatcher,
  type DualStateDispatcherOptions,
  type LiveTabRouter,
  type LiveTabWriteOptions
} from './bridgeDispatcher'
export {
  AI_BRIDGE_IPC_REQUEST_CHANNEL,
  AI_BRIDGE_IPC_RESPONSE_CHANNEL,
  LiveTabIpcRouter,
  type LiveTabIpcMethod,
  type LiveTabIpcRequestPayload,
  type LiveTabIpcResponsePayload,
  type LiveTabIpcRouterOptions,
  type LiveTabTarget,
  type LiveTabWebContentsLike
} from './liveTabIpcRouter'
export {
  AI_BRIDGE_HUMAN_LIST_PROPOSALS_CHANNEL,
  AI_BRIDGE_HUMAN_RESOLVE_CHANNEL,
  MainBridgeRuntime,
  type HumanResolveProposalPayload,
  type IpcMainEventLike,
  type IpcMainLike,
  type MainBridgeRuntimeOptions
} from './bridgeRuntime'
export { BridgeService } from './bridgeService'
