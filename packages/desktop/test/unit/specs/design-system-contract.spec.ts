import { beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// `theme.ts` reads the preload path surface while its configuration module is
// evaluated. Keep the contract test independent from Electron's preload.
vi.hoisted(() => {
  const scope = globalThis as unknown as {
    window?: { path?: { sep: string } }
  }
  scope.window ??= {}
  scope.window.path ??= { sep: '/' }
})

import {
  APPLICATION_APPEARANCE_ATTRIBUTE,
  APPLICATION_STYLE_ID,
  COMMON_STYLE_ID,
  CUSTOM_STYLE_ID,
  EDITOR_WIDTH_STYLE_ID,
  THEME_STYLE_ID
} from '@/config'
import { themes } from '@/prefComponents/theme/config'
import {
  addApplicationStyle,
  addCommonStyle,
  addCustomStyle,
  addThemeStyle,
  setEditorWidth
} from '@/util/theme'
import {
  getApplicationAppearance,
  getInitialAppearanceFromSearch,
  normalizeApplicationTheme,
  normalizeApplicationThemeSettings
} from 'common/theme'

const designTokenPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../src/renderer/src/assets/styles/design-tokens.css'
)
const preloadPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../src/preload/index.ts'
)
const rendererHtmlPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../src/renderer/index.html'
)

const readDesignTokens = (): string => {
  if (!existsSync(designTokenPath)) return ''
  return readFileSync(designTokenPath, 'utf8')
}

const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

