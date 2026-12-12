import { shell } from 'electron'
import {
  MacInAppUpdater,
  resolveMacReleaseAssets,
  type FetchResponseLike,
  type GitHubReleaseAssetLike,
  type ResolvedMacReleaseAssets
} from './MacInAppUpdater'
import {
  checkMacInAppUpdateEnvironment,
  type MacUpdateEnvironmentFsDeps
} from './MacUpdateEnvironment'
import type {
  MacUpdateRestriction,
  ReleaseCandidate,
  UpdateCheckResult,
  UpdateProgressInfo,
  UpdateProvider
} from './types'

const LATEST_RELEASE_URL = 'https://api.github.com/repos/Bulls1986/Inkiva/releases/latest'

interface GitHubReleaseResponse {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  html_url?: string
  assets?: GitHubReleaseAssetLike[]
}

type FetchLike = (input: string, init?: RequestInit) => Promise<FetchResponseLike>

export interface MacReleaseCheckerOptions {
  fetchImpl?: FetchLike
  execPath?: string
  arch?: string
  fsDeps?: MacUpdateEnvironmentFsDeps
  inAppUpdater?: MacInAppUpdater
}

const isGitHubReleaseResponse = (
  value: unknown
): value is GitHubReleaseResponse & {
  tag_name: string
  draft: false
  prerelease: false
} => {
  if (!value || typeof value !== 'object') return false

  const release = value as GitHubReleaseResponse
  return (
    typeof release.tag_name === 'string' &&
    release.tag_name.trim().length > 0 &&
    release.draft === false &&
    release.prerelease === false
  )
}

export class MacReleaseChecker implements UpdateProvider {
  readonly autoDownload = false
  readonly supportsBackgroundAutoDownload = false
  private readonly _fetch: FetchLike
  private readonly _execPath: string
  private readonly _arch: string
  private readonly _fsDeps?: MacUpdateEnvironmentFsDeps
  private readonly _updater: MacInAppUpdater
  private _latestVersion: string | undefined
  private _latestAssets: ResolvedMacReleaseAssets | undefined

  constructor(fetchImplOrOptions: FetchLike | MacReleaseCheckerOptions = fetch) {
    if (typeof fetchImplOrOptions === 'function') {
      this._fetch = fetchImplOrOptions
      this._execPath = process.execPath
      this._arch = process.arch
      this._updater = new MacInAppUpdater({ fetchImpl: fetchImplOrOptions })
    } else {
      this._fetch =
        fetchImplOrOptions.fetchImpl ??
        ((input, init) => fetch(input, init) as Promise<FetchResponseLike>)
      this._execPath = fetchImplOrOptions.execPath ?? process.execPath
      this._arch = fetchImplOrOptions.arch ?? process.arch
      this._fsDeps = fetchImplOrOptions.fsDeps
      this._updater =
        fetchImplOrOptions.inAppUpdater ?? new MacInAppUpdater({ fetchImpl: this._fetch })
    }
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const response = await this._fetch(LATEST_RELEASE_URL, {
      headers: {
        Accept: 'application/vnd.github+json'
      }
    })
    // GitHub returns 404 when the repository has no published release yet.
    // This is the normal first-release state, not an update-check failure.
    if (response.status === 404) return { candidates: [] }
    if (!response.ok) {
      throw new Error(`GitHub releases request failed with HTTP ${response.status}`)
    }

    const release = await (response as unknown as { json(): Promise<unknown> }).json()
    // Keep the checker stable-only even if a proxy, mock, or future API shape
    // returns a draft/prerelease or incomplete object from /releases/latest.
    if (!isGitHubReleaseResponse(release)) return { candidates: [] }

    const version = release.tag_name.replace(/^v/, '')
    this._latestVersion = version
    this._latestAssets = Array.isArray(release.assets)
      ? resolveMacReleaseAssets(release.assets, this._arch, version)
      : undefined

    const candidate: ReleaseCandidate = {
      tagName: release.tag_name,
      draft: false,
      prerelease: false,
      releaseUrl: release.html_url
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

  quitAndInstall(): void {
    if (!this._updater.preparedUpdate) return
    void this._updater.applyAndRelaunch()
  }

  openRelease(url: string): Promise<void> {
    return shell.openExternal(url)
  }
}
