import { describe, it, expect, beforeEach, vi } from 'vitest'
import { escapeCssString, getCssForOptions, getHtmlToc, minFooterMm, minHeaderMm } from '@/util/pdf'

// `@/util/pdf` reads `window.path.join` and (for disk themes)
// `window.inkiva.paths` / `window.fileUtils` at call time, all normally
// injected by the preload bridge. Stub the surface before imports run.
// Per-test overrides can replace the call-time bridge directly; reloading the
// full pdf -> @muyajs/core graph is unnecessary and makes the suite timing-sensitive.
vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string, join: (...parts: string[]) => string }
      inkiva?: { paths: { userDataPath: string } }
      fileUtils?: { isFile: (p: string) => Promise<boolean>, readFile: (p: string) => Promise<unknown> }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', join: (...parts: string[]) => parts.join('/') }
  w.window.inkiva ??= { paths: { userDataPath: '/userData' } }
  w.window.fileUtils ??= { isFile: async() => false, readFile: async() => '' }
})

// NOTE: `academic.theme.css?inline` / `liber.theme.css?inline` resolve to an
// EMPTY string under vitest (no CSS `?inline` transform is configured), so the
// academic/liber branch contributes no CSS in this environment. We therefore
// characterize the branch *dispatch* (academic/liber take the inline path and
// never touch `window.fileUtils`/`window.inkiva`, unlike a disk theme name)
// rather than asserting a theme-specific selector token, which is unavailable
// here.

const loadPdf = async() => ({ escapeCssString, getCssForOptions, getHtmlToc, minFooterMm, minHeaderMm })

