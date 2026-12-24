import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WHATS_NEW_RELEASE_HIGHLIGHTS } from '@shared/onboardingDiscovery/whatsNewState'

const repoRoot = resolve(__dirname, '../../../../..')
const rendererRoot = resolve(__dirname, '../../../src/renderer/src')
const localesDir = resolve(__dirname, '../../../static/locales')
const docsRoot = resolve(repoRoot, 'packages/website/content/docs')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const readDoc = (relPath: string): string =>
  readFileSync(resolve(docsRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const readLocale = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(localesDir, file), 'utf8')) as Record<string, unknown>

const flattenKeys = (
  obj: Record<string, unknown>,
  prefix = '',
  out: Record<string, unknown> = {}
): Record<string, unknown> => {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenKeys(v as Record<string, unknown>, key, out)
    } else {
      out[key] = v
    }
  }
  return out
}

const extractPlaceholders = (s: string): string[] =>
  Array.from(new Set(Array.from(s.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]))).sort()

const luminance = (hex: string): number => {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const lin = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

const contrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = luminance(fgHex)
  const l2 = luminance(bgHex)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

const extractBlock = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? ''
}

describe('v0.17.0 Round 2 Stream C (UI WCAG AA, Export Body, WhatsNew, 10 Locales, A11y, Docs)', () => {
  it('defines --color-warning-solid (#9A4D0C) across 3 themes and meets WCAG AA >= 4.5:1 on solid danger/warning buttons', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')
    expect(contrastRatio('#FFFFFF', '#9A4D0C')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#FFFFFF', '#B91C1C')).toBeGreaterThanOrEqual(4.5)

    for (const selector of [
      ':root',
      ":root[data-inkiva-appearance='dark']",
      ":root[data-inkiva-appearance='paper']"
    ]) {
      expect(extractBlock(tokens, selector), selector).toMatch(/--color-warning-solid:\s*#9A4D0C/i)
    }

    const editorWithTabs = readRenderer('components/editorWithTabs/index.vue')
    expect(editorWithTabs).toMatch(/\.os-ro-intercept-cta\s*\{[^}]*background:\s*var\(--color-warning-solid\)[^}]*color:\s*var\(--text-on-accent\)/)
    expect(editorWithTabs).toMatch(/\.as-fail__i\s*\{[^}]*background:\s*var\(--color-danger-solid\)[^}]*color:\s*var\(--text-on-accent\)/)

    const exportCenterCss = readRenderer('components/exportCenter/exportCenter.css')
    expect(exportCenterCss).toMatch(/\.ec-btn--danger\s*\{[^}]*background:\s*var\(--color-danger-solid\)[^}]*color:\s*var\(--text-on-accent\)/)

    const batchExport = readRenderer('components/batchExport/BatchExportDialog.vue')
    expect(batchExport).toMatch(/\.batch-export-btn\.is-danger\s*\{[^}]*background:\s*var\(--color-danger-solid\)[^}]*color:\s*var\(--text-on-accent\)/)
    expect(batchExport).toMatch(/\.batch-export-btn\.is-danger:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--color-danger-solid-hover\)[^}]*color:\s*var\(--text-on-accent\)/)

    const searchVue = readRenderer('components/search/index.vue')
    expect(searchVue).toMatch(/\.input-wrapper \.error-msg\s*\{[^}]*background:\s*var\(--color-danger-solid\)[^}]*color:\s*var\(--text-on-accent\)/)
  })

  it('aligns EXPORT_APPEARANCE_BODY_CSS across light, dark, and paper (including .markdown-body)', () => {
    const enhance = readRenderer('util/inkivayaExportEnhance.ts')
    expect(enhance).toMatch(/light:\s*'[^']*#ffffff[^']*#1f2329[^']*\.markdown-body[^']*#ffffff[^']*#1f2329/i)
    expect(enhance).toMatch(/dark:\s*'[^']*#1b1d21[^']*#e8ebf0[^']*\.markdown-body[^']*#1b1d21[^']*#e8ebf0/i)
    expect(enhance).toMatch(/paper:\s*'[^']*#f8f8f6[^']*#303236[^']*\.markdown-body[^']*#f8f8f6[^']*#303236/i)
  })

  it('updates WhatsNew highlights with BL-136 and Notion workspace-folder requirement', () => {
    const joinedZh = WHATS_NEW_RELEASE_HIGHLIGHTS.map((h) => `${h.titleZh} ${h.summaryZh}`).join(' ')
    const joinedEn = WHATS_NEW_RELEASE_HIGHLIGHTS.map((h) => `${h.titleEn} ${h.summaryEn}`).join(' ')

    expect(joinedZh).toContain('悬停')
    expect(joinedZh).toContain('拖选')
    expect(joinedEn).toMatch(/hover card/i)
    expect(joinedEn).toContain('(requires an open workspace folder)')
  })

  it('aligns en/zh-CN autoReplaceEnabledNotes and hotExitEnabledNotes with actual runtime behavior', () => {
    const en = flattenKeys(readLocale('en.json'))
    const zh = flattenKeys(readLocale('zh-CN.json'))

    expect(String(en['preferences.editor.writingBehavior.autoReplaceEnabledNotes'])).toMatch(/space-triggered/i)
    expect(String(en['preferences.editor.writingBehavior.autoReplaceEnabledNotes'])).toMatch(/WYSIWYG/i)
    expect(String(zh['preferences.editor.writingBehavior.autoReplaceEnabledNotes'])).toContain('所见即所得')
    expect(String(zh['preferences.editor.writingBehavior.autoReplaceEnabledNotes'])).toContain('空格')

    expect(String(en['preferences.general.autoSave.hotExitEnabledNotes'])).toMatch(/encrypted/i)
    expect(String(en['preferences.general.autoSave.hotExitEnabledNotes'])).toMatch(/prompt/i)
    expect(String(zh['preferences.general.autoSave.hotExitEnabledNotes'])).toContain('加密')
    expect(String(zh['preferences.general.autoSave.hotExitEnabledNotes'])).toContain('确认')
  })

  it('adds import.dropOverlayTitle to all 10 locales and enforces 100% {var} placeholder parity against en.json', () => {
    const en = flattenKeys(readLocale('en.json'))
    const localeFiles = readdirSync(localesDir)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.min.json') && f !== 'en.json')
      .sort()

    expect(localeFiles).toHaveLength(9)
    const missingDrop: string[] = []
    const varMismatches: string[] = []

    for (const file of localeFiles) {
      const loc = flattenKeys(readLocale(file))
      if (!loc['import.dropOverlayTitle'] || String(loc['import.dropOverlayTitle']).trim().length === 0) {
        missingDrop.push(file)
      }
      for (const [k, enVal] of Object.entries(en)) {
        if (!(k in loc) || typeof enVal !== 'string' || typeof loc[k] !== 'string') continue
        const enVars = extractPlaceholders(enVal)
        const locVars = extractPlaceholders(loc[k] as string)
        if (enVars.join(',') !== locVars.join(',')) {
          varMismatches.push(`${file}:${k} expected={${enVars.join(',')}} actual={${locVars.join(',')}}`)
        }
      }
    }

    expect(missingDrop).toEqual([])
    expect(varMismatches).toEqual([])
  })

  it('adds aria-labels on ContextBundleDrawer checkboxes and converges z-index values to --z-modal', () => {
    const drawer = readRenderer('components/contextBundle/ContextBundleDrawer.vue')
    expect(drawer).toContain(':aria-label="entry.relativePath"')
    expect(drawer).toContain(':aria-label="sec.title"')

    const indexCss = readRenderer('assets/styles/index.css')
    expect(indexCss).toMatch(/\.image-viewer\s*\{[^}]*z-index:\s*calc\(var\(--z-modal,\s*200\)\s*\+\s*10\)/)

    const keyDialog = readRenderer('prefComponents/keybindings/key-input-dialog.vue')
    expect(keyDialog).toMatch(/z-index:\s*var\(--z-modal,\s*200\)/)
  })

  it('updates CHANGELOG, PREFERENCES, KEYBINDINGS, and EDITING docs (EN + ZH) for encrypted hot-exit exception, BL-135, and BL-136', () => {
    const changelog = readDoc('CHANGELOG.md')
    expect(changelog).toMatch(/encrypted documents still prompt/i)
    expect(changelog).toContain('加密文档在退出时仍会弹出保存确认')

    const prefsEn = readDoc('end-user/PREFERENCES.md')
    const prefsZh = readDoc('zh-CN/preferences.md')
    expect(prefsEn).toMatch(/encrypted.*prompt/i)
    expect(prefsZh).toContain('加密文档')

    const kbEn = readDoc('end-user/KEYBINDINGS.md')
    const kbZh = readDoc('zh-CN/key-bindings.md')
    expect(kbEn).toContain('paragraph.bulk-shift-headings')
    expect(kbZh).toContain('paragraph.bulk-shift-headings')

    const edEn = readDoc('end-user/EDITING.md')
    const edZh = readDoc('zh-CN/editing.md')
    expect(edEn).toContain('BL-136')
    expect(edZh).toContain('BL-136')
  })
})
