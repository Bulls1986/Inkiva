import { app, shell } from 'electron'
import log from 'electron-log'
import {
  MacInAppUpdater,
  resolveMacReleaseAssets,
  type FetchResponseLike,
  type ResolvedMacReleaseAssets
} from './MacInAppUpdater'
import {
  checkMacInAppUpdateEnvironment,
  type MacUpdateEnvironmentFsDeps
} from './MacUpdateEnvironment'
import { isStableVersion } from './release'
import { findMacZipEntryForArch, parseUpdateMetadata } from './releaseMetadata'
import type {
  MacUpdateRestriction,
  ReleaseCandidate,
  UpdateCheckResult,
  UpdateProgressInfo,
  UpdateProvider
} from './types'

export const PRIMARY_MAC_METADATA_URL = 'https://dl.inkiva.net/releases/latest/latest-mac.yml'
export const FALLBACK_MAC_METADATA_URL =
  'https://github.com/Bulls1986/Inkiva/releases/latest/download/latest-mac.yml'
const PRIMARY_ASSET_BASE = 'https://dl.inkiva.net/releases'
const FALLBACK_ASSET_BASE = 'https://github.com/Bulls1986/Inkiva/releases/download'
export const OFFICIAL_RELEASES_PAGE_URL = 'https://github.com/Bulls1986/Inkiva/releases/latest'
const ALLOWED_RELEASE_PATH_PREFIX = '/Bulls1986/Inkiva/releases/'
const METADATA_FETCH_TIMEOUT_MS = 15_000

export const isAllowedReleaseUrl = (rawUrl: unknown): rawUrl is string => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  try {
    const parsed = new URL(rawUrl)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      parsed.pathname.startsWith(ALLOWED_RELEASE_PATH_PREFIX)
    )
  } catch {
    return false
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<FetchResponseLike>

export interface MacReleaseCheckerOptions {
  fetchImpl?: FetchLike
  execPath?: string
  arch?: string
  fsDeps?: MacUpdateEnvironmentFsDeps
  inAppUpdater?: MacInAppUpdater
  quitApp?: () => void
}

const createHttpStatusError = (status: number, url: string): Error => {
  const err = new Error(`Update metadata request failed with HTTP ${status} (${url})`) as Error & {
    statusCode: number
    code: string
  }
  err.statusCode = status
  if (status === 403 || status === 429) {
    err.code = 'RATE_LIMITED'
  } else if (status >= 500) {
    err.code = 'SERVER_ERROR'
  } else {
    err.code = 'NETWORK_ERROR'
  }
  return err
}

const shouldFallbackFromPrimary = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return true
  const candidate = error as { statusCode?: unknown; code?: unknown; name?: unknown }
  if (typeof candidate.statusCode === 'number') {
    return candidate.statusCode >= 500 || candidate.statusCode === 429
  }
  if (candidate.code === 'ERR_UPDATER_INVALID_UPDATE_INFO') return false
  return true
}

const createTimeoutSignal = (): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(METADATA_FETCH_TIMEOUT_MS)
  }
  return undefined
}

const buildReleaseTagUrl = (version: string): string =>
  `https://github.com/Bulls1986/Inkiva/releases/tag/v${encodeURIComponent(version)}`

export class MacReleaseChecker implements UpdateProvider {
  readonly autoDownload = false
  readonly supportsBackgroundAutoDownload = false
  private readonly _fetch: FetchLike
  private readonly _execPath: string
  private readonly _arch: string
  private readonly _fsDeps?: MacUpdateEnvironmentFsDeps
  private readonly _updater: MacInAppUpdater
  private readonly _quitApp: () => void
  private _latestVersion: string | undefined
  private _latestAssets: ResolvedMacReleaseAssets | undefined
  private _assetResolutionError: Error | undefined

  constructor(fetchImplOrOptions: FetchLike | MacReleaseCheckerOptions = fetch) {
    if (typeof fetchImplOrOptions === 'function') {
      this._fetch = fetchImplOrOptions
      this._execPath = process.execPath
      this._arch = process.arch
      this._updater = new MacInAppUpdater({ fetchImpl: fetchImplOrOptions })
      this._quitApp = () => app.quit()
    } else {
      this._fetch =
        fetchImplOrOptions.fetchImpl ??
        ((input, init) => fetch(input, init) as Promise<FetchResponseLike>)
      this._execPath = fetchImplOrOptions.execPath ?? process.execPath
      this._arch = fetchImplOrOptions.arch ?? process.arch
      this._fsDeps = fetchImplOrOptions.fsDeps
      this._updater =
        fetchImplOrOptions.inAppUpdater ?? new MacInAppUpdater({ fetchImpl: this._fetch })
      this._quitApp = fetchImplOrOptions.quitApp ?? (() => app.quit())
    }
  }