describe('getCssForOptions', () => {
  beforeEach(() => {
    const w = globalThis as unknown as {
      window: {
        inkiva: { paths: { userDataPath: string } }
        fileUtils: { isFile: (p: string) => Promise<boolean>, readFile: (p: string) => Promise<unknown> }
      }
    }
    w.window.inkiva = { paths: { userDataPath: '/userData' } }
    w.window.fileUtils = { isFile: async() => false, readFile: async() => '' }
  })

  it('academic/liber take the inline-theme branch (no disk access required)', async() => {
    const { getCssForOptions } = await loadPdf()
    // Remove the disk surfaces entirely: if academic/liber tried a disk read
    // these would throw. They must not.
    const w = globalThis as unknown as { window: Record<string, unknown> }
    delete w.window.inkiva
    delete w.window.fileUtils

    await expect(getCssForOptions({ theme: 'academic' })).resolves.toBeTypeOf('string')
    await expect(getCssForOptions({ theme: 'liber' })).resolves.toBeTypeOf('string')
  })

  it('appends no theme CSS for theme:"default" (disk lookup misses) or {}', async() => {
    const { getCssForOptions } = await loadPdf()
    // 'default' is NOT special-cased: it falls into the disk branch, which
    // reads window.inkiva.paths + window.fileUtils.isFile (→ false here).
    const def = await getCssForOptions({ theme: 'default' })
    const empty = await getCssForOptions({})

    // Both produce the same base stylesheet (no theme block appended).
    expect(def).toBe(empty)
    expect(def).not.toContain('Georgia')
    expect(def).toContain('.markdown-body{')
  })

  it('reads a custom theme name from disk via window.fileUtils', async() => {
    const isFile = vi.fn(async() => true)
    const readFile = vi.fn(async() => '.custom{}')
    const w = globalThis as unknown as {
      window: { fileUtils: { isFile: typeof isFile, readFile: typeof readFile } }
    }
    w.window.fileUtils = { isFile, readFile }

    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({ theme: 'mytheme' })

    expect(css).toContain('.custom{}')
    expect(isFile).toHaveBeenCalledWith('/userData/themes/export/mytheme')
  })

  it('omits the disk theme CSS when the theme file is absent', async() => {
    const w = globalThis as unknown as {
      window: { fileUtils: { isFile: () => Promise<boolean>, readFile: () => Promise<unknown> } }
    }
    w.window.fileUtils = { isFile: async() => false, readFile: async() => '.custom{}' }

    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({ theme: 'mytheme' })

    expect(css).not.toContain('.custom{}')
  })

  it('round-trips a disk theme containing CSS child-combinator (>) selectors', async() => {
    // The whole stylesheet is escapeHTML → sanitize → unescapeHTML'd, so a `>`
    // in a theme selector must survive the round-trip unmangled.
    const w = globalThis as unknown as {
      window: { fileUtils: { isFile: () => Promise<boolean>, readFile: () => Promise<string> } }
    }
    w.window.fileUtils = { isFile: async() => true, readFile: async() => '.a > .b{color:red}' }

    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({ theme: 'mytheme' })

    expect(css).toContain('.a > .b{color:red}')
  })

  it('emits font-family/size/line-height rules into .markdown-body', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({ fontFamily: 'Foo', fontSize: 14, lineHeight: 1.6 })

    expect(css).toContain('font-family:"Foo"')
    expect(css).toContain('font-size:14px;')
    expect(css).toContain('line-height:1.6;')
    expect(css).not.toContain('.hf-container')
  })

  it('emits the font override AFTER theme CSS so "overwrite theme font" wins', async() => {
    // A selected export theme sets its own `.markdown-body { font-size/line-height/
    // font-family }`. The whole point of the "Overwrite theme font" toggle is that
    // the user's font wins over the theme — so the override rule must be emitted
    // AFTER the theme block (same specificity → later wins), otherwise the theme
    // silently clobbers the user's font size / line height / family.
    const w = globalThis as unknown as {
      window: { fileUtils: { isFile: () => Promise<boolean>, readFile: () => Promise<string> } }
    }
    w.window.fileUtils = {
      isFile: async() => true,
      readFile: async() => '.markdown-body{font-size:99px;line-height:9;font-family:"Theme";}'
    }

    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      theme: 'mytheme',
      fontFamily: 'Foo',
      fontSize: 14,
      lineHeight: 1.6
    })

    const themeAt = css.indexOf('font-size:99px')
    const overrideAt = css.indexOf('font-size:14px;')
    expect(themeAt).toBeGreaterThanOrEqual(0)
    expect(overrideAt).toBeGreaterThanOrEqual(0)
    // The user's override must come after the theme rule to win the cascade.
    expect(overrideAt).toBeGreaterThan(themeAt)
  })

  it('adds heading auto-numbering CSS when autoNumberingHeadings is set', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({ autoNumberingHeadings: true })

    expect(css).toContain('counter-reset')
    expect(css).toContain('h2:before')
  })

  it('hides front matter when showFrontMatter is false, not when true', async() => {
    const { getCssForOptions } = await loadPdf()
    const hidden = await getCssForOptions({ showFrontMatter: false })
    const shown = await getCssForOptions({ showFrontMatter: true })

    expect(hidden).toContain('pre.front-matter{display:none')
    expect(shown).not.toContain('pre.front-matter{display:none')
  })

  it('omits legacy .page-header .hf-container and .page-footer rules when headerFooterFontSize is set', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({ headerFooterFontSize: 9 })

    expect(css).not.toContain('.page-header .hf-container')
    expect(css).not.toContain('.hf-container')
    expect(css).not.toContain('.page-footer')
  })

  it('wraps printable CSS in an @media print @page block by default', async() => {
    const { getCssForOptions } = await loadPdf()
    const printable = await getCssForOptions({})
    const styledHtml = await getCssForOptions({ type: 'styledHtml' })

    expect(printable).toContain('@media print{@page{')
    // type === 'styledHtml' is the only non-printable mode.
    expect(styledHtml).not.toContain('@media print')
  })
})

