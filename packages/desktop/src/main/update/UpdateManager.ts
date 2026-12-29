import log from 'electron-log'
import {
  isMissingReleaseArtifactError,
  isNoFormalReleaseError,
  isStableVersion,
  isUpdateCancellationError,
  isUpdateCheckResult,
  isUpdateVerificationError,
  selectNewestStableRelease,
  UPDATE_CHECK_INTERVAL
} from './release'
import {
  UPDATE_STATE,
  type StableRelease,
  type UpdateCheckSource,
  type UpdateErrorCode,
  type UpdateManagerOptions,
  type UpdateProgressInfo,
  type UpdateStatus
} from './types'

const DEFAULT_DOWNLOAD_STALL_TIMEOUT_MS = 30_000
const DEFAULT_PROGRESS_EMIT_INTERVAL_MS = 100

const normalizeUpdatePlatform = (
  platform: UpdateManagerOptions['platform']
): 'win32' | 'darwin' | 'linux' => {
  if (platform === 'win32' || platform === 'darwin') return platform
  return 'linux'
}

const DEFAULT_MANUAL_DOWNLOAD_URL = 'https://github.com/Bulls1986/Inkiva/releases/latest'

const isCheckRetryableError = (status: UpdateStatus): boolean =>
  status.state === UPDATE_STATE.ERROR_RECOVERABLE &&
  (status.errorCode === 'NETWORK_ERROR' ||
    status.errorCode === 'TIMEOUT' ||
    status.errorCode === 'RATE_LIMITED' ||
    status.errorCode === 'SERVER_ERROR' ||
    status.errorCode === 'INVALID_RELEASE')

const classifyCheckErrorCode = (error: unknown): UpdateErrorCode => {
  if (isUpdateVerificationError(error)) return 'INVALID_RELEASE'
  if (error && typeof error === 'object') {
    const candidate = error as {
      code?: unknown
      name?: unknown
      statusCode?: unknown
      message?: unknown
      response?: { statusCode?: unknown; status?: unknown }
    }
    const status =
      typeof candidate.statusCode === 'number'
        ? candidate.statusCode
        : typeof candidate.response?.statusCode === 'number'
          ? candidate.response.statusCode
          : typeof candidate.response?.status === 'number'
            ? candidate.response.status
            : undefined
    if (candidate.code === 'RATE_LIMITED' || status === 403 || status === 429) {
      return 'RATE_LIMITED'
    }
    if (candidate.code === 'SERVER_ERROR' || (typeof status === 'number' && status >= 500)) {
      return 'SERVER_ERROR'
    }
    if (
      candidate.code === 'TIMEOUT' ||
      candidate.code === 'ETIMEDOUT' ||
      candidate.code === 'ABORT_ERR' ||
      candidate.name === 'TimeoutError' ||
      candidate.name === 'AbortError'
    ) {
      return 'TIMEOUT'
    }
    const message = typeof candidate.message === 'string' ? candidate.message : ''
    if (/\b(?:403|429)\b|rate limit/i.test(message)) return 'RATE_LIMITED'
    if (/\b50[0-9]\b/.test(message)) return 'SERVER_ERROR'
    if (/timed?\s*out/i.test(message)) return 'TIMEOUT'
  }
  return 'NETWORK_ERROR'
}

const cloneStatus = (status: UpdateStatus): UpdateStatus => ({ ...status })

const isDownloadRetryableError = (status: UpdateStatus): boolean =>
  status.state === UPDATE_STATE.ERROR_RECOVERABLE &&
  (status.errorCode === 'DOWNLOAD_ERROR' ||
    status.errorCode === 'DOWNLOAD_CANCELLED' ||
    status.errorCode === 'VERIFICATION_ERROR')

const isInstallRetryableError = (status: UpdateStatus): boolean =>
  status.state === UPDATE_STATE.ERROR_RECOVERABLE &&
  status.errorCode === 'INSTALL_ERROR' &&
  status.downloadProgress === 100

