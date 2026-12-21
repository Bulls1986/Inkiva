import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { type RawMetricSamples } from './inkivaya-m0-gates.ts'
import { runL0KernelGate } from './run-l0-kernel-gate.ts'

function buildHealthyL0Samples(): RawMetricSamples {
  const rep = (val: number, n = 20) => Array.from({ length: n }, () => val)
  return {
    series: {
      'G1-typing-p50': rep(0.2),
      'G1-typing-p95': rep(0.8),
      'G1-typing-p99': rep(1.2),
      'G1-typing-max': rep(2.5),
      'G1-typing-over32ms': rep(0.8),
      'G2a-editable-p95': rep(8.0),
      'G2a-editable-max': rep(12.0),
      'G2b-mixed-8tab-p95': rep(4.0),
      'G3-save-main-p95': rep(0.4),
      'G3-save-git-drift': [0],
      'G7-search-p95': rep(3.2),
      'G5-cold-tab-mb': [0.5],
      'L0-incremental-full-dom-rebuild': [0]
    }
  }
}

describe('L0 headless kernel performance gate runner', () => {
  it('passes when all L0 kernel metrics are within threshold', () => {
    const result = runL0KernelGate({ samples: buildHealthyL0Samples(), quiet: true })
    assert.equal(result.passed, true)
    assert.equal(result.report.overall, 'PASS')
    assert.equal(result.failures.length, 0)
    assert.ok(result.durationMs < 15_000, `expected <15000ms, got ${result.durationMs}ms`)
  })

  it('blocks input and parse latency regressions with exact gateId', () => {
    const rep = (val: number, n = 20) => Array.from({ length: n }, () => val)
    const base = buildHealthyL0Samples().series
    const result = runL0KernelGate({
      samples: {
        series: {
          ...base,
          'G1-typing-p95': rep(2.4),
          'G1-typing-over32ms': [...rep(0.8, 19), 33.1],
          'G2a-editable-p95': rep(25.0),
          'G7-search-p95': rep(9.5)
        }
      },
      quiet: true
    })

    assert.equal(result.passed, false)
    const failedIds = new Set(result.failures.map((f) => f.gateId))
    assert.ok(failedIds.has('G1-typing-p95'), 'must flag G1-typing-p95')
    assert.ok(failedIds.has('G1-typing-over32ms'), 'must flag G1-typing-over32ms')
    assert.ok(failedIds.has('G2a-editable-p95'), 'must flag G2a-editable-p95')
    assert.ok(failedIds.has('G7-search-p95'), 'must flag G7-search-p95')
  })

  it('blocks single-byte save drift via G3-save-git-drift', () => {
    const base = buildHealthyL0Samples().series
    const result = runL0KernelGate({
      samples: { series: { ...base, 'G3-save-git-drift': [1] } },
      quiet: true
    })
    assert.equal(result.passed, false)
    assert.deepEqual(
      result.failures.map((f) => f.gateId),
      ['G3-save-git-drift']
    )
  })

  it('blocks full DOM rebuild and >=2MB cold tab residency regressions', () => {
    const base = buildHealthyL0Samples().series
    const rebuildResult = runL0KernelGate({
      samples: { series: { ...base, 'L0-incremental-full-dom-rebuild': [1] } },
      quiet: true
    })
    assert.equal(rebuildResult.passed, false)
    assert.deepEqual(
      rebuildResult.failures.map((f) => f.gateId),
      ['L0-incremental-full-dom-rebuild']
    )

    const coldTabResult = runL0KernelGate({
      samples: { series: { ...base, 'G5-cold-tab-mb': [2.0] } },
      quiet: true
    })
    assert.equal(coldTabResult.passed, false)
    assert.deepEqual(
      coldTabResult.failures.map((f) => f.gateId),
      ['G5-cold-tab-mb']
    )
  })
})