describe('escapeCssString', () => {
  it('escapes backslashes, quotes, control chars, null bytes, and </style> breakouts', () => {
    const escaped = escapeCssString('a\\b "q"\r\n\t\u0000</style><img src=x>')
    expect(escaped).not.toContain('<')
    expect(escaped).not.toContain('>')
    expect(escaped).not.toContain('\u0000')
    expect(escaped).not.toContain('\n')
    expect(escaped).not.toContain('\r')
    expect(escaped).not.toContain('\t')
    expect(escaped).toContain('\\\\')
    expect(escaped).toContain('\\"')
    expect(escaped).toContain('\\3c /style\\3e ')
  })

  it('normalizes isolated CR (\\r) identically to CRLF and LF (PR-A-Q8)', () => {
    expect(escapeCssString('a\rb\r\nc\nd')).toBe('a\\a b\\a c\\a d')
    const injected = escapeCssString('x\r"}\r@page{margin:0}\r</style>')
    expect(injected).not.toContain('\r')
    expect(injected).not.toContain('\n')
    expect(injected).toBe('x\\a \\"}\\a @page{margin:0}\\a \\3c /style\\3e ')
  })
})

describe('minFooterMm & dynamic bottom margin floor', () => {
  it('computes 0.5mm-ceiled footer band height for 12px and 20px', () => {
    expect(minFooterMm(12)).toBe(7)
    expect(minFooterMm(20)).toBe(10.5)
  })

  it('clamps bottom margin up to minFooterMm only when footer is enabled', async() => {
    const { getCssForOptions } = await loadPdf()

    const clamped12 = await getCssForOptions({
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 0,
      pageMarginLeft: 15,
      footer: { type: 1, center: 'Confidential' }
    })
    expect(clamped12).toContain('margin: 20mm 15mm 7mm 15mm;')

    const clamped20 = await getCssForOptions({
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 6,
      pageMarginLeft: 15,
      headerFooterFontSize: 20,
      footer: { type: 1, center: 'Confidential' }
    })
    expect(clamped20).toContain('margin: 20mm 15mm 10.5mm 15mm;')

    const preserved20 = await getCssForOptions({
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15,
      headerFooterFontSize: 12,
      footer: { type: 1, center: 'Confidential' }
    })
    expect(preserved20).toContain('margin: 20mm 15mm 20mm 15mm;')

    const noFooter = await getCssForOptions({
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 0,
      pageMarginLeft: 15,
      footer: { type: 0, center: 'ignored' }
    })
    expect(noFooter).toContain('margin: 20mm 15mm 0mm 15mm;')
    expect(noFooter).not.toContain('@bottom-')
  })
})

describe('@page footer margin boxes & 3-state border', () => {
  it('emits full-width @bottom-center with vertical-align:top for single-cell footer', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      footer: { type: 1, center: '内部资料' },
      headerFooterFontSize: 14
    })

    expect(css).toContain('@bottom-center{')
    expect(css).toContain('content:"内部资料"')
    expect(css).toContain('width:100%')
    expect(css).toContain('vertical-align:top')
    expect(css).toContain('font-size:14px')
    expect(css).not.toContain('@bottom-left{')
    expect(css).not.toContain('@bottom-right{')
  })

  it('emits three 33.333% @bottom-* boxes (even with empty center/right) for three-cell footer', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      footer: { type: 2, left: '左栏', center: '', right: '' }
    })

    expect(css).toContain('@bottom-left{')
    expect(css).toContain('@bottom-center{')
    expect(css).toContain('@bottom-right{')
    expect(css).toContain('width:33.333%')
    expect(css).toContain('content:"左栏"')
    expect(css).toContain('content:" "')
  })

  it('honors 3-state headerFooterStyled inheritance across academic/liber/default themes', async() => {
    const { getCssForOptions } = await loadPdf()
    const footer = { type: 1, center: 'Footer' }

    expect(await getCssForOptions({ theme: 'academic', footer })).toContain('border-top:1px solid #1c1c1c')
    expect(await getCssForOptions({ theme: 'liber', footer })).toContain('border-top:1px solid #1c1c1c')
    expect(await getCssForOptions({ theme: 'default', footer })).not.toContain('border-top:')
    expect(
      await getCssForOptions({ theme: 'default', headerFooterStyled: true, footer })
    ).toContain('border-top:1px solid #1c1c1c')
    expect(
      await getCssForOptions({ theme: 'academic', headerFooterStyled: false, footer })
    ).not.toContain('border-top:')
  })

  it('blocks CSS injection and </style> breakout from footer text and fontFamily', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      fontFamily: 'Foo"</style><script>alert(1)</script>',
      footer: { type: 1, center: 'x"}\n@page{margin:0}\n</style><img src=x>' }
    })

    expect(css).not.toContain('</style>')
    expect(css).not.toContain('<script>')
    expect(css).not.toContain('<img')
    expect(css).not.toMatch(/font-family:"Foo"/)
    expect(css).toContain('\\3c /style\\3e ')
  })

  it('does not leak escaped quotes, isolated CR, or </style> from fontFamily', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      fontFamily: 'Foo\r"}\r</style><script>alert(1)</script>',
      footer: { type: 1, center: 'body\r"}\r@page{margin:0}' }
    })

    expect(css).not.toContain('</style>')
    expect(css).not.toContain('<script>')
    expect(css).not.toContain('\r')
    expect(css).toContain('.markdown-body{font-family:"Foo\\a \\"}\\a \\3c /style\\3e ')
  })

  it('does not emit @bottom-* rules in styledHtml mode', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      type: 'styledHtml',
      footer: { type: 1, center: 'Footer' }
    })

    expect(css).not.toContain('@bottom-')
  })
})

