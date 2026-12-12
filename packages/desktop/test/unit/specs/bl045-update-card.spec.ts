import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useUpdaterStore } from '../../../src/renderer/src/store/updater'

describe('BL-045 UpdateCard 5-state store & UI (PR-W1-6)', () => {
  let startDownloadMock: ReturnType<typeof vi.fn>
  let cancelDownloadMock: ReturnType<typeof vi.fn>
  let retryMock: ReturnType<typeof vi.fn>
  let restartToUpdateMock: ReturnType<typeof vi.fn>
  let openReleasePageMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    startDownloadMock = vi.fn()
    cancelDownloadMock = vi.fn()
    retryMock = vi.fn()
    restartToUpdateMock = vi.fn()
    openReleasePageMock = vi.fn()

    vi.stubGlobal('window', {
      electron: {
        process: {
          platform: 'darwin',
          arch: 'arm64'
        },
        updater: {
          getStatus: vi.fn(async() => ({ state: 'idle', currentVersion: '0.11.0', platform: 'darwin' })),
          checkForUpdates: vi.fn(),
          startDownload: startDownloadMock,
          cancelDownload: cancelDownloadMock,
          retry: retryMock,
          restartToUpdate: restartToUpdateMock,
          openReleasePage: openReleasePageMock,
          onStateChanged: vi.fn(() => () => {}),
          onReopenCard: vi.fn(() => () => {})
        }
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('maps all 5 macOS update card states and dispatches startDownload/restart/retry actions', () => {
    const store = useUpdaterStore()

    // 1) macos-available
    store.applyStatus({
      state: 'available',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin',
      inAppInstallSupported: true,
      releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0'
    })
    expect(store.cardVariant).toBe('macos-available')
    expect(store.isCardVisible).toBe(true)
    store.startDownload()
    expect(startDownloadMock).toHaveBeenCalledTimes(1)

    // 2) downloading -> verifying at 100%
    store.applyStatus({
      state: 'downloading',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin',
      downloadProgress: 42,
      downloadedBytes: 42 * 1024 * 1024,
      totalBytes: 100 * 1024 * 1024
    })
    expect(store.cardVariant).toBe('downloading')
    expect(store.isVerifying).toBe(false)

    store.applyStatus({
      state: 'downloading',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin',
      downloadProgress: 100
    })
    expect(store.isVerifying).toBe(true)

    // 3) ready on darwin
    store.applyStatus({
      state: 'ready',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin'
    })
    expect(store.cardVariant).toBe('ready')
    store.restartToUpdate()
    expect(restartToUpdateMock).toHaveBeenCalledTimes(1)

    // 4) error
    store.applyStatus({
      state: 'error-recoverable',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin',
      errorCode: 'VERIFICATION_ERROR',
      errorMessage: 'SHA-256 mismatch',
      releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0'
    })
    expect(store.cardVariant).toBe('error')
    store.retry()
    expect(retryMock).toHaveBeenCalledTimes(1)

    // 5) macos-restricted
    store.applyStatus({
      state: 'available',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin',
      inAppInstallSupported: false,
      installRestriction: 'dmg-mounted',
      installRestrictionMessage: 'Mounted from disk image; move Inkiva.app to /Applications.',
      releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0'
    })
    expect(store.cardVariant).toBe('macos-restricted')
  })

  it('blocks startDownload in macos-restricted state and preserves Windows updater behavior', () => {
    const store = useUpdaterStore()

    store.applyStatus({
      state: 'error-recoverable',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'darwin',
      inAppInstallSupported: false,
      installRestriction: 'app-translocation',
      errorCode: 'ENVIRONMENT_RESTRICTED',
      installRestrictionMessage: 'Move Inkiva.app to /Applications.',
      releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0'
    })
    expect(store.cardVariant).toBe('macos-restricted')
    store.startDownload()
    expect(startDownloadMock).not.toHaveBeenCalled()
    store.openReleasePage()
    expect(openReleasePageMock).toHaveBeenCalledTimes(1)

    // Windows existing behavior: available is hidden (auto-downloads), ready/downloading/error render
    store.applyStatus({
      state: 'available',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'win32'
    })
    expect(store.cardVariant).toBeNull()
    expect(store.isCardVisible).toBe(false)

    store.applyStatus({
      state: 'ready',
      currentVersion: '0.11.0',
      latestVersion: '0.12.0',
      platform: 'win32'
    })
    expect(store.cardVariant).toBe('ready')
    expect(store.isCardVisible).toBe(true)
  })

  it('enforces UpdateCard visual tokens and zero xattr/spctl or skip-verification bypasses', async() => {
    const cardPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/updater/UpdateCard.vue'
    )
    const storePath = path.resolve(__dirname, '../../../src/renderer/src/store/updater.ts')
    const preloadPath = path.resolve(__dirname, '../../../src/preload/index.ts')
    const enPath = path.resolve(__dirname, '../../../static/locales/en.json')
    const zhPath = path.resolve(__dirname, '../../../static/locales/zh-CN.json')

    const [cardSrc, storeSrc, preloadSrc, enSrc, zhSrc] = await Promise.all([
      fs.readFile(cardPath, 'utf8'),
      fs.readFile(storePath, 'utf8'),
      fs.readFile(preloadPath, 'utf8'),
      fs.readFile(enPath, 'utf8'),
      fs.readFile(zhPath, 'utf8')
    ])

    expect(cardSrc).toContain('width: 340px;')
    expect(cardSrc).toContain('--color-accent-solid')
    expect(cardSrc).toContain('--color-warning-soft')
    expect(cardSrc).toContain('--color-danger-soft')
    expect(cardSrc).toContain('tabular-nums')
    expect(cardSrc).toContain("cardVariant === 'macos-restricted'")
    expect(preloadSrc).toContain("send('mt::update-start-download')")

    for (const content of [cardSrc, storeSrc, preloadSrc, enSrc, zhSrc]) {
      expect(content).not.toMatch(/\bxattr\b|\bspctl\b|skipVerification|bypassChecksum/i)
    }
  })
})
