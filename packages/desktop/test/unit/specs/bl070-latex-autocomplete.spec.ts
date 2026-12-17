import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  detectLatexCompletionContext,
  shouldProbeLatexCompletion
} from '../../../src/renderer/src/services/latexCompletionContext'
import {
  BUILTIN_LATEX_COMMANDS,
  LATEX_SYMBOL_CATEGORIES,
  applyLatexCommandInsertion,
  getQuickSymbolsByCategory,
  mergeLatexCommandsWithMacros,
  searchLatexCommands
} from '../../../src/shared/math/latexCommands'

describe('BL-070 LaTeX formula autocomplete and quick symbols', () => {
  it('short-circuits ordinary prose on the fast path without entering math detection', () => {
    expect(
      shouldProbeLatexCompletion({
        isReadOnly: false,
        sourceCode: false,
        anchorOffset: 6,
        focusOffset: 6,
        sameBlock: true,
        text: 'hello \\world',
        affiliation: [{ type: 'p', blockName: 'paragraph' }],
        formats: []
      })
    ).toBe(false)

    expect(
      shouldProbeLatexCompletion({
        isReadOnly: false,
        sourceCode: false,
        anchorOffset: 14,
        focusOffset: 14,
        sameBlock: true,
        text: 'Price is $5 \\foo',
        affiliation: [{ type: 'p', blockName: 'paragraph' }],
        formats: []
      })
    ).toBe(false)

    expect(
      detectLatexCompletionContext({
        text: 'hello \\alpha',
        offset: 12,
        affiliation: [{ type: 'p', blockName: 'paragraph' }],
        formats: []
      })
    ).toBeNull()
  })

  it('detects math-block and inline_math backslash contexts while ignoring \\\\ line breaks', () => {
    expect(
      detectLatexCompletionContext({
        text: 'x + \\al',
        offset: 7,
        affiliation: [{ type: 'pre', blockName: 'math-block' }],
        formats: []
      })
    ).toEqual({
      mode: 'math-block',
      query: 'al',
      replaceStartOffset: 4
    })

    // LaTeX line break `\\` must not trigger autocomplete
    expect(
      detectLatexCompletionContext({
        text: 'a \\\\',
        offset: 4,
        affiliation: [{ type: 'pre', blockName: 'math-block' }],
        formats: []
      })
    ).toBeNull()

    // `\\\` followed by command is line break + command
    expect(
      detectLatexCompletionContext({
        text: 'a \\\\\\be',
        offset: 7,
        affiliation: [{ type: 'pre', blockName: 'math-block' }],
        formats: []
      })
    ).toEqual({
      mode: 'math-block',
      query: 'be',
      replaceStartOffset: 4
    })

    // Inline math via Muya formats token
    expect(
      detectLatexCompletionContext({
        text: 'Let $x + \\fr$ be',
        offset: 12,
        affiliation: [{ type: 'p', blockName: 'paragraph' }],
        formats: [{ type: 'inline_math', range: { start: 4, end: 13 } }]
      })
    ).toEqual({
      mode: 'inline-math',
      query: 'fr',
      replaceStartOffset: 9
    })

    // Cursor outside `$...$` closing delimiter must not trigger
    expect(
      detectLatexCompletionContext({
        text: 'Let $x$ \\fr',
        offset: 11,
        affiliation: [{ type: 'p', blockName: 'paragraph' }],
        formats: [{ type: 'inline_math', range: { start: 4, end: 7 } }]
      })
    ).toBeNull()

    // Auto-paired `$$` right after typing `\` (`$\$`) where lexer sees escaped `$`
    expect(
      detectLatexCompletionContext({
        text: '$\\$',
        offset: 2,
        affiliation: [{ type: 'p', blockName: 'paragraph' }],
        formats: []
      })
    ).toEqual({
      mode: 'inline-math',
      query: '',
      replaceStartOffset: 1
    })
  })

  it('merges BL-054 katexMacros safely and ranks exact/case-sensitive/fuzzy matches', () => {
    const merged = mergeLatexCommandsWithMacros(BUILTIN_LATEX_COMMANDS, {
      '\\R': '\\mathbb{R}',
      '\\norm': '\\left\\|#1\\right\\|',
      invalidNoSlash: '\\mathbb{N}',
      __proto__: 'evil',
      constructor: 'evil',
      prototype: 'evil'
    } as Record<string, string>)

    const macroR = merged.find((c) => c.command === '\\R')
    expect(macroR).toMatchObject({
      command: '\\R',
      insertText: '\\R',
      isMacro: true,
      detail: '\\mathbb{R}'
    })

    const macroNorm = merged.find((c) => c.command === '\\norm')
    expect(macroNorm).toMatchObject({
      command: '\\norm',
      insertText: '\\norm{}',
      isMacro: true
    })

    expect(merged.some((c) => c.command === 'invalidNoSlash')).toBe(false)
    expect(merged.some((c) => c.command === '__proto__')).toBe(false)

    // Case-sensitive prefix: `\G` ranks `\Gamma` before `\gamma`
    const upperGamma = searchLatexCommands(merged, 'G')
    expect(upperGamma[0]?.command).toBe('\\Gamma')

    // `\al` ranks `\alpha` first
    const alphaHits = searchLatexCommands(merged, 'al')
    expect(alphaHits[0]?.command).toBe('\\alpha')

    // Custom macro `\R` ranks first on query `R`
    const rHits = searchLatexCommands(merged, 'R')
    expect(rHits[0]?.command).toBe('\\R')
    expect(rHits[0]?.isMacro).toBe(true)

    // Empty query includes macros + frequent commands up to limit
    const initial = searchLatexCommands(merged, '', 12)
    expect(initial).toHaveLength(12)
    expect(initial[0]?.isMacro).toBe(true)
  })

  it('computes inserted text and places cursor inside first {} placeholder', () => {
    const frac = BUILTIN_LATEX_COMMANDS.find((c) => c.command === '\\frac')
    if (!frac) throw new Error('missing \\frac entry')
    const fracRes = applyLatexCommandInsertion('$\\fr$', 1, 4, frac)
    expect(fracRes.text).toBe('$\\frac{}{}$')
    // Cursor positioned inside the first `{}`: `$\\frac{` -> length 7
    expect(fracRes.cursorOffset).toBe(7)

    const alpha = BUILTIN_LATEX_COMMANDS.find((c) => c.command === '\\alpha')
    if (!alpha) throw new Error('missing \\alpha entry')
    const alphaRes = applyLatexCommandInsertion('x + \\al', 4, 7, alpha)
    expect(alphaRes.text).toBe('x + \\alpha')
    expect(alphaRes.cursorOffset).toBe(10)

    const pmatrix = BUILTIN_LATEX_COMMANDS.find((c) => c.command === '\\begin{pmatrix}')
    if (!pmatrix) throw new Error('missing \\begin{pmatrix} entry')
    const pmatrixRes = applyLatexCommandInsertion('\\b', 0, 2, pmatrix)
    expect(pmatrixRes.text).toContain('\\begin{pmatrix}')
    expect(pmatrixRes.text).toContain('\\end{pmatrix}')
    expect(pmatrixRes.cursorOffset).toBeGreaterThan('\\begin{pmatrix}'.length)
    expect(pmatrixRes.cursorOffset).toBeLessThan(pmatrixRes.text.length)
  })

  it('ships 5 quick-symbol categories within <8 KB gzip dictionary budget', () => {
    expect(LATEX_SYMBOL_CATEGORIES).toEqual([
      'greek',
      'operators',
      'relations',
      'calculus',
      'matrices'
    ])
    for (const cat of LATEX_SYMBOL_CATEGORIES) {
      const items = getQuickSymbolsByCategory(cat)
      expect(items.length).toBeGreaterThanOrEqual(12)
    }

    const dictPath = path.resolve(__dirname, '../../../src/shared/math/latexCommands.ts')
    const gzBytes = gzipSync(readFileSync(dictPath)).byteLength
    expect(gzBytes).toBeLessThan(8 * 1024)
  })

  it('enforces lazy loading, zero new design tokens, a11y, and 10-locale coverage', () => {
    const overlayPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/LatexCompletionOverlay.vue'
    )
    const editorPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const overlaySrc = readFileSync(overlayPath, 'utf8')
    const editorSrc = readFileSync(editorPath, 'utf8')

    // Zero hardcoded hex/rgb colors — reuse design-tokens.css only
    expect(overlaySrc).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(overlaySrc).not.toMatch(/rgba?\(/)
    expect(overlaySrc).toContain('var(--surface-elevated)')
    expect(overlaySrc).toContain('var(--surface-chrome)')
    expect(overlaySrc).toContain('var(--surface-editor)')
    expect(overlaySrc).toContain('var(--color-accent-soft)')
    expect(overlaySrc).toContain('var(--color-important-soft)')
    expect(overlaySrc).toContain('var(--color-important-text)')
    expect(overlaySrc).toContain('role="listbox"')
    expect(overlaySrc).toContain('role="option"')
    expect(overlaySrc).toContain('repeat(6,')

    // Lazy component + dynamic dictionary chunk in editor.vue
    expect(editorSrc).toContain(
      "defineAsyncComponent(() => import('./LatexCompletionOverlay.vue'))"
    )
    expect(editorSrc).toContain("import('@shared/math/latexCommands')")
    expect(editorSrc).toContain('shouldProbeLatexCompletion')
    expect(editorSrc).toContain('handleLatexCompletionKeydown')

    // 10 locales + minified parity
    const localesDir = path.resolve(__dirname, '../../../static/locales')
    const codes = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const code of codes) {
      const full = JSON.parse(readFileSync(path.join(localesDir, `${code}.json`), 'utf8')) as {
        math?: {
          suggest?: { label?: string; macroBadge?: string }
          symbols?: {
            toggle?: string
            label?: string
            categories?: Record<string, string>
          }
        }
      }
      const min = JSON.parse(readFileSync(path.join(localesDir, `${code}.min.json`), 'utf8')) as typeof full
      expect(full.math?.suggest?.macroBadge).toBeTruthy()
      expect(full.math?.symbols?.toggle).toBeTruthy()
      for (const cat of LATEX_SYMBOL_CATEGORIES) {
        expect(full.math?.symbols?.categories?.[cat]).toBeTruthy()
        expect(min.math?.symbols?.categories?.[cat]).toBe(full.math?.symbols?.categories?.[cat])
      }
    }
  })
})