describe('getHtmlToc', () => {
  it('renders a "Table of Contents" title and excludes the top H1 by default', async() => {
    const { getHtmlToc } = await loadPdf()
    const toc = [
      { lvl: 1, content: 'Top' },
      { lvl: 2, content: 'Sub' }
    ]
    const html = getHtmlToc(toc, {})

    expect(html).toContain('class="toc-title"')
    expect(html).toContain('Table of Contents')
    // Top H1 is dropped, its sub-heading is kept.
    expect(html).not.toContain('href="#top"')
    expect(html).toContain('href="#sub"')
  })

  it('includes the top heading and honors a custom tocTitle', async() => {
    const { getHtmlToc } = await loadPdf()
    const toc = [
      { lvl: 1, content: 'Top' },
      { lvl: 2, content: 'Sub' }
    ]
    const html = getHtmlToc(toc, { tocTitle: 'Contents', tocIncludeTopHeading: true })

    expect(html).toContain('Contents')
    expect(html).toContain('href="#top"')
    expect(html).toContain('href="#sub"')
  })

  it('clones its input — repeated calls are stable (the helper shifts internally)', async() => {
    const { getHtmlToc } = await loadPdf()
    const toc = [
      { lvl: 1, content: 'Top' },
      { lvl: 2, content: 'Sub' }
    ]
    const first = getHtmlToc(toc, { tocIncludeTopHeading: true })
    const second = getHtmlToc(toc, { tocIncludeTopHeading: true })

    expect(second).toBe(first)
    // The caller's array is untouched (no shift leaked out).
    expect(toc).toHaveLength(2)
    expect(toc[0]).toEqual({ lvl: 1, content: 'Top' })
  })

  it('dedups identical heading slugs in document order with -N suffixes', async() => {
    const { getHtmlToc } = await loadPdf()
    const toc = [
      { lvl: 2, content: 'Installation' },
      { lvl: 2, content: 'Installation' }
    ]
    const html = getHtmlToc(toc, { tocIncludeTopHeading: true })

    expect(html).toContain('href="#installation"')
    expect(html).toContain('href="#installation-1"')
  })

  it('returns an empty string when the TOC has no qualifying entries', async() => {
    const { getHtmlToc } = await loadPdf()
    // A lone top-level H1 is shifted away by the default (exclude-top) path,
    // leaving nothing to render.
    expect(getHtmlToc([{ lvl: 1, content: 'Only' }], {})).toBe('')
    expect(getHtmlToc([], {})).toBe('')
  })
})