export class UpdateManager {
  private readonly _provider: UpdateManagerOptions['provider']
  private readonly _store: UpdateManagerOptions['store']
  private readonly _now: () => number
  private readonly _prepareRestart: () => Promise<boolean>
  private readonly _onStatusChanged?: UpdateManagerOptions['onStatusChanged']
  private readonly _downloadStallTimeoutMs: number
  private readonly _progressEmitIntervalMs: number
  private _status: UpdateStatus
  private _latestRelease: StableRelease | undefined
  private _checkPromise: Promise<UpdateStatus> | undefined
  private _downloadPromise: Promise<UpdateStatus> | undefined
  private _restartPromise: Promise<boolean> | undefined
  private _cancelPromise: Promise<UpdateStatus> | undefined
  private _downloadAttempt = 0

  constructor(options: UpdateManagerOptions) {
    this._provider = options.provider
    this._store = options.store
    this._now = options.now ?? (() => Date.now())
    this._prepareRestart = options.prepareRestart ?? (async() => true)
    this._onStatusChanged = options.onStatusChanged
    this._downloadStallTimeoutMs = options.downloadStallTimeoutMs ?? DEFAULT_DOWNLOAD_STALL_TIMEOUT_MS
    this._progressEmitIntervalMs = options.progressEmitIntervalMs ?? DEFAULT_PROGRESS_EMIT_INTERVAL_MS

    const enabled =
      (options.platform === 'win32' || options.platform === 'darwin') &&
      isStableVersion(options.currentVersion) &&
      !!options.provider

    this._status = {
      state: enabled ? UPDATE_STATE.IDLE : 'disabled',
      currentVersion: options.currentVersion,
      platform: normalizeUpdatePlatform(options.platform)
    }
  }

  get status(): UpdateStatus {
    return cloneStatus(this._status)
  }

  async checkForUpdate(source: UpdateCheckSource): Promise<UpdateStatus> {
    if (this._status.state === 'disabled') return this.status
    if (this._checkPromise) return this._checkPromise
    if (
      this._status.state === UPDATE_STATE.CHECKING ||
      this._status.state === UPDATE_STATE.DOWNLOADING ||
      this._status.state === UPDATE_STATE.READY ||
      this._status.state === UPDATE_STATE.INSTALLING ||
      this._status.state === UPDATE_STATE.AVAILABLE ||
      this._downloadPromise
    ) return this.status

    if (source === 'background' && this._isWithinBackgroundCacheWindow()) {
      return this.status
    }

    const promise = this._check(source)
    this._checkPromise = promise
    try {
      const status = await promise
      if (
        source === 'background' &&
        status.state === UPDATE_STATE.AVAILABLE &&
        this._provider?.supportsBackgroundAutoDownload !== false
      ) {
        void this.downloadUpdate()
      }
      return status
    } finally {
      if (this._checkPromise === promise) this._checkPromise = undefined
    }
  }

  async downloadUpdate(): Promise<UpdateStatus> {
    if (this._status.state === UPDATE_STATE.READY) return this.status
    if (!this._provider?.downloadUpdate) return this.status
    if (this._downloadPromise) return this._downloadPromise

    if (this._status.state === UPDATE_STATE.ERROR_RECOVERABLE) {
      if (!isDownloadRetryableError(this._status) || !this._latestRelease) return this.status
      this._setStatus({
        state: UPDATE_STATE.AVAILABLE,
        errorCode: undefined,
        errorMessage: undefined,
        downloadProgress: undefined,
        downloadedBytes: undefined,
        totalBytes: undefined
      })
    }

    if (this._status.state !== UPDATE_STATE.AVAILABLE || !this._latestRelease) {
      return this.status
    }

    if (this._status.installRestriction) {
      const message =
        this._status.installRestrictionMessage ??
        'In-app update is not supported in the current installation location.'
      this._setStatus({
        state: UPDATE_STATE.ERROR_RECOVERABLE,
        inAppInstallSupported: false,
        installRestriction: this._status.installRestriction,
        installRestrictionMessage: message,
        errorCode: 'ENVIRONMENT_RESTRICTED',
        errorMessage: message
      })
      return this.status
    }

    const promise = this._download()
    this._downloadPromise = promise
    try {
      return await promise
    } finally {
      if (this._downloadPromise === promise) this._downloadPromise = undefined
    }
  }

  async retryUpdate(): Promise<UpdateStatus> {
    if (isDownloadRetryableError(this._status) && this._latestRelease) {
      return this.downloadUpdate()
    }
    if (isCheckRetryableError(this._status)) {
      return this.checkForUpdate('manual')
    }
    return this.status
  }

