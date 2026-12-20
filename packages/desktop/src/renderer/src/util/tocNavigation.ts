// Maps a sidebar TOC entry (its slug) onto the matching heading element in the
// live editor DOM, so the caller can scroll it into view.
//
// `@muyajs/core` slugs are stable per-block ids that are NOT stamped onto the
// heading DOM, so a `#slug` selector never matches. `getTOC` instead enumerates
// the headings in document order, so we resolve the slug to its index in that
// list and pick the heading at the same index in the DOM.
//
// The DOM query MUST match the exact set `getTOC` enumerates. `getTOC` only
// walks top-level `scrollPage` children (it does not recurse). Small documents
// mount those blocks directly under `.mu-container`; virtualized documents group
// the same top-level blocks one level deeper under `.mu-virtual-segment` roots.
// The selector therefore accepts exactly those two shapes while still excluding
// headings nested in blockquotes, list items, or raw-HTML blocks. An unscoped
// `querySelectorAll('h1..h6')` would count nested headings and shift later TOC
// indexes, scrolling to the wrong heading.
export const TOP_LEVEL_HEADINGS_SELECTOR =
  '.mu-container > h1, .mu-container > h2, .mu-container > h3, .mu-container > h4, .mu-container > h5, .mu-container > h6, .mu-container > .mu-virtual-segment > h1, .mu-container > .mu-virtual-segment > h2, .mu-container > .mu-virtual-segment > h3, .mu-container > .mu-virtual-segment > h4, .mu-container > .mu-virtual-segment > h5, .mu-container > .mu-virtual-segment > h6, h1[data-block-kind="heading"], h2[data-block-kind="heading"], h3[data-block-kind="heading"], h4[data-block-kind="heading"], h5[data-block-kind="heading"], h6[data-block-kind="heading"]'

export const TOC_HEADING_SLUG_ATTRIBUTE = 'data-inkiva-toc-slug'
export const VIRTUAL_BLOCK_INDEX_ATTRIBUTE = 'data-virtual-block-index'
export const INKIVAYA_BLOCK_INDEX_ATTRIBUTE = 'data-block-index'

export const resolveHeadingBlockIndex = (heading: Element): number | null => {
  const raw =
    heading.getAttribute(VIRTUAL_BLOCK_INDEX_ATTRIBUTE) ??
    heading.getAttribute(INKIVAYA_BLOCK_INDEX_ATTRIBUTE)
  if (raw === null) return null
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}

/**
 * Bind TOC slugs onto Inkivaya heading elements strictly by their logical
 * `data-block-index` attribute so virtualized or collapsed headings never drift
 * onto a positional index.
 */
export const syncInkivayaTocHeadingAnchors = (
  container: Element,
  listToc: ReadonlyArray<{ slug?: unknown; blockIndex?: unknown }>
): void => {
  const slugByIndex = new Map<number, string>()
  for (const item of listToc) {
    if (
      typeof item.blockIndex === 'number' &&
      Number.isInteger(item.blockIndex) &&
      typeof item.slug === 'string' &&
      item.slug.length > 0
    ) {
      slugByIndex.set(item.blockIndex, item.slug)
    }
  }
  const headings = container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR)
  for (const heading of Array.from(headings)) {
    const idx = resolveHeadingBlockIndex(heading)
    const slug = idx !== null ? slugByIndex.get(idx) : undefined
    if (slug) {
      if (heading.getAttribute(TOC_HEADING_SLUG_ATTRIBUTE) !== slug) {
        heading.setAttribute(TOC_HEADING_SLUG_ATTRIBUTE, slug)
      }
    } else if (heading.getAttribute(TOC_HEADING_SLUG_ATTRIBUTE) !== null) {
      heading.removeAttribute(TOC_HEADING_SLUG_ATTRIBUTE)
    }
  }
}

export const resolveTocHeadingElement = (
  container: Element,
  listToc: ReadonlyArray<{ slug?: unknown; blockIndex?: unknown }>,
  slug: unknown
): Element | null => {
  const index = listToc.findIndex((item) => item.slug === slug)
  if (index < 0) return null
  const headings = container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR)
  const runtimeHeading = Array.from(headings).find(
    (heading) => heading.getAttribute(TOC_HEADING_SLUG_ATTRIBUTE) === slug
  )
  if (runtimeHeading) return runtimeHeading

  const blockIndex = listToc[index]?.blockIndex
  if (typeof blockIndex === 'number' && Number.isInteger(blockIndex)) {
    return Array.from(headings).find(
      (heading) => resolveHeadingBlockIndex(heading) === blockIndex
    ) ?? null
  }

  return headings[index] ?? null
}
