import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import schema from '../../../src/main/preferences/schema.json'
import defaultPrefs from '../../../static/preference.json'

const here = dirname(fileURLToPath(import.meta.url))
const renderer = resolve(here, '../../../src/renderer/src')
const localesDir = resolve(here, '../../../static/locales')

const readRenderer = (relativePath: string): string =>
  readFileSync(resolve(renderer, relativePath), 'utf8')

const SUPPORTED_LOCALES = [
  'de',
  'en',
  'es',
  'fr',
  'ja',
  'ko',
  'pt',
  'tr',
  'zh-CN',
  'zh-TW'
] as const

describe('BL-061 WebP preferences, capsule tokens, editor wiring, and i18n', () => {
  it('defines imageWebpCompressionEnabled (default false), quality (82, 60-95), and maxWidth (1920) in schema and defaults', () => {
    const schemaEntries = schema as Record<
      string,
      { default?: unknown; minimum?: number; maximum?: number }
    >
    const defaults = defaultPrefs as Record<string, unknown>

    expect(schemaEntries.imageWebpCompressionEnabled?.default).toBe(false)
    expect(schemaEntries.imageWebpCompressionQuality?.default).toBe(82)
    expect(schemaEntries.imageWebpCompressionQuality?.minimum).toBe(60)
    expect(schemaEntries.imageWebpCompressionQuality?.maximum).toBe(95)
    expect(schemaEntries.imageWebpCompressionMaxWidth?.default).toBe(1920)
    expect(schemaEntries.imageWebpCompressionMaxWidth?.minimum).toBe(0)

    expect(defaults.imageWebpCompressionEnabled).toBe(false)
    expect(defaults.imageWebpCompressionQuality).toBe(82)
    expect(defaults.imageWebpCompressionMaxWidth).toBe(1920)
  })

  it('defines --capsule-bg and --capsule-text across Light, Dark, and Paper themes', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')

    expect(tokens).toContain('--capsule-bg: #1F2329;')
    expect(tokens).toContain('--capsule-text: #FFFFFF;')
    expect(tokens).toContain('--capsule-bg: #2D3139;')
    expect(tokens).toContain('--capsule-text: #E8EBF0;')
    expect(tokens).toContain('--capsule-bg: #303236;')
  })

  it('wires WebP controls in Preferences -> Image and image asset actions in editor.vue', () => {
    const prefImage = readRenderer('prefComponents/image/index.vue')
    const editor = readRenderer('components/editorWithTabs/editor.vue')

    expect(prefImage).toContain('imageWebpCompressionEnabled')
    expect(prefImage).toContain('imageWebpCompressionQuality')
    expect(prefImage).toContain('imageWebpCompressionMaxWidth')
    expect(prefImage).toContain('data-testid="image-webp-toggle"')
    expect(prefImage).toContain('data-testid="image-webp-quality-slider"')
    expect(prefImage).toContain('data-testid="image-webp-max-width-input"')

    expect(editor).toContain('compressImageToWebp')
    expect(editor).toContain('image-asset-action')
    expect(editor).toContain('image-contextmenu')
    expect(editor).toContain('bl057-localize-confirm-dialog')
    expect(editor).toContain('base64-bloat-confirm-dialog')
  })

  it('provides all BL-061 translation keys across all 10 supported locales', () => {
    for (const localeCode of SUPPORTED_LOCALES) {
      const locale = JSON.parse(
        readFileSync(resolve(localesDir, `${localeCode}.json`), 'utf8')
      ) as {
        preferences?: { image?: { webp?: Record<string, string> } }
        image?: {
          action?: Record<string, string>
          alert?: Record<string, string>
          feedback?: Record<string, string>
        }
      }

      const webp = locale.preferences?.image?.webp
      expect(webp?.title, `${localeCode} webp.title`).toBeTruthy()
      expect(webp?.enable, `${localeCode} webp.enable`).toBeTruthy()
      expect(webp?.qualityLabel, `${localeCode} webp.qualityLabel`).toBeTruthy()
      expect(webp?.maxWidthLabel, `${localeCode} webp.maxWidthLabel`).toBeTruthy()

      const img = locale.image
      expect(img?.action?.localize, `${localeCode} action.localize`).toBeTruthy()
      expect(img?.action?.toBase64, `${localeCode} action.toBase64`).toBeTruthy()
      expect(img?.action?.extractLocal, `${localeCode} action.extractLocal`).toBeTruthy()
      expect(img?.action?.resetWidth, `${localeCode} action.resetWidth`).toBeTruthy()
      expect(img?.alert?.offlineGuard, `${localeCode} alert.offlineGuard`).toBeTruthy()
      expect(img?.alert?.bloatWarning, `${localeCode} alert.bloatWarning`).toBeTruthy()
      expect(img?.feedback?.localized, `${localeCode} feedback.localized`).toBeTruthy()
    }
  })
})