  private async _fetchMetadataFrom(
    url: string
  ): Promise<{ yamlText: string } | { notFound: true }> {
    const signal = createTimeoutSignal()
    const response = await this._fetch(url, {
      headers: {
        Accept: 'text/yaml, text/plain, */*',
        'Cache-Control': 'no-cache'
      },
      ...(signal ? { signal } : {})
    })
    if (response.status === 404) return { notFound: true }
    if (!response.ok) {
      throw createHttpStatusError(response.status, url)
    }
    if (typeof response.text !== 'function') {
      throw Object.assign(new Error(`Invalid update metadata response from ${url}`), {
        code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
      })
    }
    return { yamlText: await response.text() }
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    let sourceBase = PRIMARY_ASSET_BASE
    let metadataResult: { yamlText: string } | { notFound: true }

    try {
      metadataResult = await this._fetchMetadataFrom(PRIMARY_MAC_METADATA_URL)
    } catch (primaryError) {
      if (!shouldFallbackFromPrimary(primaryError)) {
        throw primaryError
      }
      log.warn(
        `Primary macOS update metadata fetch failed; falling back to static GitHub download: ${
          primaryError instanceof Error ? primaryError.message : String(primaryError)
        }`
      )
      sourceBase = FALLBACK_ASSET_BASE
      metadataResult = await this._fetchMetadataFrom(FALLBACK_MAC_METADATA_URL)
    }

    if ('notFound' in metadataResult) return { candidates: [] }

    const metadata = parseUpdateMetadata('latest-mac.yml', metadataResult.yamlText)
    const version = metadata.version.replace(/^v/, '')
    if (!isStableVersion(version)) return { candidates: [] }

    this._latestVersion = version
    this._latestAssets = undefined
    this._assetResolutionError = undefined

    const zipEntry = findMacZipEntryForArch(metadata, this._arch)
    if (!zipEntry) {
      this._assetResolutionError = Object.assign(
        new Error(`latest-mac.yml does not list an archive for macOS ${this._arch} (${version})`),
        { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }
      )
      log.warn(
        `macOS release metadata missing archive for ${this._arch}; keeping release available for manual download`
      )
    } else {
      const normalizedArch = this._arch === 'arm64' ? 'arm64' : 'x64'
      const base = `${sourceBase}/v${version}`
      try {
        this._latestAssets = resolveMacReleaseAssets(
          [
            { name: zipEntry.url, browser_download_url: `${base}/${zipEntry.url}` },
            { name: 'SHA256SUMS.txt', browser_download_url: `${base}/SHA256SUMS.txt` },
            {
              name: `inkiva-mac-${normalizedArch}-${version}-delta.json`,
              browser_download_url: `${base}/inkiva-mac-${normalizedArch}-${version}-delta.json`
            },
            {
              name: `inkiva-mac-${normalizedArch}-${version}-delta.zip`,
              browser_download_url: `${base}/inkiva-mac-${normalizedArch}-${version}-delta.zip`
            }
          ],
          normalizedArch,
          version
        )
      } catch (error) {
        this._assetResolutionError = error instanceof Error ? error : new Error(String(error))
        log.warn(
          `macOS release asset resolution failed; keeping release available for manual download: ${this._assetResolutionError.message}`
        )
      }
    }

    const releaseUrl = buildReleaseTagUrl(version)
    const candidate: ReleaseCandidate = {
      tagName: `v${version}`,
      version,
      draft: false,
      prerelease: false,
      releaseUrl: isAllowedReleaseUrl(releaseUrl) ? releaseUrl : OFFICIAL_RELEASES_PAGE_URL
    }
    return { candidates: [candidate] }
  }

  async getInstallRestriction(): Promise<{ code: MacUpdateRestriction; message: string } | null> {
    const env = await checkMacInAppUpdateEnvironment(this._execPath, this._fsDeps)
    if (env.supported) return null
    return { code: env.restriction, message: env.message }
  }

  async downloadUpdate(
    onProgress: (progress: number, info?: UpdateProgressInfo) => void
  ): Promise<void> {
    const env = await checkMacInAppUpdateEnvironment(this._execPath, this._fsDeps)
    if (!env.supported) {
      throw Object.assign(new Error(env.message), { code: 'ENVIRONMENT_RESTRICTED' })
    }
    if (!this._latestVersion || !this._latestAssets) {
      if (this._assetResolutionError) {
        throw this._assetResolutionError
      }
      throw Object.assign(new Error('No resolved macOS release assets available for download'), {
        code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
      })
    }

    await this._updater.prepareUpdate({
      version: this._latestVersion,
      assets: this._latestAssets,
      targetAppPath: env.appBundlePath,
      onProgress
    })
  }

  async cancelDownload(): Promise<void> {
    await this._updater.cancel()
  }

  async quitAndInstall(): Promise<void> {
    if (!this._updater.preparedUpdate) return
    await this._updater.applyAndRelaunch()
    this._quitApp()
  }

  openRelease(url: string): Promise<void> {
    if (!isAllowedReleaseUrl(url)) {
      return Promise.reject(new Error(`Disallowed release URL: ${url}`))
    }
    return shell.openExternal(url)
  }
}
