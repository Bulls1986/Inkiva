import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  computeLinearSlopeMbPerMin,
  evaluateSoakGate,
  parseArgs,
  renderSoakMarkdownReport,
  summarizeLatency
} from './inkivaya-soak-runner.mjs'

describe('inkivaya-soak-runner helpers', () => {
  it('computes exact OLS heap linear growth slope in MB/min', () => {
    const samples = [
      { elapsedMin: 0, jsHeapMb: 40 },
      { elapsedMin: 1, jsHeapMb: 40.5 },
      { elapsedMin: 2, jsHeapMb: 41.0 },
      { elapsedMin: 3, jsHeapMb: 41.5 }
    ]
    const slope = computeLinearSlopeMbPerMin(samples)
    assert.ok(Math.abs(slope - 0.5) < 1e-6, `expected ~0.5, got ${slope}`)
    assert.equal(computeLinearSlopeMbPerMin([samples[0]]), 0)
  })

  it('summarizes latency percentiles cleanly', () => {
    const stats = summarizeLatency([10, 2, 8, 4, 6])
    assert.deepEqual(stats, { count: 5, p50: 6, p95: 10, p99: 10, max: 10 })
    assert.deepEqual(summarizeLatency([]), { count: 0, p50: 0, p95: 0, p99: 0, max: 0 })
  })

  it('fails closed on crashes, OOM, hangs, missing samples, or excessive heap growth', () => {
    const pass = evaluateSoakGate({
      sampleCount: 4,
      crashCount: 0,
      oomCount: 0,
      hangCount: 0,
      heapLinearGrowthMbPerMin: 0.4,
      maxHeapSlopeMbPerMin: 2.0
    })
    assert.equal(pass.passed, true)
    assert.deepEqual(pass.failures, [])

    const fail = evaluateSoakGate({
      sampleCount: 4,
      crashCount: 1,
      oomCount: 0,
      hangCount: 1,
      heapLinearGrowthMbPerMin: 3.2,
      maxHeapSlopeMbPerMin: 2.0
    })
    assert.equal(fail.passed, false)
    assert.ok(fail.failures.some((f) => f.includes('crashCount')))
    assert.ok(fail.failures.some((f) => f.includes('hangCount')))
    assert.ok(fail.failures.some((f) => f.includes('heapLinearGrowthMbPerMin')))

    const empty = evaluateSoakGate({
      sampleCount: 0,
      crashCount: 0,
      oomCount: 0,
      hangCount: 0,
      heapLinearGrowthMbPerMin: 0,
      maxHeapSlopeMbPerMin: 2.0
    })
    assert.equal(empty.passed, false)
  })

  it('parses CLI arguments with safe defaults and renders Markdown report', () => {
    const opts = parseArgs(['--repo', '.', '--duration-min', '1', '--kernel', 'inkivaya'])
    assert.equal(opts.durationMin, 1)
    assert.equal(opts.kernel, 'inkivaya')
    assert.throws(() => parseArgs(['--kernel', 'invalid']))

    const md = renderSoakMarkdownReport({
      kernel: 'inkivaya',
      durationMin: 1,
      elapsedMin: 1.02,
      cyclesCompleted: 3,
      crashCount: 0,
      oomCount: 0,
      hangCount: 0,
      heapLinearGrowthMbPerMin: 0.12,
      maxHeapSlopeMbPerMin: 2.0,
      latency: {
        typing: { count: 3, p50: 1.2, p95: 2.1, p99: 2.1, max: 2.1 },
        scroll: { count: 3, p50: 4.0, p95: 5.5, p99: 5.5, max: 5.5 },
        tabSwitch: { count: 3, p50: 3.0, p95: 4.2, p99: 4.2, max: 4.2 },
        search: { count: 3, p50: 5.0, p95: 6.1, p99: 6.1, max: 6.1 },
        save: { count: 3, p50: 2.0, p95: 3.0, p99: 3.0, max: 3.0 }
      },
      gate: { passed: true, failures: [] },
      samples: []
    })
    assert.ok(md.includes('PASS'))
    assert.ok(md.includes('heapLinearGrowthMbPerMin'))
  })
})
