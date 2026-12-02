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

/** Items overlapping this much of the smaller box are the same visual line. */
const SAME_LINE_RATIO = 0.5
/** Anything closer than this to the number line is treated as touching. */
const MIN_GAP_PT = 1
/** Vertical overlap that counts as a collision between two lines. */
const COLLISION_PT = 0.5
/** Horizontal overlap needed to call two boxes a collision (when known). */
const COLLISION_X_PT = 1
/** Share of the page that always counts as "the bottom area". */
const BOTTOM_REGION_RATIO = 0.1
/** Fragments of the same text run are contiguous; a wider gap is a new cell. */
const FRAGMENT_GAP_PT = 2
/** Very short footer strings are too common in prose to classify by text. */
const MIN_FOOTER_COMPOSITION_LENGTH = 2

const compact = (value: string): string => value.normalize('NFKC').replace(/\s+/g, '')

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const patternRegExp = (pattern?: string): RegExp => {
  const source =
    typeof pattern === 'string' && (pattern.includes('%page%') || pattern.includes('%total%'))
      ? pattern
      : '%page% / %total%'
  const marked = source.split('%page%').join('\u0000P\u0000').split('%total%').join('\u0000T\u0000')
  const rebuilt = escapeRegExp(marked)
    .split('\u0000P\u0000').join('\\d+')
    .split('\u0000T\u0000').join('\\d+')
    .replace(/ +/g, '\\s*')
  return new RegExp(rebuilt)
}

const mergeLines = (items: PdfTextItem[]): Line[] => {
  const lines: Line[] = []
  for (const input of items) {
    if (!input.text || !compact(input.text)) continue
    const top = input.top
    const bottom = input.bottom > input.top ? input.bottom : input.top + Math.max(input.height, 1)
    const height = bottom - top
    const hasX = typeof input.x === 'number' && typeof input.width === 'number'
    const left = hasX ? (input.x as number) : null
    const right = hasX ? (input.x as number) + (input.width as number) : null
    const sameLine = lines.find((line) => {
      const overlap = Math.min(line.bottom, bottom) - Math.max(line.top, top)
      if (overlap <= 0) return false
      const smaller = Math.min(line.bottom - line.top, height)
      if (overlap < smaller * SAME_LINE_RATIO) return false
      // Fragments of one text line are contiguous; two cells far apart on the
      // same row (a left column and a right-aligned footer) are not.
      if (left === null || right === null || line.x === null || line.right === null) return true
      const horizontalGap = Math.max(line.x, left) - Math.min(line.right, right)
      return horizontalGap <= FRAGMENT_GAP_PT
    })
    if (!sameLine) {
      lines.push({ top, bottom, x: left, right, texts: [input.text], text: input.text })
      continue
    }
    sameLine.top = Math.min(sameLine.top, top)
    sameLine.bottom = Math.max(sameLine.bottom, bottom)
    if (left !== null) sameLine.x = sameLine.x === null ? left : Math.min(sameLine.x, left)
    if (right !== null) sameLine.right = sameLine.right === null ? right : Math.max(sameLine.right, right)
    sameLine.texts.push(input.text)
    sameLine.text = sameLine.texts.join('')
  }
  for (const line of lines) line.text = line.texts.join('')
  return lines.sort((a, b) => a.top - b.top)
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

  const bottomMarginPt = typeof input.bottomMarginPt === 'number' && input.bottomMarginPt > 0
    ? input.bottomMarginPt
    : 0
  // The band is always drawn inside the bottom margin, so anything above this
  // line cannot be the page number — even if its text looks like one.
  const regionTop =
    input.pageHeightPt -
    Math.max(bottomMarginPt, input.pageHeightPt * BOTTOM_REGION_RATIO) -
    2
  const inBottomRegion = (line: Line): boolean => line.bottom >= regionTop

  const bandRegExp = patternRegExp(input.pattern)
  const exactBandRegExp = new RegExp('^' + bandRegExp.source + '$')
  const bandCandidates = lines.filter((line) => inBottomRegion(line) && exactBandRegExp.test(compact(line.text)))
  const bandLine = bandCandidates.length
    ? bandCandidates.reduce((lowest, line) => (line.top > lowest.top ? line : lowest))
    : null

  if (!bandLine) {
    // A bottom line that *contains* the label but is not exactly it means the
    // band was merged with something else: the band is not on its own line.
    const smudged = lines.some(
      (line) => inBottomRegion(line) && bandRegExp.test(compact(line.text))
    )
    return smudged ? 'number-touches-text' : 'missing-number'
  }

  const neighbours = lines.filter(
    (line) => line !== bandLine && line.top < bandLine.bottom && line.bottom > bandLine.top - MIN_GAP_PT
  )
  if (neighbours.length > 0) return 'number-touches-text'

  const composition = compact(input.footerTexts.join(''))
  if (composition.length < MIN_FOOTER_COMPOSITION_LENGTH) return null

  const cellTargets = new Set(
    input.footerTexts
      .map((part) => compact(part))
      .filter((part) => part.length >= MIN_FOOTER_COMPOSITION_LENGTH)
  )
  cellTargets.add(composition)

  const footerLines = lines.filter(
    (line) =>
      line !== bandLine &&
      (compact(line.text) === composition ||
        (inBottomRegion(line) && cellTargets.has(compact(line.text))))
  )
  const smudgedFooter = lines.some(
    (line) =>
      line !== bandLine &&
      !footerLines.includes(line) &&
      inBottomRegion(line) &&
      !exactBandRegExp.test(compact(line.text)) &&
      (compact(line.text).includes(composition) ||
        Array.from(cellTargets).some((target) => compact(line.text).includes(target)))
  )
  if (smudgedFooter) return 'footer-overlaps-body'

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
