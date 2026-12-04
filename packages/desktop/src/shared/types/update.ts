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
  | 'DOWNLOAD_ERROR'
  | 'DOWNLOAD_CANCELLED'
  | 'VERIFICATION_ERROR'
  | 'INSTALL_ERROR'
  | 'INVALID_RELEASE'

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
  errorCode?: UpdateErrorCode
  errorMessage?: string
}