  async cancelDownload(): Promise<UpdateStatus> {
    if (this._cancelPromise) return this._cancelPromise
    if (this._status.state !== UPDATE_STATE.DOWNLOADING || !this._provider?.cancelDownload) {
      return this.status
    }

    const promise = this._cancel()
    this._cancelPromise = promise
    try {
      return await promise
    } finally {
      if (this._cancelPromise === promise) this._cancelPromise = undefined
    }
  }

  async requestRestart(): Promise<boolean> {
    if (this._restartPromise) return this._restartPromise
    if (!this._provider) return false

    if (isInstallRetryableError(this._status)) {
      this._setStatus({
        state: UPDATE_STATE.READY,
        errorCode: undefined,
        errorMessage: undefined
      })
    }
    if (this._status.state !== UPDATE_STATE.READY) return false

    const promise = this._restart()
    this._restartPromise = promise
    try {
      return await promise
    } finally {
      if (this._restartPromise === promise) this._restartPromise = undefined
    }
  }

  async openUpdateRelease(): Promise<boolean> {
    const releaseUrl = this._status.releaseUrl || DEFAULT_MANUAL_DOWNLOAD_URL
    if (!this._provider?.openRelease) return false

    try {
      await this._provider.openRelease(releaseUrl)
      return true
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      log.warn(`Unable to open update release: ${errorMessage}`)
      return false
    }
  }

  private async _check(source: UpdateCheckSource): Promise<UpdateStatus> {
    if (!this._provider) return this.status

    this._setStatus({
      state: UPDATE_STATE.CHECKING,
      checkSource: source,
      errorCode: undefined,
      errorMessage: undefined,
      downloadProgress: undefined
    })

    try {
      const result = await this._provider.checkForUpdates()
      if (!isUpdateCheckResult(result)) {
        throw Object.assign(new Error('Updater returned invalid release metadata'), {
          code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
        })
      }

      // A cache write is an optimization. It must not turn a valid check into
      // a failed update operation when the local store is unavailable.
      this._recordSuccessfulCheck()

      const release = selectNewestStableRelease(this._status.currentVersion, result.candidates)
      if (!release) return this._setNoUpdate(source)

      this._latestRelease = release
      const restriction = (await this._provider.getInstallRestriction?.()) ?? null
      this._setStatus({
        state: UPDATE_STATE.AVAILABLE,
        checkSource: source,
        latestVersion: release.version,
        releaseUrl: release.releaseUrl,
        inAppInstallSupported: restriction === null,
        installRestriction: restriction?.code,
        installRestrictionMessage: restriction?.message,
        downloadProgress: undefined,
        errorCode: undefined,
        errorMessage: undefined
      })
      return this.status
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      if (isNoFormalReleaseError(error)) {
        this._recordSuccessfulCheck()
        return this._setNoUpdate(source)
      }
      if (isMissingReleaseArtifactError(error)) {
        log.info(`Update metadata unavailable; treating check as no update: ${errorMessage}`)
        return this._setNoUpdate(source)
      }

      const errorCode: UpdateErrorCode = classifyCheckErrorCode(error)
      log.warn(`Update ${errorCode}: ${errorMessage}`)
      this._setStatus({
        state: UPDATE_STATE.ERROR_RECOVERABLE,
        errorCode,
        errorMessage,
        downloadProgress: undefined
      })
      return this.status
    }
  }

