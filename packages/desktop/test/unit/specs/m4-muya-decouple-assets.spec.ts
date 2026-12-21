import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const desktopRenderer = resolve(repoRoot, 'packages/desktop/src/renderer/src')
const desktopFontsDir = resolve(desktopRenderer, 'assets/fonts')
const editorBaseCssPath = resolve(desktopRenderer, 'assets/styles/editorBase.css')
const desktopIndexCssPath = resolve(desktopRenderer, 'assets/styles/index.css')
const bundledFontsPath = resolve(desktopRenderer, 'prefComponents/common/fontTextBox/bundledFonts.ts')
const exportHtmlPath = resolve(desktopRenderer, 'util/exportHtml.ts')
const editorVuePath = resolve(desktopRenderer, 'components/editorWithTabs/editor.vue')

const OPEN_SANS_FILES = [
  'open-sans-v27-latin-ext_latin-300.woff',
  'open-sans-v27-latin-ext_latin-300italic.woff',
  'open-sans-v27-latin-ext_latin-600.woff',
  'open-sans-v27-latin-ext_latin-600italic.woff',
  'open-sans-v27-latin-ext_latin-700.woff',
  'open-sans-v27-latin-ext_latin-700italic.woff',
  'open-sans-v27-latin-ext_latin-italic.woff',
  'open-sans-v27-latin-ext_latin-regular.woff'
] as const

describe('M4-Wave 11B: desktop self-hosted Open Sans fonts & editor base CSS', () => {
  it('retains all 8 self-hosted Open Sans .woff fonts in packages/desktop after retiring packages/muya', () => {
    expect(existsSync(resolve(repoRoot, 'packages/muya'))).toBe(false)
    for (const file of OPEN_SANS_FILES) {
      const dst = resolve(desktopFontsDir, file)
      expect(existsSync(dst), `expected desktop self-hosted font: ${dst}`).toBe(true)
      expect(statSync(dst).size, `expected non-empty font file: ${dst}`).toBeGreaterThan(0)
    }
  })

  it('provides desktop-owned editorBase.css with @font-face declarations and base editor rules wired into assets/styles/index.css', () => {
    expect(existsSync(editorBaseCssPath)).toBe(true)
    const baseCss = readFileSync(editorBaseCssPath, 'utf8')
    for (const file of OPEN_SANS_FILES) {
      expect(baseCss).toContain(`../fonts/${file}`)
    }
    expect(baseCss).toContain("font-family: 'Open Sans'")
    expect(baseCss).toContain('--editor-area-width')
    expect(baseCss).toContain('.mu-highlight')
    expect(baseCss).toContain('.mu-selection')
    expect(baseCss).toContain('#mu-dragover-ghost')
    expect(baseCss).not.toContain('@muyajs/core')
    expect(baseCss).not.toContain('packages/muya')

    const indexCss = readFileSync(desktopIndexCssPath, 'utf8')
    expect(indexCss).toMatch(/@import\s+['"]\.\/editorBase\.css['"]\s*;/)
  })

  it('clears @muyajs/core and packages/muya references from bundledFonts.ts and exportHtml.ts', () => {
    const bundled = readFileSync(bundledFontsPath, 'utf8')
    expect(bundled).not.toContain('@muyajs/core')
    expect(bundled).not.toContain('packages/muya')
    expect(bundled).toContain('assets/styles/editorBase.css')

    const exportHtml = readFileSync(exportHtmlPath, 'utf8')
    expect(exportHtml).not.toMatch(/muya/i)
    expect(exportHtml).toContain('engineContext')
  })

  it('removes bare CSS side-effect import from editor.vue while keeping CRLF endings and zero top-level runtime @inkiva/inkivaya import', () => {
    const raw = readFileSync(editorVuePath, 'utf8')
    expect(raw).not.toMatch(/^import\s+['"]@muyajs\/core['"]\s*;?\s*$/m)
    // Pure CRLF check: every LF is preceded by CR
    expect(raw.replace(/\r\n/g, '')).not.toContain('\n')
    const inkivayaLines = raw.split(/\r?\n/).filter((line) => line.includes("'@inkiva/inkivaya'") || line.includes('"@inkiva/inkivaya"'))
    for (const line of inkivayaLines) {
      expect(line.trim()).toMatch(/^import\s+type\b/)
    }
  })
})
