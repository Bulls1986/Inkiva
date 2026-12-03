/**
 * Does the generated PDF actually keep the page number, the existing footer and
 * the body apart?
 *
 * A margin threshold alone is not enough: the CSS footer grows upward from the
 * content bottom, so a large footer font can collide with the body at any
 * margin, while a 10 mm margin measured clean on the real artifact.
 *
 * The check therefore measures the artifact that is about to be saved, and it is
 * deliberately conservative: a page that cannot be classified (text merged in a
 * way that hides the band or the footer) is *blocked*, never waved through.
 * An independent pre-verification (snapshot dd83cb59) showed the previous
 * text-substring version could miss a real overlap in four ways; those cases are
 * pinned in `test/unit/specs/page-number-layout-adversarial.spec.ts`.
 */

export interface PdfTextItem {
  text: string
  /** Distance from the top of the page, in PDF points. */
  top: number
  bottom: number
  height: number
  /** Optional horizontal box; when present, columns are told apart. */
  x?: number
  width?: number
}

export type PageNumberLayoutProblem =
  | 'missing-number'
  | 'number-touches-text'
  | 'footer-overlaps-body'
  /** Text could not be read at all: treat the page as unsafe. */
  | 'extraction-unavailable'

export interface HeaderFooterTexts {
  type?: number
  left?: string
  center?: string
  right?: string
}

/**
 * The footer strings that actually reach the page. A single-cell footer renders
 * only its centre cell (the left/right cells are hidden by CSS), so the left and
 * right text must not be treated as page content.
 */
export const collectFooterTexts = (footer?: HeaderFooterTexts | null): string[] => {
  if (!footer) return []
  const parts =
    footer.type === 1
      ? [footer.center ?? '']
      : [footer.left ?? '', footer.center ?? '', footer.right ?? '']
  return parts.map((part) => part.trim()).filter(Boolean)
}

export interface PageNumberLayoutInput {
  pageIndex: number
  pageHeightPt: number
  /** Bottom page margin in points; the band always sits inside it. */
  bottomMarginPt?: number
  /** Localized label, e.g. "第 %page% / %total% 页". */
  pattern?: string
  /** Footer strings the export was configured with. Empty when no footer. */
  footerTexts: string[]
  items: PdfTextItem[]
}

interface Line {
  top: number
  bottom: number
  x: number | null
  right: number | null
  texts: string[]
  text: string
}

interface NormalizedItem {
  text: string
  top: number
  bottom: number
  height: number
  x: number | null
  right: number | null
  order: number
}

interface VisualRow {
  top: number
  bottom: number
  items: NormalizedItem[]
}

/** Items overlapping this much of the smaller box are the same visual line. */
const SAME_LINE_RATIO = 0.5
/** Anything closer than this to the number line is treated as touching. */
const MIN_GAP_PT = 1
/** Vertical overlap that counts as a collision between two lines. */
const COLLISION_PT = 0.5
/** Horizontal overlap needed to call two boxes a collision (when known). */
const COLLISION_X_PT = 1
/** Fallback share of page height counted as bottom region when bottomMarginPt is omitted. */
const BOTTOM_REGION_RATIO = 0.1
/** Minimum search height above paper bottom for Chromium's fixed ~6.03 mm page-number band. */
const MIN_BAND_REGION_PT = 30
/** Word-spacing bounds within a column (must remain below the >= 10.5 pt 3-column CSS gap). */
const FRAGMENT_MIN_GAP_PT = 6
const FRAGMENT_MAX_GAP_PT = 8.5
/** Very short footer strings are too common in prose to classify by substring matching. */
const MIN_FOOTER_COMPOSITION_LENGTH = 2

const compact = (value: string): string => value.normalize('NFKC').replace(/\s+/g, '')

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const patternRegExp = (pattern?: string): RegExp => {
  const source =
    typeof pattern === 'string' && (pattern.includes('%page%') || pattern.includes('%total%'))
      ? pattern
      : '%page% / %total%'
  const marked = source
    .split('%page%').join('\u0000P\u0000')
    .split('%total%').join('\u0000T\u0000')
    .normalize('NFKC')
    .replace(/\s+/g, '')
  const rebuilt = escapeRegExp(marked)
    .split('\u0000P\u0000').join('\\d+')
    .split('\u0000T\u0000').join('\\d+')
  return new RegExp(rebuilt)
}

const wordGapLimit = (heightA: number, heightB: number): number =>
  Math.min(FRAGMENT_MAX_GAP_PT, Math.max(FRAGMENT_MIN_GAP_PT, Math.min(heightA, heightB) * 0.7))

