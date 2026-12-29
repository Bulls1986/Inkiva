import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { quit: vi.fn() },
  shell: { openExternal: vi.fn(async() => {}) }
}))
vi.mock('electron-updater', () => ({
  autoUpdater: {}
}))

import { shell } from 'electron'
import {
  FALLBACK_MAC_METADATA_URL,
  MacReleaseChecker,
  PRIMARY_MAC_METADATA_URL
} from 'main_renderer/update/MacReleaseChecker'
import { UpdateManager } from 'main_renderer/update/UpdateManager'
import {
  FALLBACK_WIN_FEED_URL,
  PRIMARY_WIN_FEED_URL,
  WindowsUpdateProvider
} from 'main_renderer/update/WindowsUpdateProvider'

const makeMacYaml = (version: string, includeArm = true, includeX64 = true): string => {
  const lines = [`version: ${version}`, 'files:']
  if (includeArm) {
    lines.push(`  - url: inkiva-mac-arm64-${version}.zip`, '    sha512: armsha512==')
  }
  if (includeX64) {
    lines.push(`  - url: inkiva-mac-x64-${version}.zip`, '    sha512: x64sha512==')
  }
  lines.push(`path: inkiva-mac-arm64-${version}.zip`, 'sha512: armsha512==')
  return lines.join('\n')
}

describe('WindowsUpdateProvider', () => {
  it('locks electron-updater to the stable, explicit-restart policy', async() => {
    const listeners = new Map<string, (progress: { percent: number }) => void>()
    const updater = {
      autoDownload: false,
      allowPrerelease: true,
      allowDowngrade: true,
      autoInstallOnAppQuit: true,
      disableDifferentialDownload: true,
      on: vi.fn((event: string, listener: (progress: { percent: number }) => void) => {
        listeners.set(event, listener)
      }),
      checkForUpdates: vi.fn(async() => ({
        updateInfo: { version: '1.1.0' }
      })),
      downloadUpdate: vi.fn(async() => {}),
      quitAndInstall: vi.fn()
    }

    const provider = new WindowsUpdateProvider(updater)
    expect(updater.autoDownload).toBe(false)
    expect(updater.allowPrerelease).toBe(false)
    expect(updater.allowDowngrade).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(updater.disableDifferentialDownload).toBe(false)

    await expect(provider.checkForUpdates()).resolves.toMatchObject({
      candidates: [{ version: '1.1.0', tagName: 'v1.1.0', prerelease: false, draft: false }]
    })

    const progress: number[] = []
    const download = provider.downloadUpdate((value) => progress.push(value))
    listeners.get('download-progress')?.({ percent: 42 })
    await download
    expect(progress).toEqual([42])
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)

    provider.quitAndInstall()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true)
  })

  it('falls back once to static GitHub generic feed on primary failure and restores primary URL', async() => {
    const setFeedURL = vi.fn()
    const checkForUpdates = vi
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ updateInfo: { version: '1.2.0' } })
    const updater = {
      autoDownload: false,
      allowPrerelease: false,
      allowDowngrade: false,
      autoInstallOnAppQuit: false,
      setFeedURL,
      on: vi.fn(),
      checkForUpdates,
      downloadUpdate: vi.fn(async() => {}),
      quitAndInstall: vi.fn()
    }

    const provider = new WindowsUpdateProvider(updater)
    await expect(provider.checkForUpdates()).resolves.toMatchObject({
      candidates: [
        {
          version: '1.2.0',
          tagName: 'v1.2.0',
          releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/tag/v1.2.0'
        }
      ]
    })
    expect(setFeedURL).toHaveBeenNthCalledWith(1, { provider: 'generic', url: FALLBACK_WIN_FEED_URL })
    expect(setFeedURL).toHaveBeenNthCalledWith(2, { provider: 'generic', url: PRIMARY_WIN_FEED_URL })
  })

  it('deduplicates provider downloads and exposes cancellation to the updater', async() => {
    let cancellationToken: { cancelled: boolean } | undefined
    let resolveDownload: (() => void) | undefined
    const updater = {
      autoDownload: false,
      allowPrerelease: false,
      allowDowngrade: false,
      autoInstallOnAppQuit: false,
      on: vi.fn(),
      checkForUpdates: vi.fn(async() => ({
        updateInfo: { version: '1.1.0' }
      })),
      downloadUpdate: vi.fn((token?: unknown) => {
        cancellationToken = token as { cancelled: boolean }
        return new Promise<void>((resolve) => {
          resolveDownload = resolve
        })
      }),
      quitAndInstall: vi.fn()
    }

    const provider = new WindowsUpdateProvider(updater)
    await provider.checkForUpdates()

    const first = provider.downloadUpdate(() => {})
    const second = provider.downloadUpdate(() => {})
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)

    await provider.cancelDownload()
    expect(cancellationToken?.cancelled).toBe(true)

    expect(resolveDownload).toBeDefined()
    resolveDownload?.()
    await Promise.all([first, second])
  })

  it('converts an empty GitHub feed into a successful empty result', async() => {
    const updater = {
      autoDownload: false,
      allowPrerelease: true,
      allowDowngrade: true,
      autoInstallOnAppQuit: true,
      on: vi.fn(),
      checkForUpdates: vi.fn(async() => {
        throw Object.assign(new Error('No published versions on GitHub'), {
          code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS'
        })
      }),
      downloadUpdate: vi.fn(async() => {}),
      quitAndInstall: vi.fn()
    }

    const provider = new WindowsUpdateProvider(updater)
    await expect(provider.checkForUpdates()).resolves.toEqual({ candidates: [] })
  })

  it('keeps missing channel metadata as an error for the provider caller', async() => {
    const updater = {
      autoDownload: false,
      allowPrerelease: false,
      allowDowngrade: false,
      autoInstallOnAppQuit: false,
      on: vi.fn(),
      checkForUpdates: vi.fn(async() => {
        throw Object.assign(new Error('latest.yml is missing'), {
          code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
        })
      }),
      downloadUpdate: vi.fn(async() => {}),
      quitAndInstall: vi.fn()
    }

    const provider = new WindowsUpdateProvider(updater)
    await expect(provider.checkForUpdates()).rejects.toMatchObject({
      code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
    })
  })

  it('opens allowed manual download fallback URL via openRelease when check fails without releaseUrl and rejects disallowed URLs', async() => {
    const openExternalMock = vi.mocked(shell.openExternal)
    openExternalMock.mockClear()

    const updater = {
      autoDownload: false,
      allowPrerelease: false,
      allowDowngrade: false,
      autoInstallOnAppQuit: false,
      on: vi.fn(),
      checkForUpdates: vi.fn(async() => {
        throw new Error('network error')
      }),
      downloadUpdate: vi.fn(async() => {}),
      quitAndInstall: vi.fn()
    }

    const provider = new WindowsUpdateProvider(updater)
    const manager = new UpdateManager({
      platform: 'win32',
      currentVersion: '0.17.3',
      provider,
      store: { get: () => undefined, set: () => {} }
    })

    const checked = await manager.checkForUpdate('manual')
    expect(checked.state).toBe('error-recoverable')
    expect(checked.releaseUrl).toBeUndefined()

    await expect(manager.openUpdateRelease()).resolves.toBe(true)
    expect(openExternalMock).toHaveBeenCalledWith(
      'https://github.com/Bulls1986/Inkiva/releases/latest'
    )

    openExternalMock.mockClear()
    await expect(provider.openRelease('https://evil.example.com/setup.exe')).rejects.toThrow(
      /Disallowed release URL/
    )
    expect(openExternalMock).not.toHaveBeenCalled()
  })
})

