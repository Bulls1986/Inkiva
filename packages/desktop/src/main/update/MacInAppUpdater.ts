import { execFile as execFileCb, spawn as spawnCb } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import log from 'electron-log'
import type { UpdateProgressInfo } from '../../shared/types/update'
import {
  fetchWithValidatedRedirects,
  getRawFsModule,
  tryPrepareMacDeltaUpdate,
  verifySha256Hex,
  type MacDeltaArch
} from './MacDeltaUpdater'
import { isUpdateCancellationError } from './release'

const execFileAsync = promisify(execFileCb)

const ALLOWED_UPDATE_DOWNLOAD_HOSTS = new Set([
  'dl.inkiva.net',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
])

export const DETACHED_APPLY_SCRIPT = `#!/bin/sh
set -eu
trap 'rm -f "$0"' EXIT
PARENT_PID="$1"
TARGET_APP="$2"
STAGED_APP="$3"
BACKUP_APP="$4"
STAGING_DIR="$5"

WAIT_COUNT=0
while kill -0 "$PARENT_PID" 2>/dev/null; do
  WAIT_COUNT=$((WAIT_COUNT + 1))
  if [ "$WAIT_COUNT" -ge 300 ]; then
    rm -rf "$STAGING_DIR" 2>/dev/null || true
    exit 1
  fi
  sleep 0.1
done

restore_backup() {
  # If the target is occupied, mv could nest the backup inside another bundle.
  [ ! -e "$TARGET_APP" ] && [ ! -L "$TARGET_APP" ] &&
    mv "$BACKUP_APP" "$TARGET_APP"
}

mv "$TARGET_APP" "$BACKUP_APP"
if ! mv "$STAGED_APP" "$TARGET_APP"; then
  if restore_backup; then
    rm -rf "$STAGING_DIR" 2>/dev/null || true
  fi
  exit 1
fi

if ! open -n "$TARGET_APP"; then
  if mv "$TARGET_APP" "$STAGED_APP" && restore_backup; then
    rm -rf "$STAGING_DIR" 2>/dev/null || true
    open -n "$TARGET_APP" || true
  fi
  exit 1
fi

rm -rf "$STAGING_DIR" 2>/dev/null || true
`

export interface GitHubReleaseAssetLike {
  name?: string
  browser_download_url?: string
}

export interface ResolvedMacReleaseAssets {
  zipName: string
  zipUrl: string
  checksumsName: string
  checksumsUrl: string
  arch?: MacDeltaArch
  deltaManifestName?: string
  deltaManifestUrl?: string
  deltaZipName?: string
  deltaZipUrl?: string
}

export interface PreparedMacUpdate {
  version: string
  targetAppPath: string
  stagedAppPath: string
  backupAppPath: string
  stagingDir: string
}

export interface FetchResponseLike {
  ok: boolean
  status: number
  url?: string
  headers?: { get(name: string): string | null }
  body?: unknown
  text?(): Promise<string>
}

export interface MacInAppUpdaterDeps {
  fetchImpl?: (input: string, init?: RequestInit) => Promise<FetchResponseLike>
  execFileImpl?: (file: string, args: string[], options?: { shell?: boolean }) => Promise<{
    stdout: string
    stderr: string
  }>
  spawnImpl?: typeof spawnCb
  tmpDir?: () => string
  pid?: () => number
}

export const assertAllowedDownloadUrl = (rawUrl: string): URL => {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw Object.assign(new Error(`Invalid update download URL: ${rawUrl}`), {
      code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
    })
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error(`Insecure update download protocol: ${parsed.protocol}`), {
      code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
    })
  }
  const hostname = parsed.hostname.toLowerCase()
  if (!ALLOWED_UPDATE_DOWNLOAD_HOSTS.has(hostname)) {
    throw Object.assign(new Error(`Disallowed update download host: ${hostname}`), {
      code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
    })
  }
  return parsed
}