const mergeLines = (items: PdfTextItem[]): Line[] => {
  const normalized: NormalizedItem[] = []
  for (let order = 0; order < items.length; order += 1) {
    const input = items[order]
    if (!input.text || !compact(input.text)) continue
    // Zero-height PDF glyphs sit on their baseline; extend upward so they overlap glyphs above it.
    const hasValidBox = input.bottom > input.top
    const bottom = hasValidBox ? input.bottom : input.top
    const top = hasValidBox ? input.top : bottom - Math.max(input.height, 1)
    const height = bottom - top
    const hasX = typeof input.x === 'number' && typeof input.width === 'number'
    const rawX = hasX ? (input.x as number) : null
    const rawWidth = hasX ? (input.width as number) : null
    const left = rawX !== null && rawWidth !== null ? (rawWidth < 0 ? rawX + rawWidth : rawX) : null
    const right = left !== null && rawWidth !== null ? left + Math.abs(rawWidth) : null
    normalized.push({ text: input.text, top, bottom, height, x: left, right, order })
  }

  // Group into visual rows first (independent of x/PDF stream order), then sort left-to-right within each row.
  normalized.sort((a, b) => a.top - b.top || a.bottom - b.bottom || a.order - b.order)
  const rows: VisualRow[] = []
  for (const item of normalized) {
    const row = rows.find((candidate) => {
      const overlap = Math.min(candidate.bottom, item.bottom) - Math.max(candidate.top, item.top)
      if (overlap <= 0) return false
      const smaller = Math.min(candidate.bottom - candidate.top, item.height)
      return overlap >= smaller * SAME_LINE_RATIO
    })
    if (!row) {
      rows.push({ top: item.top, bottom: item.bottom, items: [item] })
      continue
    }
    row.top = Math.min(row.top, item.top)
    row.bottom = Math.max(row.bottom, item.bottom)
    row.items.push(item)
  }

  const lines: Line[] = []
  for (const row of rows) {
    row.items.sort((a, b) => {
      if (a.x !== null && b.x !== null) return a.x - b.x || a.top - b.top || a.order - b.order
      if (a.x !== null) return -1
      if (b.x !== null) return 1
      return a.order - b.order
    })

    const rowLines: Line[] = []
    for (const item of row.items) {
      // Keep horizontally overlapping objects (e.g. colliding body text overprinting a footer cell)
      // as distinct lines so `collides()` and `footerLines` can inspect them instead of garbling them.
      const target = rowLines.find((candidate) => {
        if (
          candidate.x === null ||
          candidate.right === null ||
          item.x === null ||
          item.right === null
        ) {
          return true
        }
        const horizontalOverlap = Math.min(candidate.right, item.right) - Math.max(candidate.x, item.x)
        if (horizontalOverlap > COLLISION_X_PT) return false
        const horizontalGap = item.x - candidate.right
        return horizontalGap <= wordGapLimit(candidate.bottom - candidate.top, item.height)
      })
      if (!target) {
        rowLines.push({
          top: item.top,
          bottom: item.bottom,
          x: item.x,
          right: item.right,
          texts: [item.text],
          text: item.text
        })
        continue
      }
      target.top = Math.min(target.top, item.top)
      target.bottom = Math.max(target.bottom, item.bottom)
      if (item.x !== null) target.x = target.x === null ? item.x : Math.min(target.x, item.x)
      if (item.right !== null) {
        target.right = target.right === null ? item.right : Math.max(target.right, item.right)
      }
      target.texts.push(item.text)
      target.text = target.texts.join('')
    }
    lines.push(...rowLines)
  }
  return lines.sort((a, b) => a.top - b.top || (a.x ?? 0) - (b.x ?? 0))
}

const verticalOverlap = (a: Line, b: Line): number =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)

/** Two lines collide when they overlap vertically *and* horizontally. */
const collides = (a: Line, b: Line): boolean => {
  if (verticalOverlap(a, b) <= COLLISION_PT) return false
  if (a.x === null || a.right === null || b.x === null || b.right === null) return true
  return Math.min(a.right, b.right) - Math.max(a.x, b.x) > COLLISION_X_PT
}

/**
 * Returns the first layout problem on this page, or null when the number sits on
 * its own line and the footer does not run into the body.
 */
