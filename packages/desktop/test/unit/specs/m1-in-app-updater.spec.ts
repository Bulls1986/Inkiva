import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { computed, ref } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { createPinia, setActivePinia, storeToRefs } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@shared/types/update'
import updateCardVueRaw from '../../../src/renderer/src/components/updater/UpdateCard.vue?raw'
import updateStatusBarVueRaw from '../../../src/renderer/src/components/updater/UpdateStatusBar.vue?raw'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'

const desktopRoot = resolve(__dirname, '../../..')

const stripImports = (content: string): string =>
  content
    .replace(/^\s*import\s+(?:type\s+)?\{[\s\S]*?\}\s+from\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')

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

const compileSfcSetup = <T>(raw: string, id: string, deps: Record<string, unknown>, depNames: string[]): T => {
  const { descriptor } = parse(raw)
  const compiled = compileScript(descriptor, { id })
  const js = ts.transpileModule(stripImports(compiled.content), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  // eslint-disable-next-line no-new-func
  const factory = new Function(
    '__deps',
    'exports',
    'module',
    `const { ${depNames.join(', ')} } = __deps\n${js}\nreturn module.exports`
  )
  const mod = { exports: {} as Record<string, unknown> }
  factory(deps, mod.exports, mod)
  return (mod.exports.default as T)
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
        process: { platform: 'win32', arch: 'arm64' },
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

  it('computes UpdateCard and UpdateStatusBar labels across variants via real setup() without raw ipcRenderer', async() => {
    const { useUpdaterStore } = await import('@/store/updater')
    const store = useUpdaterStore()
    await store.init()

    const t = (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key

    const updateCard = compileSfcSetup<{
      setup: (props: Record<string, unknown>, ctx: { expose: () => void }) => {
        cardTitle: { value: string }
        downloadingMetaText: { value: string }
        restrictedDescription: { value: string }
        errorDescription: { value: string }
        hasReleaseUrl: { value: boolean }
        macArchLabel: { value: string }
      }
    }>(
      updateCardVueRaw,
      'm1-update-card-test',
      {
        _defineComponent: (c: unknown) => c,
        computed,
        storeToRefs,
        useI18n: () => ({ t }),
        useUpdaterStore: () => store,
        useEditorStore: () => ({ currentFile: ref({ markdown: '# Hi' }) }),
        useLayoutStore: () => ({ showTabBar: ref(true) })
      },
      ['_defineComponent', 'computed', 'storeToRefs', 'useI18n', 'useUpdaterStore', 'useEditorStore', 'useLayoutStore']
    )

    const statusBar = compileSfcSetup<{
      setup: (props: { inline?: boolean }, ctx: { expose: () => void }) => {
        pillLabel: { value: string }
      }
    }>(
      updateStatusBarVueRaw,
      'm1-update-statusbar-test',
      {
        _defineComponent: (c: unknown) => c,
        computed,
        useI18n: () => ({ t }),
        useUpdaterStore: () => store
      },
      ['_defineComponent', 'computed', 'useI18n', 'useUpdaterStore']
    )

    const card = updateCard.setup({}, { expose: () => {} })
    const bar = statusBar.setup({ inline: false }, { expose: () => {} })
    expect(card.macArchLabel.value).toBe('arm64')

    statusListeners.forEach((l) => l({
      state: 'downloading',
      currentVersion: '1.0.0',
      latestVersion: '2.0.0',
      downloadProgress: 55.6,
      downloadedBytes: 500,
      totalBytes: 1000,
      platform: 'win32'
    }))
    expect(card.cardTitle.value).toContain('update.downloadingTitle')
    expect(card.cardTitle.value).toContain('"percent":56')
    expect(card.downloadingMetaText.value).toContain('update.downloadingMeta')
    expect(bar.pillLabel.value).toContain('update.pillDownloading')

    statusListeners.forEach((l) => l({
      state: 'ready',
      currentVersion: '1.0.0',
      latestVersion: '2.0.0',
      platform: 'win32'
    }))
    expect(card.cardTitle.value).toContain('update.readyTitle')
    expect(bar.pillLabel.value).toBe('update.pillReady')

    statusListeners.forEach((l) => l({
      state: 'error-recoverable',
      currentVersion: '1.0.0',
      latestVersion: '2.0.0',
      errorCode: 'DOWNLOAD_ERROR',
      errorMessage: '   ',
      checkSource: 'manual',
      releaseUrl: 'https://github.com/Bulls1986/Inkiva/releases/latest',
      platform: 'win32'
    }))
    expect(card.cardTitle.value).toBe('update.errorTitle')
    expect(card.errorDescription.value).toBe('update.errorFallbackDesc')
    expect(card.hasReleaseUrl.value).toBe(true)
    expect(bar.pillLabel.value).toBe('update.pillError')

    expect(updateCardVueRaw).not.toContain('ipcRenderer')
    expect(updateStatusBarVueRaw).not.toContain('ipcRenderer')
    expect(updateCardVueRaw).not.toMatch(/<div[^>]*class="update-card"[^>]*@click/)
  })

  it('enforces M1 tokens, WCAG AA contrast across Light/Dark/Paper themes, and locale completeness', async() => {
    const tokensCssRaw = await readFile(
      resolve(desktopRoot, 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    expect(tokensCssRaw).toContain('--z-update-card: 120;')
    expect(tokensCssRaw).toContain('--status-bar-height: 26px;')

    const lightBlock = extractBlock(tokensCssRaw, ':root {')
    const darkBlock = extractBlock(tokensCssRaw, ":root[data-inkiva-appearance='dark']")
    const paperBlock = extractBlock(tokensCssRaw, ":root[data-inkiva-appearance='paper']")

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

    type LocaleShape = {
      update?: Record<string, string>
      menu?: { help?: Record<string, string> }
    }
    const en = enLocale as LocaleShape
    const zh = zhLocale as LocaleShape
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
      expect(en.update?.[key], `en update.${key}`).toBeTruthy()
      expect(zh.update?.[key], `zh-CN update.${key}`).toBeTruthy()
    }
    for (const key of ['downloadingUpdate', 'restartToUpdate', 'downloadNewVersion']) {
      expect(en.menu?.help?.[key], `en menu.help.${key}`).toBeTruthy()
      expect(zh.menu?.help?.[key], `zh-CN menu.help.${key}`).toBeTruthy()
    }
  })
})
