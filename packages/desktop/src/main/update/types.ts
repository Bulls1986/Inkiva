import type { MacUpdateRestriction, UpdateProgressInfo, UpdateStatus } from '../../shared/types/update'

export {
  UPDATE_STATE,
  type MacUpdateRestriction,
  type UpdateCheckSource,
  type UpdateErrorCode,
  type UpdateProgressInfo,
  type UpdateState,
  type UpdateStatus
} from '../../shared/types/update'

export interface ReleaseCandidate {
  tagName: string
  version?: string
  draft?: boolean
  prerelease?: boolean
  releaseUrl?: string
}

export interface StableRelease extends ReleaseCandidate {
  version: string
  releaseUrl: string
  draft: false
  prerelease: false
}

export interface UpdateCheckResult {
  candidates: ReleaseCandidate[]
}

export interface UpdateProvider {
  readonly autoDownload: boolean
  readonly supportsBackgroundAutoDownload?: boolean
  checkForUpdates(): Promise<UpdateCheckResult>
  getInstallRestriction?(): Promise<{ code: MacUpdateRestriction; message: string } | null>
  downloadUpdate?(onProgress: (progress: number, info?: UpdateProgressInfo) => void): Promise<void>
  cancelDownload?(): Promise<void> | void
  quitAndInstall(): Promise<void> | void
  openRelease?(url: string): Promise<void> | void
}

export interface UpdateCheckStore {
  get(): number | undefined
  set(value: number): void
}

export interface UpdateManagerOptions {
  platform: NodeJS.Platform | 'win32' | 'darwin' | 'linux'
  currentVersion: string
  provider?: UpdateProvider
  store: UpdateCheckStore
  now?: () => number
  prepareRestart?: () => Promise<boolean>
  onStatusChanged?: (status: UpdateStatus) => void
  downloadStallTimeoutMs?: number
  progressEmitIntervalMs?: number
}
