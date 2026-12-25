import { spawnSync, type spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { promises as fs, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import {
  inspectDeltaZipEntries
} from '../../../src/main/update/MacDeltaUpdater'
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

const createStagedBundle = async(
  stagingDir: string,
  version: string,
  executableMode = 0o755
): Promise<void> => {
  const macOsDir = path.join(stagingDir, 'Inkiva.app', 'Contents', 'MacOS')
  const contentsDir = path.join(stagingDir, 'Inkiva.app', 'Contents')
  await fs.mkdir(macOsDir, { recursive: true })
  await fs.writeFile(path.join(macOsDir, 'Inkiva'), '#!/bin/sh\n', { mode: executableMode })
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

  it.skipIf(process.platform === 'win32').each([
    ['promotion and restore fail', 'promotion-and-restore', 1, 'target=missing backup=old'],
    ['launch fails', 'launch', 1, 'target=old backup=missing'],
    ['launch and restore fail', 'launch-and-restore', 1, 'target=missing backup=old'],
    ['launch fails and the new bundle cannot be moved aside', 'launch-and-move-aside', 1, 'target=new backup=old'],
    ['launch succeeds', 'success', 0, 'target=new backup=missing']
  ])('protects the installed bundle when %s', (_label, failure, status, finalState) => {
    // Run the real script, but model the application paths and LaunchServices in memory.
    const simulatedCommands = `
target=old
backup=missing
staged=new
mv() {
  case "$1:$2" in
    target.app:stage/target.app.backup)
      backup="$target"
      target=missing
      ;;
    stage/Inkiva.app:target.app)
      [ "$FAILURE" != promotion-and-restore ] || return 1
      target="$staged"
      staged=missing
      ;;
    target.app:stage/Inkiva.app)
      [ "$FAILURE" != launch-and-move-aside ] || return 1
      staged="$target"
      target=missing
      ;;
    stage/target.app.backup:target.app)
      case "$FAILURE" in promotion-and-restore|launch-and-restore) return 1 ;; esac
      [ "$target" = missing ] || return 1
      target="$backup"
      backup=missing
      ;;
    *) return 2 ;;
  esac
}
rm() {
  case "$1" in
    -rf) backup=missing ;;
    -f) printf "target=%s backup=%s\\n" "$target" "$backup" ;;
  esac
}
open() {
  printf "launch=%s backup=%s\\n" "$target" "$backup"
  [ "$target" = old ] || [ "$FAILURE" = success ]
}
`
    const result = spawnSync(
      '/bin/sh',
      [
        '-c',
        simulatedCommands + DETACHED_APPLY_SCRIPT,
        'apply-fixture',
        '999999',
        'target.app',
        'stage/Inkiva.app',
        'stage/target.app.backup',
        'stage'
      ],
      {
        cwd: os.tmpdir(),
        env: { ...process.env, FAILURE: failure },
        encoding: 'utf8',
        timeout: 5_000,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )

    expect(result.status, result.stderr).toBe(status)
    expect(result.stdout).toContain(finalState)
    if (failure !== 'promotion-and-restore') {
      expect(result.stdout).toContain('launch=new backup=old')
    }
    if (failure === 'launch') {
      expect(result.stdout).toContain('launch=old backup=missing')
    }
  })

  describe('staged macOS update installation', () => {
    const version = '0.17.1'
    const assets = {
      zipName: 'update.zip',
      zipUrl: 'https://objects.githubusercontent.com/inkiva/update.zip',
      checksumsName: 'SHA256SUMS.txt',
      checksumsUrl: 'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt'
    }
    const archive = Buffer.from('staged update archive fixture')
    const createUpdater = (
      root: string,
      executableMode: number,
      spawnImpl?: typeof spawn
    ) =>
      new MacInAppUpdater({
        spawnImpl,
        tmpDir: () => root,
        fetchImpl: async(url) => ({
          ok: true,
          status: 200,
          ...(url === assets.zipUrl
            ? { body: makeReadableStream([archive]) }
            : { text: async() => sha256Hex(archive) + '  ' + assets.zipName })
        }),
        execFileImpl: async(_command, args) => {
          await createStagedBundle(args[2], version, executableMode)
          return { stdout: '', stderr: '' }
        }
      })
    const prepare = (updater: MacInAppUpdater, root: string) =>
      updater.prepareUpdate({
        version,
        assets,
        targetAppPath: path.join(root, 'Inkiva.app'),
        onProgress: () => {}
      })

    it.skipIf(process.platform === 'win32')('rejects a regular file without execute permission before exposing an installable update', async() => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-non-executable-'))
      try {
        const updater = createUpdater(root, 0o644)
        await expect(prepare(updater, root)).rejects.toThrow(/not executable/)
        expect(updater.preparedUpdate).toBeNull()
      } finally {
        await fs.rm(root, { recursive: true, force: true })
      }
    })

    it.each(['error', 'spawn'] as const)('keeps Inkiva open until the helper emits %s', async(event) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-helper-'))
      try {
        const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
        child.on('error', () => {})
        let markSpawnCalled: () => void = () => {}
        const spawnCalled = new Promise<void>((resolve) => {
          markSpawnCalled = resolve
        })
        const spawnImpl = (() => {
          markSpawnCalled()
          return child
        }) as unknown as typeof spawn
        const updater = createUpdater(root, 0o755, spawnImpl)
        await prepare(updater, root)
        const quitApp = vi.fn()
        const provider = new MacReleaseChecker({ inAppUpdater: updater, quitApp })
        const result = provider.quitAndInstall().catch((error: unknown) => error)
        await spawnCalled
        const unrefBeforeEvent = child.unref.mock.calls.length
        const spawnError = new Error('detached helper failed to start')

        if (event === 'error') {
          child.emit('error', spawnError)
          expect(await result).toBe(spawnError)
          expect(quitApp).not.toHaveBeenCalled()
          expect(child.unref).not.toHaveBeenCalled()
        } else {
          child.emit('spawn')
          expect(await result).toBeUndefined()
          expect(quitApp).toHaveBeenCalledOnce()
          expect(child.unref).toHaveBeenCalledOnce()
        }
        expect(unrefBeforeEvent).toBe(0)
      } finally {
        await fs.rm(root, { recursive: true, force: true })
      }
    })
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

  it('applies macOS delta update when base fingerprint matches and skips full zip download', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-delta-hit-'))
    try {
      const appDir = path.join(tmpRoot, 'Applications')
      const targetApp = path.join(appDir, 'Inkiva.app')
      const contents = path.join(targetApp, 'Contents')
      await fs.mkdir(path.join(contents, 'MacOS'), { recursive: true })
      await fs.mkdir(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A'),
        { recursive: true }
      )
      await fs.mkdir(
        path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'ced'),
        { recursive: true }
      )
      await fs.mkdir(
        path.join(
          contents,
          'Resources',
          'app.asar.unpacked',
          'node_modules',
          '@vscode',
          'ripgrep-darwin-arm64',
          'bin'
        ),
        { recursive: true }
      )
      await fs.mkdir(path.join(contents, 'Resources', 'static', 'locales'), { recursive: true })
      await fs.mkdir(path.join(contents, '_CodeSignature'), { recursive: true })

      const execBytes = Buffer.from('inkiva-bin')
      const frameworkBytes = Buffer.from('electron-fw-bin')
      const oldCedBytes = Buffer.from('old-ced-native-bin')
      await fs.writeFile(path.join(contents, 'MacOS', 'Inkiva'), execBytes, { mode: 0o755 })
      await fs.writeFile(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
        frameworkBytes
      )
      await fs.writeFile(
        path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'ced', 'ced.node'),
        oldCedBytes
      )
      await fs.writeFile(
        path.join(contents, 'Resources', 'app.asar.unpacked', 'stale.node'),
        'stale-addon',
        'utf8'
      )
      await fs.writeFile(path.join(contents, 'Resources', 'app.asar'), 'old-asar', 'utf8')
      await fs.writeFile(path.join(contents, 'Resources', 'static', 'locales', 'old.min.json'), '{}', 'utf8')
      await fs.writeFile(path.join(contents, '_CodeSignature', 'CodeResources'), 'stale-sig', 'utf8')
      await fs.writeFile(
        path.join(contents, 'Info.plist'),
        '<plist><dict><key>CFBundleShortVersionString</key><string>0.14.0</string></dict></plist>',
        'utf8'
      )

      const newPlist = Buffer.from(
        '<plist><dict><key>CFBundleShortVersionString</key><string>0.15.0</string></dict></plist>'
      )
      const newAsar = Buffer.from('new-asar-payload-bytes')
      const newCedBytes = Buffer.from('recompiled-ced-native-bin-v2')
      const newRgBytes = Buffer.from('#!/bin/sh\necho rg-v2\n')
      const newLocale = Buffer.from('{"hello":"world"}')
      const deltaEntries = [
        { name: 'Inkiva.app/Contents/Info.plist', data: newPlist },
        { name: 'Inkiva.app/Contents/Resources/app.asar', data: newAsar },
        {
          name: 'Inkiva.app/Contents/Resources/app.asar.unpacked/node_modules/@vscode/ripgrep-darwin-arm64/bin/rg',
          data: newRgBytes,
          mode: 0o100755
        },
        {
          name: 'Inkiva.app/Contents/Resources/app.asar.unpacked/node_modules/ced/ced.node',
          data: newCedBytes,
          mode: 0o100755
        },
        { name: 'Inkiva.app/Contents/Resources/static/locales/en.min.json', data: newLocale }
      ]
      const deltaZip = createStoredZip(deltaEntries)
      const manifestJson = JSON.stringify({
        schemaVersion: 2,
        version: '0.15.0',
        arch: 'arm64',
        electronVersion: '45.6.1',
        baseFingerprint: {
          executableSha256: sha256Hex(execBytes),
          frameworkSha256: sha256Hex(frameworkBytes)
        },
        payload: {
          file: 'inkiva-mac-arm64-0.15.0-delta.zip',
          sha256: sha256Hex(deltaZip),
          size: deltaZip.length
        },
        replaceDirs: ['Contents/Resources/static', 'Contents/Resources/app.asar.unpacked'],
        files: [
          { path: 'Contents/Info.plist', sha256: sha256Hex(newPlist) },
          { path: 'Contents/Resources/app.asar', sha256: sha256Hex(newAsar) },
          {
            path: 'Contents/Resources/app.asar.unpacked/node_modules/@vscode/ripgrep-darwin-arm64/bin/rg',
            sha256: sha256Hex(newRgBytes)
          },
          {
            path: 'Contents/Resources/app.asar.unpacked/node_modules/ced/ced.node',
            sha256: sha256Hex(newCedBytes)
          },
          { path: 'Contents/Resources/static/locales/en.min.json', sha256: sha256Hex(newLocale) }
        ]
      })
      const checksums = [
        `${sha256Hex(Buffer.from(manifestJson))}  inkiva-mac-arm64-0.15.0-delta.json`,
        `${sha256Hex(deltaZip)}  inkiva-mac-arm64-0.15.0-delta.zip`,
        `${'f'.repeat(64)}  inkiva-mac-arm64-0.15.0.zip`
      ].join('\n')

      const assets = resolveMacReleaseAssets(
        [
          {
            name: 'inkiva-mac-arm64-0.15.0.zip',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0.zip'
          },
          {
            name: 'inkiva-mac-arm64-0.15.0-delta.json',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0-delta.json'
          },
          {
            name: 'inkiva-mac-arm64-0.15.0-delta.zip',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0-delta.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt'
          }
        ],
        'arm64',
        '0.15.0'
      )

      const fetchedUrls: string[] = []
      const codesignCalls: string[][] = []
      const updater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async(url) => {
          fetchedUrls.push(url)
          if (url.endsWith('SHA256SUMS.txt')) {
            return { ok: true, status: 200, text: async() => checksums }
          }
          if (url.endsWith('-delta.json')) {
            return { ok: true, status: 200, text: async() => manifestJson }
          }
          if (url.endsWith('-delta.zip')) {
            return {
              ok: true,
              status: 200,
              headers: { get: (k) => (k === 'content-length' ? String(deltaZip.length) : null) },
              body: makeReadableStream([deltaZip])
            }
          }
          throw new Error(`Unexpected full download URL: ${url}`)
        },
        execFileImpl: async(file, args) => {
          if (file === '/usr/bin/codesign') {
            codesignCalls.push(args)
            if (args[0] === '-dv') {
              return { stdout: '', stderr: 'Signature=adhoc\n' }
            }
            if (args[0] === '--force') {
              await fs.mkdir(path.join(args[4], 'Contents', '_CodeSignature'), { recursive: true })
              await fs.writeFile(
                path.join(args[4], 'Contents', '_CodeSignature', 'CodeResources'),
                'fresh-adhoc-sig',
                'utf8'
              )
              return { stdout: '', stderr: '' }
            }
            return { stdout: '', stderr: '' }
          }
          if (file === 'ditto' && args[0] === '-xk') {
            for (const entry of deltaEntries) {
              const outPath = path.join(args[2], entry.name)
              await fs.mkdir(path.dirname(outPath), { recursive: true })
              await fs.writeFile(outPath, entry.data)
              if (entry.mode !== undefined) {
                await fs.chmod(outPath, entry.mode & 0o777)
              }
            }
            return { stdout: '', stderr: '' }
          }
          if (file === 'cp' && args[0] === '-cR') {
            await fs.cp(args[1], args[2], { recursive: true })
            return { stdout: '', stderr: '' }
          }
          throw new Error(`Unexpected command: ${file} ${args.join(' ')}`)
        }
      })

      const progressTotals: Array<number | undefined> = []
      const prepared = await updater.prepareUpdate({
        version: '0.15.0',
        assets,
        targetAppPath: targetApp,
        onProgress: (_pct, info) => progressTotals.push(info?.total)
      })

      expect(fetchedUrls).not.toContain(assets.zipUrl)
      expect(progressTotals).toContain(deltaZip.length)
      expect(
        await fs.readFile(path.join(prepared.stagedAppPath, 'Contents', 'Resources', 'app.asar'), 'utf8')
      ).toBe('new-asar-payload-bytes')
      expect(
        await fs.readFile(
          path.join(prepared.stagedAppPath, 'Contents', 'Resources', 'static', 'locales', 'en.min.json'),
          'utf8'
        )
      ).toBe('{"hello":"world"}')
      const stagedRgPath = path.join(
        prepared.stagedAppPath,
        'Contents',
        'Resources',
        'app.asar.unpacked',
        'node_modules',
        '@vscode',
        'ripgrep-darwin-arm64',
        'bin',
        'rg'
      )
      expect(await fs.readFile(stagedRgPath, 'utf8')).toBe('#!/bin/sh\necho rg-v2\n')
      expect((await fs.stat(stagedRgPath)).mode & 0o777).toBe(0o755)
      expect(
        await fs.readFile(
          path.join(
            prepared.stagedAppPath,
            'Contents',
            'Resources',
            'app.asar.unpacked',
            'node_modules',
            'ced',
            'ced.node'
          ),
          'utf8'
        )
      ).toBe('recompiled-ced-native-bin-v2')
      await expect(
        fs.stat(path.join(prepared.stagedAppPath, 'Contents', 'Resources', 'app.asar.unpacked', 'stale.node'))
      ).rejects.toThrow()
      await expect(
        fs.stat(path.join(prepared.stagedAppPath, 'Contents', 'Resources', 'static', 'locales', 'old.min.json'))
      ).rejects.toThrow()
      expect(
        await fs.readFile(path.join(prepared.stagedAppPath, 'Contents', '_CodeSignature', 'CodeResources'), 'utf8')
      ).toBe('fresh-adhoc-sig')
      expect(codesignCalls.some((args) => args[0] === '--force' && args[1] === '--deep' && args[2] === '--sign' && args[3] === '-')).toBe(true)
      expect(codesignCalls.some((args) => args[0] === '--verify' && args[1] === '--deep' && args[2] === '--strict')).toBe(true)
      // Original targetApp remains untouched until applyAndRelaunch
      expect(await fs.readFile(path.join(contents, 'Resources', 'app.asar'), 'utf8')).toBe('old-asar')
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('falls back seamlessly to full zip when fingerprint, signing mode, zip path, delta payload, or codesign verify fails', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-delta-fallback-'))
    try {
      const appDir = path.join(tmpRoot, 'Applications')
      const targetApp = path.join(appDir, 'Inkiva.app')
      const contents = path.join(targetApp, 'Contents')
      await fs.mkdir(path.join(contents, 'MacOS'), { recursive: true })
      await fs.mkdir(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A'),
        { recursive: true }
      )
      await fs.mkdir(
        path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'ced'),
        { recursive: true }
      )
      await fs.mkdir(path.join(contents, 'Resources', 'static'), { recursive: true })

      const execBytes = Buffer.from('inkiva-bin')
      const frameworkBytes = Buffer.from('electron-fw-bin')
      const cedBytes = Buffer.from('ced-native-bin')
      await fs.writeFile(path.join(contents, 'MacOS', 'Inkiva'), execBytes)
      await fs.writeFile(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
        frameworkBytes
      )
      await fs.writeFile(
        path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'ced', 'ced.node'),
        cedBytes
      )
      await fs.writeFile(path.join(contents, 'Resources', 'app.asar'), 'old-asar', 'utf8')
      await fs.writeFile(
        path.join(contents, 'Info.plist'),
        '<plist><dict><key>CFBundleShortVersionString</key><string>0.14.0</string></dict></plist>',
        'utf8'
      )

      const fullZipBytes = Buffer.from('full-zip-archive')
      const newPlist = Buffer.from(
        '<plist><dict><key>CFBundleShortVersionString</key><string>0.15.0</string></dict></plist>'
      )
      const newAsar = Buffer.from('new-asar')
      const newCed = Buffer.from('ced-v2')
      const validDeltaEntries = [
        { name: 'Inkiva.app/Contents/Info.plist', data: newPlist },
        { name: 'Inkiva.app/Contents/Resources/app.asar', data: newAsar },
        {
          name: 'Inkiva.app/Contents/Resources/app.asar.unpacked/node_modules/ced/ced.node',
          data: newCed
        }
      ]
      const validDeltaZip = createStoredZip(validDeltaEntries)
      const traversalDeltaZip = createStoredZip([
        ...validDeltaEntries,
        { name: 'Inkiva.app/Contents/../../../evil.txt', data: Buffer.from('pwn') }
      ])
      const symlinkDeltaZip = createStoredZip([
        ...validDeltaEntries,
        {
          name: 'Inkiva.app/Contents/Resources/app.asar.unpacked/link.node',
          data: Buffer.from('/etc/passwd'),
          isSymlink: true
        }
      ])

      const baseFp = {
        executableSha256: sha256Hex(execBytes),
        frameworkSha256: sha256Hex(frameworkBytes)
      }

      const assets = resolveMacReleaseAssets(
        [
          {
            name: 'inkiva-mac-arm64-0.15.0.zip',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0.zip'
          },
          {
            name: 'inkiva-mac-arm64-0.15.0-delta.json',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0-delta.json'
          },
          {
            name: 'inkiva-mac-arm64-0.15.0-delta.zip',
            browser_download_url:
              'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0-delta.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt'
          }
        ],
        'arm64',
        '0.15.0'
      )

      const scenarios: Array<{
        name: string
        codesignOutput?: string
        verifyFails?: boolean
        manifestOverride?: Record<string, unknown>
        manifestStatus?: number
        manifestChecksumCorrupt?: boolean
        deltaZip?: Buffer
        deltaStatus?: number
        deltaChecksumCorrupt?: boolean
      }> = [
        {
          name: 'Developer ID signed app',
          codesignOutput: 'Authority=Developer ID Application: Bulls1986\n'
        },
        {
          name: 'delta.json HTTP 404',
          manifestStatus: 404
        },
        {
          name: 'delta.json SHA-256 mismatch',
          manifestChecksumCorrupt: true
        },
        {
          name: 'legacy schemaVersion 1 manifest',
          manifestOverride: { schemaVersion: 1 }
        },
        {
          name: 'replaceDirs missing app.asar.unpacked',
          manifestOverride: { replaceDirs: ['Contents/Resources/static'] }
        },
        {
          name: 'Framework version changed',
          manifestOverride: {
            baseFingerprint: { ...baseFp, frameworkSha256: '0'.repeat(64) }
          }
        },
        {
          name: 'delta.zip HTTP 500',
          deltaStatus: 500
        },
        {
          name: 'delta.zip SHA-256 mismatch',
          deltaChecksumCorrupt: true
        },
        {
          name: 'zip-slip traversal in delta.zip',
          deltaZip: traversalDeltaZip
        },
        {
          name: 'symlink entry in delta.zip',
          deltaZip: symlinkDeltaZip
        },
        {
          name: 'codesign --verify fails',
          verifyFails: true
        }
      ]

      for (const scenario of scenarios) {
        const chosenZip = scenario.deltaZip ?? validDeltaZip
        const manifestObj = {
          schemaVersion: 2,
          version: '0.15.0',
          arch: 'arm64',
          electronVersion: '45.6.1',
          baseFingerprint: baseFp,
          payload: {
            file: 'inkiva-mac-arm64-0.15.0-delta.zip',
            sha256: scenario.deltaChecksumCorrupt ? '9'.repeat(64) : sha256Hex(chosenZip),
            size: chosenZip.length
          },
          replaceDirs: ['Contents/Resources/static', 'Contents/Resources/app.asar.unpacked'],
          files: [
            { path: 'Contents/Info.plist', sha256: sha256Hex(newPlist) },
            { path: 'Contents/Resources/app.asar', sha256: sha256Hex(newAsar) },
            {
              path: 'Contents/Resources/app.asar.unpacked/node_modules/ced/ced.node',
              sha256: sha256Hex(newCed)
            }
          ],
          ...(scenario.manifestOverride ?? {})
        }
        const manifestStr = JSON.stringify(manifestObj)
        const checksums = [
          `${
            scenario.manifestChecksumCorrupt ? '8'.repeat(64) : sha256Hex(Buffer.from(manifestStr))
          }  inkiva-mac-arm64-0.15.0-delta.json`,
          `${
            scenario.deltaChecksumCorrupt ? '9'.repeat(64) : sha256Hex(chosenZip)
          }  inkiva-mac-arm64-0.15.0-delta.zip`,
          `${sha256Hex(fullZipBytes)}  inkiva-mac-arm64-0.15.0.zip`
        ].join('\n')

        let fullDownloaded = false
        let deltaDittoCalled = false
        const updater = new MacInAppUpdater({
          tmpDir: () => tmpRoot,
          fetchImpl: async(url) => {
            if (url.endsWith('SHA256SUMS.txt')) {
              return { ok: true, status: 200, text: async() => checksums }
            }
            if (url.endsWith('-delta.json')) {
              if (scenario.manifestStatus === 404) {
                return { ok: false, status: 404, text: async() => 'Not Found' }
              }
              return { ok: true, status: 200, text: async() => manifestStr }
            }
            if (url.endsWith('-delta.zip')) {
              if (scenario.deltaStatus === 500) {
                return { ok: false, status: 500, body: makeReadableStream([]) }
              }
              return {
                ok: true,
                status: 200,
                headers: { get: (k) => (k === 'content-length' ? String(chosenZip.length) : null) },
                body: makeReadableStream([chosenZip])
              }
            }
            fullDownloaded = true
            return {
              ok: true,
              status: 200,
              headers: { get: (k) => (k === 'content-length' ? String(fullZipBytes.length) : null) },
              body: makeReadableStream([fullZipBytes])
            }
          },
          execFileImpl: async(file, args) => {
            if (file === '/usr/bin/codesign') {
              if (args[0] === '-dv') {
                return { stdout: '', stderr: scenario.codesignOutput ?? 'Signature=adhoc\n' }
              }
              if (args[0] === '--verify' && scenario.verifyFails) {
                throw new Error('sealed resource missing or invalid')
              }
              return { stdout: '', stderr: '' }
            }
            if (file === 'cp' && args[0] === '-cR') {
              await fs.cp(args[1], args[2], { recursive: true })
              return { stdout: '', stderr: '' }
            }
            if (file === 'ditto' && args[0] === '-xk') {
              if (args[1].endsWith('-delta.zip')) {
                deltaDittoCalled = true
                for (const entry of validDeltaEntries) {
                  const outPath = path.join(args[2], entry.name)
                  await fs.mkdir(path.dirname(outPath), { recursive: true })
                  await fs.writeFile(outPath, entry.data)
                }
              } else {
                await createStagedBundle(args[2], '0.15.0')
              }
              return { stdout: '', stderr: '' }
            }
            throw new Error(`Unexpected command: ${file} ${args.join(' ')}`)
          }
        })

        const prepared = await updater.prepareUpdate({
          version: '0.15.0',
          assets,
          targetAppPath: targetApp,
          onProgress: () => {}
        })
        expect(fullDownloaded, scenario.name).toBe(true)
        expect(prepared.version, scenario.name).toBe('0.15.0')
        if (scenario.name === 'zip-slip traversal in delta.zip' || scenario.name === 'symlink entry in delta.zip') {
          expect(deltaDittoCalled, scenario.name).toBe(false)
        }
        await updater.cancel()
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('aborts with ERR_CANCELLED without falling back to full zip when cancelled during delta download', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-delta-cancel-'))
    try {
      const appDir = path.join(tmpRoot, 'Applications')
      const targetApp = path.join(appDir, 'Inkiva.app')
      const contents = path.join(targetApp, 'Contents')
      await fs.mkdir(path.join(contents, 'MacOS'), { recursive: true })
      await fs.mkdir(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A'),
        { recursive: true }
      )
      await fs.mkdir(path.join(contents, 'Resources', 'app.asar.unpacked'), { recursive: true })
      const execBytes = Buffer.from('inkiva-bin')
      const frameworkBytes = Buffer.from('electron-fw-bin')
      await fs.writeFile(path.join(contents, 'MacOS', 'Inkiva'), execBytes)
      await fs.writeFile(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
        frameworkBytes
      )
      await fs.writeFile(path.join(contents, 'Resources', 'app.asar.unpacked', 'a.node'), 'a')

      const manifestStr = JSON.stringify({
        schemaVersion: 2,
        version: '0.15.0',
        arch: 'arm64',
        electronVersion: '45.6.1',
        baseFingerprint: {
          executableSha256: sha256Hex(execBytes),
          frameworkSha256: sha256Hex(frameworkBytes)
        },
        payload: {
          file: 'inkiva-mac-arm64-0.15.0-delta.zip',
          sha256: 'e'.repeat(64),
          size: 100
        },
        replaceDirs: ['Contents/Resources/static', 'Contents/Resources/app.asar.unpacked'],
        files: [
          { path: 'Contents/Info.plist', sha256: 'a'.repeat(64) },
          { path: 'Contents/Resources/app.asar', sha256: 'b'.repeat(64) },
          { path: 'Contents/Resources/app.asar.unpacked/a.node', sha256: 'c'.repeat(64) }
        ]
      })
      const checksums = [
        `${sha256Hex(Buffer.from(manifestStr))}  inkiva-mac-arm64-0.15.0-delta.json`,
        `${'e'.repeat(64)}  inkiva-mac-arm64-0.15.0-delta.zip`
      ].join('\n')

      const assets = resolveMacReleaseAssets(
        [
          {
            name: 'inkiva-mac-arm64-0.15.0.zip',
            browser_download_url: 'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0.zip'
          },
          {
            name: 'inkiva-mac-arm64-0.15.0-delta.json',
            browser_download_url: 'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0-delta.json'
          },
          {
            name: 'inkiva-mac-arm64-0.15.0-delta.zip',
            browser_download_url: 'https://objects.githubusercontent.com/inkiva/inkiva-mac-arm64-0.15.0-delta.zip'
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url: 'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt'
          }
        ],
        'arm64',
        '0.15.0'
      )

      let fullFetched = false
      let markDeltaStarted: () => void = () => {}
      const deltaStarted = new Promise<void>((resolve) => {
        markDeltaStarted = resolve
      })

      const updater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async(url, init) => {
          if (url.endsWith('SHA256SUMS.txt')) {
            return { ok: true, status: 200, text: async() => checksums }
          }
          if (url.endsWith('-delta.json')) {
            return { ok: true, status: 200, text: async() => manifestStr }
          }
          if (url.endsWith('-delta.zip')) {
            markDeltaStarted()
            return {
              ok: true,
              status: 200,
              headers: { get: () => '100' },
              body: new ReadableStream<Uint8Array>({
                pull(controller) {
                  return new Promise((_resolve, reject) => {
                    controller.enqueue(Buffer.from('part'))
                    init?.signal?.addEventListener(
                      'abort',
                      () => reject(Object.assign(new Error('Aborted'), { code: 'ERR_CANCELLED' })),
                      { once: true }
                    )
                  })
                }
              })
            }
          }
          fullFetched = true
          return { ok: true, status: 200, body: makeReadableStream([]) }
        },
        execFileImpl: async() => ({ stdout: '', stderr: 'Signature=adhoc\n' })
      })

      const pending = updater
        .prepareUpdate({
          version: '0.15.0',
          assets,
          targetAppPath: targetApp,
          onProgress: () => {}
        })
        .catch((err) => err)

      await deltaStarted
      await updater.cancel()
      const err = await pending
      expect(err).toMatchObject({ code: 'ERR_CANCELLED' })
      expect(fullFetched).toBe(false)
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  if (process.platform === 'darwin') {
    it('accepts a real ditto-created delta archive in inspectDeltaZipEntries', async() => {
      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-ditto-zip-'))
      try {
        const appRoot = path.join(tmpRoot, 'Inkiva.app')
        await fs.mkdir(path.join(appRoot, 'Contents', 'Resources', 'static', 'locales'), {
          recursive: true
        })
        await fs.mkdir(
          path.join(appRoot, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', '@vscode', 'ripgrep-darwin-arm64', 'bin'),
          { recursive: true }
        )
        await fs.writeFile(path.join(appRoot, 'Contents', 'Info.plist'), '<plist/>', 'utf8')
        await fs.writeFile(path.join(appRoot, 'Contents', 'Resources', 'app.asar'), 'asar', 'utf8')
        const rgFixture = path.join(
          appRoot,
          'Contents',
          'Resources',
          'app.asar.unpacked',
          'node_modules',
          '@vscode',
          'ripgrep-darwin-arm64',
          'bin',
          'rg'
        )
        await fs.writeFile(rgFixture, '#!/bin/sh\n', 'utf8')
        await fs.chmod(rgFixture, 0o755)
        await fs.writeFile(
          path.join(appRoot, 'Contents', 'Resources', 'static', 'locales', 'en.min.json'),
          '{}',
          'utf8'
        )
        const zipPath = path.join(tmpRoot, 'delta.zip')
        const pack = spawnSync(
          'ditto',
          ['-c', '-k', '--norsrc', '--keepParent', appRoot, zipPath],
          { encoding: 'utf8' }
        )
        expect(pack.status).toBe(0)
        await expect(inspectDeltaZipEntries(zipPath)).resolves.toBeUndefined()
      } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true })
      }
    })
  }

  it('validates releaseUrl strictly in MacReleaseChecker.checkForUpdates and openRelease (R5-1-4)', async() => {
    const electron = await import('electron')
    vi.mocked(electron.shell.openExternal).mockClear()

    for (const badUrl of [
      'https://evil.example.com/Bulls1986/Inkiva/releases/tag/v0.16.0',
      'https://github.com/other/Inkiva/releases/tag/v0.16.0',
      'http://github.com/Bulls1986/Inkiva/releases/tag/v0.16.0',
      'https://github.com/Bulls1986/Inkiva/releases/../issues',
      'javascript:alert(1)'
    ]) {
      const checker = new MacReleaseChecker({
        fetchImpl: async() => ({
          ok: true,
          status: 200,
          json: async() => ({
            tag_name: 'v0.16.0',
            draft: false,
            prerelease: false,
            html_url: badUrl,
            assets: []
          })
        })
      })
      const checked = await checker.checkForUpdates()
      expect(checked.candidates[0]?.releaseUrl).toBe('https://github.com/Bulls1986/Inkiva/releases/latest')
      await expect(checker.openRelease(badUrl)).rejects.toThrow(/Disallowed release URL/i)
    }

    expect(electron.shell.openExternal).not.toHaveBeenCalled()
  })

  it('uses redirect manual and validates each 3xx hop before fetching in MacInAppUpdater and MacDeltaUpdater (R5-1-6)', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-manual-redir-'))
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

      const calls: Array<{ url: string; redirect?: RequestRedirect }> = []
      const updater = new MacInAppUpdater({
        tmpDir: () => tmpRoot,
        fetchImpl: async(url, init) => {
          calls.push({ url, redirect: init?.redirect })
          return {
            ok: false,
            status: 302,
            headers: {
              get: (name: string) =>
                name.toLowerCase() === 'location' ? 'https://evil.example.com/payload.zip' : null
            }
          }
        }
      })

      await expect(
        updater.prepareUpdate({
          version: '0.12.0',
          assets,
          targetAppPath: path.join(tmpRoot, 'Applications', 'Inkiva.app'),
          onProgress: () => {}
        })
      ).rejects.toMatchObject({ code: 'ERR_UPDATER_INVALID_UPDATE_INFO' })

      expect(calls).toHaveLength(1)
      expect(calls[0]?.redirect).toBe('manual')
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('uses redirect manual and blocks 3xx redirects before fetching in tryPrepareMacDeltaUpdate (R5-1-6)', async() => {
    const { tryPrepareMacDeltaUpdate } = await import('../../../src/main/update/MacDeltaUpdater')
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-delta-redir-'))
    try {
      const targetApp = path.join(tmpRoot, 'Inkiva.app')
      await fs.mkdir(targetApp, { recursive: true })
      const calls: Array<{ url: string; redirect?: RequestRedirect }> = []
      await expect(
        tryPrepareMacDeltaUpdate({
          version: '0.15.0',
          arch: 'arm64',
          targetAppPath: targetApp,
          workDir: path.join(tmpRoot, 'work'),
          stagingDir: path.join(tmpRoot, 'stage'),
          deltaManifestName: 'inkiva-mac-arm64-0.15.0-delta.json',
          deltaManifestUrl: 'https://objects.githubusercontent.com/inkiva/delta.json',
          deltaZipName: 'inkiva-mac-arm64-0.15.0-delta.zip',
          deltaZipUrl: 'https://objects.githubusercontent.com/inkiva/delta.zip',
          checksumsUrl: 'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt',
          signal: new AbortController().signal,
          onProgress: () => {},
          fetchImpl: async(url, init) => {
            calls.push({ url, redirect: init?.redirect })
            return {
              ok: false,
              status: 302,
              headers: {
                get: (name: string) =>
                  name.toLowerCase() === 'location' ? 'https://evil.example.com/SHA256SUMS.txt' : null
              }
            }
          },
          execFileImpl: async() => ({ stdout: '', stderr: 'Signature=adhoc\n' }),
          assertAllowedDownloadUrl,
          parseSha256Sums: () => null,
          downloadAndHash: async() => '',
          verifyStagedAppBundle: async() => ''
        })
      ).rejects.toMatchObject({ code: 'ERR_UPDATER_INVALID_UPDATE_INFO' })

      expect(calls).toHaveLength(1)
      expect(calls[0]?.redirect).toBe('manual')
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('prefers Electron original-fs over ASAR-patched node:fs for app.asar validation, hashing, and copying', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-delta-origfs-unit-'))
    const realFsPromises = {
      stat: fs.stat.bind(fs),
      lstat: fs.lstat.bind(fs),
      readdir: fs.readdir.bind(fs),
      readFile: fs.readFile.bind(fs),
      writeFile: fs.writeFile.bind(fs),
      mkdir: fs.mkdir.bind(fs),
      copyFile: fs.copyFile.bind(fs),
      chmod: fs.chmod.bind(fs),
      unlink: fs.unlink.bind(fs),
      rm: fs.rm.bind(fs)
    }
    const origFsCalls: string[] = []
    const mockOriginalFs = {
      promises: Object.fromEntries(
        Object.entries(realFsPromises).map(([key, fn]) => [
          key,
          (...args: unknown[]) => {
            origFsCalls.push(key)
            return (fn as (...a: unknown[]) => unknown)(...args)
          }
        ])
      )
    }

    const isAsarPath = (p: unknown): boolean => typeof p === 'string' && p.endsWith('app.asar')
    const asarInnerPath = (p: unknown): boolean =>
      typeof p === 'string' && p.includes('app.asar/')

    const lstatSpy = vi.spyOn(fs, 'lstat').mockImplementation((async(target: string, ...rest: unknown[]) => {
      if (isAsarPath(target)) {
        return {
          isSymbolicLink: () => false,
          isDirectory: () => true,
          isFile: () => false,
          mode: 0o040755
        } as unknown as Awaited<ReturnType<typeof fs.lstat>>
      }
      if (asarInnerPath(target)) {
        return {
          isSymbolicLink: () => false,
          isDirectory: () => !target.endsWith('.js'),
          isFile: () => target.endsWith('.js'),
          mode: target.endsWith('.js') ? 0o100644 : 0o040755
        } as unknown as Awaited<ReturnType<typeof fs.lstat>>
      }
      return (realFsPromises.lstat as (...a: unknown[]) => Promise<Awaited<ReturnType<typeof fs.lstat>>>)(target, ...rest)
    }) as typeof fs.lstat)

    const readdirSpy = vi.spyOn(fs, 'readdir').mockImplementation((async(target: string, ...rest: unknown[]) => {
      if (isAsarPath(target)) {
        return [{ name: 'node_modules', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }] as unknown as Awaited<ReturnType<typeof fs.readdir>>
      }
      if (target.endsWith('app.asar/node_modules')) {
        return [{ name: '@vscode', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }] as unknown as Awaited<ReturnType<typeof fs.readdir>>
      }
      if (target.endsWith('app.asar/node_modules/@vscode')) {
        return [{ name: 'ripgrep', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }] as unknown as Awaited<ReturnType<typeof fs.readdir>>
      }
      if (target.endsWith('app.asar/node_modules/@vscode/ripgrep')) {
        return [{ name: 'lib', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }] as unknown as Awaited<ReturnType<typeof fs.readdir>>
      }
      if (target.endsWith('app.asar/node_modules/@vscode/ripgrep/lib')) {
        return [{ name: 'index.js', isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false }] as unknown as Awaited<ReturnType<typeof fs.readdir>>
      }
      return (realFsPromises.readdir as (...a: unknown[]) => Promise<Awaited<ReturnType<typeof fs.readdir>>>)(target, ...rest)
    }) as typeof fs.readdir)

    const proc = process as unknown as { getBuiltinModule?: (id: string) => unknown }
    const prevGetBuiltin = proc.getBuiltinModule
    proc.getBuiltinModule = (id: string) => {
      if (id === 'original-fs') return mockOriginalFs
      return typeof prevGetBuiltin === 'function' ? prevGetBuiltin.call(process, id) : undefined
    }

    try {
      const { tryPrepareMacDeltaUpdate } = await import('../../../src/main/update/MacDeltaUpdater')
      const appDir = path.join(tmpRoot, 'Applications')
      const targetApp = path.join(appDir, 'Inkiva.app')
      const contents = path.join(targetApp, 'Contents')
      await realFsPromises.mkdir(path.join(contents, 'MacOS'), { recursive: true })
      await realFsPromises.mkdir(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A'),
        { recursive: true }
      )
      await realFsPromises.mkdir(path.join(contents, 'Resources', 'app.asar.unpacked'), { recursive: true })
      const execBytes = Buffer.from('inkiva-bin')
      const fwBytes = Buffer.from('electron-fw')
      await realFsPromises.writeFile(path.join(contents, 'MacOS', 'Inkiva'), execBytes)
      await realFsPromises.writeFile(
        path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
        fwBytes
      )
      await realFsPromises.writeFile(path.join(contents, 'Resources', 'app.asar'), 'old-asar', 'utf8')
      await realFsPromises.writeFile(path.join(contents, 'Info.plist'), '<plist/>', 'utf8')

      const newPlist = Buffer.from('<plist><dict><key>CFBundleShortVersionString</key><string>0.17.1</string></dict></plist>')
      const newAsar = createMinimalAsar('node_modules/@vscode/ripgrep/lib/index.js', Buffer.from('module.exports = {}\n'))
      const newAddon = Buffer.from('addon-v2')
      const deltaEntries = [
        { name: 'Inkiva.app/Contents/Info.plist', data: newPlist },
        { name: 'Inkiva.app/Contents/Resources/app.asar', data: newAsar },
        { name: 'Inkiva.app/Contents/Resources/app.asar.unpacked/a.node', data: newAddon }
      ]
      const deltaZip = createStoredZip(deltaEntries)
      const manifestJson = JSON.stringify({
        schemaVersion: 2,
        version: '0.17.1',
        arch: 'arm64',
        electronVersion: '45.6.1',
        baseFingerprint: {
          executableSha256: sha256Hex(execBytes),
          frameworkSha256: sha256Hex(fwBytes)
        },
        payload: {
          file: 'inkiva-mac-arm64-0.17.1-delta.zip',
          sha256: sha256Hex(deltaZip),
          size: deltaZip.length
        },
        replaceDirs: ['Contents/Resources/app.asar.unpacked'],
        files: [
          { path: 'Contents/Info.plist', sha256: sha256Hex(newPlist) },
          { path: 'Contents/Resources/app.asar', sha256: sha256Hex(newAsar) },
          { path: 'Contents/Resources/app.asar.unpacked/a.node', sha256: sha256Hex(newAddon) }
        ]
      })
      const checksums = [
        `${sha256Hex(Buffer.from(manifestJson))}  inkiva-mac-arm64-0.17.1-delta.json`,
        `${sha256Hex(deltaZip)}  inkiva-mac-arm64-0.17.1-delta.zip`
      ].join('\n')

      const result = await tryPrepareMacDeltaUpdate({
        version: '0.17.1',
        arch: 'arm64',
        targetAppPath: targetApp,
        workDir: path.join(tmpRoot, 'work'),
        stagingDir: path.join(tmpRoot, 'stage'),
        deltaManifestName: 'inkiva-mac-arm64-0.17.1-delta.json',
        deltaManifestUrl: 'https://objects.githubusercontent.com/inkiva/delta.json',
        deltaZipName: 'inkiva-mac-arm64-0.17.1-delta.zip',
        deltaZipUrl: 'https://objects.githubusercontent.com/inkiva/delta.zip',
        checksumsUrl: 'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt',
        signal: new AbortController().signal,
        onProgress: () => {},
        fetchImpl: async(url) => {
          if (url.endsWith('SHA256SUMS.txt')) return { ok: true, status: 200, text: async() => checksums }
          if (url.endsWith('delta.json')) return { ok: true, status: 200, text: async() => manifestJson }
          throw new Error(`Unexpected fetch: ${url}`)
        },
        execFileImpl: async(file, args) => {
          if (file === '/usr/bin/codesign') return { stdout: '', stderr: 'Signature=adhoc\n' }
          if (file === 'ditto' && args[0] === '-xk') {
            for (const entry of deltaEntries) {
              const outPath = path.join(args[2], entry.name)
              await realFsPromises.mkdir(path.dirname(outPath), { recursive: true })
              await realFsPromises.writeFile(outPath, entry.data)
            }
            return { stdout: '', stderr: '' }
          }
          if (file === 'cp' && args[0] === '-cR') {
            await fs.cp(args[1], args[2], { recursive: true })
            return { stdout: '', stderr: '' }
          }
          throw new Error(`Unexpected command: ${file}`)
        },
        assertAllowedDownloadUrl,
        parseSha256Sums: (content, filename) => {
          for (const line of content.split('\n')) {
            const parts = line.trim().split(/\s+/)
            if (parts[1] === filename) return parts[0]
          }
          return null
        },
        downloadAndHash: async(_url, destPath) => {
          await realFsPromises.writeFile(destPath, deltaZip)
          return sha256Hex(deltaZip)
        },
        verifyStagedAppBundle: async(dir) => path.join(dir, 'Inkiva.app')
      })

      expect(result.prepared.version).toBe('0.17.1')
      expect(origFsCalls).toContain('readdir')
      expect(origFsCalls).toContain('lstat')
      expect(origFsCalls).toContain('copyFile')
      expect(origFsCalls).toContain('readFile')
      expect(
        sha256Hex(await realFsPromises.readFile(path.join(result.prepared.stagedAppPath, 'Contents', 'Resources', 'app.asar')))
      ).toBe(sha256Hex(newAsar))
    } finally {
      proc.getBuiltinModule = prevGetBuiltin
      lstatSpy.mockRestore()
      readdirSpy.mockRestore()
      await realFsPromises.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  if (process.platform === 'darwin') {
    it('applies macOS delta update with a real app.asar archive inside headless Electron', async() => {
      const req = createRequire(import.meta.url)
      let electronBin: string | null = null
      const overrideDist = process.env.ELECTRON_OVERRIDE_DIST_PATH
      if (overrideDist) {
        const candidate = path.join(overrideDist, 'Electron.app', 'Contents', 'MacOS', 'Electron')
        if (existsSync(candidate)) electronBin = candidate
      }
      if (!electronBin) {
        try {
          const resolved = req('electron') as string
          if (typeof resolved === 'string' && existsSync(resolved)) {
            electronBin = resolved
          }
        } catch {
          electronBin = null
        }
      }
      expect(electronBin, 'Electron binary must be available for real ASAR regression test').toBeTruthy()

      const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-delta-electron-asar-'))
      try {
        const updaterSourceDir = path.resolve(__dirname, '../../../src/main/update')
        for (const moduleName of ['MacInAppUpdater', 'MacDeltaUpdater', 'release']) {
          const source = await fs.readFile(path.join(updaterSourceDir, moduleName + '.ts'), 'utf8')
          const transpiled = ts.transpileModule(source, {
            compilerOptions: {
              module: ts.ModuleKind.CommonJS,
              target: ts.ScriptTarget.ES2022,
              esModuleInterop: true
            }
          })
          await fs.writeFile(path.join(tmpRoot, moduleName + '.js'), transpiled.outputText, 'utf8')
        }

        const newAsar = createMinimalAsar(
          'node_modules/@vscode/ripgrep/lib/index.js',
          Buffer.from('module.exports = { rg: true }\n')
        )
        const asarFixturePath = path.join(tmpRoot, 'fixture.asar')
        await fs.writeFile(asarFixturePath, newAsar)

        const harnessPath = path.join(tmpRoot, 'electron-harness.cjs')
        const harnessCode = `
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const nodeFs = require('node:fs')
const origFs = require('original-fs')
const path = require('node:path')
const { MacInAppUpdater } = require('./MacInAppUpdater')

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

async function main() {
  assert.ok(process.versions.electron)
  const root = ${JSON.stringify(tmpRoot)}
  const targetApp = path.join(root, 'Applications', 'Inkiva.app')
  const contents = path.join(targetApp, 'Contents')
  await origFs.promises.mkdir(path.join(contents, 'MacOS'), { recursive: true })
  await origFs.promises.mkdir(
    path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A'),
    { recursive: true }
  )
  await origFs.promises.mkdir(path.join(contents, 'Resources', 'app.asar.unpacked'), { recursive: true })

  const execBytes = Buffer.from('inkiva-bin')
  const fwBytes = Buffer.from('electron-fw')
  const newAsarBytes = await origFs.promises.readFile(${JSON.stringify(asarFixturePath)})
  const newPlist = Buffer.from('<plist><dict><key>CFBundleShortVersionString</key><string>0.17.1</string></dict></plist>')
  const newAddon = Buffer.from('addon-v2')

  await origFs.promises.writeFile(path.join(contents, 'MacOS', 'Inkiva'), execBytes, { mode: 0o755 })
  await origFs.promises.writeFile(
    path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
    fwBytes
  )
  await origFs.promises.writeFile(path.join(contents, 'Resources', 'app.asar'), newAsarBytes)
  await origFs.promises.writeFile(path.join(contents, 'Info.plist'), '<plist/>', 'utf8')

  // Prove Electron's real ASAR virtual filesystem patch is active in this process.
  const targetAsar = path.join(contents, 'Resources', 'app.asar')
  assert.equal((await nodeFs.promises.lstat(targetAsar)).isDirectory(), true)
  assert.equal((await origFs.promises.lstat(targetAsar)).isFile(), true)

  const fakeZip = Buffer.from([
    0x50, 0x4b, 0x05, 0x06,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0
  ])
  const manifestJson = JSON.stringify({
    schemaVersion: 2,
    version: '0.17.1',
    arch: 'arm64',
    electronVersion: process.versions.electron,
    baseFingerprint: {
      executableSha256: sha256(execBytes),
      frameworkSha256: sha256(fwBytes)
    },
    payload: {
      file: 'inkiva-mac-arm64-0.17.1-delta.zip',
      sha256: sha256(fakeZip),
      size: fakeZip.length
    },
    replaceDirs: ['Contents/Resources/app.asar.unpacked'],
    files: [
      { path: 'Contents/Info.plist', sha256: sha256(newPlist) },
      { path: 'Contents/Resources/app.asar', sha256: sha256(newAsarBytes) },
      { path: 'Contents/Resources/app.asar.unpacked/a.node', sha256: sha256(newAddon) }
    ]
  })
  const checksums = [
    sha256(Buffer.from(manifestJson)) + '  inkiva-mac-arm64-0.17.1-delta.json',
    sha256(fakeZip) + '  inkiva-mac-arm64-0.17.1-delta.zip'
  ].join('\\n')

  const updater = new MacInAppUpdater({
    tmpDir: () => root,
    fetchImpl: async (url) => {
      if (url.endsWith('SHA256SUMS.txt')) return { ok: true, status: 200, text: async () => checksums }
      if (url.endsWith('delta.json')) return { ok: true, status: 200, text: async () => manifestJson }
      if (url.endsWith('delta.zip')) {
        return { ok: true, status: 200, body: (async function* () { yield fakeZip })() }
      }
      throw new Error('Unexpected URL: ' + url)
    },
    execFileImpl: async (file, args) => {
      if (file === '/usr/bin/codesign') return { stdout: '', stderr: 'Signature=adhoc\\n' }
      if (file === 'ditto' && args[0] === '-xk') {
        const outApp = path.join(args[2], 'Inkiva.app', 'Contents')
        await origFs.promises.mkdir(path.join(outApp, 'Resources', 'app.asar.unpacked'), { recursive: true })
        await origFs.promises.writeFile(path.join(outApp, 'Info.plist'), newPlist)
        await origFs.promises.writeFile(path.join(outApp, 'Resources', 'app.asar'), newAsarBytes)
        await origFs.promises.writeFile(path.join(outApp, 'Resources', 'app.asar.unpacked', 'a.node'), newAddon)
        return { stdout: '', stderr: '' }
      }
      if (file === 'cp' && args[0] === '-cR') {
        await origFs.promises.cp(args[1], args[2], { recursive: true })
        return { stdout: '', stderr: '' }
      }
      throw new Error('Unexpected command: ' + file)
    }
  })
  const prepared = await updater.prepareUpdate({
    version: '0.17.1',
    targetAppPath: targetApp,
    onProgress: () => {},
    assets: {
      arch: 'arm64',
      zipName: 'inkiva-mac-arm64-0.17.1.zip',
      zipUrl: 'https://objects.githubusercontent.com/inkiva/full.zip',
      checksumsName: 'SHA256SUMS.txt',
      checksumsUrl: 'https://release-assets.githubusercontent.com/inkiva/SHA256SUMS.txt',
      deltaManifestName: 'inkiva-mac-arm64-0.17.1-delta.json',
      deltaManifestUrl: 'https://objects.githubusercontent.com/inkiva/delta.json',
      deltaZipName: 'inkiva-mac-arm64-0.17.1-delta.zip',
      deltaZipUrl: 'https://objects.githubusercontent.com/inkiva/delta.zip'
    }
  })

  const stagedAsar = path.join(prepared.stagedAppPath, 'Contents', 'Resources', 'app.asar')
  assert.equal(sha256(await origFs.promises.readFile(stagedAsar)), sha256(newAsarBytes))
  console.log('ELECTRON_ASAR_DELTA_OK')
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err))
  process.exitCode = 1
})
`
        await fs.writeFile(harnessPath, harnessCode, 'utf8')

        const run = spawnSync(electronBin as string, [harnessPath], {
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            NODE_PATH: path.resolve(__dirname, '../../../../../node_modules')
          },
          encoding: 'utf8',
          timeout: 15_000,
          stdio: ['ignore', 'pipe', 'pipe']
        })
        expect(run.status, `Electron stdout:\n${run.stdout}\nElectron stderr:\n${run.stderr}`).toBe(0)
        expect(run.stdout).toContain('ELECTRON_ASAR_DELTA_OK')
      } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true })
      }
    })
  }
})

function createMinimalAsar(relFilePath: string, payload: Buffer): Buffer {
  const segments = relFilePath.split('/')
  let tree: Record<string, unknown> = {
    size: payload.length,
    offset: '0'
  }
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    tree = {
      files: {
        [segments[i]]: tree
      }
    }
  }
  const headerJson = Buffer.from(JSON.stringify(tree), 'utf8')
  const pad = (4 - (headerJson.length % 4)) % 4
  const alignedLen = headerJson.length + pad
  const header = Buffer.alloc(16 + alignedLen)
  header.writeUInt32LE(4, 0)
  header.writeUInt32LE(alignedLen + 8, 4)
  header.writeUInt32LE(alignedLen + 4, 8)
  header.writeUInt32LE(headerJson.length, 12)
  headerJson.copy(header, 16)
  return Buffer.concat([header, payload])
}

function createStoredZip(
  entries: Array<{ name: string; data?: Buffer; isDir?: boolean; isSymlink?: boolean; mode?: number }>
): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const isDir = entry.isDir === true || entry.name.endsWith('/')
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const data = isDir ? Buffer.alloc(0) : (entry.data ?? Buffer.alloc(0))
    const crc = isDir ? 0 : crc32(data)
    const mode = entry.mode ?? (entry.isSymlink ? 0o120777 : isDir ? 0o040755 : 0o100644)
    const externalAttrs = mode << 16

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc >>> 0, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBuf, data)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE((3 << 8) | 20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc >>> 0, 16)
    centralHeader.writeUInt32LE(data.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(externalAttrs >>> 0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralParts.push(centralHeader, nameBuf)

    offset += localHeader.length + nameBuf.length + data.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralDir, eocd])
}
