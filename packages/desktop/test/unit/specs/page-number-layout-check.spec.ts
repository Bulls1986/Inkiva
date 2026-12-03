import { describe, expect, it } from 'vitest'
import {
  checkPageNumberLayout,
  collectFooterTexts,
  type PdfTextItem
} from '@/services/pageNumberLayoutCheck'

/**
 * Real geometry read out of generated PDFs on Windows x64 (Electron 42.1.0,
 * A4 = 842.88 pt tall, three-page Chinese sample with a single-cell footer).
 * These are the measured boxes, not invented numbers; the spike record holds
 * the full matrix.
 */

const A4_HEIGHT = 842.88
const PATTERN = '第 %page% / %total% 页'
const FOOTER = ['内部资料', '页脚文字', 'Inkiva 0.7.0']

const item = (text: string, top: number, height = 7.5): PdfTextItem => ({
  text,
  top,
  bottom: top + height,
  height
})

// 20 mm bottom margin, 12 px footer, measured: body ends at 746.70, the footer
// occupies 775.20-784.18, the number 818.25-825.75.
const healthyPage = (): PdfTextItem[] => [
  item('这是正文最后一行', 731.0, 15.7),
  item('内部资料', 775.2, 8.98),
  item('页脚文字', 775.2, 8.98),
  item('Inkiva 0.7.0', 775.2, 8.98),
  item('第 1 / 3 页', 818.25, 7.5)
]

const check = (items: PdfTextItem[], overrides: Partial<Parameters<typeof checkPageNumberLayout>[0]> = {}) =>
  checkPageNumberLayout({
    pageIndex: 1,
    pageHeightPt: A4_HEIGHT,
    pattern: PATTERN,
    footerTexts: FOOTER,
    items,
    ...overrides
  })

