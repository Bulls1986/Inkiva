// `escapeHTML` and `generateGithubSlug` come from `@inkiva/export-renderer`;
// `unescapeHTML` is provided by `./markdownUtils` (zero-dependency).
// The TOC anchors produced here (`#${slug}`) must match the heading `id`
// attributes in the exported document (#4406 / #4412), so this module derives
// its slugs from the SAME `generateGithubSlug` algorithm with the SAME `-N`
// document-order dedup used during HTML emission.
import { escapeHtml as escapeHTML, generateGithubSlug } from '@inkiva/export-renderer'
import { unescapeHTML } from './markdownUtils'
import { deepClone } from '../util'
import type { HeaderFooterPart } from './exportHtml'
import { sanitize, EXPORT_DOMPURIFY_CONFIG } from '../util/dompurify'
import {
  extractDocumentFirstH1,
  formatLocalDateYYYYMMDD,
  resolvePdfHeaderFooterContext,
  expandHeaderFooterVariables,
  resolveHeaderFooterPart,
  type PdfHeaderFooterContext
} from '@shared/pdf/headerFooterVariables'

export {
  extractDocumentFirstH1,
  formatLocalDateYYYYMMDD,
  resolvePdfHeaderFooterContext,
  expandHeaderFooterVariables,
  resolveHeaderFooterPart,
  type PdfHeaderFooterContext
}

export interface PdfCssOptions {
  type?: string
  pageMarginTop?: number
  pageMarginRight?: number
  pageMarginBottom?: number
  pageMarginLeft?: number
  fontFamily?: string
  fontSize?: number
  lineHeight?: number | string
  autoNumberingHeadings?: boolean
  showFrontMatter?: boolean
  theme?: string
  headerFooterFontSize?: number
  header?: HeaderFooterPart | null
  footer?: HeaderFooterPart | null
  headerFooterStyled?: boolean
  pageNumbers?: boolean
  avoidPageBreakInside?: boolean
  headerFooterContext?: Partial<PdfHeaderFooterContext>
  [key: string]: unknown
}