  private async _download(): Promise<UpdateStatus> {
    const provider = this._provider
    if (!provider?.downloadUpdate) return this.status

    if (provider.getInstallRestriction) {
      const restriction = await provider.getInstallRestriction()
      if (restriction) {
        this._setStatus({
          state: UPDATE_STATE.ERROR_RECOVERABLE,
          inAppInstallSupported: false,
          installRestriction: restriction.code,
          installRestrictionMessage: restriction.message,
          errorCode: 'ENVIRONMENT_RESTRICTED',
          errorMessage: restriction.message
        })
        return this.status
      }
    }

    const attempt = ++this._downloadAttempt
    this._setStatus({
      state: UPDATE_STATE.DOWNLOADING,
      errorCode: undefined,
      errorMessage: undefined,
      downloadProgress: 0,
      downloadedBytes: undefined,
      totalBytes: undefined
    })

    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const clearStallTimer = (): void => {
      if (stallTimer !== undefined) {
        clearTimeout(stallTimer)
        stallTimer = undefined
      }
    }

    try {
      let lastObservedProgress = 0
      let lastObservedBytes = -1
      let lastEmittedPercent = 0
      let lastEmittedBytes = -1
      let lastEmittedTime = this._now()

      const armStallTimer = (): void => {
        if (this._downloadStallTimeoutMs <= 0) return
        clearStallTimer()
        stallTimer = setTimeout(() => {
          if (attempt !== this._downloadAttempt || this._status.state !== UPDATE_STATE.DOWNLOADING) {
            return
          }
          this._downloadAttempt += 1
          clearStallTimer()
          try {
            void Promise.resolve(provider.cancelDownload?.()).catch((cancelError) => {
              log.warn(`Unable to cancel stalled update download: ${String(cancelError)}`)
            })
          } catch (cancelError) {
            log.warn(`Unable to cancel stalled update download: ${String(cancelError)}`)
          }
          const stallMessage = 'Update download timed out after 30 seconds without progress.'
          log.warn(`Update DOWNLOAD_ERROR: ${stallMessage}`)
          this._setStatus({
            state: UPDATE_STATE.ERROR_RECOVERABLE,
            errorCode: 'DOWNLOAD_ERROR',
            errorMessage: stallMessage
          })
        }, this._downloadStallTimeoutMs)
      }

      armStallTimer()

      await provider.downloadUpdate((progress: number, info?: UpdateProgressInfo) => {
        if (attempt !== this._downloadAttempt || this._status.state !== UPDATE_STATE.DOWNLOADING) {
          return
        }
        const rawPercent = Number.isFinite(progress) ? progress : (info?.percent ?? Number.NaN)
        const transferred = info?.transferred
        const total = info?.total
        const normalizedProgress = Number.isFinite(rawPercent)
          ? Math.min(100, Math.max(0, rawPercent))
          : this._status.downloadProgress ?? 0
        const normalizedTransferred =
          typeof transferred === 'number' && Number.isFinite(transferred) && transferred >= 0
            ? transferred
            : this._status.downloadedBytes
        const normalizedTotal =
          typeof total === 'number' && Number.isFinite(total) && total > 0
            ? total
            : this._status.totalBytes

        const hasTotalChanged =
          typeof normalizedTotal === 'number' &&
          this._status.totalBytes !== undefined &&
          normalizedTotal !== this._status.totalBytes

        if (hasTotalChanged) {
          lastObservedBytes = -1
          lastObservedProgress = 0
          lastEmittedPercent = 0
          lastEmittedBytes = -1
        }

        const hasByteGrowth =
          typeof normalizedTransferred === 'number' && normalizedTransferred > lastObservedBytes
        const hasPercentGrowth = normalizedProgress > lastObservedProgress
        if (hasByteGrowth || hasPercentGrowth || hasTotalChanged) {
          if (typeof normalizedTransferred === 'number') {
            lastObservedBytes = normalizedTransferred
          }
          if (hasPercentGrowth) {
            lastObservedProgress = normalizedProgress
          }
          armStallTimer()
        }

        const nextStatus: Partial<UpdateStatus> & Pick<UpdateStatus, 'state'> = {
          state: UPDATE_STATE.DOWNLOADING,
          downloadProgress: normalizedProgress,
          downloadedBytes: normalizedTransferred,
          totalBytes: normalizedTotal
        }
        const now = this._now()
        const elapsed = now - lastEmittedTime
        const hasVisibleStep =
          hasTotalChanged ||
          Math.floor(normalizedProgress) > Math.floor(lastEmittedPercent) ||
          (typeof normalizedTransferred === 'number' && normalizedTransferred !== lastEmittedBytes)
        const shouldEmit =
          hasTotalChanged ||
          (this._progressEmitIntervalMs === 0
            ? hasVisibleStep || normalizedProgress >= 100
            : elapsed >= this._progressEmitIntervalMs && (hasVisibleStep || normalizedProgress >= 100))

        if (shouldEmit) {
          lastEmittedPercent = normalizedProgress
          if (typeof normalizedTransferred === 'number') {
            lastEmittedBytes = normalizedTransferred
          }
          lastEmittedTime = now
          this._setStatus(nextStatus)
        } else {
          this._status = {
            ...this._status,
            ...nextStatus
          }
        }
      })

      clearStallTimer()

      if (attempt !== this._downloadAttempt || this._status.state !== UPDATE_STATE.DOWNLOADING) {
        return this.status
      }
      this._setStatus({
        state: UPDATE_STATE.READY,
        downloadProgress: 100,
        errorCode: undefined,
        errorMessage: undefined
      })
      return this.status
    } catch (error) {
      clearStallTimer()
      if (attempt !== this._downloadAttempt) return this.status

      const errorMessage = error instanceof Error ? error.message : String(error)
      const errorCode: UpdateErrorCode = isUpdateVerificationError(error)
        ? 'VERIFICATION_ERROR'
        : isUpdateCancellationError(error)
          ? 'DOWNLOAD_CANCELLED'
          : 'DOWNLOAD_ERROR'
      log.warn(`Update ${errorCode}: ${errorMessage}`)
      this._setStatus({
        state: UPDATE_STATE.ERROR_RECOVERABLE,
        errorCode,
        errorMessage
      })
      return this.status
    }
  }