describe('page-number layout check on the generated PDF', () => {
  it('accepts the measured clean layout', () => {
    expect(check(healthyPage())).toBeNull()
  })

  it('reports a missing number line', () => {
    const items = healthyPage().filter((entry) => !entry.text.includes('/'))
    expect(check(items)).toBe('missing-number')
  })

  it('reports the number touching the footer at an 8 mm margin', () => {
    // 8 mm: number top 817.88 and footer bottom 817.88 — measured touching.
    const items = [
      item('这是正文最后一行', 790.0, 15.7),
      item('内部资料', 808.9, 8.98),
      item('第 1 / 3 页', 817.88, 7.5)
    ]
    expect(check(items)).toBe('number-touches-text')
  })

  it('reports the number merging into the footer line at a 5 mm margin', () => {
    // 5 mm: both end up in one extracted line.
    const items = [
      item('这是正文最后一行', 800.0, 15.7),
      item('内部资料 第 1 / 3 页', 817.88, 8.99)
    ]
    expect(check(items)).toBe('number-touches-text')
  })

  it('reports a 20 px footer colliding with the body (12 mm margin)', () => {
    // 12 mm, 20 px footer: footer 767.71-782.69 and the body runs to 796.18.
    const items = [
      item('这是正文最后一行', 780.5, 15.7),
      item('内部资料', 767.71, 14.98),
      item('页脚文字', 767.71, 14.98),
      item('Inkiva 0.7.0', 767.71, 14.98),
      item('第 1 / 3 页', 818.25, 7.5)
    ]
    expect(check(items)).toBe('footer-overlaps-body')
  })

  it('detects a long footer that collides with the body at 20 mm too', () => {
    // 20 mm, 20 px footer, long footer text: measured body bottom 796.18 > footer top 793.5.
    const items = [
      item('这是正文最后一行', 780.5, 15.7),
      item('内部资料', 793.5, 15.0),
      item('页脚文字', 793.5, 15.0),
      item('Inkiva 0.7.0', 793.5, 15.0),
      item('第 2 / 3 页', 818.25, 7.5)
    ]
    expect(check(items)).toBe('footer-overlaps-body')
  })

  it('accepts a page without footer text as long as body and number stay apart', () => {
    const items = [
      item('这是正文最后一行', 760.0, 15.7),
      item('第 3 / 3 页', 818.25, 7.5)
    ]
    expect(check(items, { footerTexts: [] })).toBeNull()
  })

  it('does not mistake an inline superscript for a separate overlapping line', () => {
    const items = [
      item('注1', 744.7, 8.0),
      item('这是带标注的正文行', 746.7, 15.7),
      item('内部资料', 775.2, 8.98),
      item('第 1 / 3 页', 818.25, 7.5)
    ]
    expect(check(items)).toBeNull()
  })

  it('only treats the footer cells that are rendered as footer text', () => {
    expect(
      collectFooterTexts({ type: 1, left: 'left', center: '中间', right: 'right' })
    ).toEqual(['中间'])
    expect(
      collectFooterTexts({ type: 2, left: '左', center: '', right: '右' })
    ).toEqual(['左', '右'])
    expect(collectFooterTexts(null)).toEqual([])
    expect(collectFooterTexts({ type: 0, center: '' })).toEqual([])
  })

  it('handles an English page-number pattern', () => {
    const items = [
      item('body last line', 746.7, 15.7),
      item('内部资料', 775.2, 8.98),
      item('Page 1 / 3', 818.25, 7.5)
    ]
    expect(check(items, { pattern: 'Page %page% / %total%' })).toBeNull()
  })

  it('Mode 1-B: blocks 5mm inverted order where footerTemplate page number sits ABOVE @page 3-column footer', () => {
    // Exact coordinates measured in Gate 3 g3-mode1b-5mm-f12 (Electron 42 / Chromium 148):
    // footerTemplate sits at y=818.25-825, while 5mm @page footer sits below it at y=831-840.
    const items = [
      { text: '正文最后一行', top: 790, bottom: 805, height: 15, x: 56.68, width: 120 },
      { text: '第 1 / 2 页', top: 818.25, bottom: 825, height: 6.75, x: 281.48, width: 40 },
      { text: '左栏页脚', top: 831, bottom: 840, height: 9, x: 56.68, width: 36 },
      { text: '中栏页脚', top: 831, bottom: 840, height: 9, x: 279.96, width: 36 },
      { text: '右栏页脚', top: 831, bottom: 840, height: 9, x: 503.25, width: 36 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 5 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['左栏页脚', '中栏页脚', '右栏页脚'],
        items
      })
    ).toBe('number-touches-text')
  })

  it('Mode 1-B: passes 20mm 3-column @page footer (12px/20px) above 9px footerTemplate with 13.5-19.5pt clearance', () => {
    // Exact coordinates measured in Gate 3 g3-mode1b-20mm-f20 (13.5pt clearance between 804.75 and 818.25)
    const items = [
      { text: '正文最后一行', top: 759, bottom: 774, height: 15, x: 56.68, width: 120 },
      { text: '左栏页脚', top: 789.75, bottom: 804.75, height: 15, x: 56.68, width: 60 },
      { text: '中栏页脚', top: 789.75, bottom: 804.75, height: 15, x: 267.96, width: 60 },
      { text: '右栏页脚', top: 789.75, bottom: 804.75, height: 15, x: 479.25, width: 60 },
      { text: '第 1 / 28 页', top: 818.25, bottom: 825, height: 6.75, x: 279.5, width: 42 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['左栏页脚', '中栏页脚', '右栏页脚'],
        items
      })
    ).toBeNull()
  })

  it('Mode 1-B: blocks when @page footer bottom is within <1pt of page-number top', () => {
    const items = [
      { text: '正文最后一行', top: 750, bottom: 765, height: 15, x: 56.68, width: 120 },
      { text: '中栏页脚', top: 802.8, bottom: 817.8, height: 15, x: 267.96, width: 60 },
      { text: '第 1 / 28 页', top: 818.25, bottom: 825, height: 6.75, x: 279.5, width: 42 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['中栏页脚'],
        items
      })
    ).toBe('number-touches-text')
  })

  it('normalizes Kangxi radicals via NFKC when matching Chinese footer text on Linux pdfjs', () => {
    // Linux pdfjs may emit Kangxi Radical One (U+2F00: ⼀) instead of CJK One (U+4E00: 一).
    const items = [
      { text: '正文最后一行', top: 782, bottom: 797, height: 15, x: 56.68, width: 300 },
      { text: '第\u2f00页', top: 785, bottom: 800, height: 15, x: 267.96, width: 60 },
      { text: '第 1 / 3 页', top: 818.25, bottom: 825, height: 6.75, x: 279.5, width: 42 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['第一页'],
        items
      })
    ).toBe('footer-overlaps-body')
  })

  it('P1-1: sorts same-row Ubuntu CJK/ASCII out-of-order fragments by x and bridges word spacing', () => {
    // Ubuntu Skia may emit CJK glyph subsets before ASCII runs on the same baseline, with >2pt space gaps.
    const items = [
      { text: '正文最后一行', top: 740, bottom: 755, height: 15, x: 56.68, width: 120 },
      { text: '页', top: 818.25, bottom: 825, height: 6.75, x: 314, width: 7 },
      { text: '第', top: 818.25, bottom: 825, height: 6.75, x: 278, width: 7 },
      { text: '1 / 3', top: 818.25, bottom: 825, height: 6.75, x: 289, width: 21 },
      { text: '2026', top: 789.75, bottom: 800, height: 10.25, x: 304, width: 24 },
      { text: '内部资料', top: 789.75, bottom: 800, height: 10.25, x: 263, width: 36 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['内部资料 2026'],
        items
      })
    ).toBeNull()
  })

  it('P1-1: extends height=0 items upward along the baseline and matches NFKC-normalized patterns', () => {
    const items = [
      { text: '正文最后一行', top: 740, bottom: 755, height: 15, x: 56.68, width: 120 },
      { text: '第\u2f00 ', top: 818.25, bottom: 825, height: 6.75, x: 270, width: 16 },
      { text: '1 / 3 页', top: 825, bottom: 825, height: 0, x: 288, width: 28 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第一\u3000%page% / %total% 页',
        footerTexts: [],
        items
      })
    ).toBeNull()
  })

  it('P1-2: blocks 5mm inverted 3-column single-char footer and 0mm no-footer body overflow below the band', () => {
    const invertedSingleChar = [
      { text: '正文最后一行', top: 790, bottom: 805, height: 15, x: 56.68, width: 120 },
      { text: '第 1 / 2 页', top: 818.25, bottom: 825, height: 6.75, x: 281.48, width: 40 },
      { text: '左', top: 831, bottom: 840, height: 9, x: 56.68, width: 9 },
      { text: '中', top: 831, bottom: 840, height: 9, x: 295, width: 9 },
      { text: '右', top: 831, bottom: 840, height: 9, x: 530, width: 9 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 5 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['左', '中', '右'],
        items: invertedSingleChar
      })
    ).toBe('number-touches-text')

    const zeroMarginOverflowBelowBand = [
      { text: '第 1 / 2 页', top: 818.25, bottom: 825, height: 6.75, x: 281.48, width: 40 },
      { text: '溢出到页码下方的正文', top: 827, bottom: 841, height: 14, x: 56.68, width: 200 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 0,
        pattern: '第 %page% / %total% 页',
        footerTexts: [],
        items: zeroMarginOverflowBelowBand
      })
    ).toBe('number-touches-text')

    const singleCharBodyCollision = [
      { text: '正文与单字页脚重叠', top: 828, bottom: 840, height: 12, x: 280, width: 120 },
      { text: '中', top: 829, bottom: 839, height: 10, x: 295, width: 9 },
      { text: '第 1 / 2 页', top: 818.25, bottom: 825, height: 6.75, x: 281.48, width: 40 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 5 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['中'],
        items: singleCharBodyCollision
      })
    ).toBe('number-touches-text')

    const singleChar20mmCollision = [
      { text: '正文压到单字页脚', top: 790, bottom: 804, height: 14, x: 270, width: 110 },
      { text: '密', top: 789.75, bottom: 800, height: 10.25, x: 295, width: 10 },
      { text: '第 1 / 2 页', top: 818.25, bottom: 825, height: 6.75, x: 281.48, width: 40 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['密'],
        items: singleChar20mmCollision
      })
    ).toBe('footer-overlaps-body')
  })

  it('P1-3: passes 20mm layout when body end line repeats the footer text without colliding', () => {
    // 20mm bottom margin on A4 (841.89pt) puts content bottom at 785.20pt; body line at 760..775pt
    // sits inside the old 10% probe (755.7pt) and repeats "内部资料", yet stays clean of the footer.
    const items = [
      { text: '正文说明：本节标题也写有 内部资料 字样', top: 760, bottom: 775, height: 15, x: 56.68, width: 260 },
      { text: '内部资料', top: 789.75, bottom: 800, height: 10.25, x: 279.5, width: 42 },
      { text: '第 1 / 3 页', top: 818.25, bottom: 825, height: 6.75, x: 279.5, width: 42 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['内部资料'],
        items
      })
    ).toBeNull()
  })

  it('normalizes CJK Radicals Supplement codepoints (e.g. U+2EDA ⻚ from NotoSansCJK ToUnicode) before matching', () => {
    // Measured Linux Ubuntu 24.04 + fonts-noto-cjk (NotoSansCJK-Regular.ttc) Chromium footerTemplate
    // splits "第 1 / 2 页" and maps '页' (U+9875) to U+2EDA ('⻚'), which String.normalize('NFKC') leaves unchanged.
    const linuxNoFooterItems = [
      { text: '正文最后一行', top: 731.0, bottom: 746.7, height: 15.7, x: 56.68, width: 120 },
      { text: '第 1 / 2', top: 818.25, bottom: 825, height: 6.75, x: 283.14, width: 21.44 },
      { text: '\u2EDA', top: 818.25, bottom: 825, height: 6.75, x: 306.09, width: 6.75 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 20 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: [],
        items: linuxNoFooterItems
      })
    ).toBeNull()

    // Other CJK Radicals Supplement codepoints in footer / pattern (e.g. ⻋/车 U+2ECB, ⻔/门 U+2ED4, ⻨/麦 U+2EE8)
    // must match and must NOT be misclassified as body when spaced closely to the number band.
    const linuxRadicalFooterCollision = [
      { text: '正文最后一行', top: 731.0, bottom: 746.7, height: 15.7, x: 56.68, width: 120 },
      { text: '\u2ECB\u2ED4', top: 809.5, bottom: 818.0, height: 8.5, x: 285.0, width: 24 },
      { text: '第 1 / 2', top: 818.25, bottom: 825, height: 6.75, x: 283.14, width: 21.44 },
      { text: '\u2EDA', top: 818.25, bottom: 825, height: 6.75, x: 306.09, width: 6.75 }
    ]
    expect(
      checkPageNumberLayout({
        pageIndex: 0,
        pageHeightPt: 841.89,
        bottomMarginPt: 5 * (72 / 25.4),
        pattern: '第 %page% / %total% 页',
        footerTexts: ['车门'],
        items: linuxRadicalFooterCollision
      })
    ).toBe('number-touches-text')
  })
})
