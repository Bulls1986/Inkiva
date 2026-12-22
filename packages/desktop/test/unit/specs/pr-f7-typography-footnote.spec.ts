import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const DESKTOP_ROOT = resolve(__dirname, '../../..')

describe('PR-F7: CJK bold font fallback & Inkivaya footnote CSS selectors', () => {
  it('configures CJK serif font stack and real bold fallback for Inkivaya strong elements in design-tokens.css', () => {
    const tokensCss = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    expect(tokensCss).toContain('Source Han Serif SC')
    expect(tokensCss).toContain('Noto Serif CJK SC')
    expect(tokensCss).toMatch(/\.editor-component\[data-inkiva-kernel=['"]inkivaya['"]\]\s+strong[\s\S]*?font-weight:\s*700/m)
    expect(tokensCss).toMatch(/\.editor-component\[data-inkiva-kernel=['"]inkivaya['"]\]\s+strong[\s\S]*?PingFang SC/m)
  })

  it('mirrors footnote CSS selectors for Inkivaya and tightens inner paragraph margins in blockSyntax.css', () => {
    const blockCss = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/blockSyntax.css'),
      'utf8'
    )
    expect(blockCss).toContain(".editor-component[data-inkiva-kernel='inkivaya'] figure.mu-footnote")
    expect(blockCss).toContain(".editor-component[data-inkiva-kernel='inkivaya'] figure.mu-footnote > .mu-footnote-input")
    expect(blockCss).toContain(".editor-component[data-inkiva-kernel='inkivaya'] figure.mu-footnote > i.mu-footnote-backlink")
    expect(blockCss).toMatch(/\.editor-component\[data-inkiva-kernel=['"]inkivaya['"]\]\s+figure\.mu-footnote[\s\S]*?p\.mu-paragraph\s*\{[^}]*margin:/m)
  })
})
