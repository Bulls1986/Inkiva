import { describe, it, expect, vi } from 'vitest'

// `@/util/pdf` (imported transitively for `getHtmlToc`) and the export wrapper
// reach `window.path` / `window.fileUtils` / `window.inkiva` via the preload
// bridge. Stub the surfaces the modules touch before the hoisted imports run.
vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: {
        sep: string
        join?: (...parts: string[]) => string
        resolve?: (...parts: string[]) => string
      }
      fileUtils?: unknown
      inkiva?: unknown
      DIRNAME?: string
    }
  }
  w.window ??= {}
  w.window.path ??= {
    sep: '/',
    join: (...parts: string[]) => parts.join('/'),
    // Minimal POSIX-ish resolve good enough for relative image rewriting:
    // `resolve('/docs', './a.png')` → `/docs/a.png`.
    resolve: (...parts: string[]) =>
      parts.join('/').replace(/\/\.\//g, '/').replace(/\/{2,}/g, '/')
  }
  // The document directory the export wrapper resolves relative <img> src
  // against (see resolveLocalImageSrc / window.DIRNAME).
  w.window.DIRNAME = '/docs'
})

import { exportStyledHTML } from '@/util/exportHtml'
import { getHtmlToc, type TocEntry } from '@/util/pdf'

// `exportStyledHTML(muya, markdown, options)` renders through the real
// `@muyajs/core` `MarkdownToHtml` engine (which runs in jsdom). The first arg is
// a Muya instance, but the engine treats it as optional — the export path only
// reads a few `muya.options.*` flags with `??` defaults — so the desktop wrapper
// works with a bare `null` here, matching the engine's own parity suite which
// calls `new MarkdownToHtml(md).generate(...)` with no muya.
const NO_MUYA = null as unknown as Parameters<typeof exportStyledHTML>[0]

describe('exportStyledHTML — wrapper parity', () => {
  it('emits a self-contained document: inline <style> blocks, no CDN <link>', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# Hi\n\ntext', {})

    // The engine inlines github-markdown-css / katex / prism as <style> blocks
    // by default (inlineStyles: true) instead of CDN <link rel="stylesheet">
    // tags — so a saved file renders offline / behind CSP.
    expect(out).toContain('<style>')
    expect(out).not.toMatch(/<link[^>]+rel="stylesheet"[^>]+href="https:\/\//)
    expect(out).not.toMatch(/href="https:\/\/cdnjs\.cloudflare\.com/)
  })

  it('wraps the rendered body in exactly one <article class="markdown-body"> with the rendered <h1>', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# Hi\n\ntext', {})

    expect((out.match(/<article class="markdown-body">/g) || []).length).toBe(1)
    // Heading rendered, and the engine injects a github-compatible slug id.
    expect(out).toMatch(/<h1[^>]*\sid="hi"[^>]*>Hi<\/h1>/)
    expect(out).toContain('<p>text</p>')
  })

  it('cleanly replaces <body> exactly once (no duplicate <body>)', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# Hi\n\ntext', {})

    expect((out.match(/<body>/g) || []).length).toBe(1)
    expect((out.match(/<\/body>/g) || []).length).toBe(1)
    const body = /<body>([\s\S]*)<\/body>/.exec(out)![1]
    expect(body).toContain('<article class="markdown-body">')
    expect(body).not.toContain('<body>')
  })
})

