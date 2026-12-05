import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import * as pdfUtil from '@/util/pdf'
import * as layoutCheck from '@/services/pageNumberLayoutCheck'
import {
  PdfPreviewSession,
  type PdfPreviewSessionDeps,
  type PdfPreviewVersionSnapshot
} from '@/services/pdfPreviewSession'
import * as authorImageDimensions from '@shared/pdf/authorImageDimensions'
import * as exportPersistence from '@/components/exportSettings/persistence'
import * as isolatedPrintShell from '../../../src/main/pdfPreview/isolatedPrintShell'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; join: (...parts: string[]) => string }
      inkiva?: { paths: { userDataPath: string } }
      fileUtils?: { isFile: (p: string) => Promise<boolean>; readFile: (p: string) => Promise<unknown> }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', join: (...parts: string[]) => parts.join('/') }
  w.window.inkiva ??= { paths: { userDataPath: '/userData' } }
  w.window.fileUtils ??= { isFile: async() => false, readFile: async() => '' }
})

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readDesktop = (rel: string): string => readFileSync(resolve(desktopRoot, rel), 'utf8')
const readRenderer = (rel: string): string => readFileSync(resolve(rendererRoot, rel), 'utf8')
const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(readDesktop(rel)) as Record<string, unknown>

const VERSIONS: PdfPreviewVersionSnapshot = {
  documentVersion: 'doc-m3',
  settingsVersion: 'set-m3',
  resourceVersion: 'res-m3'
}

