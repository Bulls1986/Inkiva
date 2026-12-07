import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  buildHtmlExportInspectRequest,
  formatHtmlExportBytes
} from '@/components/exportSettings/htmlInspect'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(desktopRoot, rel), 'utf8')) as Record<string, unknown>

const readSrc = (rel: string): string =>
  readFileSync(resolve(rendererRoot, rel), 'utf8')

describe('BL-016a HTML Export Dialog UI & Inspection Helpers', () => {
  it('builds inspect request counting mermaid, plantuml, math, and image sources while skipping fenced code', () => {
    vi.stubGlobal('window', {
      path: {
        dirname: (p: string) => p.replace(/[\\/][^\\/]+$/, '')
      }
    })

    try {
      const md = [
        '# Report',
        '',
        'Inline `$not_math$` and real $E=mc^2$ math.',
        '',
        '![Diagram](./assets/a.png)',
        '',
        '![Vector](assets/logo.svg)',
        '',
        '```markdown',
        '![IgnoredInFence](./ignored.png)',
        '```',
        '',
        '```mermaid',
        'graph TD;',
        '  A-->B;',
        '```',
        '',
        '```plantuml',
        'Alice -> Bob: Hi',
        '```'
      ].join('\n')

      const req = buildHtmlExportInspectRequest(md, '/docs/report.md')
      expect(req.baseDir).toBe('/docs')
      expect(req.mermaidCount).toBe(1)
      expect(req.plantumlCount).toBe(1)
      expect(req.hasMath).toBe(true)
      expect(req.imageSources).toEqual(['./assets/a.png', 'assets/logo.svg'])
      expect(req.baseHtmlBytes).toBeGreaterThan(300 * 1024)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('formats byte sizes cleanly with B, KB, and MB suffixes', () => {
    expect(formatHtmlExportBytes(0)).toBe('0 B')
    expect(formatHtmlExportBytes(512)).toBe('512 B')
    expect(formatHtmlExportBytes(2048)).toBe('2.0 KB')
    expect(formatHtmlExportBytes(10.5 * 1024 * 1024)).toBe('10.5 MB')
  })

  it('wires self-contained checkbox, real-time size meter, non-blocking warning, and collapsible anomaly list in exportSettings', () => {
    const vue = readSrc('components/exportSettings/index.vue')
    expect(vue).toContain('data-testid="html-export-self-contained-checkbox"')
    expect(vue).toContain('data-testid="html-export-size-meter"')
    expect(vue).toContain('data-testid="html-export-size-badge"')
    expect(vue).toContain('data-testid="html-export-size-warning"')
    expect(vue).toContain('data-testid="html-export-anomalies"')
    expect(vue).toContain('data-testid="export-html-confirm"')
    expect(vue).toContain('singleImageOver10Mb || htmlInspectResult.totalOver25Mb')
  })

  for (const localeFile of ['static/locales/en.json', 'static/locales/zh-CN.json']) {
    it(`${localeFile} includes complete M1 htmlSelfContained and Copy As submenu labels without legacy paste-clean label`, () => {
      const root = readJson(localeFile)
      const exportSettings = root.exportSettings as Record<string, unknown>
      const htmlSelfContained = exportSettings.htmlSelfContained as Record<string, string>
      for (const key of [
        'toggleTitle',
        'toggleSubtitle',
        'oversizeTitle',
        'anomaliesSummary',
        'anomalyMissing',
        'anomalyRemote',
        'anomalyPlantuml',
        'exportButton'
      ]) {
        expect(htmlSelfContained[key], `${localeFile} htmlSelfContained.${key}`).toBeTruthy()
      }

      const menuEdit = (root.menu as Record<string, Record<string, string>>).edit
      const contextMenu = root.contextMenu as Record<string, string>
      for (const container of [menuEdit, contextMenu]) {
        expect(container.copyAs).toBeTruthy()
        expect(container.copyAsPlainText).toBeTruthy()
        expect(container.copyAsMarkdown).toBeTruthy()
        expect(container.copyAsRich).toBeTruthy()
        expect(container.copyAsHtml).toBeTruthy()
      }

      const raw = readFileSync(resolve(desktopRoot, localeFile), 'utf8')
      expect(raw).not.toContain('粘贴并清洗富文本')
    })
  }
})