describe('exportStyledHTML — [TOC] expansion and slug matching', () => {
  // Mirror what `muya.getTOC()` returns ({ lvl, content } per heading, content
  // being the heading's rendered plain text — inline markdown stripped (#4811)).
  // `getHtmlToc` re-slugs `content`; the engine slugs each heading's rendered
  // textContent — both via the SAME `generateGithubSlug` over the same plain
  // text, so the anchors line up even for headings authored with formatting.
  const MD = [
    '# Getting Started',
    '',
    '[TOC]',
    '',
    '## Installation',
    '',
    'first',
    '',
    '## Installation',
    '',
    'second',
    '',
    '## Use **bold** and [a link](http://x)'
  ].join('\n')

  const TOC: TocEntry[] = [
    { lvl: 1, content: 'Getting Started' },
    { lvl: 2, content: 'Installation' },
    { lvl: 2, content: 'Installation' },
    // getTOC() strips the `**bold**` / `[a link](http://x)` markup to the
    // rendered text before it reaches the export TOC.
    { lvl: 2, content: 'Use bold and a link' }
  ]

  it('replaces the rendered <p>[TOC]</p> with the toc list', async() => {
    const toc = getHtmlToc(TOC, {})
    const out = await exportStyledHTML(NO_MUYA, MD, { toc })

    expect(out).toContain('toc-container')
    expect(out).toContain('Table of Contents')
    // The literal [TOC] paragraph is gone — replaced by the toc list.
    expect(out).not.toMatch(/<p>\s*\[TOC\]\s*<\/p>/i)
  })

  it('dedups repeated headings: two "Installation" → installation / installation-1, with matching anchors', async() => {
    const toc = getHtmlToc(TOC, {})
    const out = await exportStyledHTML(NO_MUYA, MD, { toc })

    // Engine-written heading ids in document order.
    const ids = [...out.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/g)].map((m) => m[1])
    expect(ids).toEqual([
      'getting-started',
      'installation',
      'installation-1',
      'use-bold-and-a-link'
    ])

    // The two plain-text anchors resolve to real heading ids.
    expect(out).toContain('href="#installation"')
    expect(out).toContain('href="#installation-1"')
    expect(ids).toContain('installation')
    expect(ids).toContain('installation-1')
  })

  it('a heading with inline markup produces a TOC anchor that matches the heading id (#4811)', async() => {
    const toc = getHtmlToc(TOC, {})
    const out = await exportStyledHTML(NO_MUYA, MD, { toc })

    const hrefs = [...out.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
    const ids = [...out.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/g)].map((m) => m[1])

    // getHtmlToc slugs the plain-text content "Use bold and a link" that
    // getTOC() now yields → "use-bold-and-a-link", and the engine slugs the
    // heading's rendered textContent to the same "use-bold-and-a-link". They
    // converge, so the anchor is a live link in the exported document. The old
    // raw-markdown slug "use-bold-and-a-linkhttpx" (a dead link) is gone.
    expect(hrefs).toContain('use-bold-and-a-link')
    expect(ids).toContain('use-bold-and-a-link')
    expect(hrefs).not.toContain('use-bold-and-a-linkhttpx')
  })

  it('does not inject the toc when the document has no [TOC] marker', async() => {
    const toc = getHtmlToc(TOC, {})
    const out = await exportStyledHTML(NO_MUYA, '# Getting Started\n\n## Installation\n', {
      toc
    })

    expect(out).not.toContain('toc-container')
  })
})

describe('exportStyledHTML — legacy page-container retirement & explicit page breaks (BL-001)', () => {
  it('never emits legacy table.page-container or page-header wrappers even when header/footer options are passed', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# Hi\n\n<!-- pagebreak -->\n\nNext page', {
      printOptimization: true,
      header: { type: 2, left: 'L', center: 'C', right: 'R' },
      footer: { type: 2, left: 'FL', center: 'FC', right: 'FR' },
      headerFooterStyled: true
    })

    expect(out).not.toContain('page-container')
    expect(out).not.toContain('page-header')
    expect(out).not.toContain('hf-container')
    expect(out).not.toContain('page-footer')
    expect(out).not.toContain('page-footer-fake')

    const bodyMatch = /<body>([\s\S]*)<\/body>/.exec(out)
    expect(bodyMatch?.[1]?.trim()).toMatch(/^<article class="markdown-body">/)
    expect(bodyMatch?.[1]).toContain('class="mu-page-break"')
    expect(bodyMatch?.[1]).toContain('data-page-break="true"')
  })

  it('preserves semantic .mu-page-break across styledHtml and printable outputs without trailing empty <p><br></p>', async() => {
    const md = '<!-- pagebreak -->\n\n# Lead\n\n<!-- pagebreak -->\n\n<!-- pagebreak -->\n\nTail\n\n<!-- pagebreak -->\n'
    const styled = await exportStyledHTML(NO_MUYA, md, { printOptimization: false })
    const printable = await exportStyledHTML(NO_MUYA, md, { printOptimization: true })

    for (const html of [styled, printable]) {
      const article = /<article class="markdown-body">([\s\S]*)<\/article>/.exec(html)?.[1] ?? ''
      expect([...article.matchAll(/class="mu-page-break"/g)]).toHaveLength(4)
      expect(article).not.toMatch(/<p>\s*<br\s*\/?>\s*<\/p>\s*$/)
    }
  })
})

