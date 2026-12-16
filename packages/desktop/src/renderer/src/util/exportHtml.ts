// Desktop-side styled-HTML export wrapper for the @muyajs/core engine.
//
// The new engine (`@muyajs/core`) exposes `MarkdownToHtml(md, muya).generate()`
// which produces a full standalone HTML document (markdown rendered, diagrams
// rasterised, github-markdown-css + katex + prism linked, plus the engine
// export stylesheet). It has NO equivalent of the legacy muyajs
// `exportStyledHTML`, which additionally injected a table-of-contents at the
// `[TOC]` marker and wrapped the article in a header/footer page table for PDF
// / print. This helper reproduces that desktop-specific behaviour on top of the
// engine output so the export result stays equivalent to the legacy engine.

import type { Muya } from '@muyajs/core'
import { resolveLocalImageSrc } from './resolveImageSrc'
import { resolveLocalLinkHref } from './resolveLinkHref'
import { rewriteAuthorImageSources } from '@shared/pdf/authorImageHtml'

export interface HeaderFooterPart {
  type?: number
  left?: string
  center?: string
  right?: string
}

export interface ExportStyledHtmlOptions {
  title?: string
  printOptimization?: boolean
  extraCss?: string
  /** Pre-rendered TOC HTML (from `getHtmlToc`). Injected at `[TOC]`. */
  toc?: string
  header?: HeaderFooterPart | null
  footer?: HeaderFooterPart | null
  headerFooterStyled?: boolean
  /** Editor text direction ('ltr' | 'rtl' | 'auto'); set on the exported <html>. */
  dir?: string
  /** Optional base directory for resolving relative images/links (used by batch export). */
  baseDir?: string
}

// Legacy `<table class="page-container">` / `<thead class="page-header">`
// scaffolding has been retired: both PDF headers (`@top-*`) and footers
// (`@bottom-*`) render natively via `@page` margin boxes in `pdf.ts`, leaving
// explicit `.mu-page-break` elements unobscured by repeating table headers.

// Match a standalone `[TOC]` line (mirrors legacy marked TOC block token).
const TOC_REG = /^ {0,3}\[TOC\] *$/im

/**
 * Rewrite relative / absolute-local `<img src>`, `<img srcset>`, and
 * `<source srcset>` to absolute `file://` URLs so a saved styled-HTML or PDF
 * document resolves all author-image candidates after moving out of the source
 * folder (issue 230, S-01). Remote URLs, `data:` URIs, and diagram subtrees are
 * left untouched.
 */
const rewriteImageSrcs = (html: string, baseDir?: string): string =>
  rewriteAuthorImageSources(html, (src) => resolveLocalImageSrc(src, baseDir))

// Match the `href="…"` of an <a> tag in the (already sanitized, double-quoted)
// engine output, so relative local links are rewritten to absolute `file://`
// URLs the same way images are.
const ANCHOR_HREF_REG = /(<a\b[^>]*?\shref=")([^"]*)(")/gi

/**
 * Rewrite relative / absolute-local `<a href>` to absolute `file://` URLs so a
 * link to a local file still resolves after the saved document is moved out of
 * the source folder (#1688). Remote URLs, `mailto:`/`data:` schemes and in-page
 * fragment anchors are left untouched.
 */
const rewriteAnchorHrefs = (html: string, baseDir?: string): string =>
  html.replace(ANCHOR_HREF_REG, (match, pre: string, href: string, post: string) => {
    const resolved = resolveLocalLinkHref(href, baseDir)
    return resolved === href ? match : `${pre}${resolved}${post}`
  })

/**
 * Build a styled, standalone HTML document equivalent to legacy muyajs
 * `exportStyledHTML`. Renders markdown through the new engine and injects the TOC
 * at the `[TOC]` marker, emitting a clean `<article class="markdown-body">`
 * without table wrappers so `@page` margin boxes and `.mu-page-break` rules work cleanly.
 */
export const exportStyledHTML = async(
  muya: Muya | undefined,
  markdown: string,
  options: ExportStyledHtmlOptions = {}
): Promise<string> => {
  // Keep export-only rendering code behind a desktop-local async boundary.
  // Rollup can tree-shake the @muyajs/core barrel per chunk, while TypeScript
  // continues to consume the package's normal public declarations.
  const { loadMarkdownToHtml } = await import('./exportRenderer')
  const MarkdownToHtml = await loadMarkdownToHtml()
  const { title = '', toc = '', extraCss = '', dir, printOptimization, baseDir } = options

  // Render the engine's full HTML document. We re-extract its <article> body so
  // we can rewrite relative assets and inject the TOC, then re-emit the document shell.
  const fullDoc = await new MarkdownToHtml(markdown, muya).generate({
    title,
    extraCSS: extraCss,
    dir,
    forceOpenCallouts: Boolean(printOptimization)
  })

  const articleMatch = /<article class="markdown-body">([\s\S]*)<\/article>/.exec(fullDoc)
  let article = articleMatch ? articleMatch[1] : fullDoc

  // Resolve relative image paths to absolute file:// URLs so the saved document
  // still shows its images when opened from a different folder (issue 230).
  article = rewriteImageSrcs(article, baseDir)
  // Same for relative local links so they still resolve after the document is
  // moved out of the source folder (#1688).
  article = rewriteAnchorHrefs(article, baseDir)

  // Inject the TOC at the `[TOC]` marker (legacy behaviour: only appears when
  // the document explicitly contains `[TOC]`). The marker is rendered as a
  // paragraph by marked, so replace the rendered `<p>[TOC]</p>` first, falling
  // back to a raw `[TOC]` if present.
  if (toc) {
    if (/<p>\s*\[TOC\]\s*<\/p>/i.test(article)) {
      article = article.replace(/<p>\s*\[TOC\]\s*<\/p>/i, toc)
    } else if (TOC_REG.test(article)) {
      article = article.replace(TOC_REG, toc)
    }
  }

  const bodyHtml = `<article class="markdown-body">${article}</article>`

  // Re-emit the engine document shell with the (possibly augmented) body.
  return fullDoc.replace(/<body>[\s\S]*<\/body>/, `<body>\n  ${bodyHtml}\n</body>`)
}