// Escape CSS string literals before `escapeHTML -> sanitize -> unescapeHTML`:
// `unescapeHTML` restores `<` and `>`, so angle brackets must become CSS hex
// escapes (`\3c ` / `\3e `) to prevent `</style>` breakout in the emitted `<head>`.
export const escapeCssString = (raw: string): string =>
  raw
    .replaceAll('\u0000', '')
    .replace(/\r\n|\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\3c ')
    .replace(/>/g, '\\3e ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0001-\u001f\u007f]/g, (ch) => `\\${ch.charCodeAt(0).toString(16)} `)

const minMarginBandMm = (fontSizePx = 12): number => {
  const safePx = Number.isFinite(fontSizePx) ? Math.max(8, fontSizePx) : 12
  // Single-line 1.5x line-height + 8px top/bottom padding/border/clearance, ceiled to 0.5mm.
  return Math.ceil((((safePx * 1.5 + 8) * 25.4) / 96) * 2) / 2
}

export const minHeaderMm = (fontSizePx = 12): number => minMarginBandMm(fontSizePx)

export const minFooterMm = (fontSizePx = 12): number => minMarginBandMm(fontSizePx)

const resolveHeaderFooterFontFamily = (fontFamily: string | undefined, theme: string | undefined): string => {
  if (fontFamily) {
    return `"${escapeCssString(fontFamily)}",${FALLBACK_FONT_FAMILIES}`
  }
  if (theme === 'academic') {
    return ACADEMIC_FOOTER_FONT_FAMILIES
  }
  if (theme === 'liber') {
    return LIBER_FOOTER_FONT_FAMILIES
  }
  return FALLBACK_FONT_FAMILIES
}

const CELL_TOKEN_RE = /(\{\{(?:pages?|title|filename|date)\}\})/g

const cssCellContent = (
  raw?: string,
  context?: Partial<PdfHeaderFooterContext>
): string => {
  const value = raw ?? ''
  if (!value) {
    // Space fallback keeps empty 3-column margin boxes materialized so divider
    // borders span continuously without gaps when adjacent cells are empty.
    return '" "'
  }
  const tokens = value.split(CELL_TOKEN_RE).filter(Boolean)
  const parts: string[] = []
  for (const token of tokens) {
    if (token === '{{page}}') {
      parts.push('counter(page)')
      continue
    }
    if (token === '{{pages}}') {
      parts.push('counter(pages)')
      continue
    }
    if (
      context &&
      (token === '{{title}}' || token === '{{filename}}' || token === '{{date}}')
    ) {
      const key = token.slice(2, -2) as keyof PdfHeaderFooterContext
      const expanded = typeof context[key] === 'string' ? (context[key] as string) : token
      if (expanded) {
        parts.push(`"${escapeCssString(expanded)}"`)
      }
      continue
    }
    parts.push(`"${escapeCssString(token)}"`)
  }
  return parts.join(' ') || '" "'
}

const buildPageMarginCss = (params: {
  edge: 'top' | 'bottom'
  part: HeaderFooterPart
  theme?: string
  headerFooterStyled?: boolean
  fontFamilyCss: string
  fontSizePx: number
  headerFooterContext?: Partial<PdfHeaderFooterContext>
}): string => {
  const {
    edge,
    part,
    theme,
    headerFooterStyled,
    fontFamilyCss,
    fontSizePx,
    headerFooterContext
  } = params
  const isTop = edge === 'top'
  const prefix = isTop ? '@top' : '@bottom'
  // Preserve 3-state border inheritance: undefined inherits academic/liber border.
  const showBorder =
    headerFooterStyled === true ||
    (headerFooterStyled === undefined && (theme === 'academic' || theme === 'liber'))
  const borderDecl = showBorder ? `${isTop ? 'border-bottom' : 'border-top'}:1px solid #1c1c1c;` : ''
  // Top band hugs the bottom adjacent to the body; bottom band hugs the top adjacent to the body.
  const verticalAlign = isTop ? 'bottom' : 'top'
  // Soft wrapping + hard max-width caps prevent wide/long text from pushing sibling margin boxes off-page.
  const baseDecl =
    `font-family:${fontFamilyCss};font-size:${fontSizePx}px;font-weight:400;` +
    'color:#212121;box-sizing:border-box;margin:0;' +
    `white-space:normal;overflow-wrap:anywhere;overflow:hidden;vertical-align:${verticalAlign};${borderDecl}`

  if (part.type === 1) {
    const pad = isTop ? '0 0 2px 0' : '2px 0 0 0'
    return (
      `${prefix}-center{content:${cssCellContent(part.center, headerFooterContext)};` +
      `width:100%;max-width:100%;padding:${pad};text-align:center;${baseDecl}}`
    )
  }

  const padLeft = isTop ? '0 7px 2px 0' : '2px 7px 0 0'
  const padCenter = isTop ? '0 7px 2px 7px' : '2px 7px 0 7px'
  const padRight = isTop ? '0 0 2px 7px' : '2px 0 0 7px'
  return (
    `${prefix}-left{content:${cssCellContent(part.left, headerFooterContext)};` +
    `width:33.333%;max-width:33.333%;padding:${padLeft};text-align:left;${baseDecl}}` +
    `${prefix}-center{content:${cssCellContent(part.center, headerFooterContext)};` +
    `width:33.333%;max-width:33.333%;padding:${padCenter};text-align:center;${baseDecl}}` +
    `${prefix}-right{content:${cssCellContent(part.right, headerFooterContext)};` +
    `width:33.333%;max-width:33.333%;padding:${padRight};text-align:right;${baseDecl}}`
  )
}

const loadBundledExportTheme = async(theme: 'academic' | 'liber'): Promise<string> => {
  if (theme === 'academic') {
    const module = await import('@/assets/themes/export/academic.theme.css?inline')
    return module.default
  }
  const module = await import('@/assets/themes/export/liber.theme.css?inline')
  return module.default
}

export const getCssForOptions = async(options: PdfCssOptions): Promise<string> => {
  const {
    type,
    pageMarginTop,
    pageMarginRight,
    pageMarginBottom,
    pageMarginLeft,
    fontFamily,
    fontSize,
    lineHeight,
    autoNumberingHeadings,
    showFrontMatter,
    theme,
    headerFooterFontSize,
    header,
    footer,
    headerFooterStyled,
    avoidPageBreakInside = true,
    headerFooterContext
  } = options
  const isPrintable = type !== 'styledHtml'
  const hasHeader = Boolean(header && header.type !== 0)
  const hasFooter = Boolean(footer && footer.type !== 0)
  const effectiveHeaderFooterFontSize =
    typeof headerFooterFontSize === 'number' && Number.isFinite(headerFooterFontSize)
      ? Math.max(8, headerFooterFontSize)
      : 12
  const clampMarginForBand = (marginMm: number | undefined, active: boolean, minMm: number) =>
    active
      ? Math.max(typeof marginMm === 'number' && Number.isFinite(marginMm) ? marginMm : 0, minMm)
      : marginMm
  const effectiveMarginTop = clampMarginForBand(
    pageMarginTop,
    hasHeader,
    minHeaderMm(effectiveHeaderFooterFontSize)
  )
  // Keep P5's raw pageMarginBottom when page numbers are on so narrow margins
  // (e.g. 5mm) trigger pageNumberLayoutCheck instead of being silently lifted.
  const effectiveMarginBottom = clampMarginForBand(
    pageMarginBottom,
    hasFooter && !options.pageNumbers,
    minFooterMm(effectiveHeaderFooterFontSize)
  )

  let output = ''
  if (isPrintable) {
    const headerFooterFontFamily = resolveHeaderFooterFontFamily(fontFamily, theme)
    output += `@media print{@page{
      margin: ${effectiveMarginTop}mm ${pageMarginRight}mm ${effectiveMarginBottom}mm ${pageMarginLeft}mm;`
    if (hasHeader && header) {
      output += buildPageMarginCss({
        edge: 'top',
        part: header,
        theme,
        headerFooterStyled,
        fontFamilyCss: headerFooterFontFamily,
        fontSizePx: effectiveHeaderFooterFontSize,
        headerFooterContext
      })
    }
    if (hasFooter && footer) {
      output += buildPageMarginCss({
        edge: 'bottom',
        part: footer,
        theme,
        headerFooterStyled,
        fontFamilyCss: headerFooterFontFamily,
        fontSizePx: effectiveHeaderFooterFontSize,
        headerFooterContext
      })
    }
    output += '}'
    // Keep a heading with the content that follows it, so a page never breaks
    // immediately after a heading, and never split a multi-line heading (#3039).
    output += 'h1,h2,h3,h4,h5,h6{break-after:avoid;break-inside:avoid;}'
    // Repeat table headers across printed pages and hide any UI chrome in print mode (BL-032).
    output += '.markdown-body thead{display:table-header-group;}.markdown-body tfoot{display:table-footer-group;}'
    output +=
      '.markdown-body .mu-overlay,.markdown-body .mu-fold-btn,.markdown-body .mu-section-fold-toggle,' +
      '.markdown-body .mu-code-copy,.markdown-body .mu-code-header,.markdown-body .mu-lang-popover,' +
      '.markdown-body .mu-diagram-mode-pill,.markdown-body .mu-diagram-done-btn,' +
      '.markdown-body .mu-diagram-toolbar,.markdown-body .mu-diagram-zoom,' +
      '.markdown-body .mu-diagram-toast,.markdown-body .mu-diagram-lightbox,' +
      '.markdown-body .mu-inline-format-bar,.markdown-body .mu-emoji-popover,' +
      '.markdown-body .mu-quick-insert-popover,.markdown-body .mu-paragraph-front-btn,' +
      '.markdown-body .mu-paragraph-front-menu,.markdown-body .mu-link-tools-container,' +
      '.markdown-body .mu-table-chessboard,.markdown-body .mu-table-drag-bar,' +
      '.markdown-body .mu-table-col-resize-badge,.markdown-body .mu-table-column-tools-container,' +
      '.markdown-body .mu-table-bar-tools,' +
      '.markdown-body .mu-remote-image-banner,.markdown-body .inkiva-remote-image-bar,' +
      '.markdown-body .mu-image-toolbar,.markdown-body .mu-image-dropdown,.markdown-body .mu-image-resize-bar,' +
      '.markdown-body .mu-image-resize-badge,.markdown-body .mu-image-selector,.markdown-body .mu-image-toast,' +
      '.markdown-body [data-inkiva-print-hide="true"],.markdown-body [data-inkiva-ui-chrome="true"]{display:none!important;}'
    // Keep short code blocks, diagrams, math blocks, figures & short tables together
    // unless marked taller than a page by isolatedPrintShell.
    if (avoidPageBreakInside !== false) {
      output +=
        '.markdown-body pre:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body table:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body div.mermaid:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body div.flowchart:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body div.sequence:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body div.vega-lite:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body div.plantuml:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body .katex-display:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body .mu-math-block:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body figure.inkiva-figure:not([data-inkiva-tall-block="true"]),' +
        '.markdown-body figure:not([data-inkiva-tall-block="true"]){break-inside:avoid;page-break-inside:avoid;}' +
        '.markdown-body tr{break-inside:avoid;page-break-inside:avoid;}'
    }
  }

  // Auto numbering headings via CSS
  if (autoNumberingHeadings) {
    output += autoNumberingHeadingsCss
  }

  // Hide front matter
  if (!showFrontMatter) {
    output += 'pre.front-matter{display:none!important;}'
  }

  if (theme) {
    if (theme === 'academic' || theme === 'liber') {
      // These themes are large inline CSS assets. Loading them only when the
      // matching export theme is actually selected keeps them out of the editor
      // first-paint bundle.
      output += await loadBundledExportTheme(theme)
    } else {
      // Read theme from disk
      const { userDataPath } = window.inkiva!.paths as { userDataPath: string }
      const themePath = window.path.join(userDataPath, 'themes/export', theme)
      if (await window.fileUtils.isFile(themePath)) {
        try {
          const buf = await window.fileUtils.readFile(themePath)
          const themeCSS =
            buf instanceof Uint8Array ? new TextDecoder('utf-8').decode(buf) : String(buf)
          output += themeCSS
        } catch {
          // No-op
        }
      }
    }
  }

  // Font options. Emitted AFTER the theme CSS so the "Overwrite theme font"
  // settings win the cascade: a selected export theme also sets `.markdown-body`
  // font-size/line-height/font-family, and at equal specificity the later rule
  // wins — so the user's override must come last to actually override the theme.
  output += '.markdown-body{'
  if (fontFamily) {
    const safeFontFamily = escapeCssString(fontFamily)
    output += `font-family:"${safeFontFamily}",${FALLBACK_FONT_FAMILIES};`
  }
  if (fontSize) {
    output += `font-size:${fontSize}px;`
  }
  if (lineHeight) {
    output += `line-height:${lineHeight};`
  }
  output += '}'

  if (isPrintable) {
    // Close @media print
    output += '}'
  }
  return unescapeHTML(sanitize(escapeHTML(output), EXPORT_DOMPURIFY_CONFIG))
}

export interface TocEntry {
  lvl: number
  content: string
  slug?: string
  [key: string]: unknown
}

export interface HtmlTocOptions {
  tocIncludeTopHeading?: boolean
  tocTitle?: string
  [key: string]: unknown
}

// Replicate the export renderer's heading-id slugging so the
// TOC `href="#slug"` anchors target the exact ids the engine writes onto the
// exported `<h1>..<h6>`: github-compatible base slug (falling back to
// `heading` when the text slugs to empty), deduplicated in document order with
// an incrementing `-N` suffix. Computed over the FULL heading list in order
// (before the render-time filtering below) to keep the dedup sequence aligned
// with the engine's whole-document pass.
const assignHeadingSlugs = (tocList: TocEntry[]): void => {
  const seen = new Set<string>()
  for (const entry of tocList) {
    const base = generateGithubSlug(entry.content) || 'heading'
    let slug = base
    let n = 1
    while (seen.has(slug)) {
      slug = `${base}-${n++}`
    }
    seen.add(slug)
    entry.slug = slug
  }
}

const generateHtmlToc = (
  tocList: TocEntry[],
  currentLevel: number,
  options: HtmlTocOptions
): string => {
  if (!tocList || tocList.length === 0) {
    return ''
  }

  const topLevel = tocList[0].lvl
  if (!options.tocIncludeTopHeading && topLevel <= 1) {
    tocList.shift()
    return generateHtmlToc(tocList, currentLevel, options)
  } else if (topLevel <= currentLevel) {
    return ''
  }

  const shifted = tocList.shift() as TocEntry
  const { content, lvl, slug } = shifted

  let html = `<li><span><a class="toc-h${lvl}" href="#${slug}">${content}</a><span class="dots"></span></span>`

  // Generate sub-items
  if (tocList.length !== 0 && tocList[0].lvl > lvl) {
    html += '<ul>' + generateHtmlToc(tocList, lvl, options) + '</ul>'
  }

  html += '</li>' + generateHtmlToc(tocList, currentLevel, options)
  return html
}

export const getHtmlToc = (toc: TocEntry[], options: HtmlTocOptions = {}): string => {
  const list = deepClone(toc)
  assignHeadingSlugs(list)
  const tocList = generateHtmlToc(list, 0, options)
  if (!tocList) {
    return ''
  }

  const title = options.tocTitle ? options.tocTitle : 'Table of Contents'
  const html = `<div class="toc-container"><p class="toc-title">${title}</p><ul class="toc-list">${tocList}</ul></div>`
  return sanitize(html, EXPORT_DOMPURIFY_CONFIG)
}

// Don't use "Noto Color Emoji" because it will result in PDF files with multiple MB and weird looking emojis.
const FALLBACK_FONT_FAMILIES =
  '"Open Sans","Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif,"Apple Color Emoji","Segoe UI Emoji"'
const ACADEMIC_FOOTER_FONT_FAMILIES =
  'Georgia,Palatino,"Palatino Linotype","Times New Roman","DejaVu Serif",serif,"Apple Color Emoji","Segoe UI Emoji"'
const LIBER_FOOTER_FONT_FAMILIES =
  '"Source Sans Pro","Segoe UI","Helvetica Neue","Open Sans",sans-serif,"Apple Color Emoji","Segoe UI Emoji"'

const autoNumberingHeadingsCss = `body {counter-reset: h2}
h2 {counter-reset: h3}
h3 {counter-reset: h4}
h4 {counter-reset: h5}
h5 {counter-reset: h6}
h2:before {counter-increment: h2; content: counter(h2) ". "}
h3:before {counter-increment: h3; content: counter(h2) "." counter(h3) ". "}
h4:before {counter-increment: h4; content: counter(h2) "." counter(h3) "." counter(h4) ". "}
h5:before {counter-increment: h5; content: counter(h2) "." counter(h3) "." counter(h4) "." counter(h5) ". "}
h6:before {counter-increment: h6; content: counter(h2) "." counter(h3) "." counter(h4) "." counter(h5) "." counter(h6) ". "}
h2.nocount:before, h3.nocount:before, h4.nocount:before, h5.nocount:before, h6.nocount:before { content: ""; counter-increment: none }`