export const resolveMacReleaseAssets = (
  assets: readonly GitHubReleaseAssetLike[],
  arch: string,
  version: string
): ResolvedMacReleaseAssets => {
  const normalizedArch = arch === 'arm64' ? 'arm64' : 'x64'
  const expectedZipName = `inkiva-mac-${normalizedArch}-${version}.zip`
  const zipAsset = assets.find((asset) => asset.name === expectedZipName)
  const checksumsAsset = assets.find((asset) => asset.name === 'SHA256SUMS.txt')

  if (!zipAsset?.browser_download_url) {
    throw Object.assign(new Error(`Missing macOS release archive asset: ${expectedZipName}`), {
      code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
    })
  }
  if (!checksumsAsset?.browser_download_url) {
    throw Object.assign(new Error('Missing SHA256SUMS.txt release asset'), {
      code: 'ERR_UPDATER_NO_CHECKSUM'
    })
  }

  assertAllowedDownloadUrl(zipAsset.browser_download_url)
  assertAllowedDownloadUrl(checksumsAsset.browser_download_url)

  const expectedDeltaManifestName = `inkiva-mac-${normalizedArch}-${version}-delta.json`
  const expectedDeltaZipName = `inkiva-mac-${normalizedArch}-${version}-delta.zip`
  const deltaManifestAsset = assets.find((asset) => asset.name === expectedDeltaManifestName)
  const deltaZipAsset = assets.find((asset) => asset.name === expectedDeltaZipName)

  let deltaFields: Pick<
    ResolvedMacReleaseAssets,
    'deltaManifestName' | 'deltaManifestUrl' | 'deltaZipName' | 'deltaZipUrl'
  > = {}
  if (deltaManifestAsset?.browser_download_url && deltaZipAsset?.browser_download_url) {
    try {
      assertAllowedDownloadUrl(deltaManifestAsset.browser_download_url)
      assertAllowedDownloadUrl(deltaZipAsset.browser_download_url)
      deltaFields = {
        deltaManifestName: expectedDeltaManifestName,
        deltaManifestUrl: deltaManifestAsset.browser_download_url,
        deltaZipName: expectedDeltaZipName,
        deltaZipUrl: deltaZipAsset.browser_download_url
      }
    } catch (error) {
      log.warn(
        `Ignoring macOS delta assets with disallowed URL; falling back to full archive: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  return {
    zipName: expectedZipName,
    zipUrl: zipAsset.browser_download_url,
    checksumsName: 'SHA256SUMS.txt',
    checksumsUrl: checksumsAsset.browser_download_url,
    arch: normalizedArch,
    ...deltaFields
  }
}

export const parseSha256Sums = (content: string, targetFilename: string): string | null => {
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match = trimmed.match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
    if (!match) continue
    if (match[2].trim() === targetFilename) {
      return match[1].toLowerCase()
    }
  }
  return null
}

const extractShortVersionFromPlistXml = (xml: string): string | null => {
  const match = xml.match(
    /<key>\s*CFBundleShortVersionString\s*<\/key>\s*<string>\s*([^<\s]+)\s*<\/string>/
  )
  return match ? match[1].trim() : null
}

const isReadableStream = (
  body: unknown
): body is {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>
    cancel?(reason?: unknown): Promise<void>
  }
} => Boolean(body) && typeof (body as { getReader?: unknown }).getReader === 'function'

const isAsyncIterable = (body: unknown): body is AsyncIterable<Uint8Array> =>
  Boolean(body) && typeof (body as Record<symbol, unknown>)[Symbol.asyncIterator] === 'function'

export class MacInAppUpdater {
  private readonly _fetch: (input: string, init?: RequestInit) => Promise<FetchResponseLike>
  private readonly _execFile: (
    file: string,
    args: string[],
    options?: { shell?: boolean }
  ) => Promise<{ stdout: string; stderr: string }>

  private readonly _spawn: typeof spawnCb
  private readonly _tmpDir: () => string
  private readonly _pid: () => number
  private _abortController: AbortController | null = null
  private _activeWorkDir: string | null = null
  private _activeStagingDir: string | null = null
  private _prepared: PreparedMacUpdate | null = null

  constructor(deps: MacInAppUpdaterDeps = {}) {
    this._fetch = deps.fetchImpl ?? ((input, init) => fetch(input, init) as Promise<FetchResponseLike>)
    this._execFile =
      deps.execFileImpl ??
      ((file, args, options) => execFileAsync(file, args, { ...options, shell: false }))
    this._spawn = deps.spawnImpl ?? spawnCb
    this._tmpDir = deps.tmpDir ?? os.tmpdir
    this._pid = deps.pid ?? (() => process.pid)
  }

  get preparedUpdate(): PreparedMacUpdate | null {
    return this._prepared
  }

  async prepareUpdate(params: {
    version: string
    assets: ResolvedMacReleaseAssets
    targetAppPath: string
    onProgress: (percent: number, info?: UpdateProgressInfo) => void
  }): Promise<PreparedMacUpdate> {
    const fs = getRawFsModule().promises
    const { version, assets, targetAppPath, onProgress } = params
    assertAllowedDownloadUrl(assets.zipUrl)
    assertAllowedDownloadUrl(assets.checksumsUrl)

    await this.cleanupPrepared()

    const rand = randomBytes(6).toString('hex')
    const workDir = path.posix.join(this._tmpDir(), `inkiva-mac-update-${version}-${rand}`)
    const stagingDir = path.posix.join(
      path.posix.dirname(targetAppPath),
      `.inkiva-update-staging-${this._pid()}-${rand}`
    )
    const zipPath = path.posix.join(workDir, assets.zipName)

    const abortController = new AbortController()
    this._abortController = abortController
    this._activeWorkDir = workDir
    this._activeStagingDir = stagingDir

    try {
      const hasDeltaAssets = Boolean(
        assets.deltaManifestName &&
          assets.deltaManifestUrl &&
          assets.deltaZipName &&
          assets.deltaZipUrl
      )

      if (
        hasDeltaAssets &&
        assets.deltaManifestName &&
        assets.deltaManifestUrl &&
        assets.deltaZipName &&
        assets.deltaZipUrl
      ) {
        try {
          const deltaResult = await tryPrepareMacDeltaUpdate({
            version,
            arch: assets.arch ?? (process.arch === 'arm64' ? 'arm64' : 'x64'),
            targetAppPath,
            workDir,
            stagingDir,
            deltaManifestName: assets.deltaManifestName,
            deltaManifestUrl: assets.deltaManifestUrl,
            deltaZipName: assets.deltaZipName,
            deltaZipUrl: assets.deltaZipUrl,
            checksumsUrl: assets.checksumsUrl,
            signal: abortController.signal,
            onProgress,
            fetchImpl: this._fetch,
            execFileImpl: this._execFile,
            assertAllowedDownloadUrl,
            parseSha256Sums,
            downloadAndHash: (url, destPath, sig, cb) => this.downloadAndHash(url, destPath, sig, cb),
            verifyStagedAppBundle: (dir, ver) => this.verifyStagedAppBundle(dir, ver)
          })

          await fs.rm(workDir, { recursive: true, force: true })
          this._activeWorkDir = null
          this._prepared = deltaResult.prepared
          return deltaResult.prepared
        } catch (deltaError) {
          if (abortController.signal.aborted || isUpdateCancellationError(deltaError)) {
            throw deltaError
          }
          log.warn(
            `macOS delta update fell back to full archive: ${
              deltaError instanceof Error ? deltaError.message : String(deltaError)
            }`
          )
          await fs.rm(workDir, { recursive: true, force: true }).catch(() => {})
          await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
        }
      }

      await fs.mkdir(workDir, { recursive: true, mode: 0o700 })
      const actualSha256 = await this.downloadAndHash(
        assets.zipUrl,
        zipPath,
        abortController.signal,
        onProgress
      )

      let checksumsText: string
      {
        const checksumsResponse = await fetchWithValidatedRedirects(
          this._fetch,
          assets.checksumsUrl,
          {
            signal: abortController.signal,
            assertAllowedDownloadUrl
          }
        )
        if (!checksumsResponse.ok) {
          throw new Error(`Failed to fetch SHA256SUMS.txt: HTTP ${checksumsResponse.status}`)
        }
        if (typeof checksumsResponse.text !== 'function') {
          throw new Error('Invalid SHA256SUMS.txt response')
        }
        checksumsText = await checksumsResponse.text()
      }
      const expectedSha256 = parseSha256Sums(checksumsText, assets.zipName)

      if (!expectedSha256 || !verifySha256Hex(actualSha256, expectedSha256)) {
        await fs.rm(workDir, { recursive: true, force: true })
        throw Object.assign(
          new Error(`SHA-256 verification failed for ${assets.zipName}`),
          { code: 'ERR_CHECKSUM_MISMATCH' }
        )
      }

      await fs.mkdir(stagingDir, { recursive: true })
      await this._execFile('ditto', ['-xk', zipPath, stagingDir], { shell: false })

      const stagedAppPath = await this.verifyStagedAppBundle(stagingDir, version)
      const backupAppPath = path.posix.join(stagingDir, `${path.posix.basename(targetAppPath)}.backup`)

      await fs.rm(workDir, { recursive: true, force: true })
      this._activeWorkDir = null

      const prepared: PreparedMacUpdate = {
        version,
        targetAppPath,
        stagedAppPath,
        backupAppPath,
        stagingDir
      }
      this._prepared = prepared
      return prepared
    } catch (error) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {})
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
      this._activeWorkDir = null
      this._activeStagingDir = null
      this._prepared = null
      throw error
    } finally {
      this._abortController = null
    }
  }

  async cancel(): Promise<void> {
    const fs = getRawFsModule().promises
    if (this._abortController) {
      this._abortController.abort()
    }
    if (this._activeWorkDir) {
      await fs.rm(this._activeWorkDir, { recursive: true, force: true }).catch(() => {})
      this._activeWorkDir = null
    }
    if (this._activeStagingDir) {
      await fs.rm(this._activeStagingDir, { recursive: true, force: true }).catch(() => {})
      this._activeStagingDir = null
    }
    this._prepared = null
  }

  async applyAndRelaunch(): Promise<void> {
    const fs = getRawFsModule().promises
    const prepared = this._prepared
    if (!prepared) {
      throw new Error('No staged macOS update is ready to install')
    }

    const rand = randomBytes(6).toString('hex')
    const scriptPath = path.posix.join(this._tmpDir(), `inkiva-mac-apply-${this._pid()}-${rand}.sh`)
    await fs.writeFile(scriptPath, DETACHED_APPLY_SCRIPT, { encoding: 'utf8', mode: 0o700 })

    try {
      const child = this._spawn(
        '/bin/sh',
        [
          scriptPath,
          String(this._pid()),
          prepared.targetAppPath,
          prepared.stagedAppPath,
          prepared.backupAppPath,
          prepared.stagingDir
        ],
        {
          detached: true,
          stdio: 'ignore'
        }
      )
      await once(child, 'spawn')
      child.unref()
    } catch (error) {
      await fs.rm(scriptPath, { force: true }).catch(() => {})
      throw error
    }
  }

  private async cleanupPrepared(): Promise<void> {
    const fs = getRawFsModule().promises
    if (this._activeWorkDir) {
      await fs.rm(this._activeWorkDir, { recursive: true, force: true }).catch(() => {})
      this._activeWorkDir = null
    }
    if (this._activeStagingDir) {
      await fs.rm(this._activeStagingDir, { recursive: true, force: true }).catch(() => {})
      this._activeStagingDir = null
    }
    this._prepared = null
  }

  private async downloadAndHash(
    url: string,
    destPath: string,
    signal: AbortSignal,
    onProgress: (percent: number, info?: UpdateProgressInfo) => void
  ): Promise<string> {
    if (signal.aborted) {
      throw Object.assign(new Error('Download cancelled'), { code: 'ERR_CANCELLED' })
    }
    const response = await fetchWithValidatedRedirects(this._fetch, url, {
      signal,
      assertAllowedDownloadUrl
    })
    if (!response.ok || !response.body) {
      throw new Error(`Failed to download macOS update archive: HTTP ${response.status}`)
    }

    const totalHeader = response.headers?.get('content-length')
    const totalBytes = totalHeader ? Number.parseInt(totalHeader, 10) : Number.NaN
    const hasTotal = Number.isFinite(totalBytes) && totalBytes > 0

    const hash = createHash('sha256')
    const writer = getRawFsModule().createWriteStream(destPath)
    let transferred = 0

    const writeChunk = async(chunk: Uint8Array): Promise<void> => {
      if (signal.aborted) {
        throw Object.assign(new Error('Download cancelled'), { code: 'ERR_CANCELLED' })
      }
      hash.update(chunk)
      transferred += chunk.byteLength
      if (!writer.write(chunk)) {
        await new Promise<void>((resolve, reject) => {
          writer.once('drain', resolve)
          writer.once('error', reject)
        })
      }
      const percent = hasTotal ? Math.min(99, Math.round((transferred / totalBytes) * 100)) : 0
      onProgress(percent, {
        percent,
        transferred,
        ...(hasTotal ? { total: totalBytes } : {})
      })
    }

    try {
      if (isReadableStream(response.body)) {
        const reader = response.body.getReader()
        const onAbort = (): void => {
          void reader.cancel?.().catch(() => {})
        }
        signal.addEventListener('abort', onAbort, { once: true })
        try {
          while (true) {
            if (signal.aborted) {
              throw Object.assign(new Error('Download cancelled'), { code: 'ERR_CANCELLED' })
            }
            const { done, value } = await reader.read()
            if (done) break
            if (value) await writeChunk(value)
          }
        } finally {
          signal.removeEventListener('abort', onAbort)
        }
      } else if (isAsyncIterable(response.body)) {
        for await (const chunk of response.body) {
          await writeChunk(chunk)
        }
      } else {
        throw new Error('Unsupported response body stream')
      }

      await new Promise<void>((resolve, reject) => {
        writer.end((err?: Error | null) => (err ? reject(err) : resolve()))
      })
      onProgress(100, {
        percent: 100,
        transferred,
        ...(hasTotal ? { total: totalBytes } : { total: transferred })
      })
      return hash.digest('hex')
    } catch (error) {
      writer.destroy()
      throw error
    }
  }

  private async verifyStagedAppBundle(stagingDir: string, expectedVersion: string): Promise<string> {
    const { constants, promises: fs } = getRawFsModule()
    const entries = await fs.readdir(stagingDir, { withFileTypes: true })
    const appBundles = entries.filter((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
    if (appBundles.length !== 1 || appBundles[0].name !== 'Inkiva.app') {
      throw new Error(
        `Staged macOS archive must contain exactly Inkiva.app, found: ${appBundles.map((e) => e.name).join(', ')}`
      )
    }

    const stagedAppPath = path.posix.join(stagingDir, 'Inkiva.app')
    const infoPlistPath = path.posix.join(stagedAppPath, 'Contents', 'Info.plist')
    const executablePath = path.posix.join(stagedAppPath, 'Contents', 'MacOS', 'Inkiva')

    const execStat = await fs.stat(executablePath).catch(() => null)
    if (!execStat || !execStat.isFile()) {
      throw new Error('Staged Inkiva.app is missing Contents/MacOS/Inkiva executable')
    }
    await fs.access(executablePath, constants.X_OK).catch(() => {
      throw new Error('Staged Contents/MacOS/Inkiva is not executable')
    })

    const plistRaw = await fs.readFile(infoPlistPath, 'utf8')
    let plistVersion = extractShortVersionFromPlistXml(plistRaw)

    if (!plistVersion) {
      const { stdout } = await this._execFile('plutil', ['-convert', 'json', '-o', '-', infoPlistPath], {
        shell: false
      })
      const parsed = JSON.parse(stdout) as { CFBundleShortVersionString?: unknown }
      if (typeof parsed.CFBundleShortVersionString === 'string') {
        plistVersion = parsed.CFBundleShortVersionString.trim()
      }
    }

    if (plistVersion !== expectedVersion) {
      throw new Error(
        `Staged Info.plist version (${plistVersion ?? 'unknown'}) does not match expected release (${expectedVersion})`
      )
    }

    return stagedAppPath
  }
}