describe('M3 BL-001: PDF dynamic variables, chips, Mode 1-B parity, and break-inside: avoid', () => {
  it('resolves {{title}} (first H1 or extensionless filename), {{filename}}, and local {{date}} cleanly', () => {
    const mod = pdfUtil as unknown as Record<string, (...args: unknown[]) => unknown>
    expect(typeof mod.extractDocumentFirstH1).toBe('function')
    expect(typeof mod.resolvePdfHeaderFooterContext).toBe('function')
    expect(typeof mod.expandHeaderFooterVariables).toBe('function')

    const mdWithCodeH1 = [
      '---',
      'title: ignored',
      '---',
      '',
      '```markdown',
      '# Code Block Heading',
      '```',
      '',
      '# 季度总结报告',
      '',
      '## 次级标题'
    ].join('\n')

    expect(mod.extractDocumentFirstH1!(mdWithCodeH1)).toBe('季度总结报告')

    const ctxWithH1 = mod.resolvePdfHeaderFooterContext!({
      markdown: mdWithCodeH1,
      pathname: 'E:/docs/q4-report.md',
      untitledLabel: '未命名',
      now: new Date(2026, 11, 5)
    })
    expect(ctxWithH1).toEqual({
      title: '季度总结报告',
      filename: 'q4-report.md',
      date: '2026-12-05'
    })

    const ctxWithoutH1 = mod.resolvePdfHeaderFooterContext!({
      markdown: 'Just body text',
      pathname: 'E:/docs/notes-draft.md',
      untitledLabel: 'Untitled',
      now: new Date(2026, 0, 9)
    })
    expect(ctxWithoutH1).toEqual({
      title: 'notes-draft',
      filename: 'notes-draft.md',
      date: '2026-01-09'
    })

    const ctxUntitled = mod.resolvePdfHeaderFooterContext!({
      markdown: 'Untitled buffer',
      pathname: '',
      untitledLabel: '未命名',
      now: new Date(2026, 4, 3)
    })
    expect(ctxUntitled).toEqual({
      title: '未命名',
      filename: '未命名',
      date: '2026-05-03'
    })
  })

  it('expands {{title}}/{{filename}}/{{date}} inside getCssForOptions, escapes CSS injection, and feeds Mode 1-B collectFooterTexts', async() => {
    const css = await pdfUtil.getCssForOptions({
      type: 'pdf',
      header: { type: 2, left: '{{filename}}', center: '{{title}}', right: '{{date}}' },
      footer: { type: 1, center: '{{title}} · {{date}} · {{page}}/{{pages}}' },
      headerFooterContext: {
        title: 'Malicious "</style><script>',
        filename: 'report.md',
        date: '2026-12-05'
      }
    } as pdfUtil.PdfCssOptions)

    expect(css).toContain('content:"report.md"')
    expect(css).toContain('content:"Malicious \\"\\3c /style\\3e \\3c script\\3e "')
    expect(css).toContain('content:"2026-12-05"')
    expect(css).not.toContain('{{title}}')
    expect(css).not.toContain('{{filename}}')
    expect(css).not.toContain('{{date}}')
    expect(css).not.toContain('</style>')
    expect(css).toContain('counter(page)')
    expect(css).toContain('counter(pages)')

    const resolvedFooterTexts = layoutCheck.collectFooterTexts(
      { type: 1, center: '{{title}} · {{date}}' },
      {
        title: '季度报告',
        filename: 'q4.md',
        date: '2026-12-05'
      } as never
    )
    expect(resolvedFooterTexts).toEqual(['季度报告 · 2026-12-05'])
  })

  it('emits break-inside: avoid for printable pre/table unless disabled or marked oversized, and measures tall blocks in print shell', async() => {
    const enabledCss = await pdfUtil.getCssForOptions({ type: 'pdf' })
    expect(enabledCss).toMatch(/pre:not\(\[data-inkiva-tall-block="true"\]\)[\s\S]*break-inside\s*:\s*avoid/)
    expect(enabledCss).toMatch(/table:not\(\[data-inkiva-tall-block="true"\]\)[\s\S]*break-inside\s*:\s*avoid/)

    const disabledCss = await pdfUtil.getCssForOptions({
      type: 'pdf',
      avoidPageBreakInside: false
    } as pdfUtil.PdfCssOptions)
    expect(disabledCss).not.toContain('data-inkiva-tall-block')

    const payload = isolatedPrintShell.buildAuthorImageSettlementPayload({
      articleHtml: '<pre><code>line</code></pre><table><tr><td>cell</td></tr></table>'
    }) as unknown as Record<string, unknown>
    expect(typeof payload.usablePageHeightPx).toBe('number')
    expect(Number(payload.usablePageHeightPx)).toBeGreaterThan(200)

    const evalScript = isolatedPrintShell.buildSettlementEvalScript(payload as never)
    expect(evalScript).toContain('data-inkiva-tall-block')
  })

  it('renders variable insertion chips and default-on avoid-split toggle in exportSettings', () => {
    const dialogSrc = readRenderer('components/exportSettings/index.vue')
    expect(dialogSrc).toContain('avoidPageBreakInside')
    expect(dialogSrc).toContain('`pdf-hf-chip-' + '$' + '{chip.key}`')
    expect(dialogSrc).toContain("token: '{{title}}'")
    expect(dialogSrc).toContain("token: '{{filename}}'")
    expect(dialogSrc).toContain("token: '{{date}}'")
    expect(dialogSrc).toContain("token: '{{page}}'")
    expect(dialogSrc).toContain("token: '{{pages}}'")
  })
})

