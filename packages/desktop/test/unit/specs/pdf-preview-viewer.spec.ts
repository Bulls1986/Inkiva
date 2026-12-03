import { describe, expect, it } from 'vitest'
import { mapPdfTextItems } from '@/util/pdfPreviewViewer'
import { checkPageNumberLayout } from '@/services/pageNumberLayoutCheck'

describe('mapPdfTextItems', () => {
  it('preserves horizontal box geometry (x and width) so 3-column footers stay separate regardless of PDF stream order', () => {
    const pageHeightPt = 842.88
    // Chromium Skia PDF stream can emit @bottom-right, @bottom-left, @bottom-center out of left-to-right order.
    const rawItems = [
      { str: '正文末行', transform: [1, 0, 0, 1, 42.5, pageHeightPt - 746.7], width: 60, height: 15.7 },
      { str: 'P5-DUAL-RIGHT', transform: [1, 0, 0, 1, 480, pageHeightPt - 796.2], width: 73, height: 9 },
      { str: '   ', transform: [1, 0, 0, 1, 200, pageHeightPt - 796.2], width: 5, height: 9 },
      { str: 'P5-DUAL-LEFT', transform: [1, 0, 0, 1, 42.5, pageHeightPt - 796.2], width: 68, height: 9 },
      { str: 'P5-DUAL-CENTER', transform: [1, 0, 0, 1, 250, pageHeightPt - 796.2], width: 82, height: 9 },
      { str: '第 1 / 3 页', transform: [1, 0, 0, 1, 278, pageHeightPt - 825.75], width: 40, height: 7.5 }
    ]

    const mapped = mapPdfTextItems(rawItems, pageHeightPt)
    expect(mapped).toHaveLength(5)
    expect(mapped[1]).toMatchObject({
      text: 'P5-DUAL-RIGHT',
      x: 480,
      width: 73
    })

    const problem = checkPageNumberLayout({
      pageIndex: 1,
      pageHeightPt,
      bottomMarginPt: (20 / 25.4) * 72,
      pattern: '第 %page% / %total% 页',
      footerTexts: ['P5-DUAL-LEFT', 'P5-DUAL-CENTER', 'P5-DUAL-RIGHT'],
      items: mapped
    })
    expect(problem).toBeNull()
  })

  it('normalizes negative width boxes and preserves baseline when height is 0 for upward mergeLines', () => {
    const pageHeightPt = 842.88
    const rawItems = [
      { str: '正文末行', transform: [1, 0, 0, 1, 56.68, pageHeightPt - 746.7], width: 60, height: 15 },
      // Reverse-run text with negative width should shift x left by |width|.
      { str: '页', transform: [1, 0, 0, 1, 318, pageHeightPt - 825], width: -7, height: 0 },
      { str: '第 1 / 3 ', transform: [1, 0, 0, 1, 278, pageHeightPt - 825], width: 32, height: 6.75 }
    ]

    const mapped = mapPdfTextItems(rawItems, pageHeightPt)
    expect(mapped[1]).toMatchObject({
      text: '页',
      x: 311,
      width: 7,
      top: 825,
      bottom: 825,
      height: 0
    })

    const problem = checkPageNumberLayout({
      pageIndex: 0,
      pageHeightPt,
      bottomMarginPt: (20 / 25.4) * 72,
      pattern: '第 %page% / %total% 页',
      footerTexts: [],
      items: mapped
    })
    expect(problem).toBeNull()
  })
})
