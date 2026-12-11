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

interface LocaleShape {
  preferences: {
    image: {
      caption: {
        title: string
        showCaption: string
        fallbackToAlt: string
      }
    }
  }
}

const readLocale = (file: string): LocaleShape =>
  JSON.parse(readFileSync(resolve(localesDir, file), 'utf8')) as LocaleShape

describe('M5 (BL-028b) desktop image caption preferences and theme tokens', () => {
  it('defines showImageCaption (default true) and fallbackImageCaptionToAlt (default false) in schema and defaults', () => {
    const schemaEntries = schema as Record<string, { default?: unknown }>
    const defaults = defaultPrefs as Record<string, unknown>
    expect(schemaEntries.showImageCaption?.default).toBe(true)
    expect(schemaEntries.fallbackImageCaptionToAlt?.default).toBe(false)
    expect(defaults.showImageCaption).toBe(true)
    expect(defaults.fallbackImageCaptionToAlt).toBe(false)
  })

  it('defines --figure-caption-text and --figure-caption-fallback-bg tokens across Light, Dark, and Paper themes', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')

    expect(tokens).toContain('--figure-caption-text: #59636E;')
    expect(tokens).toContain('--figure-caption-fallback-bg: #F4F6F8;')
    expect(tokens).toContain('--figure-caption-text: #9CA5B2;')
    expect(tokens).toContain('--figure-caption-fallback-bg: #22252B;')
    expect(tokens).toContain('--figure-caption-text: #666A70;')
    expect(tokens).toContain('--figure-caption-fallback-bg: #EFEFE9;')
  })

  it('exposes showImageCaption and fallbackImageCaptionToAlt toggles in Preferences -> Image', () => {
    const prefImage = readRenderer('prefComponents/image/index.vue')

    expect(prefImage).toContain('showImageCaption')
    expect(prefImage).toContain('fallbackImageCaptionToAlt')
    expect(prefImage).toContain("onSelectChange('showImageCaption', value)")
    expect(prefImage).toContain("onSelectChange('fallbackImageCaptionToAlt', value)")
  })

  it('wires showImageCaption and fallbackImageCaptionToAlt into editor.vue and export helpers', () => {
    const editor = readRenderer('components/editorWithTabs/editor.vue')
    const markdownToHtml = readRenderer('util/markdownToHtml.ts')
    const splitPane = readRenderer('components/editorWithTabs/splitDocumentPane.vue')

    expect(editor).toContain('showImageCaption')
    expect(editor).toContain('fallbackImageCaptionToAlt')
    expect(markdownToHtml).toContain('fallbackImageCaptionToAlt')
    expect(splitPane).toContain('fallbackImageCaptionToAlt')
  })

  it('provides en and zh-CN translations for image caption preferences', () => {
    const en = readLocale('en.json')
    const zh = readLocale('zh-CN.json')

    for (const locale of [en, zh]) {
      expect(locale.preferences.image.caption.title).toBeTruthy()
      expect(locale.preferences.image.caption.showCaption).toBeTruthy()
      expect(locale.preferences.image.caption.fallbackToAlt).toBeTruthy()
    }
  })
})
