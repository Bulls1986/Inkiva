import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const STYLES_DIR = path.resolve(__dirname, '../../../src/renderer/src/assets/styles')
const INDEX_CSS_PATH = path.join(STYLES_DIR, 'index.css')
const SURFACE_CSS_PATH = path.join(STYLES_DIR, 'inkivayaSurface.css')

const readSurfaceCss = (): string => fs.readFileSync(SURFACE_CSS_PATH, 'utf8')

describe('M4-Wave 15B: Inkivaya WYSIWYG visual parity (Light / Dark / Paper)', () => {
  it('imports inkivayaSurface.css from styles/index.css without hardcoded hex colors', () => {
    const indexCss = fs.readFileSync(INDEX_CSS_PATH, 'utf8')
    expect(indexCss).toContain("@import './inkivayaSurface.css';")
    expect(fs.existsSync(SURFACE_CSS_PATH)).toBe(true)
    const css = readSurfaceCss()
    // All colors must flow through registered design tokens so Light/Dark/Paper stay in sync.
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('styles IME composition preedit highlights via design tokens for Light/Dark/Paper', () => {
    const css = readSurfaceCss()
    expect(css).toMatch(/::highlight\(inkivaya-ime-preedit\)\s*\{[^}]*text-decoration:\s*underline/s)
    expect(css).toMatch(/::highlight\(inkivaya-ime-preedit\)\s*\{[^}]*background-color:\s*var\(--color-accent-soft/s)
    expect(css).toMatch(/::highlight\(inkivaya-ime-preedit-active\)\s*\{[^}]*text-decoration:\s*underline/s)
    expect(css).toMatch(/::highlight\(inkivaya-ime-preedit-active\)\s*\{[^}]*background-color:\s*var\(--color-accent-selected/s)
  })

  it('[P0 #1 & #3] hides .mu-syntax-marker at rest and restores muted color under .mu-active', () => {
    const css = readSurfaceCss()
    expect(css).toContain(".editor-component[data-inkiva-kernel='inkivaya'] .mu-syntax-marker")
    expect(css).toMatch(/\.mu-syntax-marker\s*\{[^}]*font-size:\s*0/)
    expect(css).toMatch(/\.mu-syntax-marker\s*\{[^}]*width:\s*0/)
    expect(css).toMatch(/\.mu-syntax-marker\s*\{[^}]*color:\s*transparent/)
    expect(css).toContain(".editor-component[data-inkiva-kernel='inkivaya'] .mu-active .mu-syntax-marker")
    expect(css).toMatch(/\.mu-active\s+\.mu-syntax-marker\s*\{[^}]*color:\s*var\(--editor-color-30/)
  })

  it('[P0 #2] styles full-width grid tables (fit), scrollable overflow default, header hierarchy (thead th & tr:first-child td), and cell selection', () => {
    const css = readSurfaceCss()
    expect(css).toMatch(/table\.mu-table\s*\{[^}]*display:\s*block/)
    expect(css).toMatch(/table\.mu-table\s*\{[^}]*overflow-x:\s*auto/)
    expect(css).toMatch(/table\.mu-table\[data-table-fit='full'\]\s*\{[^}]*display:\s*table\s*!important/)
    expect(css).toMatch(/table\.mu-table\[data-table-fit='full'\]\s*\{[^}]*width:\s*100%/)
    expect(css).toMatch(/table\.mu-table\s*\{[^}]*border-collapse:\s*collapse/)
    expect(css).toMatch(/table\.mu-table\s+(?:th|td)[^}]*padding:\s*8px\s+12px/)
    expect(css).toMatch(/table\.mu-table\s+(?:th|td)[^}]*border:\s*1px\s+solid\s+var\(--table-border-color/)
    expect(css).toContain('thead th')
    expect(css).toContain('tr:first-child td')
    expect(css).toMatch(/font-weight:\s*600/)
    expect(css).toContain('.mu-table-cell-selected')
    expect(css).toContain('var(--markdown-selection)')
    expect(css).not.toContain('--interaction-selection')
  })

  it('[P0 #3] styles inline code pills without affecting fenced code blocks', () => {
    const css = readSurfaceCss()
    expect(css).toContain(':not(pre) > code')
    expect(css).toMatch(/:not\(pre\)\s*>\s*code\s*\{[^}]*border-radius:\s*var\(--radius-sm/)
    expect(css).toMatch(/:not\(pre\)\s*>\s*code\s*\{[^}]*font-size:\s*0\.875em/)
    expect(css).toMatch(/:not\(pre\)\s*>\s*code\s*\{[^}]*var\(--font-family-mono/)
    expect(css).toMatch(/:not\(pre\)\s*>\s*code\s*\{[^}]*var\(--markdown-surface-code/)
  })

  it('[P0 #4] restores blockquote container styling while excluding alerts and callouts and keeping compact mu-alert styles', () => {
    const css = readSurfaceCss()
    expect(css).toContain('blockquote:not(.mu-callout):not(.mu-alert)')
    expect(css).toMatch(/blockquote:not\(\.mu-callout\):not\(\.mu-alert\)\s*\{[^}]*border-left:\s*3px\s+solid\s+var\(--blockquote-border-color/)
    expect(css).toMatch(/blockquote:not\(\.mu-callout\):not\(\.mu-alert\)\s*\{[^}]*var\(--markdown-quote-surface/)
    expect(css).toMatch(/blockquote:not\(\.mu-callout\):not\(\.mu-alert\)\s*\{[^}]*color:\s*var\(--blockquote-text-color/)
    expect(css).toMatch(/blockquote:not\(\.mu-callout\):not\(\.mu-alert\)\s*\{[^}]*font-style:\s*italic/)
    expect(css).toContain('blockquote.mu-alert')
    expect(css).toContain('blockquote.mu-alert.mu-callout.mu-callout-collapsed')
  })

  it('[P1 #5] hides heading copy-anchor at rest in CSS and removes inline resting opacity', async() => {
    const css = readSurfaceCss()
    expect(css).toMatch(/i\.mu-copy-header-link\s*\{[^}]*opacity:\s*0/)
    expect(css).toContain(':hover > i.mu-copy-header-link')
    expect(css).toContain(':focus-within > i.mu-copy-header-link')
    expect(css).toMatch(/opacity:\s*0\.72/)

    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      await adapter.mount(container, '## Anchor Heading\n\nParagraph.\n', {})
      const copyBtn = container.querySelector('h2 > i.mu-copy-header-link') as HTMLElement | null
      expect(copyBtn).not.toBeNull()
      // Resting visibility must be controlled solely by CSS (no inline 0.35 override).
      expect(copyBtn?.style.opacity).toBe('')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('[P1 #6] aligns heading scale, first-child margin, gutter positioning, and list indentation', () => {
    const css = readSurfaceCss()
    expect(css).toMatch(/:is\(h1,\s*h2,\s*h3,\s*h4,\s*h5,\s*h6\)\s*\{[^}]*position:\s*relative/)
    expect(css).toMatch(/> h1:first-child\s*\{[^}]*margin-top:\s*0/)
    expect(css).toMatch(/padding-inline-start:\s*(?:24|28|30)px/)
  })
})
