import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const renderer = resolve(repoRoot, 'packages/desktop/src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(renderer, relPath), 'utf8')

const readRepo = (relPath: string): string =>
  readFileSync(resolve(repoRoot, relPath), 'utf8')

type Rgb = [number, number, number]

const parseVars = (css: string): Record<string, string> => {
  const vars: Record<string, string> = {}
  const re = /(--[\w-]+)\s*:\s*([^;]+);/g
  let match: RegExpExecArray | null
  while ((match = re.exec(css))) vars[match[1]] = match[2].trim()
  return vars
}

const ruleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? ''
}

const toRgb = (raw: string): Rgb => {
  const hex = raw.trim().replace(/^#/, '')
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16)
  ]
}

const blendOver = (rawOverlay: string, bg: Rgb): Rgb => {
  const match = rawOverlay.trim().match(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)%\s*\)/i)
  if (!match) throw new Error(`Expected rgb(r g b / a%) string, received: ${rawOverlay}`)
  const alpha = parseFloat(match[4]) / 100
  return [
    Math.round(Number(match[1]) * alpha + bg[0] * (1 - alpha)),
    Math.round(Number(match[2]) * alpha + bg[1] * (1 - alpha)),
    Math.round(Number(match[3]) * alpha + bg[2] * (1 - alpha))
  ]
}

const relativeLuminance = ([r, g, b]: Rgb): number => {
  const linear = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

const contrast = (fg: Rgb, bg: Rgb): number => {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const LEGACY_MARKTEXT_VARS = [
  '--themeColor',
  '--highlightThemeColor',
  '--editorColor',
  '--editorColor50',
  '--editorColor30',
  '--floatBgColor',
  '--floatHoverColor',
  '--floatBorderColor',
  '--floatFontColor',
  '--floatShadow',
  '--inputBgColor',
  '--itemBgColor',
  '--borderColor',
  '--sideBarColor',
  '--sideBarTitleColor',
  '--sideBarTextColor',
  '--sideBarIconColor',
  '--iconColor',
  '--notificationErrorBg',
  '--notificationErrorColor',
  '--buttonPrimaryBgColor',
  '--buttonPrimaryBgColorHover',
  '--buttonPrimaryBgColorActive',
  '--buttonPrimaryFontColor',
  '--buttonPrimaryFontColorHover',
  '--buttonPrimaryFontColorActive'
] as const

describe('M5 BL-011 empty states, toast, responsive find bar, and legacy CSS cleanup', () => {
  it('adds gentle empty-state SVG, bilingual copy, and accent-solid CTA to sidebar tree and search', () => {
    const tree = readRenderer('components/sideBar/tree.vue')
    const search = readRenderer('components/sideBar/search.vue')

    expect(tree).toContain('empty-state-icon')
    expect(tree).toContain('sideBar.tree.noFolderDescription')
    expect(search).toContain('empty-state-icon')
    expect(search).toContain('sideBar.search.noFolderDescription')
    expect(search).toContain('sideBar.search.emptyPrompt')

    for (const file of ['en.json', 'zh-CN.json']) {
      const locale = JSON.parse(readRepo(`packages/desktop/static/locales/${file}`)) as {
        sideBar?: {
          tree?: Record<string, string>
          search?: Record<string, string>
        }
      }
      expect(locale.sideBar?.tree?.noFolderDescription, file).toBeTruthy()
      expect(locale.sideBar?.search?.noFolderDescription, file).toBeTruthy()
      expect(locale.sideBar?.search?.emptyPrompt, file).toBeTruthy()
    }
  })

  it('keeps Toast close button softly visible and renders the left stripe with ::before', () => {
    const html = readRenderer('services/notification/index.html')
    const css = readRenderer('services/notification/index.css')

    expect(html).toMatch(/<button[^>]*class="close"/)
    expect(css).toMatch(/(?:\.mt-notification|&)::before/)
    expect(css).toContain('var(--toast-accent')
    expect(css).not.toMatch(/border-left:\s*2px\s+solid/)
    expect(css).not.toMatch(/\.close\s*\{[\s\S]*?opacity:\s*0;/)
    expect(css).toMatch(/\.close\s*\{[\s\S]*?opacity:\s*0\.65;/)
  })

  it('makes the in-page find bar responsive on narrow windows', () => {
    const searchBar = readRenderer('components/search/index.vue')
    expect(searchBar).toContain('width: min(400px, calc(100% - 24px));')
  })

  it('removes legacy MarkText CSS variables from the target UI components', () => {
    const legacyPattern = new RegExp(
      `var\\(\\s*(?:${LEGACY_MARKTEXT_VARS.join('|')})\\b`
    )
    const files = [
      'components/search/index.vue',
      'components/import/index.vue',
      'components/recoveryCenter/index.vue',
      'components/editorWithTabs/editor.vue',
      'components/exportSettings/index.vue',
      'components/rename/index.vue',
      'components/titleBar/index.vue',
      'components/recent/index.vue',
      'components/sideBar/tree.vue',
      'components/sideBar/search.vue',
      'components/exportSettings/PdfPreviewPanel.vue',
      'components/editorWithTabs/tabs.vue',
      'components/editorWithTabs/sourceCode.vue',
      'components/about/index.vue'
    ]

    for (const file of files) {
      expect(readRenderer(file), `${file} should not reference legacy CSS vars`).not.toMatch(
        legacyPattern
      )
    }
  })

  it('renders the 6px status indicator dot inside the source-mode exit pill', () => {
    const statusBar = readRenderer('components/statusBar/EditorStatusBar.vue')
    expect(statusBar).toContain('statusbar-source-dot')
    expect(statusBar).toMatch(/\.statusbar-source-dot[\s\S]*width:\s*6px;[\s\S]*height:\s*6px;/)
  })

  it('keeps Muya danger text and soft danger hover >= 4.5:1 across Light, Paper, and Dark themes', () => {
    const tokensCss = readRenderer('assets/styles/design-tokens.css')
    const light = parseVars(ruleBody(tokensCss, ':root'))
    const paper = { ...light, ...parseVars(ruleBody(tokensCss, ":root[data-inkiva-appearance='paper']")) }
    const dark = { ...light, ...parseVars(ruleBody(tokensCss, ":root[data-inkiva-appearance='dark']")) }

    for (const [name, vars] of Object.entries({ light, paper, dark })) {
      const elevated = toRgb(vars['--surface-elevated'])
      const dangerText = toRgb(vars['--color-danger-text'])
      const dangerHoverBg = blendOver(vars['--color-danger-soft'], elevated)
      expect(contrast(dangerText, elevated), `${name} danger-text on elevated`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(dangerText, dangerHoverBg), `${name} danger-text on danger-soft`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
