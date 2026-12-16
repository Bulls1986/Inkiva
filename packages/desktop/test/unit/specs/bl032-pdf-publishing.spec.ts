import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getCssForOptions } from '@/util/pdf'
import {
  buildAuthorImageSettlementPayload,
  buildSettlementEvalScript
} from '../../../src/main/pdfPreview/isolatedPrintShell'
import {
  MARGIN_PRESETS,
  HEADER_FOOTER_PRESETS,
  resolveMarginPreset,
  applyHeaderFooterPreset,
  resolveHeaderFooterPreset
} from '@/components/exportSettings/presets'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const muyaRoot = resolve(desktopRoot, '../muya')

const readDesktop = (rel: string): string => readFileSync(resolve(desktopRoot, rel), 'utf8')
const readMuya = (rel: string): string => readFileSync(resolve(muyaRoot, rel), 'utf8')
const readJson = (rel: string): Record<string, unknown> => JSON.parse(readDesktop(rel)) as Record<string, unknown>

describe('BL-032 AC-01: Paper, margin, and header/footer presets in segmented UI', () => {
  it('defines compact (12mm), standard (20mm), and wide (28mm) margin presets and resolves custom tweaks to null', () => {
    expect(MARGIN_PRESETS.compact).toEqual({ top: 12, right: 12, bottom: 12, left: 12 })
    expect(MARGIN_PRESETS.standard).toEqual({ top: 20, right: 20, bottom: 20, left: 20 })
    expect(MARGIN_PRESETS.wide).toEqual({ top: 28, right: 28, bottom: 28, left: 28 })

    expect(resolveMarginPreset({ top: 12, right: 12, bottom: 12, left: 12 })).toBe('compact')
    expect(resolveMarginPreset({ top: 20, right: 20, bottom: 20, left: 20 })).toBe('standard')
    expect(resolveMarginPreset({ top: 28, right: 28, bottom: 28, left: 28 })).toBe('wide')
    expect(resolveMarginPreset({ top: 15, right: 20, bottom: 20, left: 20 })).toBeNull()
  })

  it('defines 4 header/footer/page-number presets that populate BL-001 variables and support fine-tuning', () => {
    expect(Object.keys(HEADER_FOOTER_PRESETS)).toEqual([
      'none',
      'minimalPage',
      'titleAndPage',
      'academic'
    ])

    const minimal = applyHeaderFooterPreset('minimalPage')
    expect(minimal.headerType).toBe(0)
    expect(minimal.footerType).toBe(1)
    expect(minimal.footerTextCenter).toBe('{{page}} / {{pages}}')
    expect(resolveHeaderFooterPreset(minimal)).toBe('minimalPage')

    const titleAndPage = applyHeaderFooterPreset('titleAndPage')
    expect(titleAndPage.headerType).toBe(1)
    expect(titleAndPage.headerTextCenter).toBe('{{title}}')
    expect(titleAndPage.footerType).toBe(1)
    expect(titleAndPage.footerTextCenter).toBe('{{page}} / {{pages}}')
    expect(resolveHeaderFooterPreset(titleAndPage)).toBe('titleAndPage')

    const academic = applyHeaderFooterPreset('academic')
    expect(academic.headerType).toBe(2)
    expect(academic.headerTextLeft).toBe('{{title}}')
    expect(academic.headerTextRight).toBe('{{date}}')
    expect(academic.footerType).toBe(2)
    expect(academic.footerTextLeft).toBe('{{filename}}')
    expect(academic.footerTextRight).toBe('{{page}} / {{pages}}')
    expect(academic.headerFooterCustomize).toBe(true)
    expect(academic.headerFooterStyled).toBe(true)
    expect(resolveHeaderFooterPreset(academic)).toBe('academic')

    // Fine-tuning any BL-001 variable field deselects the preset without breaking fields
    expect(resolveHeaderFooterPreset({ ...academic, headerTextRight: 'Draft' })).toBeNull()
  })

  it('embeds 28px role="radiogroup" segmented controls with design tokens in exportSettings/index.vue and no new modal', () => {
    const vue = readDesktop('src/renderer/src/components/exportSettings/index.vue')
    expect(vue).toContain('data-testid="pdf-paper-preset-group"')
    expect(vue).toContain('data-testid="pdf-margin-preset-group"')
    expect(vue).toContain('data-testid="pdf-hf-preset-group"')
    expect(vue).toContain('height: 28px;')
    expect(vue).toContain('background: var(--color-accent-selected);')
    expect(vue).toContain('color: var(--color-accent-text);')
    // Only the single existing <el-dialog> exists
    expect(vue.match(/<el-dialog\b/g)?.length).toBe(1)
  })

  it('provides en.json and zh-CN.json locale labels for presets and remote image warnings', () => {
    for (const localeFile of ['static/locales/en.json', 'static/locales/zh-CN.json']) {
      const root = readJson(localeFile)
      const es = root.exportSettings as Record<string, Record<string, string>>
      expect(es.page.marginPresetLabel).toBeTruthy()
      expect(es.page.marginCompact).toBeTruthy()
      expect(es.page.marginStandard).toBeTruthy()
      expect(es.page.marginWide).toBeTruthy()
      expect(es.headerFooter.presetLabel).toBeTruthy()
      expect(es.headerFooter.presetNone).toBeTruthy()
      expect(es.headerFooter.presetMinimalPage).toBeTruthy()
      expect(es.headerFooter.presetTitleAndPage).toBeTruthy()
      expect(es.headerFooter.presetAcademic).toBeTruthy()
      expect(es.remoteWarning.offlineTitle).toBeTruthy()
      expect(es.remoteWarning.privacyTitle).toBeTruthy()
      expect(es.remoteWarning.allowOnceBtn).toBeTruthy()
      expect(es.remoteWarning.retryBtn).toBeTruthy()
      expect(es.remoteWarning.continueBtn).toBeTruthy()
    }
  })
})

