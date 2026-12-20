export {
  BRIDGE_LOCK_FILENAME,
  UNIX_SOCKET_MAX_PATH_BYTES,
  acquireBridgeLock,
  assertNotSymlinkIfExists,
  atomicWriteFile0600,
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
  type LiveTabRouter
} from './bridgeDispatcher'
export { BridgeService } from './bridgeService'