describe('MacReleaseChecker', () => {
  it('reads latest-mac.yml from dl.inkiva.net without touching api.github.com', async() => {
    const fetchImpl = vi.fn(async(_url: string) => ({
      ok: true,
      status: 200,
      text: async() => makeMacYaml('1.1.0')
    }))
    const provider = new MacReleaseChecker({ fetchImpl, arch: 'arm64' })

    await expect(provider.checkForUpdates()).resolves.toEqual({
      candidates: [{
        tagName: 'v1.1.0',
        version: '1.1.0',
        draft: false,
        prerelease: false,
        releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/tag/v1.1.0'
      }]
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(PRIMARY_MAC_METADATA_URL)
    expect(String(fetchImpl.mock.calls[0]?.[0])).not.toContain('api.github.com')
  })

  it('falls back to static GitHub latest-mac.yml when primary fails with 5xx or network error', async() => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        text: async() => ''
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async() => makeMacYaml('1.2.0')
      })
    const provider = new MacReleaseChecker({ fetchImpl, arch: 'x64' })

    await expect(provider.checkForUpdates()).resolves.toMatchObject({
      candidates: [{ version: '1.2.0', tagName: 'v1.2.0' }]
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(PRIMARY_MAC_METADATA_URL)
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(FALLBACK_MAC_METADATA_URL)
  })

  it('treats 404 as no formal release', async() => {
    const provider = new MacReleaseChecker(vi.fn(async() => ({
      ok: false,
      status: 404,
      text: async() => ''
    })))

    await expect(provider.checkForUpdates()).resolves.toEqual({ candidates: [] })
  })

  it('surfaces HTTP 403 as RATE_LIMITED without falling back to api.github.com', async() => {
    const fetchImpl = vi.fn(async() => ({
      ok: false,
      status: 403,
      text: async() => ''
    }))
    const provider = new MacReleaseChecker({ fetchImpl, arch: 'arm64' })

    await expect(provider.checkForUpdates()).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 403
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects 503 when both primary and static fallback fail', async() => {
    const provider = new MacReleaseChecker(vi.fn(async() => ({
      ok: false,
      status: 503,
      text: async() => ''
    })))

    await expect(provider.checkForUpdates()).rejects.toMatchObject({
      code: 'SERVER_ERROR',
      statusCode: 503
    })
  })

  it('does not expose prerelease versions as stable', async() => {
    const provider = new MacReleaseChecker(vi.fn(async() => ({
      ok: true,
      status: 200,
      text: async() => makeMacYaml('1.1.0-beta.1')
    })))

    await expect(provider.checkForUpdates()).resolves.toEqual({ candidates: [] })
  })
})
