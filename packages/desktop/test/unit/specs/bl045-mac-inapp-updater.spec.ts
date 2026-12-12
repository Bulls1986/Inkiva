import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  assertAllowedDownloadUrl,
  DETACHED_APPLY_SCRIPT,
  MacInAppUpdater,
  resolveMacReleaseAssets
} from '../../../src/main/update/MacInAppUpdater'
import { MacReleaseChecker } from '../../../src/main/update/MacReleaseChecker'
import {
  checkMacInAppUpdateEnvironment,
  resolveMacAppBundlePath
} from '../../../src/main/update/MacUpdateEnvironment'
import { UpdateManager } from '../../../src/main/update/UpdateManager'
import { UPDATE_STATE } from '../../../src/shared/types/update'

vi.mock('electron', () => ({
  app: {
    quit: vi.fn()
  },
  shell: {
    openExternal: vi.fn(async() => {})
  }
}))

const sha256Hex = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex')

const makeReadableStream = (chunks: Buffer[], onRead?: () => void): ReadableStream<Uint8Array> => {
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onRead?.()
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(chunks[index++])
    }
  })
}

const createStagedBundle = async(stagingDir: string, version: string): Promise<void> => {
  const macOsDir = path.join(stagingDir, 'Inkiva.app', 'Contents', 'MacOS')
  const contentsDir = path.join(stagingDir, 'Inkiva.app', 'Contents')
  await fs.mkdir(macOsDir, { recursive: true })
  await fs.writeFile(path.join(macOsDir, 'Inkiva'), '#!/bin/sh\n', 'utf8')
  await fs.writeFile(
    path.join(contentsDir, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
</dict></plist>`,
    'utf8'
  )
}

describe('BL-045 macOS in-app updater core', () => {
  it('detects all 5 macOS environment restrictions and writable /Applications bundle', async() => {
    expect(resolveMacAppBundlePath('/usr/local/bin/inkiva')).toBeNull()
    expect(resolveMacAppBundlePath('/Applications/Inkiva.app/Contents/MacOS/Inkiva')).toBe(
      '/Applications/Inkiva.app'
    )

    const nonBundle = await checkMacInAppUpdateEnvironment('/usr/local/bin/inkiva')
    expect(nonBundle).toMatchObject({ supported: false, restriction: 'non-app-bundle' })

    const translocated = await checkMacInAppUpdateEnvironment(
      '/private/var/folders/xx/AppTranslocation/UUID/d/Inkiva.app/Contents/MacOS/Inkiva'
    )
    expect(translocated).toMatchObject({ supported: false, restriction: 'app-translocation' })

    const dmg = await checkMacInAppUpdateEnvironment(
      '/Volumes/Inkiva 0.12.0/Inkiva.app/Contents/MacOS/Inkiva'
    )
    expect(dmg).toMatchObject({ supported: false, restriction: 'dmg-mounted' })

    const erofs = await checkMacInAppUpdateEnvironment(
      '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      {
        writeFile: async() => {
          throw Object.assign(new Error('Read-only file system'), { code: 'EROFS' })
        },
        rm: async() => {}
      }
    )
    expect(erofs).toMatchObject({ supported: false, restriction: 'read-only-volume' })

    const eacces = await checkMacInAppUpdateEnvironment(
      '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      {
        writeFile: async() => {
          throw Object.assign(new Error('Permission denied'), { code: 'EACCES' })
        },
        rm: async() => {}
      }
    )
    expect(eacces).toMatchObject({ supported: false, restriction: 'not-writable' })

    const writable = await checkMacInAppUpdateEnvironment(
      '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      {
        writeFile: async() => {},
        rm: async() => {}
      }
    )
    expect(writable).toEqual({
      supported: true,
      appBundlePath: '/Applications/Inkiva.app',
      parentDir: '/Applications'
    })
  })

  it('prevents background auto-download and blocks restricted downloadUpdate with ENVIRONMENT_RESTRICTED', async() => {
    const fetchSpy = vi.fn(async() => ({
      ok: true,
      status: 200,
      json: async() => ({
        tag_name: 'v0.12.0',
        draft: false,
        prerelease: false,
        html_url: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0',
        assets: [
          {
            name: 'inkiva-mac-arm64-0.12.0.zip',
            browser_download_url:
              'https://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/inkiva-mac-arm64-0.12.0.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/SHA256SUMS.txt'
          }
        ]
      }),
      text: async() => ''
    }))

    const checker = new MacReleaseChecker({
      fetchImpl: fetchSpy,
      execPath: '/Volumes/Inkiva/Inkiva.app/Contents/MacOS/Inkiva',
      arch: 'arm64'
    })
    const manager = new UpdateManager({
      platform: 'darwin',
      currentVersion: '0.11.0',
      provider: checker,
      store: { get: () => undefined, set: () => {} }
    })

    const available = await manager.checkForUpdate('background')
    expect(available.state).toBe(UPDATE_STATE.AVAILABLE)
    expect(available.inAppInstallSupported).toBe(false)
    expect(available.installRestriction).toBe('dmg-mounted')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const downloadStatus = await manager.downloadUpdate()
    expect(downloadStatus.state).toBe(UPDATE_STATE.ERROR_RECOVERABLE)
    expect(downloadStatus.errorCode).toBe('ENVIRONMENT_RESTRICTED')
    // Must not start archive download when environment is restricted.
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('rejects non-HTTPS and non-GitHub download URLs', () => {
    expect(() =>
      assertAllowedDownloadUrl('http://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/a.zip')
    ).toThrow(/Insecure/)
    expect(() =>
      assertAllowedDownloadUrl('https://evil.example.com/inkiva-mac-arm64-0.12.0.zip')
    ).toThrow(/Disallowed/)
    expect(() =>
      resolveMacReleaseAssets(
        [
          {
            name: 'inkiva-mac-arm64-0.12.0.zip',
            browser_download_url: 'https://evil.example.com/a.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url: 'https://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/SHA256SUMS.txt'
          }
        ],
        'arm64',
        '0.12.0'
      )
    ).toThrow(/Disallowed/)
  })

  it('streams download with progress, cleans up on SHA-256 mismatch, and supports cancelDownload', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dl-test-'))
    const appDir = path.join(tmpRoot, 'Applications')
    const targetAppPath = path.join(appDir, 'Inkiva.app')
    await fs.mkdir(appDir, { recursive: true })

    try {
      const archiveBytes = Buffer.from('fake-zip-archive-bytes-for-sha256')
      const validHash = sha256Hex(archiveBytes)
      const assets = resolveMacReleaseAssets(
        [
          {
            name: 'inkiva-mac-arm64-0.12.0.zip',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.12.0.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt'
          }
        ],
        'arm64',
        '0.12.0'
      )

      // 1) Tampered checksum => deletes workDir and throws ERR_CHECKSUM_MISMATCH
      const badUpdater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async(url) => {
          if (url.endsWith('.zip')) {
            return {
              ok: true,
              status: 200,
              headers: { get: (k) => (k === 'content-length' ? String(archiveBytes.length) : null) },
              body: makeReadableStream([archiveBytes.subarray(0, 10), archiveBytes.subarray(10)]),
              text: async() => ''
            }
          }
          return {
            ok: true,
            status: 200,
            text: async() => `${'0'.repeat(64)}  inkiva-mac-arm64-0.12.0.zip\n`
          }
        },
        execFileImpl: async() => ({ stdout: '', stderr: '' })
      })

      await expect(
        badUpdater.prepareUpdate({
          version: '0.12.0',
          assets,
          targetAppPath,
          onProgress: () => {}
        })
      ).rejects.toMatchObject({ code: 'ERR_CHECKSUM_MISMATCH' })

      const entriesAfterFail = await fs.readdir(tmpRoot)
      expect(entriesAfterFail.filter((name) => name.startsWith('inkiva-mac-update-'))).toEqual([])

      // 2) Valid checksum + same-volume ditto staging + verification + progress
      const progressEvents: number[] = []
      const goodUpdater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async(url) => {
          if (url.endsWith('.zip')) {
            return {
              ok: true,
              status: 200,
              headers: { get: (k) => (k === 'content-length' ? String(archiveBytes.length) : null) },
              body: makeReadableStream([archiveBytes.subarray(0, 12), archiveBytes.subarray(12)]),
              text: async() => ''
            }
          }
          return {
            ok: true,
            status: 200,
            text: async() => `${validHash}  inkiva-mac-arm64-0.12.0.zip\n`
          }
        },
        execFileImpl: async(file, args) => {
          expect(file).toBe('ditto')
          expect(args[0]).toBe('-xk')
          const stagingDir = args[2]
          expect(path.dirname(stagingDir)).toBe(appDir)
          expect(path.basename(stagingDir)).toMatch(/^\.inkiva-update-staging-/)
          await createStagedBundle(stagingDir, '0.12.0')
          return { stdout: '', stderr: '' }
        }
      })

      const prepared = await goodUpdater.prepareUpdate({
        version: '0.12.0',
        assets,
        targetAppPath,
        onProgress: (percent) => progressEvents.push(percent)
      })
      expect(progressEvents[progressEvents.length - 1]).toBe(100)
      expect(path.dirname(prepared.stagingDir)).toBe(appDir)
      expect(prepared.stagedAppPath).toBe(path.join(prepared.stagingDir, 'Inkiva.app'))

      // 3) cancelDownload aborts and cleans workDir
      let markFetchStarted: () => void = () => {}
      const fetchStarted = new Promise<void>((resolve) => {
        markFetchStarted = resolve
      })
      const cancelUpdater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async(_url, init) => {
          markFetchStarted()
          return {
            ok: true,
            status: 200,
            headers: { get: () => '100' },
            body: new ReadableStream<Uint8Array>({
              pull(controller) {
                return new Promise((_resolve, reject) => {
                  controller.enqueue(Buffer.from('partial'))
                  if (init?.signal?.aborted) {
                    reject(Object.assign(new Error('Aborted'), { code: 'ERR_CANCELLED' }))
                    return
                  }
                  init?.signal?.addEventListener(
                    'abort',
                    () => reject(Object.assign(new Error('Aborted'), { code: 'ERR_CANCELLED' })),
                    { once: true }
                  )
                })
              }
            }),
            text: async() => ''
          }
        }
      })
      const pending = cancelUpdater
        .prepareUpdate({
          version: '0.12.0',
          assets,
          targetAppPath,
          onProgress: () => {}
        })
        .catch((err) => err)
      await fetchStarted
      await cancelUpdater.cancel()
      const cancelErr = await pending
      expect(cancelErr).toBeInstanceOf(Error)
      const entriesAfterCancel = await fs.readdir(tmpRoot)
      expect(entriesAfterCancel.filter((name) => name.startsWith('inkiva-mac-update-'))).toEqual([])
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('passes positional args without interpolation in detached apply script and rolls back on mv failure', async() => {
    expect(DETACHED_APPLY_SCRIPT).not.toContain('${')
    expect(DETACHED_APPLY_SCRIPT).toContain('PARENT_PID="$1"')
    expect(DETACHED_APPLY_SCRIPT).toContain('TARGET_APP="$2"')
    expect(DETACHED_APPLY_SCRIPT).toContain('STAGED_APP="$3"')
    expect(DETACHED_APPLY_SCRIPT).toContain('BACKUP_APP="$4"')
    expect(DETACHED_APPLY_SCRIPT).toContain('STAGING_DIR="$5"')

    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-apply-rollback-'))
    try {
      const targetApp = path.join(root, 'Inkiva.app')
      const stagingDir = path.join(root, '.inkiva-update-staging-1')
      const missingStagedApp = path.join(stagingDir, 'Missing.app')
      const backupApp = path.join(stagingDir, 'Inkiva.app.backup')
      const scriptPath = path.join(root, 'apply.sh')

      await fs.mkdir(path.join(targetApp, 'Contents'), { recursive: true })
      await fs.writeFile(path.join(targetApp, 'Contents', 'marker.txt'), 'old-version', 'utf8')
      await fs.mkdir(stagingDir, { recursive: true })
      await fs.writeFile(scriptPath, DETACHED_APPLY_SCRIPT, { encoding: 'utf8', mode: 0o700 })

      // Use a non-existent PID so wait loop exits immediately; second mv fails because missingStagedApp
      // does not exist, triggering rollback `mv "$BACKUP_APP" "$TARGET_APP"`.
      const res = spawnSync(
        '/bin/sh',
        [scriptPath, '999999', targetApp, missingStagedApp, backupApp, stagingDir],
        { encoding: 'utf8' }
      )
      expect(res.status).not.toBe(0)
      expect(await fs.readFile(path.join(targetApp, 'Contents', 'marker.txt'), 'utf8')).toBe(
        'old-version'
      )
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('contains zero xattr or spctl references across packages/desktop/src/main/update', async() => {
    const updateDir = path.resolve(__dirname, '../../../src/main/update')
    const files = await fs.readdir(updateDir)
    for (const file of files) {
      if (!file.endsWith('.ts')) continue
      const content = await fs.readFile(path.join(updateDir, file), 'utf8')
      expect(content).not.toMatch(/\bxattr\b/i)
      expect(content).not.toMatch(/\bspctl\b/i)
    }
  })

  it('calls quitApp after applyAndRelaunch succeeds and maps async install failures to INSTALL_ERROR without quitting', async() => {
    const createReadyManager = (applyAndRelaunchImpl: () => Promise<void>) => {
      const quitApp = vi.fn()
      const fakeUpdater = {
        preparedUpdate: {
          version: '0.12.0',
          targetAppPath: '/Applications/Inkiva.app',
          stagedAppPath: '/Applications/.inkiva-update-staging-1/Inkiva.app',
          backupAppPath: '/Applications/.inkiva-update-staging-1/Inkiva.app.backup',
          stagingDir: '/Applications/.inkiva-update-staging-1'
        },
        prepareUpdate: vi.fn(async() => fakeUpdater.preparedUpdate),
        cancel: vi.fn(async() => {}),
        applyAndRelaunch: vi.fn(applyAndRelaunchImpl)
      }
      const provider = new MacReleaseChecker({
        execPath: '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
        arch: 'arm64',
        fsDeps: {
          writeFile: async() => {},
          rm: async() => {}
        },
        inAppUpdater: fakeUpdater as unknown as MacInAppUpdater,
        quitApp,
        fetchImpl: async() => ({
          ok: true,
          status: 200,
          json: async() => ({
            tag_name: 'v0.12.0',
            draft: false,
            prerelease: false,
            html_url: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0',
            assets: [
              {
                name: 'inkiva-mac-arm64-0.12.0.zip',
                browser_download_url:
                  'https://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/inkiva-mac-arm64-0.12.0.zip'
              },
              {
                name: 'SHA256SUMS.txt',
                browser_download_url:
                  'https://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/SHA256SUMS.txt'
              }
            ]
          })
        })
      })
      const manager = new UpdateManager({
        platform: 'darwin',
        currentVersion: '0.11.0',
        provider,
        store: { get: () => undefined, set: () => {} },
        prepareRestart: async() => true
      })
      return { manager, fakeUpdater, quitApp }
    }

    const okCtx = createReadyManager(async() => {})
    await okCtx.manager.checkForUpdate('manual')
    await okCtx.manager.downloadUpdate()
    expect(okCtx.manager.status.state).toBe(UPDATE_STATE.READY)
    await expect(okCtx.manager.requestRestart()).resolves.toBe(true)
    expect(okCtx.fakeUpdater.applyAndRelaunch).toHaveBeenCalledTimes(1)
    expect(okCtx.quitApp).toHaveBeenCalledTimes(1)

    const failCtx = createReadyManager(async() => {
      throw new Error('detached spawn EACCES')
    })
    await failCtx.manager.checkForUpdate('manual')
    await failCtx.manager.downloadUpdate()
    await expect(failCtx.manager.requestRestart()).resolves.toBe(false)
    expect(failCtx.manager.status).toMatchObject({
      state: UPDATE_STATE.ERROR_RECOVERABLE,
      errorCode: 'INSTALL_ERROR',
      errorMessage: 'detached spawn EACCES'
    })
    expect(failCtx.quitApp).not.toHaveBeenCalled()
  })

  it('keeps release AVAILABLE for manual fallback when release assets are incomplete and defers error to downloadUpdate', async() => {
    const provider = new MacReleaseChecker({
      execPath: '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      arch: 'arm64',
      fsDeps: {
        writeFile: async() => {},
        rm: async() => {}
      },
      fetchImpl: async() => ({
        ok: true,
        status: 200,
        json: async() => ({
          tag_name: 'v0.12.0',
          draft: false,
          prerelease: false,
          html_url: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0',
          assets: [
            {
              name: 'inkiva-mac-arm64-0.12.0.zip',
              browser_download_url:
                'https://github.com/Bulls1986/Inkiva/releases/download/v0.12.0/inkiva-mac-arm64-0.12.0.zip'
            }
            // Missing SHA256SUMS.txt
          ]
        })
      })
    })
    const manager = new UpdateManager({
      platform: 'darwin',
      currentVersion: '0.11.0',
      provider,
      store: { get: () => undefined, set: () => {} }
    })

    const checked = await manager.checkForUpdate('manual')
    expect(checked.state).toBe(UPDATE_STATE.AVAILABLE)
    expect(checked.latestVersion).toBe('0.12.0')
    expect(checked.releaseUrl).toBe('https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0')

    const downloaded = await manager.downloadUpdate()
    expect(downloaded.state).toBe(UPDATE_STATE.ERROR_RECOVERABLE)
    expect(downloaded.errorCode).toBe('VERIFICATION_ERROR')
    expect(downloaded.errorMessage).toContain('SHA256SUMS.txt')
  })

  it('rejects disallowed redirect response.url and cleans STAGING_DIR on detached script wait timeout', async() => {
    expect(DETACHED_APPLY_SCRIPT).toContain('rm -rf "$STAGING_DIR" 2>/dev/null || true')
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-redirect-test-'))
    try {
      const assets = resolveMacReleaseAssets(
        [
          {
            name: 'inkiva-mac-arm64-0.12.0.zip',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.12.0.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt'
          }
        ],
        'arm64',
        '0.12.0'
      )

      const redirectUpdater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async() => ({
          ok: true,
          status: 200,
          url: 'https://evil.example.com/malicious.zip',
          body: makeReadableStream([Buffer.from('bad')])
        })
      })

      await expect(
        redirectUpdater.prepareUpdate({
          version: '0.12.0',
          assets,
          targetAppPath: path.join(tmpRoot, 'Applications', 'Inkiva.app'),
          onProgress: () => {}
        })
      ).rejects.toMatchObject({ code: 'ERR_UPDATER_INVALID_UPDATE_INFO' })
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })
})