export const checkPageNumberLayout = (
  input: PageNumberLayoutInput
): PageNumberLayoutProblem | null => {
  const lines = mergeLines(input.items)
  if (lines.length === 0) return 'missing-number'

  const hasBottomMargin = typeof input.bottomMarginPt === 'number' && input.bottomMarginPt > 0
  const bottomMarginPt = hasBottomMargin ? (input.bottomMarginPt as number) : 0
  const fallbackRegionPt = input.pageHeightPt * BOTTOM_REGION_RATIO
  // Anchor footer detection strictly to bottomMarginPt when known so body prose stays excluded,
  // while keeping at least 30 pt for Chromium's fixed ~6.03 mm page-number band on narrow margins.
  const bandRegionTop =
    input.pageHeightPt -
    Math.max(hasBottomMargin ? bottomMarginPt : fallbackRegionPt, MIN_BAND_REGION_PT) -
    2
  const footerRegionTop =
    input.pageHeightPt - (hasBottomMargin ? bottomMarginPt : fallbackRegionPt) - 2
  const inBandRegion = (line: Line): boolean => line.bottom >= bandRegionTop
  const inFooterRegion = (line: Line): boolean => line.bottom >= footerRegionTop

  const bandRegExp = patternRegExp(input.pattern)
  const exactBandRegExp = new RegExp('^' + bandRegExp.source + '$')
  const bandCandidates = lines.filter((line) => inBandRegion(line) && exactBandRegExp.test(compact(line.text)))
  const bandLine = bandCandidates.length
    ? bandCandidates.reduce((lowest, line) => (line.top > lowest.top ? line : lowest))
    : null

  if (!bandLine) {
    // A bottom line that *contains* the label but is not exactly it means the
    // band was merged with something else: the band is not on its own line.
    const smudged = lines.some(
      (line) => inBandRegion(line) && bandRegExp.test(compact(line.text))
    )
    return smudged ? 'number-touches-text' : 'missing-number'
  }

  // Mode 1-B invariant: the page number band must be the bottom-most text line on the page.
  const neighbours = lines.filter(
    (line) => line !== bandLine && line.bottom > bandLine.top - MIN_GAP_PT
  )
  if (neighbours.length > 0) return 'number-touches-text'

  const footerParts = input.footerTexts.map((part) => compact(part)).filter(Boolean)
  if (footerParts.length === 0) return null

  const composition = compact(input.footerTexts.join(''))
  const cellTargets = new Set(footerParts)
  cellTargets.add(composition)

  const footerLines = lines.filter(
    (line) =>
      line !== bandLine &&
      (compact(line.text) === composition ||
        (inFooterRegion(line) && cellTargets.has(compact(line.text))))
  )

  const expectedCounts = new Map<string, number>()
  for (const part of footerParts) {
    expectedCounts.set(part, (expectedCounts.get(part) ?? 0) + 1)
  }
  const matchedCounts = new Map<string, number>()
  for (const line of footerLines) {
    const key = compact(line.text)
    matchedCounts.set(key, (matchedCounts.get(key) ?? 0) + 1)
  }
  const allCellsMatched =
    (matchedCounts.get(composition) ?? 0) > 0 ||
    Array.from(expectedCounts.entries()).every(([key, count]) => (matchedCounts.get(key) ?? 0) >= count)

  // Only fall back to substring matching when an expected footer cell is missing from independent footer lines.
  if (!allCellsMatched) {
    const substringTargets = Array.from(cellTargets).filter(
      (target) => target.length >= MIN_FOOTER_COMPOSITION_LENGTH
    )
    if (substringTargets.length > 0) {
      const smudgedFooter = lines.some(
        (line) =>
          line !== bandLine &&
          !footerLines.includes(line) &&
          inFooterRegion(line) &&
          !exactBandRegExp.test(compact(line.text)) &&
          substringTargets.some((target) => compact(line.text).includes(target))
      )
      if (smudgedFooter) return 'footer-overlaps-body'
    }
  }

  if (footerLines.length === 0) return null
  const others = lines.filter((line) => line !== bandLine && !footerLines.includes(line))
  for (const footer of footerLines) {
    // Mode 1-B hard vertical ordering guard: the page number band MUST sit
    // strictly below the user footer with at least MIN_GAP_PT clearance.
    // On narrow margins (e.g. 5mm), Chromium's fixed footerTemplate can jump
    // above the CSS `@page` footer margin box (inverted order), which must be
    // rejected instead of waved through.
    if (footer.bottom + MIN_GAP_PT > bandLine.top) return 'number-touches-text'
    for (const other of others) {
      if (collides(footer, other)) return 'footer-overlaps-body'
    }
  }
  return null
}
