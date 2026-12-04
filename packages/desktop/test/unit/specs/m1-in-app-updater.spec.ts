import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@shared/types/update'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readDesktop = (relativePath: string): string =>
  readFileSync(resolve(desktopRoot, relativePath), 'utf8')

const hexToRgb = (hex: string): [number, number, number] => {
  const clean = hex.replace('#', '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

const relativeLuminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = relativeLuminance(fgHex)
  const l2 = relativeLuminance(bgHex)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

const extractBlock = (css: string, selector: string): string => {
  const start = css.indexOf(selector)
  if (start === -1) return ''
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}

const extractTokenValue = (block: string, token: string): string => {
  const match = block.match(new RegExp(`${token}\\s*:\\s*([^;]+);`))
  return match?.[1]?.trim() ?? ''
}

describe('M1 BL-005 in-app auto-update UX', () => {
  let statusListeners: Array<(status: UpdateStatus) => void>
  let reopenListeners: Array<() => void>
  let updaterApi: {
    getStatus: ReturnType<typeof vi.fn>
    checkForUpdates: ReturnType<typeof vi.fn>
    cancelDownload: ReturnType<typeof vi.fn>
    retry: ReturnType<typeof vi.fn>
    restartToUpdate: ReturnType<typeof vi.fn>
    openReleasePage: ReturnType<typeof vi.fn>
    onStateChanged: ReturnType<typeof vi.fn>
    onReopenCard: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    statusListeners = []
    reopenListeners = []
    updaterApi = {
      getStatus: vi.fn().mockResolvedValue({
        state: 'idle',
        currentVersion: '1.0.0',
        platform: 'win32'
      }),
      checkForUpdates: vi.fn(),
      cancelDownload: vi.fn(),
      retry: vi.fn(),
      restartToUpdate: vi.fn(),
      openReleasePage: vi.fn(),
      onStateChanged: vi.fn((listener: (status: UpdateStatus) => void) => {
        statusListeners.push(listener)
        return () => {
          statusListeners = statusListeners.filter((item) => item !== listener)
        }
      }),
      onReopenCard: vi.fn((listener: () => void) => {
        reopenListeners.push(listener)
        return () => {
          reopenListeners = reopenListeners.filter((item) => item !== listener)
        }
      })
    }

    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      electron: {
        process: { platform: 'win32' },
        updater: updaterApi
      }
    }
  })

  it('keeps background no-update and background check failure silent in the renderer store', async() => {
    const { useUpdaterStore } = await import('@/store/updater')
    const store = useUpdaterStore()
    await store.init()

    expect(store.isCardVisible).toBe(false)
    expect(store.hasStatusPill).toBe(false)

    statusListeners.forEach((listener) =>
      listener({
        state: 'no-update',
        currentVersion: '1.0.0',
        checkSource: 'background',
        platform: 'win32'
      })
    )
    expect(store.isCardVisible).toBe(false)
    expect(store.hasStatusPill).toBe(false)

    statusListeners.forEach((listener) =>
      listener({
        state: 'error-recoverable',
        currentVersion: '1.0.0',
        checkSource: 'background',
        errorCode: 'NETWORK_ERROR',
        errorMessage: 'offline',
        platform: 'win32'
      })
    )
    expect(store.isCardVisible).toBe(false)
    expect(store.hasStatusPill).toBe(false)
  })

  it('supports downloading collapse to status pill, reopen, cancel, and automatic surfacing on ready', async() => {
    const { useUpdaterStore } = await import('@/store/updater')
    const store = useUpdaterStore()
    await store.init()

    statusListeners.forEach((listener) =>
      listener({
        state: 'downloading',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        downloadProgress: 42.4,
        downloadedBytes: 26_004_684,
        totalBytes: 61_446_553,
        platform: 'win32'
      })
    )

    expect(store.cardVariant).toBe('downloading')
    expect(store.isCardVisible).toBe(true)
    expect(store.hasStatusPill).toBe(true)
    expect(store.roundedPercent).toBe(42)

    store.collapseCard()
    expect(store.isCardVisible).toBe(false)
    expect(store.hasStatusPill).toBe(true)

    reopenListeners.forEach((listener) => listener())
    expect(store.isCardVisible).toBe(true)

    store.collapseCard()
    statusListeners.forEach((listener) =>
      listener({
        state: 'ready',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        platform: 'win32'
      })
    )
    expect(store.cardVariant).toBe('ready')
    expect(store.isCardVisible).toBe(true)
    expect(store.hasStatusPill).toBe(true)

    store.restartToUpdate()
    expect(updaterApi.restartToUpdate).toHaveBeenCalledTimes(1)

    store.cancelDownload()
    expect(updaterApi.cancelDownload).toHaveBeenCalledTimes(1)
  })

  it('handles macOS available and manual/download error states with release fallback and retry', async() => {
    const { useUpdaterStore } = await import('@/store/updater')
    const store = useUpdaterStore()
    await store.init()

    statusListeners.forEach((listener) =>
      listener({
        state: 'available',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/latest',
        platform: 'darwin'
      })
    )
    expect(store.cardVariant).toBe('macos-available')
    expect(store.isCardVisible).toBe(true)
    expect(store.hasStatusPill).toBe(true)

    store.openReleasePage()
    expect(updaterApi.openReleasePage).toHaveBeenCalledTimes(1)

    statusListeners.forEach((listener) =>
      listener({
        state: 'error-recoverable',
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        errorCode: 'DOWNLOAD_ERROR',
        errorMessage: 'connection reset by peer',
        checkSource: 'manual',
        platform: 'win32'
      })
    )
    expect(store.cardVariant).toBe('error')
    expect(store.isCardVisible).toBe(true)
    expect(store.hasStatusPill).toBe(true)

    store.retry()
    expect(updaterApi.retry).toHaveBeenCalledTimes(1)
  })

  it('enforces M1 tokens, WCAG AA contrast across Light/Dark/Paper themes, and UI contracts', () => {
    const tokens = readFileSync(resolve(rendererRoot, 'assets/styles/design-tokens.css'), 'utf8')
    expect(tokens).toContain('--z-update-card: 120;')
    expect(tokens).toContain('--status-bar-height: 26px;')

    const lightBlock = extractBlock(tokens, ':root {')
    const darkBlock = extractBlock(tokens, ":root[data-inkiva-appearance='dark']")
    const paperBlock = extractBlock(tokens, ":root[data-inkiva-appearance='paper']")

    for (const [name, block] of [
      ['light', lightBlock],
      ['dark', darkBlock],
      ['paper', paperBlock]
    ] as const) {
      const surfaceElevated = extractTokenValue(block, '--surface-elevated')
      const dangerText = extractTokenValue(block, '--color-danger-text')
      const successText = extractTokenValue(block, '--color-success-text')
      const accentSolid = extractTokenValue(block, '--color-accent-solid')

      expect(dangerText, `${name} --color-danger-text`).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(successText, `${name} --color-success-text`).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(contrastRatio(dangerText, surfaceElevated), `${name} danger AA`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(successText, surfaceElevated), `${name} success AA`).toBeGreaterThanOrEqual(4.5)
      if (/^#[0-9a-fA-F]{6}$/.test(accentSolid)) {
        expect(contrastRatio('#ffffff', accentSolid), `${name} primary btn AA`).toBeGreaterThanOrEqual(4.5)
      }
    }

    const cardPath = resolve(rendererRoot, 'components/updater/UpdateCard.vue')
    const statusBarPath = resolve(rendererRoot, 'components/updater/UpdateStatusBar.vue')
    expect(existsSync(cardPath)).toBe(true)
    expect(existsSync(statusBarPath)).toBe(true)

    const cardSrc = readFileSync(cardPath, 'utf8')
    const statusBarSrc = readFileSync(statusBarPath, 'utf8')
    const storeSrc = readFileSync(resolve(rendererRoot, 'store/updater.ts'), 'utf8')
    const appSrc = readFileSync(resolve(rendererRoot, 'pages/app.vue'), 'utf8')

    // Card rules: explicit buttons, non-dismissible blank surface, tabular-nums, error bar, inline SVG, no raw ipcRenderer
    expect(cardSrc).toContain('class="update-card"')
    expect(cardSrc).not.toMatch(/<div[^>]*class="update-card"[^>]*@click/)
    expect(cardSrc).toContain('uc-close')
    expect(cardSrc).toContain('tabular-nums')
    expect(cardSrc).toContain('is-error')
    expect(cardSrc).toContain('3px solid var(--color-danger)')
    expect(cardSrc).toContain('<svg')
    expect(cardSrc).toContain(':focus-visible')
    expect(cardSrc).toContain(':title=')
    expect(cardSrc).not.toContain('ipcRenderer')

    expect(statusBarSrc).toContain('statusbar-update-pill')
    expect(statusBarSrc).toContain('--status-bar-height')
    expect(statusBarSrc).not.toContain('ipcRenderer')

    expect(storeSrc).not.toContain('ipcRenderer')
    expect(appSrc).toContain('UpdateCard')
    expect(appSrc).toContain('UpdateStatusBar')

    type LocaleShape = {
      update?: Record<string, string>
      menu?: { help?: Record<string, string> }
    }
    const enLocale = JSON.parse(readDesktop('static/locales/en.json')) as LocaleShape
    const zhLocale = JSON.parse(readDesktop('static/locales/zh-CN.json')) as LocaleShape
    for (const key of [
      'downloadingTitle',
      'downloadingMeta',
      'backgroundContinue',
      'cancelDownload',
      'readyTitle',
      'readyDesc',
      'macosTitle',
      'macosDesc',
      'errorTitle',
      'errorFallbackDesc',
      'manualDownloadLink',
      'retryDownload',
      'retryCheck',
      'pillDownloading',
      'pillReady',
      'pillError',
      'pillAvailable',
      'closeCard'
    ]) {
      expect(enLocale.update?.[key], `en update.${key}`).toBeTruthy()
      expect(zhLocale.update?.[key], `zh-CN update.${key}`).toBeTruthy()
    }
    for (const key of ['downloadingUpdate', 'restartToUpdate', 'downloadNewVersion']) {
      expect(enLocale.menu?.help?.[key], `en menu.help.${key}`).toBeTruthy()
      expect(zhLocale.menu?.help?.[key], `zh-CN menu.help.${key}`).toBeTruthy()
    }
  })
})