describe('M3 BL-004a: missing image locations, preview locate/highlight, and editor cursor locate', () => {
  it('computes 0-based {line, ch} editor locations for author images while skipping fences and comments', () => {
    const helper = authorImageDimensions as Record<string, unknown>
    expect(typeof helper.findAuthorImageLocationsInMarkdown).toBe('function')

    const findLocations = helper.findAuthorImageLocationsInMarkdown as (
      md: string
    ) => Array<{ index: number; line: number; ch: number; length: number; rawSrc: string }>

    const md = [
      '# Document Title',
      '',
      '```md',
      '![ignored](ignored.png)',
      '```',
      '',
      '<!-- ![commented](commented.png) -->',
      '',
      'Intro paragraph ![first](./assets/arch.png)',
      '',
      '<img src="./assets/flow.png" width="200">'
    ].join('\n')

    const locations = findLocations(md)
    expect(locations).toHaveLength(2)
    expect(locations[0]).toMatchObject({
      index: 0,
      line: 8,
      rawSrc: './assets/arch.png'
    })
    expect(locations[1]).toMatchObject({
      index: 1,
      line: 10,
      ch: 0,
      rawSrc: './assets/flow.png'
    })
  })

  it('enriches missingImages with PDF page numbers and locatePreview navigates to that page', async() => {
    const deps: PdfPreviewSessionDeps = {
      generate: vi.fn(async(): Promise<never> => ({
        ok: true,
        previewId: 'preview-loc',
        byteLength: 10,
        missingImageCount: 2,
        missingImages: [
          { index: 0, alt: 'Arch', displayName: 'arch.png', knownSize: true, layoutKind: 'block' },
          { index: 1, alt: 'Flow', displayName: 'flow.png', knownSize: false, layoutKind: 'inline' }
        ]
      }) as never),
      read: vi.fn(async() => new Uint8Array([0x25, 0x50, 0x44, 0x46])),
      save: vi.fn(async() => ({ ok: true as const, status: 'canceled' as const })),
      cancel: vi.fn(),
      release: vi.fn(),
      openDocument: vi.fn(async() => ({
        numPages: 4,
        destroy: vi.fn(async() => {}),
        collectMissingImageBoxes: vi.fn(async() => [
          { index: 0, pageNumber: 2, leftRatio: 0.1, topRatio: 0.2, widthRatio: 0.4, heightRatio: 0.2 },
          { index: 1, pageNumber: 4, leftRatio: 0.2, topRatio: 0.6, widthRatio: 0.2, heightRatio: 0.05 }
        ])
      }))
    }
    const session = new PdfPreviewSession(deps)
    await session.requestPreview({
      html: '<p>mock</p>',
      missingLabel: 'Missing image',
      versions: VERSIONS
    })

    expect(session.state.missingImages[0]?.pageNumber).toBe(2)
    expect(session.state.missingImages[1]?.pageNumber).toBe(4)

    session.setPage(1)
    expect(session.state.currentPage).toBe(1)
    ;(session as unknown as { locateMissingImage: (idx: number) => void }).locateMissingImage(1)
    expect(session.state.currentPage).toBe(4)
  })

  it('provides expandable missing banner, page badge, locate-preview highlight, and locate-editor handoff', () => {
    const panelSrc = readRenderer('components/exportSettings/PdfPreviewPanel.vue')
    const dialogSrc = readRenderer('components/exportSettings/index.vue')
    const editorSrc = readRenderer('components/editorWithTabs/editor.vue')
    const sourceCodeSrc = readRenderer('components/editorWithTabs/sourceCode.vue')

    expect(panelSrc).toContain('data-testid="pdf-missing-toggle"')
    expect(panelSrc).toContain('data-testid="pdf-missing-locate-preview"')
    expect(panelSrc).toContain('data-testid="pdf-missing-locate-editor"')
    expect(panelSrc).toContain('preview-missing-highlight')
    expect(dialogSrc).toContain('@locate-editor')
    expect(editorSrc).toContain('locate-export-image-in-editor')
    expect(sourceCodeSrc).toContain('locate-export-image-in-editor')
  })
})

