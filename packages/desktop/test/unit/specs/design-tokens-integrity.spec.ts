import { readFileSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const readDesktop = (relPath: string): string =>
  readFileSync(resolve(desktopRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const extractRuleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? ''
}

const walkFiles = (dir: string, exts: RegExp): string[] => {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts))
    } else if (exts.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

const REQUIRED_EL_BRIDGE_VARS = [
  '--el-color-primary',
  '--el-bg-color',
  '--el-bg-color-page',
  '--el-bg-color-overlay',
  '--el-fill-color-blank',
  '--el-fill-color-light',
  '--el-fill-color-lighter',
  '--el-text-color-primary',
  '--el-text-color-regular',
  '--el-text-color-secondary',
  '--el-text-color-placeholder',
  '--el-border-color',
  '--el-border-color-light',
  '--el-border-color-lighter',
  '--el-disabled-bg-color',
  '--el-disabled-text-color',
  '--el-disabled-border-color',
  '--el-mask-color',
  '--el-dialog-bg-color',
  '--el-dialog-title-font-size',
  '--el-switch-off-color',
  '--el-switch-on-color'
] as const

const REQUIRED_MISSING_VARS = [
  '--font-family-mono',
  '--font-mono',
  '--codeFontFamily',
  '--font-ui',
  '--title-bar-height',
  '--overlay-backdrop',
  '--backdrop-overlay',
  '--surface-subtle',
  '--text-on-accent',
  '--space-10',
  '--editorBottomOverscrollPadding'
] as const

const PR1A_VUE_FILES = [
  'components/webClipper/WebClipperDialog.vue',
  'components/publishCopy/PublishCopyDialog.vue',
  'components/typstExport/TypstExportDialog.vue',
  'components/orphanImages/OrphanImagesDialog.vue',
  'components/bookExport/BookExportDialog.vue',
  'components/about/index.vue',
  'components/preflight/PreflightDrawer.vue',
  'components/preflight/PreflightSecurityHubSection.vue',
  'components/encryption/DocumentEncryptionModal.vue',
  'components/liveLinks/PromptRunnerDrawer.vue',
  'components/editorWithTabs/GotoLineDialog.vue',
  'components/viewMorph/ViewMorphGantt.vue',
  'prefComponents/editor/SnippetManagerSection.vue',
  'prefComponents/markdown/index.vue',
  'prefComponents/image/index.vue',
  'prefComponents/image/components/uploader/index.vue',
  'prefComponents/keybindings/index.vue'
] as const

const LOCALE_FILES = [
  'de.json',
  'en.json',
  'es.json',
  'fr.json',
  'ja.json',
  'ko.json',
  'pt.json',
  'tr.json',
  'zh-CN.json',
  'zh-TW.json'
] as const

describe('PR 1A: Design Token integrity, Element Plus three-theme bridge, emColor, jargon/emoji & focus-visible gates', () => {
  it('defines Element Plus --el-* bridges, color-scheme, and 11 previously undefined CSS variables across Light, Dark, and Paper', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')
    const lightBlock = extractRuleBody(tokens, ':root')
    const darkBlock = extractRuleBody(tokens, ":root[data-inkiva-appearance='dark']")
    const paperBlock = extractRuleBody(tokens, ":root[data-inkiva-appearance='paper']")

    expect(lightBlock).toContain('color-scheme: light;')
    expect(darkBlock).toContain('color-scheme: dark;')
    expect(paperBlock).toContain('color-scheme: light;')

    for (const [themeName, block] of [
      ['light', lightBlock],
      ['dark', darkBlock],
      ['paper', paperBlock]
    ] as const) {
      for (const v of REQUIRED_EL_BRIDGE_VARS) {
        expect(block, `${themeName} missing ${v}`).toContain(`${v}:`)
      }
      expect(block, `${themeName} switch off color`).toContain('--el-switch-off-color: var(--switch-off-bg);')
      expect(block, `${themeName} switch on color`).toContain('--el-switch-on-color: var(--color-accent-solid);')
    }

    for (const v of REQUIRED_MISSING_VARS) {
      expect(lightBlock, `light missing ${v}`).toContain(`${v}:`)
    }
    expect(darkBlock).toContain('--surface-subtle:')
    expect(darkBlock).toContain('--overlay-backdrop:')
    expect(paperBlock).toContain('--surface-subtle:')
    expect(paperBlock).toContain('--overlay-backdrop:')
  })

  it('fixes Element Plus dark dialog title, radio, slider, and disabled input styles in index.css', () => {
    const indexCss = readRenderer('assets/styles/index.css')
    expect(indexCss).toMatch(/\.el-dialog__title\s*\{[^}]*color:\s*var\(--text-primary\)/)
    expect(indexCss).toMatch(/\.el-radio__inner\s*\{[^}]*background:\s*var\(--surface-editor\)/)
    expect(indexCss).toMatch(/\.el-slider__runway\s*\{[^}]*background:\s*var\(--border-default\)/)
    expect(indexCss).toMatch(/\.el-slider__button\s*\{[^}]*background:\s*var\(--surface-elevated\)/)
  })

  it('sets italic --emColor to inherit across Light, Dark, and Paper themes', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')
    const indexCss = readRenderer('assets/styles/index.css')
    const darkThemeCss = readRenderer('assets/themes/dark.theme.css')

    expect(indexCss).toMatch(/--emColor:\s*inherit;/)
    expect(darkThemeCss).toMatch(/--emColor:\s*inherit;/)
    expect(extractRuleBody(tokens, ':root')).toMatch(/--emColor:\s*inherit;/)
    expect(extractRuleBody(tokens, ":root[data-inkiva-appearance='dark']")).toMatch(/--emColor:\s*inherit;/)
    expect(extractRuleBody(tokens, ":root[data-inkiva-appearance='paper']")).toMatch(/--emColor:\s*inherit;/)
  })

  it('has zero undefined CSS custom properties in renderer/src (excluding --el-* and --mu-*)', () => {
    const defSources = [
      readRenderer('assets/styles/design-tokens.css'),
      readRenderer('assets/styles/index.css'),
      readRenderer('assets/themes/dark.theme.css')
    ].join('\n')

    const defined = new Set<string>()
    for (const m of defSources.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)) {
      defined.add(m[1])
    }

    // Export themes and scoped component-local CSS vars are self-defined in their files
    const files = walkFiles(rendererRoot, /\.(vue|css|ts)$/)
    const undefinedRefs: string[] = []
    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      const localDefined = new Set(defined)
      for (const m of content.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)) {
        localDefined.add(m[1])
      }
      for (const m of content.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
        const name = m[1]
        if (name.startsWith('--el-') || name.startsWith('--mu-')) continue
        if (!localDefined.has(name)) {
          undefinedRefs.push(`${relative(rendererRoot, file)}: ${name}`)
        }
      }
    }

    expect(undefinedRefs).toEqual([])
  })

  it('eliminates internal jargon (BL-xxx, Engine 1-5, @inkiva/kernel, ssrfGuard, DeliveryTargetAdapter, CM6) from locales and PR 1A templates', () => {
    const jargonRe = /BL-[0-9]+|ssrfGuard|DeliveryTargetAdapter|@inkiva\/kernel|\(CM6\)|引擎\s*[1-5]|Engine\s*[1-5]/
    const hits: string[] = []

    for (const file of LOCALE_FILES) {
      const text = readDesktop(`static/locales/${file}`)
      const lines = text.split('\n')
      lines.forEach((line, idx) => {
        if (jargonRe.test(line)) {
          hits.push(`static/locales/${file}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    for (const rel of PR1A_VUE_FILES) {
      const vue = readRenderer(rel)
      const tplMatch = vue.match(/<template>[\s\S]*<\/template>/)
      if (!tplMatch) continue
      const noComments = tplMatch[0].replace(/<!--[\s\S]*?-->/g, '')
      noComments.split('\n').forEach((line, idx) => {
        if (jargonRe.test(line)) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    expect(hits).toEqual([])
  })

  it('replaces system emojis (⚠, 🔒, 🛡) in PR 1A Vue templates and locales with linear SVGs / clean text', () => {
    const emojiRe = /⚠|🔒|🛡/
    const hits: string[] = []

    for (const file of LOCALE_FILES) {
      const text = readDesktop(`static/locales/${file}`)
      text.split('\n').forEach((line, idx) => {
        if (emojiRe.test(line)) {
          hits.push(`static/locales/${file}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    for (const rel of PR1A_VUE_FILES) {
      const vue = readRenderer(rel)
      const tplMatch = vue.match(/<template>[\s\S]*<\/template>/)
      if (!tplMatch) continue
      const noComments = tplMatch[0].replace(/<!--[\s\S]*?-->/g, '')
      noComments.split('\n').forEach((line, idx) => {
        if (emojiRe.test(line)) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    expect(hits).toEqual([])
  })

  it('converts residual :focus selectors to :focus-visible in PR 1A components and index.css', () => {
    const filesToCheck = ['assets/styles/index.css', ...PR1A_VUE_FILES]
    const hits: string[] = []

    for (const rel of filesToCheck) {
      const content = readRenderer(rel)
      const lines = content.split('\n')
      lines.forEach((line, idx) => {
        if (/:focus(?![-\w])/.test(line) && !line.includes(':focus-visible') && !line.includes(':focus-within')) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    expect(hits).toEqual([])
  })

  it('fixes about/index.vue close button & single-year copyright, keybindings trailing period & dangling border, PublishCopyDialog states, and BookExportDialog labels', () => {
    const aboutVue = readRenderer('components/about/index.vue')
    expect(aboutVue).not.toContain(':show-close="false"')
    expect(aboutVue).toContain(':show-close="true"')

    const zhCn = JSON.parse(readDesktop('static/locales/zh-CN.json')) as {
      about: { copyright: string }
      export: { book: { bookTitleLabel: string; authorLabel: string; toc: string } }
    }
    const en = JSON.parse(readDesktop('static/locales/en.json')) as {
      about: { copyright: string }
    }
    expect(zhCn.about.copyright).not.toContain('2026-{year}')
    expect(en.about.copyright).not.toContain('2026-{year}')

    const keybindingsVue = readRenderer('prefComponents/keybindings/index.vue')
    expect(keybindingsVue).not.toMatch(/<\/a>\s*\./)
    expect(keybindingsVue).not.toMatch(/border-right:\s*1px solid var\(--border-subtle\)/)

    const publishCopyVue = readRenderer('components/publishCopy/PublishCopyDialog.vue')
    expect(publishCopyVue).not.toContain('deliveryAdapterHint')
    expect(publishCopyVue).toMatch(/\.pcd-preset-btn:disabled[\s\S]*background:\s*var\(--surface-disabled/)

    const bookExportVue = readRenderer('components/bookExport/BookExportDialog.vue')
    expect(bookExportVue).not.toContain('PDF (Built-in)')
    expect(zhCn.export.book.bookTitleLabel).not.toContain('Book Title')
    expect(zhCn.export.book.authorLabel).not.toContain('Author')
    expect(zhCn.export.book.toc).not.toContain('TOC')
  })

  it('removes internal E1~E5 engine badge from ContextualHintCapsule.vue and unused .ch-engine style', () => {
    const capsuleVue = readRenderer('components/onboarding/ContextualHintCapsule.vue')
    const onboardingCss = readRenderer('components/onboarding/onboarding.css')

    expect(capsuleVue).not.toContain('E{{ activeHint.engine }}')
    expect(capsuleVue).not.toContain('ch-engine')
    expect(onboardingCss).not.toContain('.ch-engine')
  })
})