  private async _cancel(): Promise<UpdateStatus> {
    this._downloadAttempt += 1
    const provider = this._provider
    if (!provider?.cancelDownload) return this.status

    try {
      await provider.cancelDownload()
      this._setStatus({
        state: UPDATE_STATE.ERROR_RECOVERABLE,
        errorCode: 'DOWNLOAD_CANCELLED',
        errorMessage: 'Update download cancelled'
      })
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      log.warn(`Unable to cancel update download: ${errorMessage}`)
      this._setStatus({
        state: UPDATE_STATE.ERROR_RECOVERABLE,
        errorCode: 'DOWNLOAD_ERROR',
        errorMessage
      })
    }

    return this.status
  }

  private _restart(): Promise<boolean> {
    const provider = this._provider
    if (!provider) return Promise.resolve(false)

    return (async() => {
      try {
        const approved = await this._prepareRestart()
        if (!approved) {
          this._setStatus({ state: UPDATE_STATE.READY })
          return false
        }

        this._setStatus({
          state: UPDATE_STATE.INSTALLING,
          errorCode: undefined,
          errorMessage: undefined
        })
        await provider.quitAndInstall()
        return true
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        log.warn(`Update install aborted: ${errorMessage}`)
        this._setStatus({
          state: UPDATE_STATE.ERROR_RECOVERABLE,
          errorCode: 'INSTALL_ERROR',
          errorMessage
        })
        return false
      }
    })()
  }

  private _setNoUpdate(source: UpdateCheckSource): UpdateStatus {
    this._latestRelease = undefined
    this._setStatus({
      state: UPDATE_STATE.NO_UPDATE,
      checkSource: source,
      latestVersion: undefined,
      releaseUrl: undefined,
      inAppInstallSupported: undefined,
      installRestriction: undefined,
      installRestrictionMessage: undefined,
      downloadProgress: undefined,
      errorCode: undefined,
      errorMessage: undefined
    })
    return this.status
  }

  private _recordSuccessfulCheck(): void {
    try {
      this._store.set(this._now())
    } catch (error) {
      log.warn(`Unable to persist update check timestamp: ${String(error)}`)
    }
  }

  private _isWithinBackgroundCacheWindow(): boolean {
    try {
      const lastSuccessfulCheck = this._store.get()
      if (typeof lastSuccessfulCheck !== 'number' || !Number.isFinite(lastSuccessfulCheck)) {
        return false
      }
      const elapsed = this._now() - lastSuccessfulCheck
      return elapsed >= 0 && elapsed < UPDATE_CHECK_INTERVAL
    } catch (error) {
      log.warn(`Unable to read update check timestamp: ${String(error)}`)
      return false
    }
  }

  private _setStatus(
    patch: Partial<UpdateStatus> & Pick<UpdateStatus, 'state'>
  ): void {
    this._status = {
      ...this._status,
      ...patch
    }
    try {
      this._onStatusChanged?.(this.status)
    } catch (error) {
      log.warn(`Update status observer failed: ${String(error)}`)
    }
  }
}