describe('M3 BL-009: import picker/pandoc banner, remove Info tab, and quick PDF export', () => {
  it('removes empty Info tab, focuses Page by default, and guards quick PDF export against missing history/collisions/missing images', () => {
    const dialogSrc = readRenderer('components/exportSettings/index.vue')
    expect(dialogSrc).not.toContain('name="info"')
    expect(dialogSrc).toMatch(/activeName\s*=\s*ref\(['"]page['"]\)/)
    expect(dialogSrc).toContain('data-testid="pdf-preview-quick-export"')

    const quick = exportPersistence as unknown as Record<string, (...args: unknown[]) => unknown>
    expect(typeof quick.canCompleteQuickExportWithoutDialog).toBe('function')

    expect(
      quick.canCompleteQuickExportWithoutDialog!({
        hasHistory: false,
        status: 'ready',
        layoutProblem: null,
        missingCount: 0
      })
    ).toBe(false)
    expect(
      quick.canCompleteQuickExportWithoutDialog!({
        hasHistory: true,
        status: 'ready',
        layoutProblem: 'footer-overlaps-body',
        missingCount: 0
      })
    ).toBe(false)
    expect(
      quick.canCompleteQuickExportWithoutDialog!({
        hasHistory: true,
        status: 'ready',
        layoutProblem: null,
        missingCount: 1
      })
    ).toBe(false)
    expect(
      quick.canCompleteQuickExportWithoutDialog!({
        hasHistory: true,
        status: 'ready',
        layoutProblem: null,
        missingCount: 0
      })
    ).toBe(true)
  })

  it('adds native file picker button and async Pandoc hint to import dialog while allowing .md/.html without Pandoc', () => {
    const importSrc = readRenderer('components/import/index.vue')
    const fileActionsSrc = readDesktop('src/main/menu/actions/file.ts')
    const fileTemplateSrc = readDesktop('src/main/menu/templates/file.ts')

    expect(importSrc).toContain('data-testid="import-choose-file"')
    expect(importSrc).toContain('data-testid="import-pandoc-status"')
    expect(importSrc).toContain('window.commandExists.exists')
    expect(fileTemplateSrc).toContain('quickExportPdfMenuItem')
    // File -> Import opens the Import modal directly even when Pandoc is absent
    expect(fileActionsSrc).toContain('mt::show-import-dialog')
    // HTML import without Pandoc routes cleanly rather than failing with Pandoc-not-found
    expect(fileActionsSrc).toContain('mt::import-html')
  })

  it('maintains complete en & zh-CN localization and >= 4.5:1 WCAG AA tokens for new M3 controls', () => {
    for (const rel of ['static/locales/en.json', 'static/locales/zh-CN.json']) {
      const root = readJson(rel)
      const exportSettings = root.exportSettings as Record<string, Record<string, unknown>>
      const page = exportSettings.page as Record<string, string>
      const headerFooter = exportSettings.headerFooter as Record<string, string>
      const preview = exportSettings.preview as Record<string, string>
      const importLocale = root.import as Record<string, string>
      const menuFile = (root.menu as Record<string, Record<string, string>>).file

      expect(page.avoidCodeAndTableSplit, `${rel} avoidCodeAndTableSplit`).toBeTruthy()
      expect(headerFooter.variableChipsLabel, `${rel} variableChipsLabel`).toBeTruthy()
      expect(headerFooter.chipTitle, `${rel} chipTitle`).toBeTruthy()
      expect(headerFooter.chipFilename, `${rel} chipFilename`).toBeTruthy()
      expect(headerFooter.chipDate, `${rel} chipDate`).toBeTruthy()
      expect(headerFooter.chipPage, `${rel} chipPage`).toBeTruthy()
      expect(headerFooter.chipPages, `${rel} chipPages`).toBeTruthy()
      expect(preview.expandMissingList, `${rel} expandMissingList`).toBeTruthy()
      expect(preview.collapseMissingList, `${rel} collapseMissingList`).toBeTruthy()
      expect(preview.locatePreview, `${rel} locatePreview`).toBeTruthy()
      expect(preview.locateEditor, `${rel} locateEditor`).toBeTruthy()
      expect(preview.missingItemPage, `${rel} missingItemPage`).toBeTruthy()
      expect(exportSettings.quickExportPdf, `${rel} quickExportPdf`).toBeTruthy()
      expect(menuFile.quickExportPdf, `${rel} menu.file.quickExportPdf`).toBeTruthy()
      expect(importLocale.chooseFileButton, `${rel} import.chooseFileButton`).toBeTruthy()
      expect(importLocale.pandocReady, `${rel} import.pandocReady`).toBeTruthy()
      expect(importLocale.pandocMissing, `${rel} import.pandocMissing`).toBeTruthy()
      expect(importLocale.pandocGuideLink, `${rel} import.pandocGuideLink`).toBeTruthy()
    }
  })

  it('meets WCAG AA (>= 4.5:1) across Light, Paper, and Dark themes for all new M3 tokens and controls', () => {
    const tokensCss = readRenderer('assets/styles/design-tokens.css')
    const ruleBody = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return tokensCss.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? ''
    }
    const parseVars = (css: string): Record<string, string> => {
      const vars: Record<string, string> = {}
      for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        vars[m[1]] = m[2].trim()
      }
      return vars
    }
    const resolveVar = (key: string, vars: Record<string, string>): string => {
      let current = vars[key] ?? ''
      for (let i = 0; i < 5; i += 1) {
        const ref = /^var\(\s*(--[\w-]+)\s*(?:,\s*[^)]+)?\)$/.exec(current)
        if (!ref) break
        current = vars[ref[1]] ?? ''
      }
      return current
    }
    const toRgb = (hex: string): [number, number, number] => {
      const clean = hex.replace('#', '')
      const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
      return [
        parseInt(full.slice(0, 2), 16),
        parseInt(full.slice(2, 4), 16),
        parseInt(full.slice(4, 6), 16)
      ]
    }
    const blendOver = (raw: string, base: [number, number, number]): [number, number, number] => {
      if (raw.startsWith('#')) return toRgb(raw)
      const m = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)%\s*\)$/.exec(raw)
      if (!m) throw new Error(`Unsupported color expression: ${raw}`)
      const alpha = Number(m[4]) / 100
      return [
        Math.round(Number(m[1]) * alpha + base[0] * (1 - alpha)),
        Math.round(Number(m[2]) * alpha + base[1] * (1 - alpha)),
        Math.round(Number(m[3]) * alpha + base[2] * (1 - alpha))
      ]
    }
    const lum = ([r, g, b]: [number, number, number]): number => {
      const c = [r, g, b].map((v) => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      })
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }
    const contrast = (fg: [number, number, number], bg: [number, number, number]): number => {
      const l1 = lum(fg)
      const l2 = lum(bg)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const light = parseVars(ruleBody(':root'))
    const paper = { ...light, ...parseVars(ruleBody(":root[data-inkiva-appearance='paper']")) }
    const dark = { ...light, ...parseVars(ruleBody(":root[data-inkiva-appearance='dark']")) }

    for (const [themeName, vars] of Object.entries({ light, paper, dark })) {
      const elevated = toRgb(resolveVar('--surface-elevated', vars))
      const textPrimary = toRgb(resolveVar('--text-primary', vars))
      const textSecondary = toRgb(resolveVar('--text-secondary', vars))
      const accentSolid = toRgb(resolveVar('--color-accent-solid', vars))
      const warningText = toRgb(resolveVar('--color-warning-text', vars))
      const surfaceHover = blendOver(resolveVar('--surface-hover', vars), elevated)
      const warningSoft = blendOver(resolveVar('--color-warning-soft', vars), elevated)
      const infoSoft = blendOver(resolveVar('--color-info-soft', vars), elevated)

      expect(contrast([255, 255, 255], accentSolid), `${themeName} #fff on accent-solid`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(textSecondary, surfaceHover), `${themeName} variable-chip text on hover`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(warningText, warningSoft), `${themeName} missing banner warning-text on warning-soft`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(textPrimary, infoSoft), `${themeName} pandoc missing banner text-primary on info-soft`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(textPrimary, elevated), `${themeName} missing locate action text-primary on elevated`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