describe('exportStyledHTML — text direction (issue #4553)', () => {
  it('sets dir="rtl" on the exported <html> when dir is "rtl"', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# سلام\n\nمتن', { dir: 'rtl' })

    expect(out).toMatch(/<html lang="en" dir="rtl">/)
  })

  it('forwards dir="auto" to the exported <html>', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# Hi', { dir: 'auto' })

    expect(out).toMatch(/<html lang="en" dir="auto">/)
  })

  it('leaves the default LTR export without a dir attribute', async() => {
    const ltr = await exportStyledHTML(NO_MUYA, '# Hi', { dir: 'ltr' })
    const none = await exportStyledHTML(NO_MUYA, '# Hi', {})

    expect(ltr).toContain('<html lang="en">')
    expect(ltr).not.toMatch(/<html[^>]+dir=/)
    expect(none).not.toMatch(/<html[^>]+dir=/)
  })
})

describe('exportStyledHTML — relative image paths', () => {
  it('rewrites a relative img src to an absolute file:// URL (issue 230)', async() => {
    // window.DIRNAME is stubbed to '/docs', so `./a.png` resolves against it.
    const out = await exportStyledHTML(NO_MUYA, '![alt](./a.png)', {})

    expect(out).toMatch(/<img[^>]+src="file:\/\/\/docs\/a\.png"/)
    expect(out).not.toContain('src="./a.png"')
    expect(out).toContain('alt="alt"')
  })

  it('leaves a remote http(s) img src untouched', async() => {
    const out = await exportStyledHTML(NO_MUYA, '![alt](https://example.com/a.png)', {})

    expect(out).toMatch(/<img[^>]+src="https:\/\/example\.com\/a\.png"/)
    expect(out).not.toContain('file://')
  })
})

describe('exportStyledHTML — relative link paths (#1688)', () => {
  it('rewrites a relative <a href> to an absolute file:// URL', async() => {
    // window.DIRNAME is stubbed to '/docs', so `./my_file.pdf` resolves against it.
    const out = await exportStyledHTML(NO_MUYA, '[doc](./my_file.pdf)', {})

    expect(out).toMatch(/<a[^>]+href="file:\/\/\/docs\/my_file\.pdf"/)
    expect(out).not.toContain('href="./my_file.pdf"')
  })

  it('leaves a remote http(s) link untouched', async() => {
    const out = await exportStyledHTML(NO_MUYA, '[site](https://example.com/p)', {})

    expect(out).toMatch(/<a[^>]+href="https:\/\/example\.com\/p"/)
    expect(out).not.toContain('file://')
  })

  it('leaves an in-page fragment anchor untouched', async() => {
    const out = await exportStyledHTML(NO_MUYA, '# Heading\n\n[jump](#heading)', {})

    expect(out).toContain('href="#heading"')
    expect(out).not.toContain('file://')
  })

  it('percent-encodes special characters (#, ?, %, spaces) in relative local link hrefs', async() => {
    const out = await exportStyledHTML(
      NO_MUYA,
      '[q](./what?.md) [h](./a#1.md) [p](./100%.pdf) [s](./my%20doc.pdf)',
      {}
    )

    expect(out).toContain('href="file:///docs/what%3F.md"')
    expect(out).toContain('href="file:///docs/a%231.md"')
    expect(out).toContain('href="file:///docs/100%25.pdf"')
    expect(out).toContain('href="file:///docs/my%20doc.pdf"')
  })
})

describe('exportStyledHTML — special $-replacement patterns (P0-1)', () => {
  it('preserves $$, $&, $\', $`, and $1 literally in the exported body without corruption or expansion', async() => {
    const md = [
      'Literal $$E=mc^2$$ and code `$&` / `$\'` / `` $` `` / `$1`.',
      '',
      'End marker.'
    ].join('\n')

    const out = await exportStyledHTML(NO_MUYA, md, {})
    expect((out.match(/<body>/g) || []).length).toBe(1)
    expect((out.match(/<\/body>/g) || []).length).toBe(1)
    expect((out.match(/<head>/g) || []).length).toBe(1)
    expect(out).toContain('$$E=mc^2$$')
    expect(out).toContain('<code>$&amp;</code>')
    expect(out).toContain('<code>$&#39;</code>')
    expect(out).toContain('<code> $` </code>')
    expect(out).toContain('<code>$1</code>')
    expect(out).toContain('End marker.')
  })

  it('preserves $& / $$ / $1 inside injected [TOC] HTML without corruption', async() => {
    const toc = '<ul><li><a href="#s">Price $$5 &amp; $&amp; $1</a></li></ul>'
    const out = await exportStyledHTML(NO_MUYA, '# Heading\n\n[TOC]\n', { toc })

    expect((out.match(/<p>\s*\[TOC\]\s*<\/p>/gi) || []).length).toBe(0)
    expect(out).toContain('Price $$5 &amp; $&amp; $1')
  })
})
