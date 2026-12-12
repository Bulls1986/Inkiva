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

  test('scans 50,000 lines in under 10 ms', () => {
    const line = '## Section Heading — 中文测试内容 with some ASCII words and `inline_code()`\n'
    const largeDoc = line.repeat(50_000)
    // Warm up JIT once
    estimateTokensHeuristic(line.repeat(2000))

    const start = performance.now()
    const res = estimateTokensHeuristic(largeDoc)
    const elapsedMs = performance.now() - start

    assert.equal(res.breakdown.lineCount, 50_001)
    assert.ok(res.tokens > 100_000)
    assert.ok(elapsedMs < 10, `Expected < 10 ms for 50k lines, got ${elapsedMs.toFixed(2)} ms`)
  })
})
