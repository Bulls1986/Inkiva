// `escapeHTML`/`unescapeHTML` are migrated to @muyajs/core (identical impl).
// The TOC anchors produced here (`#${slug}`) must match the heading `id`
// attributes in the exported document. Now that editor.vue exports via
// @muyajs/core (#4406) and the engine injects github-compatible heading ids
// (#4412), this module derives its slugs from the SAME `generateGithubSlug`
// algorithm, with the SAME `-N` document-order dedup the engine uses, so the
// in-document TOC links resolve.
import { escapeHTML, unescapeHTML, generateGithubSlug } from '@muyajs/core'
import { deepClone } from '../util'
import type { HeaderFooterPart } from './exportHtml'
import { sanitize, EXPORT_DOMPURIFY_CONFIG } from '../util/dompurify'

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
  footer?: HeaderFooterPart | null
  headerFooterStyled?: boolean
  pageNumbers?: boolean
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

export const minFooterMm = (fontSizePx = 12): number => {
  const safePx = Number.isFinite(fontSizePx) ? Math.max(8, fontSizePx) : 12
  // Single-line 1.5x line-height + 8px top padding/border/clearance, ceiled to 0.5mm.
  return Math.ceil((((safePx * 1.5 + 8) * 25.4) / 96) * 2) / 2
}

const resolveFooterFontFamily = (fontFamily: string | undefined, theme: string | undefined): string => {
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

const cssCellContent = (raw?: string): string => {
  const escaped = escapeCssString(raw ?? '')
  // Space fallback keeps empty 3-column margin boxes materialized so `border-top`
  // spans continuously without gaps when adjacent cells are empty.
  return `"${escaped || ' '}"`
}

const buildFooterPageMarginCss = (params: {
  footer: HeaderFooterPart
  theme?: string
  headerFooterStyled?: boolean
  footerFontFamily: string
  footerFontSizePx: number
}): string => {
  const { footer, theme, headerFooterStyled, footerFontFamily, footerFontSizePx } = params
  // Preserve 3-state border inheritance: undefined inherits academic/liber border.
  const showFooterBorder =
    headerFooterStyled === true ||
    (headerFooterStyled === undefined && (theme === 'academic' || theme === 'liber'))
  const borderDecl = showFooterBorder ? 'border-top:1px solid #1c1c1c;' : ''
  // `vertical-align:top` (P5 1-B invariant) pins the footer and divider to the top
  // edge of the `@bottom-*` area adjacent to the body rather than floating middle.
  const baseDecl =
    `font-family:${footerFontFamily};font-size:${footerFontSizePx}px;font-weight:400;` +
    'color:#212121;vertical-align:top;box-sizing:border-box;margin:0;' +
    `white-space:nowrap;overflow:hidden;${borderDecl}`

  if (footer.type === 1) {
    return (
      `@bottom-center{content:${cssCellContent(footer.center)};` +
      `width:100%;padding:2px 0 0 0;text-align:center;${baseDecl}}`
    )
  }

  return (
    `@bottom-left{content:${cssCellContent(footer.left)};` +
    `width:33.333%;padding:2px 7px 0 0;text-align:left;${baseDecl}}` +
    `@bottom-center{content:${cssCellContent(footer.center)};` +
    `width:33.333%;padding:2px 7px 0 7px;text-align:center;${baseDecl}}` +
    `@bottom-right{content:${cssCellContent(footer.right)};` +
    `width:33.333%;padding:2px 0 0 7px;text-align:right;${baseDecl}}`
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
    footer,
    headerFooterStyled
  } = options
  const isPrintable = type !== 'styledHtml'
  const hasFooter = Boolean(footer && footer.type !== 0)
  const effectiveFooterFontSize =
    typeof headerFooterFontSize === 'number' && Number.isFinite(headerFooterFontSize)
      ? Math.max(8, headerFooterFontSize)
      : 12
  // Keep P5's raw pageMarginBottom when page numbers are on so narrow margins
  // (e.g. 5mm) trigger pageNumberLayoutCheck instead of being silently lifted.
  const effectiveMarginBottom =
    hasFooter && !options.pageNumbers
      ? Math.max(
        typeof pageMarginBottom === 'number' && Number.isFinite(pageMarginBottom)
          ? pageMarginBottom
          : 0,
        minFooterMm(effectiveFooterFontSize)
      )
      : pageMarginBottom

  let output = ''
  if (isPrintable) {
    output += `@media print{@page{
      margin: ${pageMarginTop}mm ${pageMarginRight}mm ${effectiveMarginBottom}mm ${pageMarginLeft}mm;`
    if (hasFooter && footer) {
      output += buildFooterPageMarginCss({
        footer,
        theme,
        headerFooterStyled,
        footerFontFamily: resolveFooterFontFamily(fontFamily, theme),
        footerFontSizePx: effectiveFooterFontSize
      })
    }
    output += '}'
    // Keep a heading with the content that follows it, so a page never breaks
    // immediately after a heading, and never split a multi-line heading (#3039).
    output += 'h1,h2,h3,h4,h5,h6{break-after:avoid;break-inside:avoid;}'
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
        } catch (_) {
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
    output = `.hf-container{font-family:"${safeFontFamily}",${FALLBACK_FONT_FAMILIES};}${output}`
  }
  if (fontSize) {
    output += `font-size:${fontSize}px;`
  }
  if (lineHeight) {
    output += `line-height:${lineHeight};`
  }
  output += '}'

  if (headerFooterFontSize) {
    output += `.page-header .hf-container {
      font-size: ${headerFooterFontSize}px;
    }`
  }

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

// Replicate @muyajs/core's `MarkdownToHtml#_injectHeadingIds` slugging so the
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