const ruleBody = (css: string, selector: string): string => {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`${escapedSelector}\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? ''
}

const styleIds = (): string[] =>
  Array.from(document.head.querySelectorAll('style[id]')).map((style) => style.id)

describe('Inkiva application design-system contract', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.body.className = ''
    document.documentElement.removeAttribute(APPLICATION_APPEARANCE_ATTRIBUTE)
  })

  it('publishes semantic application tokens without engine namespaces', () => {
    const css = withoutComments(readDesignTokens())
    const tokens = [
      '--color-accent',
      '--color-accent-hover',
      '--color-accent-active',
      '--color-accent-soft',
      '--color-accent-selected',
      '--color-accent-focus',
      '--color-success',
      '--color-info',
      '--color-warning',
      '--color-danger',
      '--text-primary',
      '--text-secondary',
      '--text-tertiary',
      '--text-disabled',
      '--surface-editor',
      '--surface-chrome',
      '--surface-hover',
      '--surface-selected',
      '--surface-elevated',
      '--border-subtle',
      '--border-default',
      '--border-focus',
      '--icon-primary',
      '--icon-secondary',
      '--icon-disabled',
      '--radius-sm',
      '--radius-md',
      '--radius-lg',
      '--motion-fast',
      '--motion-normal',
      '--motion-slow'
    ]

    expect(existsSync(designTokenPath)).toBe(true)
    for (const token of tokens) {
      expect(css).toMatch(new RegExp(`${token.replaceAll('-', '\\-')}\\s*:`))
    }
    expect(css).not.toMatch(/--(?:mu|editor|theme)-[a-z0-9-]+\s*:/)
  })

  it('defines the Light foundation with the approved Inkiva blue', () => {
    const light = ruleBody(withoutComments(readDesignTokens()), ':root')

    expect(light).toContain('--color-accent: #0B63E5;')
    expect(light).toContain('--color-accent-hover: #0959D0;')
    expect(light).toContain('--color-accent-active: #084DB5;')
    expect(light).toContain('--surface-editor: #FFFFFF;')
    expect(light).toContain('--surface-chrome: #F7F8FA;')
    expect(light).toContain('--surface-hover: #F0F2F5;')
    expect(light).toContain('--border-subtle: #E7E9ED;')
    expect(light).toContain('--border-default: #DADDE3;')
    expect(light).toContain('--switch-off-bg: #C4CCD4;')
    expect(light).toContain('--switch-off-hover: #AEB8C2;')
    expect(light).toContain('--switch-off-knob: #FFFFFF;')
  })

  it('defines Dark and Paper foundations', () => {
    const css = withoutComments(readDesignTokens())
    const dark = ruleBody(css, ":root[data-inkiva-appearance='dark']")
    const paper = ruleBody(css, ":root[data-inkiva-appearance='paper']")

    expect(dark).toContain('--surface-editor: #1B1D21;')
    expect(dark).toContain('--surface-chrome: #181A1E;')
    expect(dark).toContain('--surface-hover: #24272D;')
    expect(dark).toContain('--border-subtle: #2B2F36;')
    expect(dark).toContain('--border-default: #363A42;')
    expect(dark).toContain('--color-accent: #4C9AFF;')
    expect(dark).toContain('--color-accent-hover: #66A8FF;')
    expect(dark).toContain('--color-accent-active: #3B8AE8;')
    expect(dark).toContain('--color-accent-solid: #2563EB;')
    expect(dark).toContain('--checkbox-border: #7F8996;')
    expect(dark).toContain('--switch-off-bg: #454C56;')
    expect(dark).toContain('--switch-off-hover: #545D6A;')
    expect(dark).toContain('--switch-off-knob: #E8EBF0;')

    expect(paper).toContain('--surface-editor: #F8F8F6;')
    expect(paper).toContain('--surface-chrome: #F1F2F0;')
    expect(paper).toContain('--surface-hover: #E9EBE8;')
    expect(paper).toContain('--text-primary: #303236;')
    expect(paper).toContain('--checkbox-border: #7A8187;')
    expect(paper).toContain('--switch-off-bg: #C2C6C1;')
    expect(paper).toContain('--switch-off-hover: #AEB3AD;')
    expect(paper).toContain('--switch-off-knob: #FFFFFF;')
  })

  it('meets WCAG 2.1 contrast thresholds for Dark accents and all-theme task checkboxes (UX-71-03)', () => {
    const css = withoutComments(readDesignTokens())
    const light = ruleBody(css, ':root')
    const dark = ruleBody(css, ":root[data-inkiva-appearance='dark']")
    const paper = ruleBody(css, ":root[data-inkiva-appearance='paper']")

    const readHexVar = (block: string, token: string): string => {
      const m = new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})`).exec(block)
      if (!m?.[1]) throw new Error(`Missing hex token ${token}`)
      return m[1]
    }
    const luminance = (hex: string): number => {
      const rgb = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0)
    }
    const contrast = (fg: string, bg: string): number => {
      const l1 = luminance(fg)
      const l2 = luminance(bg)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const darkAccent = readHexVar(dark, '--color-accent')
    expect(contrast(darkAccent, '#181A1E')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkAccent, '#1B1D21')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkAccent, '#25282E')).toBeGreaterThanOrEqual(4.5)

    const darkSolid = readHexVar(dark, '--color-accent-solid')
    expect(contrast('#FFFFFF', darkSolid)).toBeGreaterThanOrEqual(4.5)

    expect(contrast(readHexVar(light, '--checkbox-border'), '#FFFFFF')).toBeGreaterThanOrEqual(3.0)
    expect(contrast(readHexVar(paper, '--checkbox-border'), '#F8F8F6')).toBeGreaterThanOrEqual(3.0)
    expect(contrast(readHexVar(dark, '--checkbox-border'), '#1B1D21')).toBeGreaterThanOrEqual(3.0)
  })

  it('meets switch off-state track/knob contrast and theme separation across Light, Paper, and Dark (UX-71-04)', () => {
    const css = withoutComments(readDesignTokens())
    const light = ruleBody(css, ':root')
    const dark = ruleBody(css, ":root[data-inkiva-appearance='dark']")
    const paper = ruleBody(css, ":root[data-inkiva-appearance='paper']")

    const readHexVar = (block: string, token: string): string => {
      const m = new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})`).exec(block)
      if (!m?.[1]) throw new Error(`Missing hex token ${token}`)
      return m[1]
    }
    const luminance = (hex: string): number => {
      const rgb = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0)
    }
    const contrast = (fg: string, bg: string): number => {
      const l1 = luminance(fg)
      const l2 = luminance(bg)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const lightBg = readHexVar(light, '--switch-off-bg')
    const lightHover = readHexVar(light, '--switch-off-hover')
    const lightKnob = readHexVar(light, '--switch-off-knob')
    expect(contrast(lightBg, '#F7F8FA')).toBeGreaterThanOrEqual(1.5)
    expect(contrast(lightKnob, lightBg)).toBeGreaterThanOrEqual(1.5)
    expect(contrast(lightKnob, lightHover)).toBeGreaterThan(contrast(lightKnob, lightBg))

    const paperBg = readHexVar(paper, '--switch-off-bg')
    const paperHover = readHexVar(paper, '--switch-off-hover')
    const paperKnob = readHexVar(paper, '--switch-off-knob')
    expect(contrast(paperBg, '#F1F2F0')).toBeGreaterThanOrEqual(1.5)
    expect(contrast(paperKnob, paperBg)).toBeGreaterThanOrEqual(1.5)
    expect(contrast(paperKnob, paperHover)).toBeGreaterThan(contrast(paperKnob, paperBg))

    const darkBg = readHexVar(dark, '--switch-off-bg')
    const darkHover = readHexVar(dark, '--switch-off-hover')
    const darkKnob = readHexVar(dark, '--switch-off-knob')
    expect(luminance(darkBg)).toBeLessThan(0.15)
    expect(contrast(darkBg, '#1B1D21')).toBeGreaterThanOrEqual(1.8)
    expect(contrast(darkHover, '#1B1D21')).toBeGreaterThan(contrast(darkBg, '#1B1D21'))
    expect(contrast(darkKnob, darkBg)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkKnob, darkHover)).toBeGreaterThanOrEqual(4.5)
  })

  it('defines the shared motion scale and reduced-motion fallback', () => {
    const css = withoutComments(readDesignTokens())

    expect(css).toContain('--motion-fast: 120ms;')
    expect(css).toContain('--motion-normal: 180ms;')
    expect(css).toContain('--motion-slow: 240ms;')
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)
    expect(css).toContain('--motion-fast: 0ms;')
    expect(css).toContain('--motion-normal: 0ms;')
    expect(css).toContain('--motion-slow: 0ms;')
  })

  it('classifies the three canonical application appearances', () => {
    expect(getApplicationAppearance('light')).toBe('light')
    expect(getApplicationAppearance('dark')).toBe('dark')
    expect(getApplicationAppearance('paper')).toBe('paper')
    expect(getApplicationAppearance('unknown-theme')).toBe('light')
  })

  it('normalizes retired and unknown theme values to selectable appearances', () => {
    expect(normalizeApplicationTheme('inkiva-dark')).toBe('light')
    expect(normalizeApplicationTheme('inkiva-paper')).toBe('light')
    expect(normalizeApplicationTheme('dracula')).toBe('light')

    expect(
      normalizeApplicationThemeSettings({
        theme: 'inkiva-dark',
        lightModeTheme: 'ayu-light',
        darkModeTheme: 'dark',
        language: 'zh-CN'
      })
    ).toEqual({
      theme: 'light',
      lightModeTheme: 'light',
      darkModeTheme: 'dark',
      language: 'zh-CN'
    })
  })

  it('derives the initial appearance from the renderer URL before Vue mounts', () => {
    expect(getInitialAppearanceFromSearch('?theme=dark')).toBe('dark')
    expect(getInitialAppearanceFromSearch('?theme=paper')).toBe('paper')
    expect(getInitialAppearanceFromSearch('?theme=inkiva-dark')).toBe('light')
    expect(getInitialAppearanceFromSearch('')).toBe('light')
  })

  it('keeps preload and the inline shell wired for first-paint appearance', () => {
    const preload = readFileSync(preloadPath, 'utf8')
    const html = readFileSync(rendererHtmlPath, 'utf8')

    expect(preload).toContain('getInitialAppearanceFromSearch')
    expect(preload).toContain('data-inkiva-appearance')
    expect(preload).toContain('const applyInitialAppearance')
    expect(preload).toContain("document.addEventListener('DOMContentLoaded'")
    expect(preload).toContain("document.removeEventListener('DOMContentLoaded'")
    expect(html).toContain("html[data-inkiva-appearance='dark']")
    expect(html).toContain("html[data-inkiva-appearance='paper']")
  })

  it('exposes only the three canonical theme choices', () => {
    expect(themes.map(({ name }) => name)).toEqual(['light', 'dark', 'paper'])
  })

  it('sets application appearance using the canonical theme sheet', () => {
    addThemeStyle('dark')

    expect(document.documentElement.getAttribute(APPLICATION_APPEARANCE_ATTRIBUTE)).toBe('dark')
    expect(document.querySelector(`#${THEME_STYLE_ID}`)).not.toBeNull()
    expect(document.querySelector(`#${APPLICATION_STYLE_ID}`)).not.toBeNull()
    expect(document.body.classList.contains('dark')).toBe(true)

    addThemeStyle('light')

    expect(document.documentElement.getAttribute(APPLICATION_APPEARANCE_ATTRIBUTE)).toBe('light')
    expect(document.body.classList.contains('dark')).toBe(false)

    addThemeStyle('paper')
    expect(document.documentElement.getAttribute(APPLICATION_APPEARANCE_ATTRIBUTE)).toBe('paper')
    expect(document.body.classList.contains('dark')).toBe(false)
  })

  it('keeps dynamic style sheets in canonical cascade order', () => {
    addCustomStyle({ customCss: ':root { --color-accent: #ff00ff; }' })
    setEditorWidth('60%')
    addCommonStyle({ codeFontFamily: 'Courier New', codeFontSize: 14 })
    addThemeStyle('light')
    addApplicationStyle()

    expect(styleIds()).toEqual([
      THEME_STYLE_ID,
      APPLICATION_STYLE_ID,
      COMMON_STYLE_ID,
      EDITOR_WIDTH_STYLE_ID,
      CUSTOM_STYLE_ID
    ])
    expect(document.head.lastElementChild?.id).toBe(CUSTOM_STYLE_ID)
  })

  it('clears stale custom CSS without leaving it in an earlier layer', () => {
    addCustomStyle({ customCss: '.test { color: red; }' })
    addCustomStyle({ customCss: '' })

    expect(document.querySelector(`#${CUSTOM_STYLE_ID}`)?.textContent).toBe('')
  })
})
