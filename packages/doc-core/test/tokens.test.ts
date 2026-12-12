import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { estimateTokensHeuristic } from '../src/tokens.ts'

describe('estimateTokensHeuristic', () => {
  test('returns zero for empty string', () => {
    const res = estimateTokensHeuristic('')
    assert.equal(res.tokens, 0)
    assert.equal(res.method, 'heuristic-v1')
    assert.equal(res.breakdown.lineCount, 0)
  })

  test('estimates English, CJK, and mixed code text', () => {
    const en = estimateTokensHeuristic('Hello world from Inkiva!')
    const zh = estimateTokensHeuristic('你好世界，欢迎使用 Inkiva')
    assert.ok(en.tokens > 0 && en.breakdown.asciiWordChars > 0)
    assert.ok(zh.tokens > 0 && zh.breakdown.cjkChars >= 8)
    assert.equal(en.breakdown.lineCount, 1)
  })

  test('scans 50,000 lines within performance budget', () => {
    const line = '## Section Heading — 中文测试内容 with some ASCII words and `inline_code()`\n'
    const largeDoc = line.repeat(50_000)
    const warmup = line.repeat(5_000)
    for (let i = 0; i < 3; i++) estimateTokensHeuristic(warmup)

    let minMs = Infinity
    let res = estimateTokensHeuristic('')
    for (let i = 0; i < 3; i++) {
      const start = performance.now()
      res = estimateTokensHeuristic(largeDoc)
      minMs = Math.min(minMs, performance.now() - start)
    }

    const budgetMs = process.env.CI ? 35 : 15
    assert.equal(res.breakdown.lineCount, 50_001)
    assert.ok(res.tokens > 100_000)
    assert.ok(minMs < budgetMs, `Expected < ${budgetMs} ms for 50k lines, got ${minMs.toFixed(2)} ms`)
  })
})
