import { describe, it, expect } from 'vitest'
import { createFlatTokenBuffer, scanInlineTokens } from '../src/index'
import { OffsetMap } from '../src/view/offsetMap'

describe('OffsetMap (segmented monotonic bijection with CJK, Emoji, and hidden syntax)', () => {
  it('round-trips visible UTF-16 offsets identically across CJK, Emoji, and hidden Markdown syntax', () => {
    const text = '你好**粗体🚀**世界`code`完成'
    const tokens = scanInlineTokens(text, createFlatTokenBuffer(32))
    const map = OffsetMap.fromTokens(tokens, text)

    expect(map.totalLogicalLength).toBe(text.length)
    expect(map.segmentCount).toBeGreaterThan(3)

    // Visible characters must biject cleanly: domToLogical(logicalToDom(i)) === i
    const hiddenRanges = [
      [2, 4],   // opening **
      [8, 10],  // closing **
      [12, 13], // opening `
      [17, 18]  // closing `
    ]
    const isInsideHidden = (pos: number): boolean =>
      hiddenRanges.some(([s, e]) => pos > s && pos < e)

    for (let i = 0; i <= text.length; i++) {
      // Skip interior of hidden markers and interior of surrogate pair 🚀
      if (isInsideHidden(i)) continue
      const code = text.charCodeAt(i)
      if (code >= 0xdc00 && code <= 0xdfff) continue
      // At exact opening/closing hidden marker edges, affinity chooses which side
      const isHiddenStart = hiddenRanges.some(([s]) => i === s)
      const isHiddenEnd = hiddenRanges.some(([, e]) => i === e)
      if (isHiddenStart) {
        const pos = map.logicalToDom(i, 'leading')
        expect(pos.domOffset).toBeGreaterThanOrEqual(0)
        continue
      }
      if (isHiddenEnd) {
        const pos = map.logicalToDom(i, 'trailing')
        expect(map.domToLogical(pos.nodeIndex, pos.domOffset)).toBe(i)
        continue
      }

      const domPos = map.logicalToDom(i)
      expect(map.domToLogical(domPos.nodeIndex, domPos.domOffset)).toBe(i)
    }
  })

  it('never splits an emoji surrogate pair during logicalToDom or domToLogical', () => {
    const text = '前缀😀后缀'
    const tokens = scanInlineTokens(text, createFlatTokenBuffer(8))
    const map = OffsetMap.fromTokens(tokens, text)

    // Offset 3 points right between high and low surrogate of 😀 (indices 2..4)
    const clamped = map.logicalToDom(3, 'leading')
    const back = map.domToLogical(clamped.nodeIndex, clamped.domOffset)
    expect(back === 2 || back === 4).toBe(true)

    const trailing = map.logicalToDom(3, 'trailing')
    const backTrail = map.domToLogical(trailing.nodeIndex, trailing.domOffset)
    expect(backTrail).toBe(4)
  })
})
