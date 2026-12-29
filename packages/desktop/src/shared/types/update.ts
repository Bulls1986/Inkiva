export type UpdateState =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'no-update'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error-recoverable'

export const UPDATE_STATE = {
  IDLE: 'idle',
  CHECKING: 'checking',
  NO_UPDATE: 'no-update',
  AVAILABLE: 'available',
  DOWNLOADING: 'downloading',
  READY: 'ready',
  INSTALLING: 'installing',
  ERROR_RECOVERABLE: 'error-recoverable'
} as const

export type UpdateCheckSource = 'background' | 'manual'

export type UpdateErrorCode =
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'DOWNLOAD_ERROR'
  | 'DOWNLOAD_CANCELLED'
  | 'VERIFICATION_ERROR'
  | 'INSTALL_ERROR'
  | 'INVALID_RELEASE'
  | 'ENVIRONMENT_RESTRICTED'

export type MacUpdateRestriction =
  | 'dmg-mounted'
  | 'app-translocation'
  | 'read-only-volume'
  | 'not-writable'
  | 'non-app-bundle'

export interface UpdateProgressInfo {
  percent: number
  transferred?: number
  total?: number
  bytesPerSecond?: number
}

export interface UpdateStatus {
  state: UpdateState
  currentVersion: string
  platform?: 'win32' | 'darwin' | 'linux'
  latestVersion?: string
  releaseUrl?: string
  downloadProgress?: number
  downloadedBytes?: number
  totalBytes?: number
  checkSource?: UpdateCheckSource
  inAppInstallSupported?: boolean
  installRestriction?: MacUpdateRestriction
  installRestrictionMessage?: string
  errorCode?: UpdateErrorCode
  errorMessage?: string
}