describe('BL-032 AC-02: Mermaid SVG fidelity and @media print UI chrome cleanup', () => {
  it('ensures diagram SVGs and foreignObjects do not clip markers/arrows or labels in exportStyle.css', () => {
    const css = readMuya('src/assets/styles/exportStyle.css')
    expect(css).toMatch(/div\.mermaid\s*>\s*svg[\s\S]*overflow:\s*visible/)
    expect(css).toMatch(/div\.mermaid\s+svg\s+foreignObject[\s\S]*overflow:\s*visible/)
  })

  it('hides editor overlays, fold/zoom buttons, and remote-image bars in @media print (exportStyle.css & pdf.ts)', async() => {
    const css = readMuya('src/assets/styles/exportStyle.css')
    expect(css).toContain('.mu-fold-btn')
    expect(css).toContain('.mu-diagram-zoom')
    expect(css).toContain('.inkiva-remote-image-bar')
    expect(css).toMatch(/\[data-inkiva-print-hide=['"]true['"]\]/)

    const pdfCss = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 20,
      pageMarginBottom: 20,
      pageMarginLeft: 20
    })
    expect(pdfCss).toContain('.mu-fold-btn')
    expect(pdfCss).toContain('.inkiva-remote-image-bar')
    expect(pdfCss).toMatch(/\[data-inkiva-print-hide=['"]?true['"]?\]/)
  })
})

describe('BL-032 AC-03: Repeating table headers and tall-block break-inside: avoid', () => {
  it('emits thead { display: table-header-group } and break-inside: avoid for diagrams, math, code, tables, figures', async() => {
    const pdfCss = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 20,
      pageMarginBottom: 20,
      pageMarginLeft: 20,
      avoidPageBreakInside: true
    })
    expect(pdfCss).toContain('thead{display:table-header-group;}')
    for (const selector of [
      '.markdown-body pre:not([data-inkiva-tall-block="true"])',
      '.markdown-body table:not([data-inkiva-tall-block="true"])',
      '.markdown-body div.mermaid:not([data-inkiva-tall-block="true"])',
      '.markdown-body div.flowchart:not([data-inkiva-tall-block="true"])',
      '.markdown-body div.sequence:not([data-inkiva-tall-block="true"])',
      '.markdown-body div.vega-lite:not([data-inkiva-tall-block="true"])',
      '.markdown-body div.plantuml:not([data-inkiva-tall-block="true"])',
      '.markdown-body .katex-display:not([data-inkiva-tall-block="true"])',
      '.markdown-body .mu-math-block:not([data-inkiva-tall-block="true"])',
      '.markdown-body figure:not([data-inkiva-tall-block="true"])'
    ]) {
      expect(pdfCss).toContain(selector)
    }
  })

  it('tags oversized diagrams, math blocks, and figures with data-inkiva-tall-block="true" in isolatedPrintShell', () => {
    const script = buildSettlementEvalScript(
      buildAuthorImageSettlementPayload({
        articleHtml: '<p>test</p>',
        singleTimeoutMs: 1000,
        totalTimeoutMs: 5000,
        maxConcurrency: 2,
        missingLabel: 'Missing',
        usablePageHeightPx: 900
      })
    )
    expect(script).toContain('div.mermaid')
    expect(script).toContain('.katex-display')
    expect(script).toContain('figure')
    expect(script).toContain('data-inkiva-tall-block')
    // Must not skip diagram nodes from tall-block measurement
    expect(script).not.toContain('if (block.classList.contains(\'front-matter\') || isDiagramNode(block)) continue')
  })
})

describe('BL-032 AC-04: Remote image warning banner and BL-057 remoteImagePolicy interface', () => {
  it('supports remoteImagePolicy in isolatedPrintShell settle payload', () => {
    const script = buildSettlementEvalScript(
      buildAuthorImageSettlementPayload({
        articleHtml: '<p>test</p>',
        singleTimeoutMs: 1000,
        totalTimeoutMs: 5000,
        maxConcurrency: 2,
        missingLabel: 'Missing',
        remoteImagePolicy: 'respect'
      })
    )
    expect(script).toContain('remoteImagePolicy')
    expect(script).toContain('privacy-blocked')
    expect(script).toContain('offline-or-failed')
  })

  it('renders inline warning banner with semantic tokens, tabular-nums, and explicit button styling in exportSettings/index.vue', () => {
    const vue = readDesktop('src/renderer/src/components/exportSettings/index.vue')
    expect(vue).toContain('data-testid="pdf-remote-image-warning"')
    expect(vue).toContain('remoteImagePolicy')
    expect(vue).toContain('tabular-nums')
    expect(vue).toContain('min-height: 28px;')
    expect(vue).toContain('padding: 0 12px;')
    expect(vue).toContain('border-radius: var(--radius-sm, 4px);')
    expect(vue).toContain('.remote-warn-btn:hover')
    expect(vue).toContain('.remote-warn-btn:focus-visible')
  })
})
