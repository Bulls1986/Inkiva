import { describe, expect, it } from 'vitest'
import { checkPageNumberLayout, type PdfTextItem } from '@/services/pageNumberLayoutCheck'

/**
 * Adversarial probes for the P5 layout check.
 *
 * Cases 1-9 are the independent pre-verification probes (QA snapshot
 * dd83cb59, report P5-independent-preverify-dd83cb59.md) reproduced verbatim so
 * the same failures are pinned here; the rest were added with the fix.
 */
const item = (text: string, top: number, bottom: number): PdfTextItem => ({
  text,
  top,
  bottom,
  height: bottom - top
})
const BAND = item('第 1 / 3 页', 815, 820)
const FOOT = item('Inkiva 文档', 780, 790)
const BODY = item('正文段落内容', 700, 710)
const PATTERN = '第 %page% / %total% 页'

const run = (items: PdfTextItem[], footerTexts: string[]) =>
  checkPageNumberLayout({
    pageIndex: 1,
    pageHeightPt: 842.88,
    pattern: PATTERN,
    footerTexts,
    items
  })

describe('QA adversarial: line recognition', () => {
  it('clean layout with footer passes', () => {
    expect(run([BODY, FOOT, BAND], ['Inkiva 文档'])).toBeNull()
  })

  it('no footer at all passes without false block', () => {
    expect(run([BODY, BAND], [])).toBeNull()
  })

  it('footer/body overlap detected when body text differs', () => {
    expect(run([item('重叠正文不同文字', 783, 793), FOOT, BAND], ['Inkiva 文档']))
      .toBe('footer-overlaps-body')
  })

  it('overlapping body line that repeats the footer text', () => {
    expect(run([item('此处引用 Inkkiva 文档 说明', 783, 793), FOOT, BAND], ['Inkiva 文档']))
      .toBe('footer-overlaps-body')
  })

  it('short footer text appearing in unrelated body lines does not block', () => {
    const a = item('A-B 测试段落', 600, 610)
    const b = item('相邻正文没有页脚字样', 603, 613)
    expect(run([a, b, item('-', 780, 790), BAND], ['-'])).toBeNull()
  })

  it('footer text split into items joined without spaces', () => {
    const splitFooter = [item('Inkiva', 780, 790), item('Docs', 780, 790)]
    expect(run([item('重叠正文不同文字', 783, 793), ...splitFooter, BAND], ['Inkiva Docs']))
      .toBe('footer-overlaps-body')
  })

  it('missing band masked by body text matching the number pattern', () => {
    expect(run([item('第 3 / 5 页', 700, 710), item('Inkiva 文档', 780, 790)], ['Inkiva 文档']))
      .toBe('missing-number')
  })

  it('band touching the line above is blocked', () => {
    expect(run([item('压到页码的正文', 813, 819), FOOT, BAND], ['Inkiva 文档']))
      .toBe('number-touches-text')
  })

  it('1pt gap to the band still passes', () => {
    expect(run([item('接近但不接触', 803, 814), FOOT, BAND], ['Inkiva 文档'])).toBeNull()
  })
})

describe('added with the fix: horizontal geometry and bottom margin', () => {
  it('a body line in another column does not collide with the footer', () => {
    const bodyFlow = { ...item('正文段落内容', 700, 710), x: 40, width: 400 }
    const bodyLeft = { ...item('左栏正文', 780, 790), x: 40, width: 120 }
    const footerRight = { ...item('Inkiva 文档', 780, 790), x: 500, width: 60 }
    expect(run([bodyFlow, bodyLeft, footerRight, BAND], ['Inkiva 文档'])).toBeNull()
  })

  it('a body line in the same column still collides', () => {
    const bodyLeft = { ...item('左栏正文', 780, 790), x: 40, width: 120 }
    const footerLeft = { ...item('Inkiva 文档', 780, 790), x: 45, width: 100 }
    expect(run([BODY, bodyLeft, footerLeft, BAND], ['Inkiva 文档'])).toBe('footer-overlaps-body')
  })

  it('a body line just above the content bottom is not mistaken for the band', () => {
    // 20 mm bottom margin on A4: content bottom is 56.7 pt above the paper edge.
    const bodyNearBottom = item('第 2 / 7 页', 760, 770)
    expect(checkPageNumberLayout({
      pageIndex: 1,
      pageHeightPt: 842.88,
      bottomMarginPt: (20 / 25.4) * 72,
      pattern: PATTERN,
      footerTexts: [],
      items: [BODY, bodyNearBottom, BAND]
    })).toBeNull()
  })

  it('an English pattern is recognised as the band', () => {
    expect(checkPageNumberLayout({
      pageIndex: 1,
      pageHeightPt: 842.88,
      pattern: 'Page %page% / %total%',
      footerTexts: ['Inkiva 文档'],
      items: [BODY, FOOT, item('Page 1 / 3', 815, 820)]
    })).toBeNull()
  })

  it('a footer whose text is a prefix of the band does not shadow it', () => {
    expect(run([BODY, item('第 1', 780, 790), BAND], ['第 1'])).toBeNull()
  })
})

describe('QA probe: 50-page check cost', () => {
  it('measures per-page cost', () => {
    const items = Array.from({ length: 20 }, (_, i) => item('正文内容' + i, 100 + i * 30, 110 + i * 30))
    const started = Date.now()
    for (let page = 0; page < 50; page += 1) run([...items, FOOT, BAND], ['Inkiva 文档'])
    const ms = Date.now() - started
    console.log('QA-PROBE 50 pages x20 items total ms =', ms, 'per page =', (ms / 50).toFixed(2))
    expect(ms).toBeLessThan(2500)
  })
})
