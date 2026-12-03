/**
 * P5 page numbers: Chromium's own header/footer band.
 *
 * Measured on Windows x64 with Electron 42.1.0 (v0.7.0 P5 spike, three-page
 * Chinese sample, CSS `@page` margins only — printToPDF gets no `margins`):
 *
 *  - the band is drawn inside the bottom margin, so it never reflows the
 *    article or the existing CSS footer: body rows, footer position and page
 *    count are identical with the band on and off;
 *  - it always ends 6.03 mm above the paper edge and is 2.65 mm tall, with a
 *    real `pageNumber`/`totalPages` pair resolved per page by Chromium
 *    (a single-pass job, no second render, no per-page post-processing);
 *  - clearance to the existing footer measured 11.6 pt at a 12 mm bottom
 *    margin (4.1 pt with the largest allowed 20 px footer font) and merged with
 *    it at 5 mm — which is why the dialog refuses to generate below 12 mm
 *    (see renderer `pageNumberLayout.ts`).
 *
 * Chromium prints its default date/title header unless `headerTemplate` is
 * supplied, so an empty one is always sent with the footer.
 */

export const PAGE_NUMBER_FOOTER_FONT_PX = 9

/** Neutral fallback when a locale supplies no pattern. */
export const DEFAULT_PAGE_NUMBER_PATTERN = '%page% / %total%'

const PAGE_TOKEN = '%page%'
const TOTAL_TOKEN = '%total%'
/** Private-use sentinels so escaping cannot eat the tokens. */
const PAGE_MARK = '\u0000p\u0000'
const TOTAL_MARK = '\u0000t\u0000'

const PAGE_NUMBER_SPAN = '<span class="pageNumber"></span>'
const TOTAL_PAGES_SPAN = '<span class="totalPages"></span>'

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/**
 * Build the footer template for one localized label. Only the label's literal
 * characters are escaped; the two numeric slots become the spans Chromium
 * fills in, so no user or document content can reach this markup.
 */
export const buildPageNumberFooterTemplate = (pattern?: string): string => {
  const source =
    typeof pattern === 'string' && pattern.trim() && (pattern.includes(PAGE_TOKEN) || pattern.includes(TOTAL_TOKEN))
      ? pattern
      : DEFAULT_PAGE_NUMBER_PATTERN

  const label = escapeHtml(
    source.split(PAGE_TOKEN).join(PAGE_MARK).split(TOTAL_TOKEN).join(TOTAL_MARK)
  )
    .split(PAGE_MARK)
    .join(PAGE_NUMBER_SPAN)
    .split(TOTAL_MARK)
    .join(TOTAL_PAGES_SPAN)

  return `<div style="width:100%;margin:0;padding:0;font-family:'Microsoft YaHei','PingFang SC','Hiragino Sans GB','Noto Sans CJK SC',sans-serif;font-size:${PAGE_NUMBER_FOOTER_FONT_PX}px;line-height:1.4;color:#1c1c1c;text-align:center;white-space:nowrap;">${label}</div>`
}

/**
 * printToPDF options for the page-number band. Off is the default and must add
 * nothing at all, so the generated PDF stays exactly what it was before P5.
 */
export const getPageNumberPrintOptions = (
  enabled: boolean | undefined,
  pattern?: string
): Record<string, unknown> => {
  if (!enabled) return {}
  return {
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: buildPageNumberFooterTemplate(pattern)
  }
}