describe('P5 + @page footer merge invariants', () => {
  it('preserves raw pageMarginBottom when pageNumbers is true so narrow-margin guard can block', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 5,
      pageMarginLeft: 15,
      footer: { type: 1, center: 'Confidential' },
      pageNumbers: true
    })

    expect(css).toContain('margin: 20mm 15mm 5mm 15mm;')
    expect(css).toContain('@bottom-center{')
  })

  it('clamps effectiveFooterFontSize to >= 8px in both @bottom-* CSS and bottom-margin floor', async() => {
    const { getCssForOptions, minFooterMm } = await loadPdf()
    const css = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 0,
      pageMarginLeft: 15,
      headerFooterFontSize: 4,
      footer: { type: 1, center: 'Confidential' }
    })

    expect(css).toContain(`margin: 20mm 15mm ${minFooterMm(8)}mm 15mm;`)
    expect(css).toContain('font-size:8px;')
  })
})

describe('Option B @page header margin boxes, minHeaderMm & wrap guards (BL-001)', () => {
  it('computes minHeaderMm and clamps top margin only when header is enabled', async() => {
    const { getCssForOptions, minHeaderMm } = await loadPdf()
    expect(minHeaderMm(12)).toBe(7)
    expect(minHeaderMm(20)).toBe(10.5)

    const clamped = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 5,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15,
      header: { type: 1, center: 'Header' }
    })
    expect(clamped).toContain('margin: 7mm 15mm 20mm 15mm;')

    const preserved = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15,
      header: { type: 1, center: 'Header' }
    })
    expect(preserved).toContain('margin: 20mm 15mm 20mm 15mm;')

    const noHeader = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 5,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15,
      header: { type: 0, center: 'ignored' }
    })
    expect(noHeader).toContain('margin: 5mm 15mm 20mm 15mm;')
    expect(noHeader).not.toContain('@top-')
  })

  it('emits @top-* with wrap/max-width/overflow/vertical-align:bottom guards and symmetrically wraps @bottom-*', async() => {
    const { getCssForOptions } = await loadPdf()
    const css = await getCssForOptions({
      type: 'pdf',
      theme: 'academic',
      header: { type: 2, left: 'Very Long Left Header', center: 'C', right: '{{page}} / {{pages}}' },
      footer: { type: 2, left: 'Very Long Left Footer', center: '', right: 'R' }
    })

    for (const box of ['@top-left{', '@top-center{', '@top-right{']) {
      expect(css).toContain(box)
    }
    expect(css).toMatch(/@top-left\{[^}]*width:33\.333%[^}]*max-width:33\.333%[^}]*white-space:normal[^}]*overflow-wrap:anywhere[^}]*overflow:hidden[^}]*vertical-align:bottom/)
    expect(css).toContain('border-bottom:1px solid #1c1c1c')
    expect(css).toContain('counter(page)')
    expect(css).toContain('counter(pages)')

    // Symmetric anti-collision wrapping on @bottom-* 3-column boxes (vertical-align:top remains).
    expect(css).toMatch(/@bottom-left\{[^}]*width:33\.333%[^}]*max-width:33\.333%[^}]*white-space:normal[^}]*overflow-wrap:anywhere[^}]*overflow:hidden[^}]*vertical-align:top/)
  })

  it('supports single-cell @top-center, blocks </style> injection, and omits @top-* in styledHtml mode', async() => {
    const { getCssForOptions } = await loadPdf()

    const single = await getCssForOptions({
      type: 'pdf',
      headerFooterStyled: true,
      header: { type: 1, center: 'x"}\r\n</style><script>alert(1)</script>' }
    })
    expect(single).toContain('@top-center{')
    expect(single).toContain('width:100%')
    expect(single).toContain('vertical-align:bottom')
    expect(single).not.toContain('@top-left{')
    expect(single).not.toContain('</style>')
    expect(single).not.toContain('<script>')
    expect(single).toContain('\\3c /style\\3e ')

    const styledHtml = await getCssForOptions({
      type: 'styledHtml',
      header: { type: 1, center: 'Top' }
    })
    expect(styledHtml).not.toContain('@top-')
  })
})
